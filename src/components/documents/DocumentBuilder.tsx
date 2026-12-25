import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  Pencil,
  Printer,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { DocumentFormat, DocumentType, GeneratedDocument, TableColumn } from '@/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Alert, EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Checkbox, Input, Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import { DocumentPreview } from '@/components/documents/DocumentPreview';
import { useAsync } from '@/hooks/useAsync';
import { deleteDocument, listDocuments } from '@/services/repositories/documents';
import { getLatestArrangement } from '@/services/repositories/seating';
import { listActiveTemplates } from '@/services/repositories/templates';
import {
  downloadDocument,
  downloadDocumentAs,
  documentHtml,
  exportCsv,
  generateDocument,
  openPrintView,
  regenerateDocument,
  type ProvisionalFormat,
} from '@/services/documents/engine';
import { buildRows, collectScope, naturalCompare } from '@/services/documents/context';
import { listAllDatasetClassNames } from '@/services/documents/studentDatasetRows';
import { DOCUMENT_FORMAT_LABELS, DOCUMENT_TYPE_LABELS } from '@/services/documents/fieldMap';
import { renderProvisionalHtml } from '@/services/documents/provisionalHtml';
import { notify } from '@/stores/useUIStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { toErrorMessage } from '@/utils/errors';
import { formatBytes, formatDate } from '@/utils/format';

export interface DocumentBuilderConfig {
  /** Provisional output formats offered (uploads always use their own format). */
  formats?: ProvisionalFormat[];
  /** Guidance shown above the filters. */
  note?: string;
}

interface FilterConfig {
  block: boolean;
  room: boolean;
  className: boolean;
  rollRange: boolean;
}

const FILTER_CONFIG: Record<DocumentType, FilterConfig> = {
  seating_chart: { block: true, room: true, className: false, rollRange: false },
  gate_copy: { block: true, room: true, className: true, rollRange: false },
  door_copy: { block: true, room: true, className: true, rollRange: false },
  attendance_sheet: { block: true, room: true, className: true, rollRange: false },
  // Question papers are generated from the Q-Bank (questionPaper service);
  // the builder never runs for them, this entry just keeps the record exhaustive.
  question_paper: { block: false, room: false, className: true, rollRange: false },
  // Supervision charts are generated from the Supervision module, not the document
  // builder; this entry exists only to keep the record exhaustive.
  supervision_chart: { block: false, room: false, className: false, rollRange: false },
  student_dataset: { block: false, room: false, className: false, rollRange: false },
  source_file: { block: false, room: false, className: false, rollRange: false },
};

const FORMAT_LABELS: Record<ProvisionalFormat, string> = {
  html: 'HTML (print-ready)',
  pdf: 'PDF',
  docx: 'Word (.docx)',
  xlsx: 'Excel (.xlsx)',
};

const DEFAULT_FORMATS: ProvisionalFormat[] = ['html', 'pdf', 'docx', 'xlsx'];

/**
 * Shared builder used by the Gate Copy, Door Copy and Attendance Sheet screens.
 * Everything is derived from the saved seating arrangement of the selected
 * examination — the builder never invents students.
 */
export function DocumentBuilder({ type, config }: { type: DocumentType; config?: DocumentBuilderConfig }) {
  const exam = useExamStore((state) => state.selected());
  const examsLoading = useExamStore((state) => state.loading);
  const settings = useSettingsStore((state) => state.settings);
  const user = useAuthStore((state) => state.user);
  const generatedBy = user?.displayName ?? user?.email ?? 'Local user';
  const examId = exam?.id ?? null;

  const arrangementState = useAsync(
    () => (examId ? getLatestArrangement(examId) : Promise.resolve(undefined)),
    [examId]
  );
  const templateState = useAsync(() => listActiveTemplates(type), [type]);
  const datasetClassesState = useAsync(() => listAllDatasetClassNames(), []);
  const historyState = useAsync(
    () =>
      examId
        ? listDocuments(examId).then((documents) => documents.filter((document) => document.type === type))
        : Promise.resolve([] as GeneratedDocument[]),
    [examId, type]
  );

  const [block, setBlock] = useState('');
  const [roomsSelected, setRoomsSelected] = useState<string[]>([]);
  const [className, setClassName] = useState('');
  const [minRollNo, setMinRollNo] = useState('');
  const [maxRollNo, setMaxRollNo] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examTimeFrom, setExamTimeFrom] = useState('');
  const [examTimeTo, setExamTimeTo] = useState('');
  const fmtTime = (v: string) => {
    const m = v.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return v;
    let hh = Number(m[1]); const mm = m[2]; const ap = hh >= 12 ? 'PM' : 'AM'; hh = hh % 12 || 12;
    return `${hh}:${mm} ${ap}`;
  };
  const examTime = examTimeFrom && examTimeTo ? `${fmtTime(examTimeFrom)} TO ${fmtTime(examTimeTo)}` : (examTimeFrom ? fmtTime(examTimeFrom) : examTimeTo ? fmtTime(examTimeTo) : '');
  const [templateId, setTemplateId] = useState('');
  const [format, setFormat] = useState<ProvisionalFormat>('html');
  const [autoDownload, setAutoDownload] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastGenerated, setLastGenerated] = useState<GeneratedDocument | null>(null);
  const [pendingDelete, setPendingDelete] = useState<GeneratedDocument | null>(null);
  const [deleting, setDeleting] = useState(false);
  /**
   * When set, the builder is editing the settings saved with a previous
   * version (filters/template/output reloaded into the form). Generating
   * creates a NEW version; it never rewrites the loaded record.
   */
  const [editingFrom, setEditingFrom] = useState<GeneratedDocument | null>(null);
  /** History row currently shown in the preview dialog. */
  const [previewing, setPreviewing] = useState<GeneratedDocument | null>(null);
  const [downloadingAs, setDownloadingAs] = useState<DocumentFormat | null>(null);
  const builderRef = useRef<HTMLDivElement>(null);

  // Reset builder when exam/type changes to avoid generating from previous filled data.
  useEffect(() => {
    setBlock('');
    setRoomsSelected([]);
    setClassName('');
    setMinRollNo('');
    setMaxRollNo('');
    setTemplateId('');
    setFormat('html');
    setError(null);
    setLastGenerated(null);
    setPendingDelete(null);
    setEditingFrom(null);
    setPreviewing(null);
  }, [examId, type]);

  const filters = FILTER_CONFIG[type];
  const arrangement = arrangementState.data;
  const templates = useMemo(() => templateState.data ?? [], [templateState.data]);

  const selectedTemplate = useMemo(() => {
    if (templateId) return templates.find((template) => template.id === templateId);
    return (
      templates.find((template) => template.isDefault && template.isActive) ??
      templates.find((template) => template.isActive) ??
      templates[0]
    );
  }, [templateId, templates]);

  const isProvisional = !selectedTemplate || selectedTemplate.isProvisional;
  const templateFormat = selectedTemplate && !selectedTemplate.isProvisional ? selectedTemplate.sourceFormat : undefined;
  const showRowTable = templateFormat !== undefined && templateFormat !== 'html';
  const allowedFormats = config?.formats && config.formats.length > 0 ? config.formats : DEFAULT_FORMATS;

  const scope = useMemo(() => (arrangement ? collectScope(arrangement) : undefined), [arrangement]);

  const blockOptions = useMemo(
    () => (scope?.blocks ?? []).map((value) => ({ value, label: value })),
    [scope]
  );

  const roomOptions = useMemo(
    () =>
      (scope?.rooms ?? [])
        .filter((scopeRoom) => !block || scopeRoom.block === block)
        .map((scopeRoom) => ({ value: scopeRoom.id, label: `${scopeRoom.block} · ${scopeRoom.name}` })),
    [scope, block]
  );

  const classOptions = useMemo(() =>
    [...new Set([...(scope?.classes ?? []), ...(datasetClassesState.data ?? [])])]
      .sort()
      .map((value) => ({ value, label: value })),
    [scope, datasetClassesState.data]
  );

  const templateOptions = useMemo(
    () => [
      { value: '', label: 'Default template for this type' },
      ...templates.map((template) => ({
        value: template.id,
        label: `${template.name}${template.isProvisional ? ' (sample)' : ''} · ${template.sourceFormat.toUpperCase()}`,
      })),
    ],
    [templates]
  );

  const previewRows = useMemo(() => {
    if (!arrangement) return [];
    return buildRows(arrangement, {
      block: block || undefined,
      room: roomsSelected[0] || undefined,
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
      className: className || undefined,
      minRollNo: minRollNo || undefined,
      maxRollNo: maxRollNo || undefined,
    });
  }, [arrangement, block, roomsSelected, className, minRollNo, maxRollNo]);

  const rangeError = useMemo(() => {
    const min = minRollNo.trim();
    const max = maxRollNo.trim();
    if (min && max && naturalCompare(min, max) > 0) {
      return 'The minimum roll number must not be greater than the maximum.';
    }
    return null;
  }, [minRollNo, maxRollNo]);

  const previewHtml = useMemo(() => {
    if (!exam || previewRows.length === 0 || showRowTable) return '';
    return renderProvisionalHtml(type, {
      exam,
      settings,
      rows: previewRows,
      block: block || undefined,
      room: roomsSelected[0] || undefined,
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
      templateLabel: selectedTemplate?.name,
    });
  }, [exam, settings, previewRows, showRowTable, block, roomsSelected, selectedTemplate, type]);

  /** Printable HTML of the history row being previewed ('' for PDF/DOCX/XLSX). */
  const historyPreviewHtml = previewing ? documentHtml(previewing) ?? '' : '';

  const needsUploadedFormat = (type === 'gate_copy' || type === 'seating_chart') && isProvisional;
  const canGenerate = Boolean(exam && arrangementState.data) && !rangeError && !busy && !needsUploadedFormat;

  async function handleGenerate() {
    if (!exam || !arrangementState.data || rangeError) return;
    setBusy(true);
    setError(null);
    try {
      // Always use the latest saved arrangement to avoid stale/previous data.
      const latestArrangement = await getLatestArrangement(exam.id);
      if (!latestArrangement) {
        throw new Error('No saved seating arrangement was found for this examination.');
      }
      arrangementState.setData(latestArrangement);
      const freshRows = buildRows(latestArrangement, {
        block: block || undefined,
        room: roomsSelected[0] || undefined,
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
        className: className || undefined,
        minRollNo: minRollNo.trim() || undefined,
        maxRollNo: maxRollNo.trim() || undefined,
      });
      if (freshRows.length === 0) {
        throw new Error('No rows match the current filters for the latest seating arrangement.');
      }

      const examForDoc = (type === 'gate_copy' || type === 'seating_chart')
        ? { ...exam, date: examDate || exam.date, session: (examTime || exam.session) as any }
        : exam;
      const result = await generateDocument({
        exam: examForDoc as any,
        settings,
        arrangement: latestArrangement,
        type,
        template: isProvisional ? undefined : selectedTemplate,
        filters: {
          block: block || undefined,
          room: roomsSelected[0] || undefined,
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
          className: className || undefined,
          minRollNo: minRollNo.trim() || undefined,
          maxRollNo: maxRollNo.trim() || undefined,
        },
        generatedBy,
        format: isProvisional ? format : undefined,
      });
      setLastGenerated(result.document);
      setEditingFrom(null);
      historyState.reload();
      if (autoDownload) await downloadDocument(result.document);
      notify.success('Document generated', `${result.document.fileName} (v${result.document.documentVersion})`);
    } catch (caught) {
      const message = toErrorMessage(caught);
      setError(message);
      notify.error('Could not generate the document', message);
    } finally {
      setBusy(false);
    }
  }

  function handlePrint() {
    try {
      if (lastGenerated) {
        const html = documentHtml(lastGenerated);
        if (html) {
          openPrintView(html);
          return;
        }
        notify.info('Print from its own application', `Open ${lastGenerated.fileName} and print it from there.`);
        return;
      }
      if (previewHtml) {
        openPrintView(previewHtml);
        return;
      }
      notify.info('Nothing to print yet', 'Generate a document first.');
    } catch (caught) {
      notify.error('Could not open the print view', toErrorMessage(caught));
    }
  }

  function handleExportCsv() {
    if (previewRows.length === 0) return;
    exportCsv(previewRows, `${exam?.name ?? 'seating'} ${DOCUMENT_TYPE_LABELS[type]}`);
  }

  async function handleDownloadAs(document: GeneratedDocument, format: DocumentFormat) {
    setDownloadingAs(format);
    try {
      await downloadDocumentAs(document, format);
    } catch (caught) {
      notify.error('Could not download the document', toErrorMessage(caught));
    } finally {
      setDownloadingAs(null);
    }
  }

  async function handleRegenerate(document: GeneratedDocument) {
    setBusy(true);
    try {
      const result = await regenerateDocument(document.id);
      setLastGenerated(result.document);
      historyState.reload();
      notify.success('Document regenerated', `${result.document.fileName} (v${result.document.documentVersion})`);
    } catch (caught) {
      notify.error('Regeneration failed', toErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteDocument(pendingDelete.id);
      notify.success('Document deleted', pendingDelete.fileName);
      setPendingDelete(null);
      historyState.reload();
    } catch (caught) {
      notify.error('Could not delete the document', toErrorMessage(caught));
    } finally {
      setDeleting(false);
    }
  }

  function focusBuilder(): void {
    builderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** "Edit" a stored version: reload its settings into the builder above. */
  function handleEditFrom(document: GeneratedDocument): void {
    setBlock(document.block ?? '');
    setRoomsSelected(document.room ? [document.room] : []);
    setClassName(document.className ?? '');
    setMinRollNo(document.minRollNo ?? '');
    setMaxRollNo(document.maxRollNo ?? '');
    // Provisional documents carry a `provisional-<type>` pseudo id, so they
    // fall back to the default template selection instead of a dead id.
    setTemplateId(document.templateId.startsWith('provisional-') ? '' : document.templateId);
    const storedFormat = allowedFormats.includes(document.format as ProvisionalFormat)
      ? (document.format as ProvisionalFormat)
      : null;
    if (storedFormat) setFormat(storedFormat);
    setEditingFrom(document);
    focusBuilder();
    notify.info(
      `Editing settings from v${document.documentVersion}`,
      'Adjust the values below, then create the document to save a new version.'
    );
  }

  /** "New document": clear the builder for a fresh generation. */
  function startNewDocument(): void {
    setBlock('');
    setRoomsSelected([]);
    setClassName('');
    setMinRollNo('');
    setMaxRollNo('');
    setTemplateId('');
    setEditingFrom(null);
    focusBuilder();
    notify.info('New document', 'Filters and template cleared — configure and create.');
  }

  const historyColumns: TableColumn<GeneratedDocument>[] = [
    {
      key: 'documentVersion',
      header: 'Version',
      width: 90,
      render: (_value, row) => <span className="font-medium text-slate-700">v{row.documentVersion}</span>,
    },
    { key: 'fileName', header: 'Filename',
      render: (_value, row) => <span className="break-all text-slate-700">{row.fileName}</span> },
    {
      key: 'format',
      header: 'Format',
      render: (_value, row) => DOCUMENT_FORMAT_LABELS[row.format],
    },
    {
      key: 'sourceSeatingVersion',
      header: 'Seating ver.',
      render: (_value, row) => `v${row.sourceSeatingVersion}`,
    },
    {
      key: 'fileSize',
      header: 'Size',
      render: (_value, row) => formatBytes(row.fileSize),
    },
    {
      key: 'generatedAt',
      header: 'Created',
      render: (_value, row) => formatDate(row.generatedAt),
    },
    {
      key: 'status',
      header: 'Status',
      render: (_value, row) => (
        <Badge tone={row.status === 'current' ? 'success' : 'warning'}>{row.status}</Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (_value, row) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Preview ${row.fileName}`}
            title="Preview"
            onClick={() => setPreviewing(row)}
          >
            <Eye className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Edit settings of ${row.fileName}`}
            title="Edit settings — load into the builder"
            onClick={() => handleEditFrom(row)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Download ${row.fileName}`}
            title="Download"
            onClick={() => void downloadDocument(row)}
          >
            <Download className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Regenerate ${row.fileName}`}
            title="Regenerate (new version)"
            disabled={busy}
            onClick={() => void handleRegenerate(row)}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${row.fileName}`}
            title="Delete"
            onClick={() => setPendingDelete(row)}
          >
            <Trash2 className="h-4 w-4 text-red-600" />
          </Button>
        </div>
      ),
    },
  ];

  if (examsLoading && !exam) {
    return <LoadingBlock label="Loading examination…" />;
  }

  if (!exam) {
    return (
      <EmptyState
        title="No examination selected"
        description="Choose an examination in the top bar to generate documents from its seating arrangement."
      />
    );
  }

  if (arrangementState.loading) {
    return <LoadingBlock label="Loading the seating arrangement…" />;
  }

  if (arrangementState.error) {
    return <ErrorState message={arrangementState.error} onRetry={arrangementState.reload} />;
  }

  if (!arrangement) {
    return (
      <EmptyState
        title="No seating arrangement yet"
        description="Generate a seating arrangement first — every document is produced from the saved arrangement."
        action={
          <Link to="/gate-copy">
            <Button variant="outline">Go to seating arrangements</Button>
          </Link>
        }
      />
    );
  }

  return (
    <div ref={builderRef} className="space-y-5 scroll-mt-4">
      {config?.note && <Alert tone="info">{config.note}</Alert>}

      {editingFrom && (
        <Alert
          tone="info"
          title={`Editing settings from ${editingFrom.fileName} (v${editingFrom.documentVersion})`}
          action={
            <Button variant="ghost" size="sm" aria-label="Discard loaded settings" onClick={() => setEditingFrom(null)}>
              Discard
            </Button>
          }
        >
          Filters, template and output were loaded below. Creating the document saves a NEW version — the previous
          file stays in the history.
        </Alert>
      )}

      <Card>
        <CardHeader
          title={`${DOCUMENT_TYPE_LABELS[type]} builder`}
          description={`${exam.name} · seating version v${arrangement.version}`}
          actions={
            <Badge tone={isProvisional ? 'warning' : 'success'}>
              {isProvisional ? 'Sample layout' : selectedTemplate?.name ?? 'Template'}
            </Badge>
          }
        />
        <CardBody className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filters.block && (
              <Select
                label="Block"
                placeholder="All blocks"
                value={block}
                options={blockOptions}
                onChange={(event) => {
                  setBlock(event.target.value);
                  setRoomsSelected([]);
                }}
              />
            )}
            {filters.room && (
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">Rooms</label>
                <div className="max-h-40 overflow-auto rounded-md border border-slate-300 bg-white p-2 space-y-1">
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={roomsSelected.length === 0} onChange={() => setRoomsSelected([])} />
                    <span>All rooms</span>
                  </label>
                  {roomOptions.map((opt) => {
                    const checked = roomsSelected.includes(String(opt.value));
                    return (
                      <label key={String(opt.value)} className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={checked} onChange={(e) => {
                          setRoomsSelected((cur) => {
                            const set = new Set(cur);
                            if (e.target.checked) set.add(String(opt.value)); else set.delete(String(opt.value));
                            return Array.from(set);
                          });
                        }} />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            {filters.className && (
              <Select
                label={type === 'gate_copy' || type === 'seating_chart' ? 'Department' : 'Class'}
                placeholder={type === 'gate_copy' || type === 'seating_chart' ? 'All departments' : 'All classes'}
                value={className}
                options={type === 'gate_copy' || type === 'seating_chart'
                  ? [
                      { value: 'IF', label: 'IF' },
                      { value: 'CO', label: 'CO' },
                      { value: 'TE', label: 'TE' },
                    ]
                  : classOptions}
                onChange={(event) => setClassName(event.target.value)}
              />
            )}
            {filters.rollRange && (
              <>
                <Input
                  label="Minimum roll no"
                  value={minRollNo}
                  placeholder="e.g. 100"
                  onChange={(event) => setMinRollNo(event.target.value)}
                />
                <Input
                  label="Maximum roll no"
                  value={maxRollNo}
                  placeholder="e.g. 199"
                  onChange={(event) => setMaxRollNo(event.target.value)}
                />
              </>
            )}
            {(type === 'gate_copy' || type === 'seating_chart') && (
              <>
                <Input label="Date" type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
                <Input label="From" type="time" value={examTimeFrom} onChange={(e) => setExamTimeFrom(e.target.value)} />
                <Input label="To" type="time" value={examTimeTo} onChange={(e) => setExamTimeTo(e.target.value)} />
              </>
            )}
            <Select
              label="Template"
              value={templateId}
              options={templateOptions}
              hint={
                needsUploadedFormat
                  ? 'No format is provided. Upload the format to generate.'
                  : isProvisional
                    ? 'Sample layout — replace with the official college template on the Templates page.'
                    : `${selectedTemplate?.sourceFormat.toUpperCase()} template · v${selectedTemplate?.version ?? 1}`
              }
              onChange={(event) => setTemplateId(event.target.value)}
            />
            {isProvisional && allowedFormats.length > 1 && (
              <Select
                label="Output"
                value={format}
                options={allowedFormats.map((value) => ({ value, label: FORMAT_LABELS[value] }))}
                onChange={(event) => setFormat(event.target.value as ProvisionalFormat)}
              />
            )}
          </div>

          <Checkbox
            label="Download the file as soon as it is generated"
            checked={autoDownload}
            onChange={(event) => setAutoDownload(event.target.checked)}
          />

          {rangeError && (
            <Alert tone="error" title="Check the roll number range">
              {rangeError}
            </Alert>
          )}
          {error && (
            <Alert tone="error" title="Generation failed">
              {error}
            </Alert>
          )}
          {previewRows.length === 0 && !rangeError && (
            <Alert tone="warning" title="No students match these filters">
              Widen the filters — a document is never generated from an empty selection.
            </Alert>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Preview"
          description={`${previewRows.length} student(s) will appear on the document.`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<FileSpreadsheet className="h-3.5 w-3.5" />}
                disabled={previewRows.length === 0}
                onClick={handleExportCsv}
              >
                Export CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Printer className="h-3.5 w-3.5" />}
                disabled={!previewHtml && !lastGenerated}
                onClick={handlePrint}
              >
                Print
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<FilePlus2 className="h-3.5 w-3.5" />}
                onClick={startNewDocument}
              >
                New document
              </Button>
              <Button
                size="sm"
                icon={<Wand2 className="h-3.5 w-3.5" />}
                loading={busy}
                disabled={!canGenerate}
                onClick={() => void handleGenerate()}
              >
                {editingFrom ? 'Create new version' : 'Create document'}
              </Button>
            </div>
          }
        />
        <CardBody>
          {previewRows.length === 0 ? (
            <EmptyState title="Nothing to preview" description="Adjust the filters to select at least one student." />
          ) : (
            <DocumentPreview
              html={previewHtml}
              title={`${DOCUMENT_TYPE_LABELS[type]} preview`}
              rows={showRowTable ? previewRows : undefined}
              note={
                showRowTable
                  ? `This template is a ${templateFormat?.toUpperCase()} file, so the exact output can only be inspected after generating. Review the rows above, then generate to download the filled file.`
                  : 'Sample layout — replace with the official college template from the Templates page.'
              }
            />
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Version history"
          description={`Every version generated for ${exam.name}. Edit reloads a version's settings into the builder; regenerating always saves a new version.`}
          actions={
            <Button variant="outline" size="sm" onClick={historyState.reload} disabled={historyState.loading}>
              Refresh
            </Button>
          }
        />
        <CardBody className="p-0">
          <DataTable
            columns={historyColumns}
            rows={historyState.data ?? []}
            rowKey={(document) => document.id}
            loading={historyState.loading}
            emptyTitle="No documents yet"
            emptyDescription="Documents you generate appear here with their version and the seating version they used."
            dense
          />
        </CardBody>
      </Card>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this document?"
        message={
          pendingDelete
            ? `"${pendingDelete.fileName}" (v${pendingDelete.documentVersion}) will be removed. Previously generated files already downloaded are not affected.`
            : undefined
        }
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setPendingDelete(null)}
      />

      <Modal
        open={previewing !== null}
        onClose={() => setPreviewing(null)}
        title={previewing ? previewing.fileName : 'Document preview'}
        description={
          previewing
            ? `v${previewing.documentVersion} · ${DOCUMENT_FORMAT_LABELS[previewing.format]} · seating version v${previewing.sourceSeatingVersion}`
            : undefined
        }
        size="xl"
        footer={
          previewing && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['pdf', 'docx', 'xlsx', 'html'] as DocumentFormat[]).map((fmt) => {
                  const label = fmt === 'pdf' ? 'PDF' : fmt === 'docx' ? 'Word' : fmt === 'xlsx' ? 'Excel' : 'HTML';
                  const isActive = previewing.format === fmt;
                  return (
                    <Button
                      key={fmt}
                      size="sm"
                      variant={isActive ? 'primary' : 'outline'}
                      loading={downloadingAs === fmt}
                      disabled={downloadingAs !== null && downloadingAs !== fmt}
                      onClick={() => void handleDownloadAs(previewing, fmt)}
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
              {historyPreviewHtml && (
                <Button variant="outline" icon={<Printer className="h-4 w-4" />} onClick={() => openPrintView(historyPreviewHtml)}>
                  Print
                </Button>
              )}
              <Button onClick={() => setPreviewing(null)}>Close</Button>
            </>
          )
        }
      >
        {previewing &&
          (historyPreviewHtml ? (
            <DocumentPreview html={historyPreviewHtml} title={previewing.fileName} />
          ) : (
            <Alert tone="info" title="Preview not available for this format">
              {DOCUMENT_FORMAT_LABELS[previewing.format]} documents open in their own application. Download the file to
              review or print it.
            </Alert>
          ))}
      </Modal>
    </div>
  );
}
