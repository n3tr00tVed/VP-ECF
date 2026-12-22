import { useMemo, useState } from 'react';
import { Download, Eye, Printer, RefreshCw, Trash2 } from 'lucide-react';
import type { DocumentStatus, DocumentType, GeneratedDocument, TableColumn } from '@/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { Alert, EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Input, Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import { DocumentPreview } from '@/components/documents/DocumentPreview';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useUi';
import { deleteDocument, findDocuments } from '@/services/repositories/documents';
import { documentHtml, downloadDocument, downloadDocumentAs, openPrintView, regenerateDocument } from '@/services/documents/engine';
import type { DocumentFormat } from '@/types';
import { naturalCompare } from '@/services/documents/context';
import { DOCUMENT_FORMAT_LABELS, DOCUMENT_TYPE_LABELS } from '@/services/documents/fieldMap';
import { notify } from '@/stores/useUIStore';
import { useExamStore } from '@/stores/useExamStore';
import { toErrorMessage } from '@/utils/errors';
import { formatBytes, formatDate } from '@/utils/format';

const TYPE_OPTIONS = (Object.keys(DOCUMENT_TYPE_LABELS) as DocumentType[]).map((value) => ({
  value,
  label: DOCUMENT_TYPE_LABELS[value],
}));

const STATUS_OPTIONS: { value: DocumentStatus; label: string }[] = [
  { value: 'current', label: 'Current' },
  { value: 'outdated', label: 'Outdated' },
];

/**
 * Search a document by filename, block, room, class — or by roll number.
 * Roll numbers are not stored on the document record, so HTML documents are
 * matched against their printable content (they are small, local payloads) and
 * gate copies against the roll-number range they were generated for.
 */
function matchesQuery(document: GeneratedDocument, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;

  const haystack = `${document.fileName} ${document.block ?? ''} ${document.room ?? ''} ${document.className ?? ''}`;
  if (haystack.toLowerCase().includes(needle)) return true;

  if (
    document.minRollNo &&
    document.maxRollNo &&
    naturalCompare(needle, document.minRollNo) >= 0 &&
    naturalCompare(needle, document.maxRollNo) <= 0
  ) {
    return true;
  }

  if (document.format === 'html' && document.fileData.length < 1_500_000) {
    return documentHtml(document)?.toLowerCase().includes(needle) ?? false;
  }

  return false;
}

/** Document centre: every generated file with its version, source seating version and status. */
export function DocumentsPage() {
  const exams = useExamStore((state) => state.exams);
  const selectedExamId = useExamStore((state) => state.selectedExamId);

  const [examFilter, setExamFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<DocumentType | ''>('');
  const [blockFilter, setBlockFilter] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<DocumentStatus | ''>('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<GeneratedDocument | null>(null);
  const [downloadingAs, setDownloadingAs] = useState<DocumentFormat | null>(null);
  const [pendingDelete, setPendingDelete] = useState<GeneratedDocument | null>(null);
  const [deleting, setDeleting] = useState(false);

  const debouncedQuery = useDebouncedValue(query, 250);
  const examSessionId = examFilter || undefined;

  const baseState = useAsync(() => findDocuments({ examSessionId }), [examSessionId]);

  const documents = useMemo(() => {
    const source = baseState.data ?? [];
    return source.filter((document) => {
      if (typeFilter && document.type !== typeFilter) return false;
      if (blockFilter && document.block !== blockFilter) return false;
      if (roomFilter && document.room !== roomFilter) return false;
      if (statusFilter && document.status !== statusFilter) return false;
      return matchesQuery(document, debouncedQuery);
    });
  }, [baseState.data, typeFilter, blockFilter, roomFilter, statusFilter, debouncedQuery]);

  const outdated = useMemo(() => (baseState.data ?? []).filter((document) => document.status === 'outdated'), [baseState.data]);

  const blockOptions = useMemo(() => {
    const blocks = (baseState.data ?? [])
      .map((document) => document.block)
      .filter((value): value is string => Boolean(value));
    return [...new Set(blocks)].sort((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value }));
  }, [baseState.data]);

  const roomOptions = useMemo(() => {
    const rooms = (baseState.data ?? [])
      .filter((document) => !blockFilter || document.block === blockFilter)
      .map((document) => document.room)
      .filter((value): value is string => Boolean(value));
    return [...new Set(rooms)].sort((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value }));
  }, [baseState.data, blockFilter]);

  const examOptions = useMemo(
    () => exams.map((exam) => ({ value: exam.id, label: `${exam.name} · ${formatDate(exam.date)}` })),
    [exams]
  );

  const examNames = useMemo(() => new Map(exams.map((exam) => [exam.id, exam.name])), [exams]);

  const previewHtml = preview ? documentHtml(preview) ?? '' : '';

  function reload() {
    baseState.reload();
  }

  async function handleRegenerate(document: GeneratedDocument) {
    setBusy(true);
    try {
      const result = await regenerateDocument(document.id);
      notify.success('Document regenerated', `${result.document.fileName} (v${result.document.documentVersion})`);
      reload();
    } catch (caught) {
      notify.error('Regeneration failed', toErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerateAll() {
    if (outdated.length === 0) return;
    setBusy(true);
    let regenerated = 0;
    const failures: string[] = [];
    for (const document of outdated) {
      try {
        await regenerateDocument(document.id);
        regenerated += 1;
      } catch (caught) {
        failures.push(`${document.fileName}: ${toErrorMessage(caught)}`);
      }
    }
    setBusy(false);
    reload();
    if (regenerated > 0) {
      notify.success(`Regenerated ${regenerated} document(s)`, 'New versions were created from the latest seating arrangement.');
    }
    if (failures.length > 0) {
      notify.error(`Could not regenerate ${failures.length} document(s)`, failures[0]);
    }
  }

  async function handleDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteDocument(pendingDelete.id);
      notify.success('Document deleted', pendingDelete.fileName);
      setPendingDelete(null);
      reload();
    } catch (caught) {
      notify.error('Could not delete the document', toErrorMessage(caught));
    } finally {
      setDeleting(false);
    }
  }

  function handlePreview(document: GeneratedDocument) {
    setPreview(document);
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

  const columns: TableColumn<GeneratedDocument>[] = [
    {
      key: 'fileName',
      header: 'Document',
      render: (_value, row) => (
        <div>
          <p className="break-all font-medium text-slate-800">{row.fileName}</p>
          <p className="text-xs text-slate-500">
            {DOCUMENT_FORMAT_LABELS[row.format]} · {formatBytes(row.fileSize)} · {row.templateName}
          </p>
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (_value, row) => DOCUMENT_TYPE_LABELS[row.type] },
    {
      key: 'examSessionId',
      header: 'Examination',
      render: (_value, row) => examNames.get(row.examSessionId) ?? '—',
    },
    { key: 'block', header: 'Block', render: (_value, row) => row.block ?? 'All' },
    { key: 'room', header: 'Room', render: (_value, row) => row.room ?? 'All' },
    {
      key: 'documentVersion',
      header: 'Version',
      render: (_value, row) => <span className="font-medium text-slate-700">v{row.documentVersion}</span>,
    },
    {
      key: 'sourceSeatingVersion',
      header: 'Source seating',
      render: (_value, row) => `v${row.sourceSeatingVersion}`,
    },
    { key: 'generatedAt', header: 'Created', render: (_value, row) => formatDate(row.generatedAt) },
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
            aria-label={`Download ${row.fileName}`}
            title="Download"
            onClick={() => void downloadDocument(row)}
          >
            <Download className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Preview ${row.fileName}`}
            title="Preview"
            onClick={() => handlePreview(row)}
          >
            <Eye className="h-4 w-4" />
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

  const hasDocuments = (baseState.data ?? []).length > 0;

  return (
    <div>
      <PageHeader
        title="Documents"
        description="Every generated Seating Chart, Gate Copy, Door Copy and Attendance Sheet, with the seating arrangement version it was produced from."
        actions={
          <div className="flex gap-2">
            <Link to="/templates?type=gate_copy">
              <Button variant="outline" size="sm">Upload Gate Copy format</Button>
            </Link>
            <Link to="/templates?type=door_copy">
              <Button variant="outline" size="sm">Upload Door Copy format</Button>
            </Link>
            <Button variant="outline" size="sm" onClick={reload} disabled={baseState.loading}>
              Refresh
            </Button>
          </div>
        }
      />

      {outdated.length > 0 && (
        <div className="mb-5">
          <Alert
            tone="warning"
            title="These documents were generated using an older seating arrangement."
            action={
              <Button variant="outline" size="sm" loading={busy} onClick={() => void handleRegenerateAll()}>
                Regenerate all applicable
              </Button>
            }
          >
            {outdated.length} document(s) no longer match the latest seating version. Regenerating creates a new
            version and keeps the previous file as history.
          </Alert>
        </div>
      )}

      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Documents" value={documents.length} hint={`${baseState.data?.length ?? 0} in scope`} />
        <StatCard label="Current" value={(baseState.data ?? []).filter((d) => d.status === 'current').length} tone="success" />
        <StatCard label="Outdated" value={outdated.length} tone={outdated.length > 0 ? 'warning' : 'default'} />
        <StatCard
          label="Latest seating version"
          value={baseState.data && baseState.data.length > 0 ? `v${Math.max(...baseState.data.map((d) => d.sourceSeatingVersion))}` : '—'}
          hint="Highest version any document was built from"
        />
      </div>

      <Card className="mb-5">
        <CardHeader title="Filters" description="Narrow the list by type, examination, location, status or search text." />
        <CardBody>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Select
              label="Examination"
              placeholder="All examinations"
              value={examFilter}
              options={examOptions}
              onChange={(event) => {
                setExamFilter(event.target.value);
                setBlockFilter('');
                setRoomFilter('');
              }}
            />
            <Select
              label="Document type"
              placeholder="All types"
              value={typeFilter}
              options={TYPE_OPTIONS}
              onChange={(event) => setTypeFilter(event.target.value as DocumentType | '')}
            />
            <Select
              label="Status"
              placeholder="Any status"
              value={statusFilter}
              options={STATUS_OPTIONS}
              onChange={(event) => setStatusFilter(event.target.value as DocumentStatus | '')}
            />
            <Select
              label="Block"
              placeholder="All blocks"
              value={blockFilter}
              options={blockOptions}
              onChange={(event) => {
                setBlockFilter(event.target.value);
                setRoomFilter('');
              }}
            />
            <Select
              label="Room"
              placeholder="All rooms"
              value={roomFilter}
              options={roomOptions}
              onChange={(event) => setRoomFilter(event.target.value)}
            />
            <Input
              label="Search"
              placeholder="Document name, roll number, room or block"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="mt-3 flex justify-end">
            <div className="flex flex-wrap items-center gap-2">
              {selectedExamId && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setExamFilter(selectedExamId);
                    setBlockFilter('');
                    setRoomFilter('');
                  }}
                >
                  Use selected examination
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setExamFilter('');
                  setTypeFilter('');
                  setBlockFilter('');
                  setRoomFilter('');
                  setStatusFilter('');
                  setQuery('');
                }}
              >
                Clear filters
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="All documents" description={`${documents.length} document(s) shown.`} />
        <CardBody className="p-0">
          {baseState.loading ? (
            <LoadingBlock label="Loading documents…" />
          ) : baseState.error ? (
            <div className="p-4">
              <ErrorState message={baseState.error} onRetry={reload} />
            </div>
          ) : documents.length === 0 ? (
            hasDocuments ? (
              <div className="p-4">
                <EmptyState
                  title="No documents match these filters"
                  description="Adjust or clear the filters to see the documents that have already been generated."
                />
              </div>
            ) : (
              <div className="p-4">
                <EmptyState
                  title="No documents generated yet"
                  description="Generate a Gate Copy, Door Copy or Attendance Sheet and it will appear here with its version history."
                />
              </div>
            )
          ) : (
            <DataTable
              columns={columns}
              rows={documents}
              rowKey={(document) => document.id}
              caption="Generated documents"
              dense
            />
          )}
        </CardBody>
      </Card>

      <Modal
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={preview ? preview.fileName : 'Document preview'}
        description={preview ? `v${preview.documentVersion} · ${DOCUMENT_FORMAT_LABELS[preview.format]} · seating version v${preview.sourceSeatingVersion}` : undefined}
        size="xl"
        footer={
          preview && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['pdf', 'docx', 'xlsx', 'html'] as DocumentFormat[]).map((fmt) => {
                  const label = fmt === 'pdf' ? 'PDF' : fmt === 'docx' ? 'Word' : fmt === 'xlsx' ? 'Excel' : 'HTML';
                  const isActive = preview.format === fmt;
                  return (
                    <Button
                      key={fmt}
                      size="sm"
                      variant={isActive ? 'primary' : 'outline'}
                      loading={downloadingAs === fmt}
                      disabled={downloadingAs !== null && downloadingAs !== fmt}
                      onClick={() => void handleDownloadAs(preview, fmt)}
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
              {previewHtml && (
                <Button
                  variant="outline"
                  onClick={() => openPrintView(previewHtml)}
                  icon={<Printer className="h-4 w-4" />}
                >
                  Print
                </Button>
              )}
              <Button onClick={() => setPreview(null)}>Close</Button>
            </>
          )
        }
      >
        {preview &&
          (previewHtml ? (
            <DocumentPreview html={previewHtml} title={preview.fileName} />
          ) : (
            <Alert tone="info" title="Preview not available for this format">
              {DOCUMENT_FORMAT_LABELS[preview.format]} documents open in their own application. Download the file to
              review or print it.
            </Alert>
          ))}
      </Modal>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this document?"
        message={
          pendingDelete
            ? `"${pendingDelete.fileName}" (v${pendingDelete.documentVersion}) will be removed from the document centre.`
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
