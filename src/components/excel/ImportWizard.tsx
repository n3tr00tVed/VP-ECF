/**
 * Excel import wizard.
 *
 * A five-step flow: choose file -> choose worksheet -> map columns -> validate &
 * review -> dataset metadata & import. All parsing happens locally; nothing is
 * persisted until the final step.
 */

import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type DragEvent } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { Alert, EmptyState, Spinner } from '@/components/ui/Feedback';
import { Checkbox, Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import type { DuplicateRecord, ImportError, ImportWarning, TableColumn, WorksheetInfo } from '@/types';
import { readSheetRows, readWorkbook } from '@/services/excel/parser';
import { applyMapping, autoMapColumns, TARGET_FIELDS, type TargetField } from '@/services/excel/mapping';
import { dataQualityScore, validateImportRows } from '@/services/excel/validation';
import { createDataset, findDatasetByHash } from '@/services/repositories/students';
import { sha256HexOfBuffer } from '@/services/security/crypto';
import { FILE_POLICIES, isMacroEnabledFormat, safeBaseName, validateUpload } from '@/utils/security';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { createTemplate } from '@/services/repositories/templates';
import { cn } from '@/utils/cn';
import type { WorkBook } from 'xlsx';

type Step = 'file' | 'sheet' | 'mapping' | 'review' | 'metadata';

const STEP_ORDER: Step[] = ['file', 'sheet', 'mapping', 'review', 'metadata'];

const STEP_LABELS: Record<Step, string> = {
  file: 'Choose file',
  sheet: 'Worksheet',
  mapping: 'Column mapping',
  review: 'Validate & review',
  metadata: 'Dataset details',
};

const ERROR_COLUMNS: TableColumn<ImportError>[] = [
  { key: 'row', header: 'Row', width: 64, align: 'right' },
  { key: 'column', header: 'Field', width: 140 },
  { key: 'value', header: 'Value', width: 160 },
  { key: 'message', header: 'Problem' },
];

const WARNING_COLUMNS: TableColumn<ImportWarning>[] = [
  { key: 'row', header: 'Row', width: 64, align: 'right' },
  { key: 'column', header: 'Field', width: 140 },
  { key: 'message', header: 'Notice' },
];

const DUPLICATE_COLUMNS: TableColumn<DuplicateRecord>[] = [
  { key: 'registerNumber', header: 'Roll No', width: 160 },
  {
    key: 'existingId',
    header: 'Found in',
    width: 150,
    render: (value) => (value ? 'Database' : 'Earlier in file'),
  },
  {
    key: 'action',
    header: 'Resolution',
    width: 140,
    render: (value) => (value === 'skip' ? 'Skip (keep first)' : String(value)),
  },
];

const MAX_TABLE_ROWS = 50;

export function ImportWizard({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (datasetId: string) => void;
}) {
  const [step, setStep] = useState<Step>('file');
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [workbook, setWorkbook] = useState<WorkBook | null>(null);
  const [sheets, setSheets] = useState<WorksheetInfo[]>([]);
  const [sheetName, setSheetName] = useState('');
  /** 'single' imports one chosen sheet; 'all' imports every sheet as its own dataset. */
  const [importMode, setImportMode] = useState<'single' | 'all'>('single');

  const [sheetMappings, setSheetMappings] = useState<Record<string, Record<string, TargetField | ''>>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [customDivision, setCustomDivision] = useState('');
  const [customSubject, setCustomSubject] = useState('');

  const [datasetName, setDatasetName] = useState('');
  const [academicYear, setAcademicYear] = useState(defaultAcademicYear());
  const [semester, setSemester] = useState('1');

  const [importing, setImporting] = useState(false);
  const [fileHash, setFileHash] = useState<string | null>(null);
  const [hashMatchName, setHashMatchName] = useState<string | null>(null);

  // Reset every time the dialog opens so a previous session never leaks in.
  useEffect(() => {
    if (!open) return;
    setStep('file');
    setDragging(false);
    setParsing(false);
    setParseError(null);
    setFile(null);
    setWorkbook(null);
    setSheets([]);
    setSheetName('');
    setImportMode('single');
    setSheetMappings({});
    setSkipDuplicates(true);
    setDatasetName('');
    setAcademicYear(defaultAcademicYear());
    setSemester('1');
    setImporting(false);
    setFileHash(null);
    setHashMatchName(null);
  }, [open]);

  const activeSheet = useMemo(() => sheets.find((sheet) => sheet.name === sheetName) ?? null, [sheets, sheetName]);

  const headerOptions = useMemo(
    () => (activeSheet?.headers ?? []).map((header) => ({ value: header, label: header })),
    [activeSheet]
  );

  const rows = useMemo(
    () => (workbook && sheetName ? readSheetRows(workbook, sheetName) : []),
    [workbook, sheetName]
  );

  const mapping = useMemo(
    () => (sheetName ? sheetMappings[sheetName] ?? {} : {}),
    [sheetMappings, sheetName]
  );

  // Ensure the active sheet always has an auto-mapped entry if not yet customized.
  useEffect(() => {
    if (!activeSheet) return;
    setSheetMappings((previous) => {
      if (previous[activeSheet.name]) return previous;
      return { ...previous, [activeSheet.name]: autoMapColumns(activeSheet.headers) };
    });
  }, [activeSheet]);

  const validation = useMemo(
    () => (workbook && sheetName ? validateImportRows(rows, mapping, [], { skipDuplicates }) : null),
    [workbook, sheetName, rows, mapping, skipDuplicates]
  );

  // 'all sheets' mode: use each sheet's own column mapping (auto-mapped by default,
  // customizable per sheet in the Column mapping step) and validate independently.
  const allSheetsValidation = useMemo(() => {
    if (!workbook || importMode !== 'all') return null;
    return sheets.map((sheet) => {
      const sheetRows = readSheetRows(workbook, sheet.name);
      const sheetMapping = sheetMappings[sheet.name] ?? autoMapColumns(sheet.headers);
      return { sheet, mapping: sheetMapping, validation: validateImportRows(sheetRows, sheetMapping, [], { skipDuplicates }) };
    });
  }, [workbook, sheets, importMode, sheetMappings, skipDuplicates]);

  const allSheetsSummary = useMemo(() => {
    if (!allSheetsValidation) return { totalRows: 0, validRows: 0, sheetCount: 0, importableSheets: 0 };
    let totalRows = 0;
    let validRows = 0;
    let importableSheets = 0;
    for (const { validation } of allSheetsValidation) {
      totalRows += validation.totalRows;
      validRows += validation.validRows;
      if (validation.validRows > 0) importableSheets += 1;
    }
    return { totalRows, validRows, sheetCount: allSheetsValidation.length, importableSheets };
  }, [allSheetsValidation]);

  const mappedTargets = useMemo(
    () => TARGET_FIELDS.filter((target) => Object.values(mapping).includes(target.value)),
    [mapping]
  );

  const previewRows = useMemo(
    () =>
      rows
        .filter((row) => Object.values(row).some((value) => value.trim() !== ''))
        .slice(0, 5)
        .map((row) => applyMapping(row, mapping, {})),
    [rows, mapping]
  );

  const requiredMapped = useMemo(
    () => TARGET_FIELDS.filter((target) => target.required).every((target) => Object.values(mapping).includes(target.value)),
    [mapping]
  );

  const handleFiles = useCallback(async (selected: File | null) => {
    if (!selected) return;
    setParseError(null);

    if (isMacroEnabledFormat(selected.name) || (/\.xls$/i.test(selected.name) && !/\.xlsx$/i.test(selected.name))) {
      setParseError('Only macro-free .xlsx workbooks are supported. Save the file as .xlsx and try again.');
      return;
    }

    const check = await validateUpload(selected, FILE_POLICIES.spreadsheet);
    if (!check.ok) {
      setParseError(check.error ?? 'The selected file could not be validated.');
      return;
    }

    setParsing(true);
    try {
      const parsed = await readWorkbook(selected);
      if (parsed.sheets.length === 0) {
        setParseError('The workbook does not contain any worksheets.');
        return;
      }
      setFile(selected);
      setWorkbook(parsed.workbook);
      setSheets(parsed.sheets);
      setSheetName(parsed.sheets[0]?.name ?? '');
      setDatasetName((current) => current || defaultDatasetName(selected.name));
    } catch (error) {
      setParseError(toErrorMessage(error));
    } finally {
      setParsing(false);
    }
  }, []);

  // Compute the file hash + duplicate-import warning when reaching the last step.
  useEffect(() => {
    if (step !== 'metadata' || !file) return;
    let cancelled = false;

    void (async () => {
      try {
        const hash = await sha256HexOfBuffer(await file.arrayBuffer());
        if (cancelled) return;
        setFileHash(hash);
        const match = await findDatasetByHash(hash);
        if (!cancelled) setHashMatchName(match ? match.name : null);
      } catch {
        if (!cancelled) setFileHash(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [step, file]);

  const setColumnTarget = useCallback(
    (sourceColumn: string, target: TargetField | '') => {
      if (!sheetName) return;
      setSheetMappings((previous) => {
        const current = previous[sheetName] ?? {};
        const next: Record<string, TargetField | ''> = { ...current };
        if (target) {
          for (const column of Object.keys(next)) {
            if (next[column] === target) next[column] = '';
          }
        }
        next[sourceColumn] = target;
        return { ...previous, [sheetName]: next };
      });
    },
    [sheetName]
  );

  const stepIndex = STEP_ORDER.indexOf(step);

  const canContinue = (() => {
    switch (step) {
      case 'file':
        return Boolean(workbook && sheets.length > 0);
      case 'sheet':
        return importMode === 'all' ? sheets.length > 0 : Boolean(sheetName);
      case 'mapping':
        return requiredMapped;
      case 'review':
        if (importMode === 'all') return Boolean(allSheetsValidation && allSheetsSummary?.validRows > 0);
        return Boolean(validation && validation.validRows > 0);
      default:
        return false;
    }
  })();

  function goNext() {
    if (!canContinue) return;
    const nextStep = STEP_ORDER[stepIndex + 1];
    if (nextStep) setStep(nextStep);
  }

  function goBack() {
    const previousStep = STEP_ORDER[stepIndex - 1];
    if (previousStep) setStep(previousStep);
  }

  async function handleImport() {
    if (!file) return;
    if (!datasetName.trim()) {
      notify.error('Dataset name is required');
      return;
    }
    // Save uploaded source file into Templates as well (non-fatal).
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('read failed'));
        reader.onload = () => {
          const result = String(reader.result || '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.readAsDataURL(file);
      });
      await createTemplate({
        name: file.name.replace(/\.[^.]+$/, '') || 'Uploaded File',
        type: 'source_file',
        sourceFormat: 'xlsx',
        sourceFileName: file.name,
        sourceFileData: base64,
        fields: [],
        mapping: { fields: {} },
        detectedPlaceholders: [],
        version: 1,
        isDefault: false,
        isActive: true,
        isProvisional: false,
      } as any);
    } catch { /* non-fatal */ }

    setImporting(true);
    try {
      const parsedSemester = Number.parseInt(semester, 10);
      const semesterValue = Number.isNaN(parsedSemester) ? 1 : parsedSemester;

      const applyCustom = <T extends { division?: string; subject?: string }>(students: T[]) =>
        students.map((st) => ({
          ...st,
          division: customDivision.trim() || st.division,
          subject: customSubject.trim() || st.subject,
        }));

      if (importMode === 'all') {
        if (!allSheetsValidation) return;
        const importable = allSheetsValidation.filter(({ validation }) => validation.validRows > 0);
        if (importable.length === 0) {
          notify.error('Nothing to import', 'No valid rows were found in any worksheet.');
          return;
        }
        let totalImported = 0;
        for (const { sheet, validation } of importable) {
          const dataset = await createDataset({
            name: `${datasetName.trim()} — ${sheet.name}`,
            academicYear: academicYear.trim() || defaultAcademicYear(),
            semester: semesterValue,
            fileName: file.name,
            fileHash: fileHash ?? '',
            students: applyCustom(validation.students),
          });
          totalImported += dataset.totalStudents;
        }
        notify.success('All sheets imported', `${totalImported} students across ${importable.length} dataset(s).`);
        onClose();
        return;
      }

      if (!validation) return;
      if (validation.validRows === 0) {
        notify.error('Nothing to import', 'No valid rows were found in this worksheet.');
        return;
      }

      const dataset = await createDataset({
        name: datasetName.trim(),
        academicYear: academicYear.trim() || defaultAcademicYear(),
        semester: semesterValue,
        fileName: file.name,
        fileHash: fileHash ?? '',
        students: applyCustom(validation.students),
      });
      notify.success('Students imported', `${dataset.totalStudents} students added to "${dataset.name}".`);
      onImported(dataset.id);
      onClose();
    } catch (error) {
      notify.error('Import failed', toErrorMessage(error));
    } finally {
      setImporting(false);
    }
  }

  const quality = validation ? dataQualityScore(validation.validRows, validation.totalRows) : 0;

  const footer = (
    <>
      {step !== 'file' && (
        <Button variant="outline" onClick={goBack} disabled={importing} icon={<ArrowLeft className="h-4 w-4" />}>
          Back
        </Button>
      )}
      <Button variant="ghost" onClick={onClose} disabled={importing}>
        Cancel
      </Button>
      {step !== 'metadata' ? (
        <Button onClick={goNext} disabled={!canContinue} icon={<ArrowRight className="h-4 w-4" />}>
          Continue
        </Button>
      ) : (
        <Button
          onClick={() => void handleImport()}
          loading={importing}
          disabled={
            importMode === 'all'
              ? !allSheetsSummary || allSheetsSummary.validRows === 0
              : !validation || validation.validRows === 0
          }
          icon={<CheckCircle2 className="h-4 w-4" />}
        >
          {importMode === 'all'
            ? `Import all sheets (${allSheetsSummary?.validRows ?? 0} students)`
            : `Import ${validation?.validRows ?? 0} students`}
        </Button>
      )}
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      dismissible={!importing}
      title="Import students from Excel"
      description={`Step ${stepIndex + 1} of ${STEP_ORDER.length} — ${STEP_LABELS[step]}`}
      footer={footer}
    >
      <nav aria-label="Import steps" className="mb-4">
        <ol className="flex flex-wrap gap-2 text-xs">
          {STEP_ORDER.map((item, index) => (
            <li
              key={item}
              aria-current={item === step ? 'step' : undefined}
              className={cn(
                'rounded-full px-2.5 py-1',
                item === step
                  ? 'bg-primary-50 font-medium text-primary-700 ring-1 ring-primary-200'
                  : index < stepIndex
                    ? 'text-emerald-600'
                    : 'text-slate-400'
              )}
            >
              {index + 1}. {STEP_LABELS[item]}
            </li>
          ))}
        </ol>
      </nav>

      <StepBody
        step={step}
        parsing={parsing}
        parseError={parseError}
        file={file}
        sheets={sheets}
        sheetName={sheetName}
        headerOptions={headerOptions}
        mapping={mapping}
        onColumnTarget={setColumnTarget}
        mappedTargets={mappedTargets}
        previewRows={previewRows}
        requiredMapped={requiredMapped}
        validation={validation}
        quality={quality}
        skipDuplicates={skipDuplicates}
        onSkipDuplicatesChange={setSkipDuplicates}
        dragging={dragging}
        onDraggingChange={setDragging}
        onDropFiles={(file) => void handleFiles(file)}
        onInputFiles={(event) => {
          const selected = event.target.files?.[0] ?? null;
          event.target.value = '';
          void handleFiles(selected);
        }}
        onSheetChange={setSheetName}
        onResetFile={() => {
          setFile(null);
          setWorkbook(null);
          setSheets([]);
          setSheetName('');
          setImportMode('single');
          setParseError(null);
        }}
        importMode={importMode}
        onImportModeChange={setImportMode}
        allSheetsSummary={allSheetsSummary}
        datasetName={datasetName}
        onDatasetNameChange={setDatasetName}
        academicYear={academicYear}
        onAcademicYearChange={setAcademicYear}
        semester={semester}
        onSemesterChange={setSemester}
        hashMatchName={hashMatchName}
        customDivision={customDivision}
        onCustomDivisionChange={setCustomDivision}
        customSubject={customSubject}
        onCustomSubjectChange={setCustomSubject}
      />
    </Modal>
  );
}

interface StepBodyProps {
  step: Step;
  parsing: boolean;
  parseError: string | null;
  file: File | null;
  sheets: WorksheetInfo[];
  sheetName: string;
  headerOptions: { value: string; label: string }[];
  mapping: Record<string, TargetField | ''>;
  onColumnTarget: (sourceColumn: string, target: TargetField | '') => void;
  mappedTargets: { value: TargetField; label: string; required: boolean }[];
  previewRows: ReturnType<typeof applyMapping>[];
  requiredMapped: boolean;
  validation: ReturnType<typeof validateImportRows> | null;
  quality: number;
  skipDuplicates: boolean;
  onSkipDuplicatesChange: (value: boolean) => void;
  dragging: boolean;
  onDraggingChange: (value: boolean) => void;
  onDropFiles: (file: File | null) => void;
  onInputFiles: (event: ChangeEvent<HTMLInputElement>) => void;
  onSheetChange: (value: string) => void;
  onResetFile: () => void;
  importMode: 'single' | 'all';
  onImportModeChange: (mode: 'single' | 'all') => void;
  allSheetsSummary: {
    totalRows: number;
    validRows: number;
    sheetCount: number;
    importableSheets: number;
  } | null;
  datasetName: string;
  onDatasetNameChange: (value: string) => void;
  academicYear: string;
  onAcademicYearChange: (value: string) => void;
  semester: string;
  onSemesterChange: (value: string) => void;
  hashMatchName: string | null;
  customDivision: string;
  onCustomDivisionChange: (value: string) => void;
  customSubject: string;
  onCustomSubjectChange: (value: string) => void;
}

function StepBody(props: StepBodyProps) {
  const { step } = props;

  const [showUnmapped, setShowUnmapped] = useState(false);

  if (step === 'file') {
    return (
      <>
        {props.parseError && (
          <div className="mb-4">
            <Alert tone="error" title="We could not read this file">
              {props.parseError}
            </Alert>
          </div>
        )}

        {props.parsing ? (
          <div className="flex flex-col items-center gap-3 py-12 text-sm text-slate-500">
            <Spinner />
            <p>Reading workbook…</p>
          </div>
        ) : props.file ? (
          <FileSummary
            file={props.file}
            sheets={props.sheets}
            dragging={props.dragging}
            onDraggingChange={props.onDraggingChange}
            onDropFiles={props.onDropFiles}
            onInputFiles={props.onInputFiles}
            onResetFile={props.onResetFile}
          />
        ) : (
          <EmptyState
            title="No file selected"
            description="Upload a .xlsx workbook. The first row is treated as the header row."
            icon={<FileSpreadsheet className="h-8 w-8" />}
            action={
              <DropZone
                dragging={props.dragging}
                onDraggingChange={props.onDraggingChange}
                onDropFiles={props.onDropFiles}
                onInputFiles={props.onInputFiles}
              />
            }
          />
        )}
      </>
    );
  }

  if (step === 'sheet') {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-sm font-semibold text-slate-800">Import mode</p>
          <div className="flex gap-3">
            <label className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-slate-50 cursor-pointer">
              <input
                type="radio"
                name="import-mode"
                checked={props.importMode === 'single'}
                onChange={() => props.onImportModeChange('single')}
                className="text-emerald-600 focus:ring-emerald-500"
              />
              <span>One sheet</span>
              <span className="ml-auto text-xs text-slate-500">Pick a worksheet below</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-slate-50 cursor-pointer">
              <input
                type="radio"
                name="import-mode"
                checked={props.importMode === 'all'}
                onChange={() => props.onImportModeChange('all')}
                className="text-emerald-600 focus:ring-emerald-500"
              />
              <span>All sheets</span>
              <span className="ml-auto text-xs text-slate-500">One dataset per worksheet</span>
            </label>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {props.sheets.length} worksheet{props.sheets.length === 1 ? '' : 's'} detected in this workbook.
          </p>
        </div>

        {props.importMode === 'single' && (
          <>
            <Select
              label="Worksheet"
              value={props.sheetName}
              options={props.sheets.map((sheet) => ({
                value: sheet.name,
                label: `${sheet.name} — ${sheet.rowCount} row${sheet.rowCount === 1 ? '' : 's'}`,
              }))}
              onChange={(event) => props.onSheetChange(event.target.value)}
              hint="Pick the sheet that contains the student list."
            />
            {props.sheets.length === 1 && (
              <Alert tone="info">This workbook contains a single worksheet, already selected.</Alert>
            )}
          </>
        )}

        {props.importMode === 'all' && (
          <Card>
            <CardHeader
              title="Import all sheets"
              description="Every worksheet will be imported as its own dataset, using that sheet's own column headers."
            />
            <CardBody>
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th scope="col" className="whitespace-nowrap px-3 py-2">Worksheet</th>
                      <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">Rows</th>
                      <th scope="col" className="whitespace-nowrap px-3 py-2">Columns</th>
                      <th scope="col" className="px-3 py-2">Detected headers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {props.sheets.map((sheet) => (
                      <tr key={sheet.name}>
                        <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">{sheet.name}</td>
                        <td className="px-3 py-2 text-right text-slate-500 tabular-nums">{sheet.rowCount}</td>
                        <td className="px-3 py-2 text-center text-slate-500 tabular-nums">{sheet.columnCount}</td>
                        <td className="px-3 py-2 text-xs text-slate-500 truncate max-w-[30rem]">
                          {sheet.headers.slice(0, 8).join(', ')}
                          {sheet.headers.length > 8 ? ` … (+${sheet.headers.length - 8} more)` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {props.sheets.length > 1 && (
                <p className="mt-3 text-xs text-slate-500">
                  Each sheet is mapped from its own headers and saved as a separate dataset named
                  "<em>dataset name — sheet name</em>".
                </p>
              )}
            </CardBody>
          </Card>
        )}
      </div>
    );
  }

  if (step === 'mapping') {
    return (
      <div className="space-y-4">
        {props.importMode === 'all' && props.sheets.length > 1 && (
          <Card>
            <CardHeader
              title="Select worksheet to map"
              description="Map columns separately for each worksheet. Switch sheets below to customize each sheet's headers."
            />
            <CardBody>
              <div className="flex flex-wrap gap-2">
                {props.sheets.map((sheet) => {
                  const isSelected = sheet.name === props.sheetName;
                  return (
                    <button
                      key={sheet.name}
                      type="button"
                      onClick={() => props.onSheetChange(sheet.name)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        isSelected
                          ? 'border-primary-600 bg-primary-50 text-primary-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {sheet.name}
                    </button>
                  );
                })}
              </div>
            </CardBody>
          </Card>
        )}
        <Card>
          <CardHeader
            title="Map spreadsheet columns"
            description="Only columns mapped to a student field are shown below. Roll No, Student Name, and Class are required."
            actions={
              props.headerOptions.some((h) => !props.mapping[h.value]) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowUnmapped((v) => !v)}
                >
                  {showUnmapped
                    ? 'Hide unmapped'
                    : `Show unmapped (${props.headerOptions.filter((h) => !props.mapping[h.value]).length})`}
                </Button>
              ) : undefined
            }
          />
          <CardBody className="space-y-3">
            {props.headerOptions.length === 0 ? (
              <Alert tone="warning">No column headers were found in this worksheet.</Alert>
            ) : (
              (() => {
                const visibleHeaders = showUnmapped
                  ? props.headerOptions
                  : props.headerOptions.filter((h) => Boolean(props.mapping[h.value]));
                if (visibleHeaders.length === 0) {
                  return (
                    <Alert tone="info">
                      No columns are mapped yet. Click &ldquo;Show unmapped&rdquo; above to map columns from your file.
                    </Alert>
                  );
                }
                return visibleHeaders.map((header) => {
                  const currentTarget = props.mapping[header.value] ?? '';
                  const targetMeta = TARGET_FIELDS.find((t) => t.value === currentTarget);
                  return (
                    <div
                      key={header.value}
                      className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]"
                    >
                      <div className="text-sm">
                        <span className="font-medium text-slate-700">{header.label}</span>
                        {targetMeta?.required && (
                          <Badge tone="warning" className="ml-2">
                            Required
                          </Badge>
                        )}
                      </div>
                      <Select
                        aria-label={`Target field for ${header.label}`}
                        value={currentTarget}
                        placeholder="— Ignore column —"
                        options={TARGET_FIELDS.map((t) => ({
                          value: t.value,
                          label: t.required ? `${t.label} (Required)` : t.label,
                        }))}
                        onChange={(event) =>
                          props.onColumnTarget(header.value, event.target.value as TargetField | '')
                        }
                      />
                    </div>
                  );
                });
              })()
            )}
          </CardBody>
        </Card>

        {!props.requiredMapped && (
          <Alert tone="warning">All required fields (Roll No, Student Name, Class) must be mapped to continue.</Alert>
        )}

        <Card>
          <CardHeader title="Apply to all students (optional)" description="Set a custom Division/Subject for every imported student. This overrides mapped values when filled." />
          <CardBody className="grid gap-3 sm:grid-cols-2">
            <Input label="Division (apply to all)" value={props.customDivision} onChange={(e) => props.onCustomDivisionChange(e.target.value)} placeholder="e.g. A" />
            <Input label="Subject (apply to all)" value={props.customSubject} onChange={(e) => props.onCustomSubjectChange(e.target.value)} placeholder="e.g. Mathematics" />
            <p className="text-xs text-slate-500 sm:col-span-2">Leave blank to keep the value from the Excel file (if mapped).</p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Preview" description="First five rows as they will be imported." />
          <CardBody>
            {props.mappedTargets.length === 0 ? (
              <Alert tone="info">Map at least one column to preview the imported values.</Alert>
            ) : props.previewRows.length === 0 ? (
              <p className="text-sm text-slate-500">The selected worksheet has no data rows.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                      {props.mappedTargets.map((target) => (
                        <th key={target.value} scope="col" className="whitespace-nowrap px-3 py-2">
                          {target.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {props.previewRows.map((row, index) => (
                      <tr key={`preview-${index}`} className="border-t border-slate-100">
                        {props.mappedTargets.map((target) => (
                          <td key={target.value} className="whitespace-nowrap px-3 py-1.5 text-slate-700">
                            {displayValue(row[target.value])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  if (step === 'review') {
    // 'all sheets' mode: aggregate review across every worksheet.
    if (props.importMode === 'all') {
      const summary = props.allSheetsSummary;
      if (!summary) {
        return (
          <div className="flex items-center justify-center py-12">
            <Spinner />
          </div>
        );
      }
      return (
        <div className="space-y-4" aria-live="polite">
          <div className="grid gap-3 sm:grid-cols-4">
            <StatCard label="Worksheets" value={summary.sheetCount} />
            <StatCard label="Data rows" value={summary.totalRows} />
            <StatCard label="Ready to import" value={summary.validRows} tone="success" />
            <StatCard label="Sheets importable" value={summary.importableSheets} />
          </div>

          <Alert tone={summary.validRows > 0 ? 'success' : 'error'}>
            {summary.validRows > 0
              ? `Continue to create ${summary.importableSheets} dataset(s) — one per worksheet — with ${summary.validRows} student(s) in total.`
              : 'No worksheet has any importable rows. Fix the file and try again.'}
          </Alert>

          <Checkbox
            label="Skip duplicate roll numbers (keep the first occurrence)"
            checked={props.skipDuplicates}
            onChange={(event) => props.onSkipDuplicatesChange(event.target.checked)}
            hint="Applied within each sheet when importing."
          />
        </div>
      );
    }

    const result = props.validation;
    if (!result) {
      return (
        <div className="flex items-center justify-center py-12">
          <Spinner />
        </div>
      );
    }

    return (
      <div className="space-y-4" aria-live="polite">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Data rows" value={result.totalRows} />
          <StatCard label="Ready to import" value={result.validRows} tone="success" />
          <StatCard label="Skipped" value={result.invalidRows} tone={result.invalidRows > 0 ? 'warning' : 'default'} />
          <StatCard label="Duplicates" value={result.duplicates.length} tone={result.duplicates.length ? 'warning' : 'default'} />
        </div>

        <div className="flex items-center gap-2 text-sm text-slate-600">
          <span>Data quality</span>
          <Badge tone={props.quality >= 90 ? 'success' : props.quality >= 70 ? 'warning' : 'danger'}>
            {props.quality}%
          </Badge>
        </div>

        {result.validRows === 0 && (
          <Alert tone="error" title="Nothing to import">
            Every data row has a problem. Fix the file using the details below, then choose it again.
          </Alert>
        )}

        <Checkbox
          label="Skip duplicate roll numbers (keep the first occurrence)"
          checked={props.skipDuplicates}
          onChange={(event) => props.onSkipDuplicatesChange(event.target.checked)}
          hint="Uncheck to import duplicates as separate student records."
        />

        {result.errors.length > 0 && (
          <Card>
            <CardHeader title={`Errors (${result.errors.length})`} description="Rows that cannot be imported." />
            <CardBody className="p-0">
              <DataTable
                columns={ERROR_COLUMNS}
                rows={result.errors.slice(0, MAX_TABLE_ROWS)}
                rowKey={(row) => `${row.row}-${row.column}-${row.message}`}
                dense
                caption="Import errors"
              />
            </CardBody>
          </Card>
        )}

        {result.duplicates.length > 0 && (
          <Card>
            <CardHeader
              title={`Duplicates (${result.duplicates.length})`}
              description="Roll numbers that already exist or repeat within the file."
            />
            <CardBody className="p-0">
              <DataTable
                columns={DUPLICATE_COLUMNS}
                rows={result.duplicates.slice(0, MAX_TABLE_ROWS)}
                rowKey={(row) =>
                  `${row.registerNumber}-${row.existingId}-${Object.values(row.newRowData).join('|')}`
                }
                dense
                caption="Duplicate roll numbers"
              />
            </CardBody>
          </Card>
        )}

        {result.warnings.length > 0 && (
          <Card>
            <CardHeader title={`Notices (${result.warnings.length})`} description="Rows imported with a caveat." />
            <CardBody className="p-0">
              <DataTable
                columns={WARNING_COLUMNS}
                rows={result.warnings.slice(0, MAX_TABLE_ROWS)}
                rowKey={(row) => `${row.row}-${row.column}-${row.message}`}
                dense
                caption="Import warnings"
              />
            </CardBody>
          </Card>
        )}
      </div>
    );
  }

  // step === 'metadata'
  return (
    <div className="space-y-4">
      {props.hashMatchName && (
        <Alert tone="warning" title="This file was imported before">
          A dataset named "{props.hashMatchName}" was created from an identical file. You can still import it again.
        </Alert>
      )}

      <Card>
        <CardHeader title="Dataset details" description="These details label the imported batch." />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Input
              label="Dataset name"
              value={props.datasetName}
              onChange={(event) => props.onDatasetNameChange(event.target.value)}
              required
              placeholder="e.g. Semester 5 Internal — CSE"
            />
          </div>
          <Input
            label="Academic year"
            value={props.academicYear}
            onChange={(event) => props.onAcademicYearChange(event.target.value)}
            placeholder="2025-2026"
          />
          <Select
            label="Semester"
            value={props.semester}
            options={SEMESTER_OPTIONS}
            onChange={(event) => props.onSemesterChange(event.target.value)}
          />
        </CardBody>
      </Card>

      <Alert tone="info" title="Ready to import">
        {props.validation?.validRows ?? 0} student records will be saved as a new dataset.
      </Alert>
    </div>
  );
}

function FileSummary({
  file,
  sheets,
  dragging,
  onDraggingChange,
  onDropFiles,
  onInputFiles,
  onResetFile,
}: {
  file: File;
  sheets: WorksheetInfo[];
  dragging: boolean;
  onDraggingChange: (value: boolean) => void;
  onDropFiles: (file: File | null) => void;
  onInputFiles: (event: ChangeEvent<HTMLInputElement>) => void;
  onResetFile: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-3">
        <FileSpreadsheet className="h-6 w-6 shrink-0 text-emerald-600" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-slate-800">{file.name}</p>
          <p className="text-xs text-slate-500">
            {sheets.length} worksheet{sheets.length === 1 ? '' : 's'} detected
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onResetFile}>
          Replace file
        </Button>
      </div>

      <DropZone
        dragging={dragging}
        onDraggingChange={onDraggingChange}
        onDropFiles={onDropFiles}
        onInputFiles={onInputFiles}
        compact
      />
    </div>
  );
}

function DropZone({
  dragging,
  onDraggingChange,
  onDropFiles,
  onInputFiles,
  compact = false,
}: {
  dragging: boolean;
  onDraggingChange: (value: boolean) => void;
  onDropFiles: (file: File | null) => void;
  onInputFiles: (event: ChangeEvent<HTMLInputElement>) => void;
  compact?: boolean;
}) {
  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    onDraggingChange(false);
    onDropFiles(event.dataTransfer.files[0] ?? null);
  };

  return (
    <label
      htmlFor="import-file-input"
      onDragOver={(event) => {
        event.preventDefault();
        onDraggingChange(true);
      }}
      onDragLeave={() => onDraggingChange(false)}
      onDrop={handleDrop}
      className={cn(
        'flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed text-center transition-colors',
        compact ? 'px-4 py-4' : 'px-6 py-8',
        dragging ? 'border-primary-500 bg-primary-50' : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50'
      )}
    >
      <UploadCloud className={cn('text-slate-400', compact ? 'h-5 w-5' : 'h-8 w-8')} aria-hidden="true" />
      <span className="text-sm font-medium text-slate-700">
        Drag &amp; drop an Excel file here, or click to browse
      </span>
      <span className="text-xs text-slate-500">.xlsx only, up to 25 MB</span>
      <input
        id="import-file-input"
        type="file"
        accept=".xlsx"
        className="sr-only"
        onChange={onInputFiles}
      />
    </label>
  );
}

const SEMESTER_OPTIONS: { value: string; label: string }[] = Array.from({ length: 8 }, (_, index) => ({
  value: String(index + 1),
  label: `Semester ${index + 1}`,
}));

function displayValue(value: string | number | undefined): string {
  if (value === undefined || value === '') return '—';
  return String(value);
}

function defaultAcademicYear(): string {
  const now = new Date();
  const year = now.getFullYear();
  const start = now.getMonth() >= 5 ? year : year - 1;
  return `${start}-${start + 1}`;
}

function defaultDatasetName(fileName: string): string {
  const base = safeBaseName(fileName).replace(/\.[^.]+$/, '');
  return base || 'Imported students';
}
