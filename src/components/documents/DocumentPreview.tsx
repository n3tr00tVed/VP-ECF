import { useRef } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import type { RowContext } from '@/services/documents/context';

export interface DocumentPreviewProps {
  /** Complete standalone printable HTML produced by the document engine. */
  html: string;
  /** Accessible title for the preview frame. */
  title: string;
  /**
   * Printable rows. When supplied the preview renders the row table instead of
   * an HTML frame — used for DOCX/XLSX/PDF templates, whose real output can
   * only be inspected after download.
   */
  rows?: RowContext[];
  /** Optional explanatory note shown above the preview. */
  note?: string;
}

const PREVIEW_ROW_LIMIT = 200;

const ROW_HEADERS = ['#', 'Roll No', 'Student Name', 'Class', 'Block', 'Room', 'Bench'];

/** Bordered, scrollable, print-friendly preview of a generated document. */
export function DocumentPreview({ html, title, rows, note }: DocumentPreviewProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  if (rows && rows.length > 0) {
    const visible = rows.slice(0, PREVIEW_ROW_LIMIT);
    return (
      <div className="space-y-3">
        {note && <Alert tone="info">{note}</Alert>}
        <div className="max-h-[520px] overflow-auto rounded-md border border-slate-200 bg-white">
          <table className="min-w-full border-collapse text-xs">
            <caption className="sr-only">{title}</caption>
            <thead className="sticky top-0 bg-slate-50">
              <tr className="border-b border-slate-200">
                {ROW_HEADERS.map((header) => (
                  <th
                    key={header}
                    scope="col"
                    className="whitespace-nowrap px-3 py-2 text-left font-semibold uppercase tracking-wide text-slate-500"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row, index) => (
                <tr key={`${row.roomId}-${row.bench}-${row.seat}-${row.registerNumber}`} className="border-b border-slate-100 last:border-0">
                  <td className="px-3 py-1.5 tabular-nums text-slate-500">{index + 1}</td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-slate-700">{row.registerNumber}</td>
                  <td className="px-3 py-1.5 text-slate-800">{row.studentName}</td>
                  <td className="px-3 py-1.5 text-slate-600">{row.className}</td>
                  <td className="px-3 py-1.5 text-slate-600">{row.block}</td>
                  <td className="px-3 py-1.5 text-slate-600">{row.room}</td>
                  <td className="px-3 py-1.5 tabular-nums text-slate-600">{row.bench}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">
          Showing {visible.length} of {rows.length} seat(s). The generated file contains every row.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {note && <Alert tone="info">{note}</Alert>}
      <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
        <iframe
          ref={frameRef}
          title={title}
          srcDoc={html}
          sandbox="allow-modals"
          className="print-page h-[560px] w-full"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={<Printer className="h-3.5 w-3.5" />}
          disabled={!html}
          onClick={() => frameRef.current?.contentWindow?.print()}
        >
          Print preview
        </Button>
        <p className="text-xs text-slate-500">
          The frame mirrors the printed page. Use Print preview to check page breaks before generating.
        </p>
      </div>
    </div>
  );
}
