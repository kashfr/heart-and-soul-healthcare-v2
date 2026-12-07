import { PDFDocument } from 'pdf-lib';

/**
 * Page-level edits to a stored PDF: swap a run of pages for the pages of an
 * uploaded file, or add the uploaded pages at a chosen spot. Every other
 * page of the document is left exactly as it was (the edit happens inside
 * the original PDF, it is not rebuilt), so a signed packet keeps its other
 * pages byte-for-byte equivalent on screen and in print.
 *
 * Pure (no Firebase): the route and the privileged helper own storage and
 * the audit trail. See docs/features/document-page-edit.md.
 */

export type PageEdit =
  /** Remove pages from..to (1-based, inclusive) and put the uploaded pages there. */
  | { mode: 'replace'; from: number; to: number }
  /** Keep everything and add the uploaded pages after page `after` (0 = at the beginning). */
  | { mode: 'insert'; after: number };

export type PageSourceType = 'application/pdf' | 'image/jpeg' | 'image/png';

export const PAGE_SOURCE_TYPES: Record<PageSourceType, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
};

/** A document with more pages than this is refused (keeps the request bounded). */
export const MAX_PAGES_AFTER_EDIT = 500;

export class PageEditError extends Error {}

export interface PageEditResult {
  bytes: Uint8Array;
  pagesBefore: number;
  pagesAfter: number;
  /** How many pages came out of the uploaded file. */
  pagesAdded: number;
  /** How many original pages were removed (0 for an insert). */
  pagesRemoved: number;
}

const isWhole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

/** The same range checks the dialog shows, so the route can reuse them. */
export function pageEditError(edit: PageEdit, pageCount: number): string | null {
  if (edit.mode === 'replace') {
    if (!isWhole(edit.from) || !isWhole(edit.to)) return 'Enter the page numbers to replace.';
    if (edit.from < 1 || edit.from > pageCount) return `The first page must be between 1 and ${pageCount}.`;
    if (edit.to < edit.from) return 'The last page cannot come before the first page.';
    if (edit.to > pageCount) return `The last page must be between ${edit.from} and ${pageCount}.`;
    return null;
  }
  if (!isWhole(edit.after) || edit.after < 0 || edit.after > pageCount) {
    return `Choose where the pages go (this document has ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`;
  }
  return null;
}

/** "Replaced page 2 with 1 page" / "Added 2 pages after page 4": the audit line and the toast. */
export function describePageEdit(edit: PageEdit, pagesAdded: number, pagesBefore: number): string {
  const added = `${pagesAdded} ${pagesAdded === 1 ? 'page' : 'pages'}`;
  if (edit.mode === 'replace') {
    const range = edit.from === edit.to ? `page ${edit.from}` : `pages ${edit.from} to ${edit.to}`;
    return `Replaced ${range} with ${added}`;
  }
  if (edit.after === 0) return `Added ${added} at the beginning`;
  if (edit.after >= pagesBefore) return `Added ${added} at the end`;
  return `Added ${added} after page ${edit.after}`;
}

async function loadPdf(bytes: Uint8Array, what: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes);
  } catch (err) {
    const encrypted = err instanceof Error && /encrypt/i.test(err.message);
    throw new PageEditError(
      encrypted
        ? `${what} is password protected, so its pages cannot be edited here. Use Replace with an unlocked copy instead.`
        : `${what} could not be read as a PDF.`,
    );
  }
}

export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  return (await loadPdf(bytes, 'This document')).getPageCount();
}

/**
 * Apply one edit. `source` is a PDF (all of its pages are used, in order) or
 * a JPG/PNG (becomes one page, sized like the page it replaces or sits next
 * to, with the picture fitted inside and centered).
 */
export async function editPdfPages(
  base: Uint8Array,
  source: Uint8Array,
  sourceType: PageSourceType,
  edit: PageEdit,
): Promise<PageEditResult> {
  const doc = await loadPdf(base, 'This document');
  const pagesBefore = doc.getPageCount();
  const rangeError = pageEditError(edit, pagesBefore);
  if (rangeError) throw new PageEditError(rangeError);

  const insertAt = edit.mode === 'replace' ? edit.from - 1 : edit.after;
  const pagesRemoved = edit.mode === 'replace' ? edit.to - edit.from + 1 : 0;

  let pagesAdded: number;
  if (sourceType === 'application/pdf') {
    const src = await loadPdf(source, 'The uploaded file');
    pagesAdded = src.getPageCount();
    if (pagesAdded === 0) throw new PageEditError('The uploaded file has no pages.');
    if (pagesBefore - pagesRemoved + pagesAdded > MAX_PAGES_AFTER_EDIT) {
      throw new PageEditError(`That would make the document longer than ${MAX_PAGES_AFTER_EDIT} pages.`);
    }
    const copied = await doc.copyPages(src, src.getPageIndices());
    // Remove first so the insert index is still the right spot.
    for (let i = 0; i < pagesRemoved; i += 1) doc.removePage(insertAt);
    copied.forEach((p, i) => doc.insertPage(insertAt + i, p));
  } else {
    let image;
    try {
      image = sourceType === 'image/png' ? await doc.embedPng(source) : await doc.embedJpg(source);
    } catch {
      throw new PageEditError('The uploaded picture could not be read. Use a JPG, PNG, or PDF.');
    }
    // Match the neighbouring page so the picture does not change the paper size.
    const neighbour = doc.getPage(Math.min(Math.max(insertAt, 0), pagesBefore - 1));
    const { width, height } = neighbour.getSize();
    for (let i = 0; i < pagesRemoved; i += 1) doc.removePage(insertAt);
    const page = doc.insertPage(insertAt, [width, height]);
    const scale = Math.min(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    page.drawImage(image, { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
    pagesAdded = 1;
  }

  const bytes = await doc.save();
  return { bytes, pagesBefore, pagesAfter: doc.getPageCount(), pagesAdded, pagesRemoved };
}
