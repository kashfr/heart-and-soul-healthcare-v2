export const epicTrainingEnabled = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'heart-soul-training-716694';

export function validChartId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export type EpicChartNote = {
  documentId: string;
  attachmentId: string;
  title: string;
  documentDate: string;
  format: 'text/plain' | 'text/html';
  body: string;
};

export type EpicChartNoteSummary = Pick<EpicChartNote, 'title' | 'documentDate'> & {
  id: string;
  filedAt: string;
  filedBy: string;
};

export type EpicImportReceipt = {
  id: string;
  filedAt: string;
  filedBy?: string;
  added: number;
  alreadyFiled: number;
  omitted: number;
};
