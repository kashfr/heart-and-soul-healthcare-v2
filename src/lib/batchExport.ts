import { formatDateUSFile } from './dateFormat';
import { compareChronological, isoDate } from './batchExportShared';
import { getSubmission } from './submissions';
import { authedFetch } from './authedFetch';
import type { ProgressNoteFormData } from './submissions';
import { SUPERVISORY_NOTE_TYPE } from './supervisoryVisit';

export type ExportFormat = 'zip' | 'merged-pdf';

export interface BatchExportProgress {
  total: number;
  completed: number;
  currentId?: string;
  stage: 'fetching' | 'assembling' | 'done';
}

export interface BatchExportResult {
  blob: Blob;
  filename: string;
  dateRange: { start: string | null; end: string | null };
  pdfCount: number;
}

const CONCURRENCY = 3;

function sanitize(part: string): string {
  return part.replace(/[^a-zA-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
}

export function pdfFilenameFor(form: ProgressNoteFormData): string {
  const date = isoDate(form.q6_dateofService) || 'unknown-date';
  const client = sanitize(form.q3_clientName || 'client');
  const nurse = sanitize(form.q11_nurseName || 'nurse');
  // Discriminate document types so a same-day shift note and oversight
  // note for the same client/nurse can't collide inside one export.
  const kind =
    form.noteType === 'rn-oversight-visit'
      ? '_oversight'
      : form.noteType === SUPERVISORY_NOTE_TYPE
        ? '_supervisory'
        : '';
  return `${formatDateUSFile(date)}_${client}_${nurse}${kind}.pdf`;
}

async function fetchPdfForSubmission(id: string): Promise<{ form: ProgressNoteFormData; bytes: Uint8Array }> {
  const form = await getSubmission(id);
  if (!form) throw new Error(`Submission ${id} not found`);
  // Send the raw form data — the PDF renderer now reads every q##_* field
  // directly instead of a lossy transformed shape.
  const res = await authedFetch(`/api/progress-note/pdf?id=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(form),
  });
  if (!res.ok) {
    throw new Error(`PDF render failed for ${id}: ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  return { form, bytes: new Uint8Array(buf) };
}

async function fetchAllWithPool(
  ids: string[],
  onProgress?: (p: BatchExportProgress) => void
): Promise<Array<{ id: string; form: ProgressNoteFormData; bytes: Uint8Array }>> {
  const results: Array<{ id: string; form: ProgressNoteFormData; bytes: Uint8Array }> = [];
  let cursor = 0;
  let completed = 0;

  const worker = async () => {
    while (cursor < ids.length) {
      const i = cursor++;
      const id = ids[i];
      onProgress?.({ total: ids.length, completed, currentId: id, stage: 'fetching' });
      const { form, bytes } = await fetchPdfForSubmission(id);
      results.push({ id, form, bytes });
      completed++;
      onProgress?.({ total: ids.length, completed, currentId: id, stage: 'fetching' });
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));

  // Chronological, oldest first: the export's order is a property of the
  // export, not of how the notes were selected. (Before this, results kept the
  // caller's id order, and the caller passed a Set in checkbox-click order, so
  // "select all" on the default newest-first list produced newest-first PDFs.)
  results.sort(compareChronological);
  return results;
}


function dateRangeOf(forms: ProgressNoteFormData[]): { start: string | null; end: string | null } {
  const dates = forms.map((f) => isoDate(f.q6_dateofService)).filter((d): d is string => !!d).sort();
  return { start: dates[0] ?? null, end: dates[dates.length - 1] ?? null };
}

function archiveFilename(range: { start: string | null; end: string | null }, ext: 'zip' | 'pdf'): string {
  if (range.start && range.end && range.start !== range.end) {
    return `progress-notes-${formatDateUSFile(range.start)}_to_${formatDateUSFile(range.end)}.${ext}`;
  }
  if (range.start) {
    return `progress-notes-${formatDateUSFile(range.start)}.${ext}`;
  }
  // Local date, not toISOString(): an evening export must not carry
  // tomorrow's UTC date.
  const now = new Date();
  const today = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${now.getFullYear()}`;
  return `progress-notes-${today}.${ext}`;
}

export async function buildZip(
  ids: string[],
  onProgress?: (p: BatchExportProgress) => void
): Promise<BatchExportResult> {
  const [items, { default: JSZip }] = await Promise.all([fetchAllWithPool(ids, onProgress), import('jszip')]);
  onProgress?.({ total: ids.length, completed: ids.length, stage: 'assembling' });

  const zip = new JSZip();
  const usedNames = new Set<string>();
  for (const item of items) {
    let name = pdfFilenameFor(item.form);
    let n = 2;
    while (usedNames.has(name)) {
      name = name.replace(/\.pdf$/, `-${n}.pdf`);
      n++;
    }
    usedNames.add(name);
    zip.file(name, item.bytes);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const range = dateRangeOf(items.map((i) => i.form));
  onProgress?.({ total: ids.length, completed: ids.length, stage: 'done' });
  return {
    blob,
    filename: archiveFilename(range, 'zip'),
    dateRange: range,
    pdfCount: items.length,
  };
}

export async function buildMergedPdf(
  ids: string[],
  onProgress?: (p: BatchExportProgress) => void
): Promise<BatchExportResult> {
  const [items, { PDFDocument }] = await Promise.all([fetchAllWithPool(ids, onProgress), import('pdf-lib')]);
  onProgress?.({ total: ids.length, completed: ids.length, stage: 'assembling' });

  const merged = await PDFDocument.create();
  for (const item of items) {
    const src = await PDFDocument.load(item.bytes);
    const pages = await merged.copyPages(src, src.getPageIndices());
    for (const page of pages) merged.addPage(page);
  }

  const bytes = await merged.save();
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const range = dateRangeOf(items.map((i) => i.form));
  onProgress?.({ total: ids.length, completed: ids.length, stage: 'done' });
  return {
    blob,
    filename: archiveFilename(range, 'pdf'),
    dateRange: range,
    pdfCount: items.length,
  };
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
