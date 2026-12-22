import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Download, Pencil, Power, Star, Trash2, Upload } from 'lucide-react';
import type {
  DocumentTemplate,
  DocumentType,
  TableColumn,
  TemplateFieldKey,
  TemplateMapping,
} from '@/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Alert, EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Input, Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAsync } from '@/hooks/useAsync';
import { templateFileBlob, templateFileName } from '@/services/documents/engine';
import {
  fieldByKey,
  DOCUMENT_FORMAT_LABELS,
  DOCUMENT_TYPE_LABELS,
  templateFieldOptions,
} from '@/services/documents/fieldMap';
import {
  detectPdfFields,
  inspectTemplateFile,
  uploadTemplate,
  type PdfInspection,
} from '@/services/documents/templates';
import {
  deactivateTemplate,
  deleteTemplate,
  listTemplates,
  replaceTemplate,
  setDefaultTemplate,
  updateTemplate,
} from '@/services/repositories/templates';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { formatDate } from '@/utils/format';
import { downloadBlob } from '@/utils/download';

const TYPE_OPTIONS = (Object.keys(DOCUMENT_TYPE_LABELS) as DocumentType[]).map(value => ({
  value,
  label: DOCUMENT_TYPE_LABELS[value],
}));

const EMPTY_UPLOAD = {
  file: null as File | null,
  name: '',
  type: 'gate_copy' as DocumentType,
  error: null as string | null,
};

/**
 * Template manager.
 *
 * Built-in sample layouts ship with the app; a college uploads its own official
 * DOCX/XLSX/PDF template and sets it as the default for a document type. The
 * mapping editor connects the placeholders found in the file to the engine's
 * semantic fields.
 */
export function TemplatesPage() {
  const state = useAsync(() => listTemplates(), []);
  const templates = useMemo(() => state.data ?? [], [state.data]);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [upload, setUpload] = useState({ ...EMPTY_UPLOAD });
  const [uploading, setUploading] = useState(false);

  const [editor, setEditor] = useState<DocumentTemplate | null>(null);
  const [mappingDraft, setMappingDraft] = useState<Record<string, TemplateFieldKey | ''>>({});
  const [repeatingRow, setRepeatingRow] = useState('');
  const [saving, setSaving] = useState(false);
  const [pdfInfo, setPdfInfo] = useState<PdfInspection | null>(null);
  const [pdfChecking, setPdfChecking] = useState(false);

  const [replaceTarget, setReplaceTarget] = useState<DocumentTemplate | null>(null);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<DocumentTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fieldOptions = useMemo(() => templateFieldOptions(), []);

  const placeholders = useMemo(() => {
    if (!editor) return [];
    return [
      ...new Set([...editor.detectedPlaceholders, ...Object.keys(editor.mapping.fields)]),
    ].sort((a, b) => a.localeCompare(b));
  }, [editor]);

  const staticPdfTemplates = useMemo(
    () => templates.filter(template => template.sourceFormat === 'pdf' && !template.isProvisional),
    [templates]
  );

  // Inspect a PDF template so the manager can say whether it is fillable.
  useEffect(() => {
    let cancelled = false;
    if (!editor || editor.sourceFormat !== 'pdf') {
      setPdfInfo(null);
      return undefined;
    }
    const blob = templateFileBlob(editor);
    if (!blob) {
      setPdfInfo(null);
      return undefined;
    }
    setPdfChecking(true);
    blob
      .arrayBuffer()
      .then(buffer => detectPdfFields(buffer))
      .then(info => {
        if (!cancelled) setPdfInfo(info);
      })
      .catch(() => {
        if (!cancelled) setPdfInfo(null);
      })
      .finally(() => {
        if (!cancelled) setPdfChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [editor]);

  function openEditor(template: DocumentTemplate) {
    setEditor(template);
    setMappingDraft({ ...template.mapping.fields });
    setRepeatingRow(template.mapping.repeatingRow ? String(template.mapping.repeatingRow) : '');
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    if (!upload.file) {
      setUpload(current => ({
        ...current,
        error: 'Choose a template file to upload (.docx, .xlsx, .pdf, .html).',
      }));
      return;
    }
    setUploading(true);
    try {
      const template = await uploadTemplate({
        file: upload.file,
        type: upload.type,
        name: upload.name,
      });
      notify.success(
        'Template uploaded',
        `${template.name} · ${template.sourceFormat.toUpperCase()} · ${template.detectedPlaceholders.length} placeholder(s) detected`
      );
      if (template.sourceFormat === 'pdf' && template.detectedPlaceholders.length === 0) {
        notify.warning(
          'This PDF has no form fields',
          'Open its mapping editor and add coordinate placements before generating documents from it.'
        );
      }
      setUpload({ ...EMPTY_UPLOAD });
      setUploadOpen(false);
      state.reload();
    } catch (caught) {
      const message = toErrorMessage(caught);
      setUpload(current => ({ ...current, error: message }));
      notify.error('Upload failed', message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveMapping() {
    if (!editor) return;
    const fields: Record<string, TemplateFieldKey> = {};
    for (const [token, key] of Object.entries(mappingDraft)) {
      if (key) fields[token] = key;
    }
    const rowNumber = Number(repeatingRow);
    const mapping: TemplateMapping = {
      ...editor.mapping,
      fields,
      repeatingRow: Number.isFinite(rowNumber) && rowNumber > 0 ? rowNumber : undefined,
    };

    setSaving(true);
    try {
      await updateTemplate(editor.id, { mapping });
      notify.success(
        'Mapping saved',
        `${editor.name} will fill ${Object.keys(fields).length} placeholder(s).`
      );
      setEditor(null);
      state.reload();
    } catch (caught) {
      notify.error('Could not save the mapping', toErrorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  async function handleReplace(event: FormEvent) {
    event.preventDefault();
    if (!replaceTarget || !replaceFile) {
      setReplaceError('Choose a replacement file.');
      return;
    }
    setReplacing(true);
    setReplaceError(null);
    try {
      const inspection = await inspectTemplateFile(replaceFile);
      const result = await replaceTemplate(replaceTarget.id, {
        sourceFileName: inspection.sourceFileName,
        sourceFileData: inspection.sourceFileData,
        sourceFormat: inspection.sourceFormat,
        mapping: inspection.mapping,
        detectedPlaceholders: inspection.detectedPlaceholders,
        fields: inspection.fields,
      });
      if (result) {
        notify.success(
          'Template replaced',
          `${result.replacement.name} v${result.replacement.version} is now active.`
        );
      }
      setReplaceTarget(null);
      setReplaceFile(null);
      state.reload();
    } catch (caught) {
      const message = toErrorMessage(caught);
      setReplaceError(message);
      notify.error('Replace failed', message);
    } finally {
      setReplacing(false);
    }
  }

  async function handleSetDefault(template: DocumentTemplate) {
    try {
      await setDefaultTemplate(template.type, template.id);
      notify.success(
        'Default template set',
        `${template.name} is now the default ${DOCUMENT_TYPE_LABELS[template.type]}.`
      );
      state.reload();
    } catch (caught) {
      notify.error('Could not set the default', toErrorMessage(caught));
    }
  }

  async function handleToggleActive(template: DocumentTemplate) {
    try {
      if (template.isActive) {
        await deactivateTemplate(template.id);
        notify.info(
          'Template deactivated',
          `${template.name} will no longer be used for generation.`
        );
      } else {
        await updateTemplate(template.id, { isActive: true });
        notify.success('Template activated', template.name);
      }
      state.reload();
    } catch (caught) {
      notify.error('Could not change the template status', toErrorMessage(caught));
    }
  }

  function handleDownload(template: DocumentTemplate) {
    const blob = templateFileBlob(template);
    if (!blob) {
      notify.info('No uploaded file', 'Built-in sample layouts have no source file to download.');
      return;
    }
    downloadBlob(blob, templateFileName(template));
  }

  async function handleDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteTemplate(pendingDelete.id);
      notify.success('Template deleted', pendingDelete.name);
      setPendingDelete(null);
      state.reload();
    } catch (caught) {
      notify.error('Could not delete the template', toErrorMessage(caught));
    } finally {
      setDeleting(false);
    }
  }

  const columns: TableColumn<DocumentTemplate>[] = [
    {
      key: 'name',
      header: 'Template',
      render: (_value, row) => (
        <div className="space-y-1">
          <p className="font-medium text-slate-800">{row.name}</p>
          <div className="flex flex-wrap items-center gap-1">
            {row.isDefault && <Badge tone="primary">Default</Badge>}
            {row.isProvisional && <Badge tone="warning">Sample layout</Badge>}
            {!row.isProvisional && row.detectedPlaceholders.length > 0 && (
              <Badge tone="neutral">{row.detectedPlaceholders.length} placeholder(s)</Badge>
            )}
          </div>
          {row.sourceFileName && (
            <p className="break-all text-xs text-slate-500">{row.sourceFileName}</p>
          )}
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (_value, row) => DOCUMENT_TYPE_LABELS[row.type] },
    {
      key: 'sourceFormat',
      header: 'Format',
      render: (_value, row) => DOCUMENT_FORMAT_LABELS[row.sourceFormat],
    },
    { key: 'version', header: 'Version', render: (_value, row) => `v${row.version}` },
    {
      key: 'isActive',
      header: 'Status',
      render: (_value, row) => (
        <Badge tone={row.isActive ? 'success' : 'neutral'}>
          {row.isActive ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'updatedAt',
      header: 'Updated',
      render: (_value, row) => formatDate(row.updatedAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (_value, row) => (
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Set ${row.name} as default`}
            title="Set as default"
            disabled={row.isDefault}
            onClick={() => void handleSetDefault(row)}
          >
            <Star className={row.isDefault ? 'h-4 w-4 text-amber-500' : 'h-4 w-4'} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`${row.isActive ? 'Deactivate' : 'Activate'} ${row.name}`}
            title={row.isActive ? 'Deactivate' : 'Activate'}
            onClick={() => void handleToggleActive(row)}
          >
            <Power
              className={row.isActive ? 'h-4 w-4 text-emerald-600' : 'h-4 w-4 text-slate-400'}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Inspect ${row.name}`}
            title="Placeholders & mapping"
            onClick={() => openEditor(row)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Upload a new version of ${row.name}`}
            title="Replace with a new upload"
            onClick={() => {
              setReplaceTarget(row);
              setReplaceFile(null);
              setReplaceError(null);
            }}
          >
            <Upload className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Download the original file for ${row.name}`}
            title="Download original"
            disabled={!row.sourceFileData}
            onClick={() => handleDownload(row)}
          >
            <Download className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${row.name}`}
            title="Delete"
            onClick={() => setPendingDelete(row)}
          >
            <Trash2 className="h-4 w-4 text-red-600" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Templates"
        description="Upload the college's official document templates. An uploaded template replaces the built-in sample layout for its document type."
        actions={
          <Button
            icon={<Upload className="h-4 w-4" />}
            onClick={() => {
              setUpload({ ...EMPTY_UPLOAD });
              setUploadOpen(true);
            }}
          >
            Upload template
          </Button>
        }
      />

      <div className="mb-5 space-y-3">
        <Alert tone="info" title="How templates work">
          The app ships with clearly-labelled sample layouts. Upload a .docx, .xlsx or .pdf
          containing placeholders such as{' '}
          <code className="rounded bg-white/60 px-1">{'{{ROLL_NO}}'}</code>, map them to the fields
          below and set the template as the default for its document type — it then replaces the
          sample layout for every future generation.
        </Alert>
        {staticPdfTemplates.length > 0 && (
          <Alert tone="warning" title="PDF templates need coordinate placement">
            {staticPdfTemplates.length} uploaded PDF template(s) are in use. PDFs with form fields
            are filled automatically; a static (scanned or printed) PDF needs explicit x/y
            placements for each field before a document can be generated from it.
          </Alert>
        )}
      </div>

      <Card className="mb-5">
        <CardHeader
          title="Format files (as-is)"
          description="Original uploaded format files. Download/view the exact formats used for documents."
        />
        <CardBody>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { name: 'Gate Copy format (DOCX)', file: 'GATE COPY FINAL.docx' },
              { name: 'Door Copy format (XLSX)', file: '26 27 TE DOOR COPY.xlsx' },
              { name: 'Seating Chart format (Gate Copy DOCX)', file: 'GATE COPY FINAL.docx' },
              { name: 'Attendance Sheet format', file: 'Supervision Chart 2026 CT-1.xlsx' },
              { name: 'Timetable IF format', file: 'time table IF.docx' },
              { name: 'Timetable CO format', file: 'time table  CO.docx' },
              { name: 'Timetable TE format', file: 'time table  TE.docx' },
            ].map((f) => (
              <a
                key={f.name}
                href={`${import.meta.env.BASE_URL}document-formats/${encodeURIComponent(f.file)}`}
                download
                className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                <span>{f.name}</span>
                <span className="text-xs text-primary-700">Download</span>
              </a>
            ))}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="All templates"
          description={`${templates.length} template(s). Sample layouts are built in and cannot be replaced.`}
          actions={
            <Button variant="outline" size="sm" onClick={state.reload} disabled={state.loading}>
              Refresh
            </Button>
          }
        />
        <CardBody className="p-0">
          {state.loading ? (
            <LoadingBlock label="Loading templates…" />
          ) : state.error ? (
            <div className="p-4">
              <ErrorState message={state.error} onRetry={state.reload} />
            </div>
          ) : templates.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No templates yet"
                description="Upload the college's official template to replace the built-in sample layouts."
              />
            </div>
          ) : (
            <DataTable
              columns={columns}
              rows={templates}
              rowKey={template => template.id}
              caption="Templates"
            />
          )}
        </CardBody>
      </Card>

      {/* ---------------------------------------------------------------- */}
      {/* Upload                                                            */}
      {/* ---------------------------------------------------------------- */}
      <Modal
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false);
          setUpload({ ...EMPTY_UPLOAD });
        }}
        title="Upload a template"
        description="The file is validated and inspected for placeholders before it is added to the template library."
        dismissible={!uploading}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setUploadOpen(false);
                setUpload({ ...EMPTY_UPLOAD });
              }}
              disabled={uploading}
            >
              Cancel
            </Button>
            <Button type="submit" form="template-upload-form" loading={uploading}>
              Upload
            </Button>
          </>
        }
      >
        <form
          id="template-upload-form"
          className="space-y-4"
          onSubmit={event => void handleUpload(event)}
        >
          <Input
            label="Template file"
            type="file"
            accept=".docx,.xlsx,.pdf,.html,.htm"
            hint="Accepted: .docx, .xlsx, .pdf, .html · up to 20 MB. Macro-enabled files are rejected."
            onChange={event =>
              setUpload(current => ({ ...current, file: event.target.files?.[0] ?? null }))
            }
          />
          <Input
            label="Template name"
            value={upload.name}
            placeholder="e.g. Semester End Gate Copy"
            onChange={event => setUpload(current => ({ ...current, name: event.target.value }))}
          />
          <Select
            label="Document type"
            value={upload.type}
            options={TYPE_OPTIONS}
            onChange={event =>
              setUpload(current => ({ ...current, type: event.target.value as DocumentType }))
            }
          />
          {upload.error && (
            <Alert tone="error" title="Could not use this file">
              {upload.error}
            </Alert>
          )}
        </form>
      </Modal>

      {/* ---------------------------------------------------------------- */}
      {/* Placeholders + mapping                                            */}
      {/* ---------------------------------------------------------------- */}
      <Modal
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={editor ? `${editor.name} — placeholders & mapping` : 'Template'}
        description={
          editor
            ? `${DOCUMENT_TYPE_LABELS[editor.type]} · ${DOCUMENT_FORMAT_LABELS[editor.sourceFormat]} · v${editor.version}`
            : undefined
        }
        size="lg"
        dismissible={!saving}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditor(null)} disabled={saving}>
              Cancel
            </Button>
            <Button
              loading={saving}
              disabled={!editor || editor.isProvisional}
              onClick={() => void handleSaveMapping()}
            >
              Save mapping
            </Button>
          </>
        }
      >
        {editor && (
          <div className="space-y-4">
            {editor.isProvisional ? (
              <Alert tone="warning" title="Built-in sample layout">
                This is a sample layout generated by the app, not an uploaded college template.
                Upload the official document to replace it.
              </Alert>
            ) : placeholders.length === 0 ? (
              <Alert tone="warning" title="No placeholders detected">
                Nothing in this file matched{' '}
                <code className="rounded bg-white/60 px-1">{'{{FIELD}}'}</code>. For a static PDF
                this is expected — coordinate placements are required instead.
              </Alert>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-slate-500">
                  Map each placeholder found in the file to the value the engine should fill in.
                  Unmapped placeholders are left untouched in the generated file so nothing is lost
                  silently.
                </p>
                {placeholders.map(token => (
                  <div
                    key={token}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2"
                  >
                    <code className="rounded bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                      {`{{${token}}}`}
                    </code>
                    <div className="w-full sm:w-72">
                      <Select
                        aria-label={`Field for ${token}`}
                        placeholder="Not mapped"
                        value={mappingDraft[token] ?? ''}
                        options={fieldOptions}
                        onChange={event =>
                          setMappingDraft(current => ({
                            ...current,
                            [token]: event.target.value as TemplateFieldKey | '',
                          }))
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {editor.sourceFormat === 'xlsx' && !editor.isProvisional && (
              <Input
                label="Repeating row (1-based)"
                type="number"
                min={1}
                value={repeatingRow}
                hint="The worksheet row repeated once per student. Leave empty to only fill single-value placeholders."
                onChange={event => setRepeatingRow(event.target.value)}
              />
            )}

            {editor.sourceFormat === 'docx' && !editor.isProvisional && (
              <Alert tone="info" title="Repeating students in Word">
                Enclose the student row in a loop:{' '}
                <code className="rounded bg-white/60 px-1">{'{{#students}} … {{/students}}'}</code>.
                Inside the loop use tags such as{' '}
                <code className="rounded bg-white/60 px-1">{'{{ROLL_NO}}'}</code>.
              </Alert>
            )}

            {editor.sourceFormat === 'pdf' && !editor.isProvisional && (
              <div className="space-y-2">
                {pdfChecking ? (
                  <LoadingBlock label="Inspecting the PDF…" />
                ) : pdfInfo?.hasForm ? (
                  <Alert tone="success" title={`Fillable PDF · ${pdfInfo.pages} page(s)`}>
                    {pdfInfo.formFields.length} form field(s) will be filled by name:{' '}
                    {pdfInfo.formFields.slice(0, 8).join(', ')}
                    {pdfInfo.formFields.length > 8 ? '…' : ''}
                  </Alert>
                ) : (
                  <Alert tone="warning" title="Static PDF — coordinate placement required">
                    This PDF has no form fields. Values cannot be placed automatically; a scanned or
                    printed sheet needs explicit x/y placements before documents can be generated
                    from it.
                  </Alert>
                )}
              </div>
            )}

            <dl className="grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
              <div>
                <dt className="font-medium text-slate-600">Source file</dt>
                <dd className="break-all">{editor.sourceFileName ?? '—'}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-600">Mapped fields</dt>
                <dd>
                  {Object.values(mappingDraft).filter(Boolean).length} of {placeholders.length || 0}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-600">Fields provided to the template</dt>
                <dd>
                  {editor.fields
                    .map(field => fieldByKey(field.key)?.label ?? field.key)
                    .join(', ') || '—'}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </Modal>

      {/* ---------------------------------------------------------------- */}
      {/* Replace / upload new version                                      */}
      {/* ---------------------------------------------------------------- */}
      <Modal
        open={replaceTarget !== null}
        onClose={() => setReplaceTarget(null)}
        title={replaceTarget ? `Replace ${replaceTarget.name}` : 'Replace template'}
        description="The current version stays in the database as history; the new upload becomes the active version."
        dismissible={!replacing}
        footer={
          <>
            <Button variant="outline" onClick={() => setReplaceTarget(null)} disabled={replacing}>
              Cancel
            </Button>
            <Button type="submit" form="template-replace-form" loading={replacing}>
              Replace
            </Button>
          </>
        }
      >
        <form
          id="template-replace-form"
          className="space-y-4"
          onSubmit={event => void handleReplace(event)}
        >
          <Input
            label="New template file"
            type="file"
            accept=".docx,.xlsx,.pdf"
            hint="Accepted: .docx, .xlsx, .pdf · up to 20 MB."
            onChange={event => setReplaceFile(event.target.files?.[0] ?? null)}
          />
          {replaceError && (
            <Alert tone="error" title="Could not replace the template">
              {replaceError}
            </Alert>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this template?"
        message={
          pendingDelete
            ? `"${pendingDelete.name}" (v${pendingDelete.version}) will be removed. Documents already generated from it are kept.`
            : undefined
        }
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
