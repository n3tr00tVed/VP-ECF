/**
 * Supervision chart document generation.
 *
 * The supervision chart is built from the supervision dataset + saved
 * allocation versions (not from the seating arrangement), so it has its own
 * save path into the Documents store.
 */

import type { ExamSession, GeneratedDocument, SupervisionAllocation, SupervisionDataset } from '@/types';
import { nextDocumentVersion, saveDocument } from '@/services/repositories/documents';
import { buildSupervisionChartDocx, buildSupervisionChartPdf, buildSupervisionChartWorkbook } from './supervisionChart';
import { arrayBufferToBase64, blobToArrayBuffer, sanitizeFileName } from '@/utils/download';
import { buildStoragePath, isFileStorageConfigured, uploadFileToStorage } from '@/services/fileStorage';
import { logAudit } from '@/services/audit';

export type SupervisionDocumentFormat = 'xlsx' | 'pdf' | 'docx';

export interface GenerateSupervisionDocumentInput {
  exam: ExamSession;
  dataset: SupervisionDataset;
  allocations: SupervisionAllocation[];
  generatedBy: string;
  format?: SupervisionDocumentFormat;
  arrangementId?: string;
  sourceSeatingVersion?: number;
}

export async function generateSupervisionChartDocument(
  input: GenerateSupervisionDocumentInput
): Promise<GeneratedDocument> {
  const { exam, dataset, allocations, generatedBy } = input;
  const format = input.format ?? 'xlsx';

  const blob =
    format === 'pdf'
      ? await buildSupervisionChartPdf(dataset, allocations)
      : format === 'docx'
        ? await buildSupervisionChartDocx(dataset, allocations)
        : await buildSupervisionChartWorkbook(dataset, allocations);

  const documentVersion = await nextDocumentVersion(exam.id, 'supervision_chart', {});
  const fileName = sanitizeFileName(
    `${exam.name} Supervision Chart v${documentVersion}.${format}`
  );
  const fileData = arrayBufferToBase64(await blobToArrayBuffer(blob));

  let storagePath: string | undefined;
  if (isFileStorageConfigured()) {
    try {
      storagePath = await uploadFileToStorage(
        buildStoragePath(`documents/${exam.id}/supervision_chart`, fileName),
        blob
      );
    } catch (caught) {
      // Storage upload failed; keep the inline base64 payload as source of truth.
      console.warn('[supervision-document] Storage upload failed:', caught);
    }
  }

  const document = await saveDocument({
    templateId: 'provisional-supervision_chart',
    templateName: 'Supervision Chart layout',
    templateVersion: 1,
    examSessionId: exam.id,
    arrangementId: input.arrangementId ?? '',
    sourceSeatingVersion: input.sourceSeatingVersion ?? 1,
    type: 'supervision_chart',
    format,
    fileName,
    fileSize: blob.size,
    fileData,
    storagePath,
    documentVersion,
    status: 'current',
    generatedBy,
  });

  await logAudit({
    userId: generatedBy,
    action: 'generate',
    entityType: 'document',
    entityId: document.id,
    metadata: {
      type: 'supervision_chart',
      format,
      documentVersion,
      datasetId: dataset.id,
      allocations: allocations.length,
    },
  });

  return document;
}
