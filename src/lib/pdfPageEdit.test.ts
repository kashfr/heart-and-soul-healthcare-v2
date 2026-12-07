import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { describePageEdit, editPdfPages, pageEditError, PageEditError, pdfPageCount } from './pdfPageEdit';

/** A PDF whose pages have distinct widths, so a test can tell them apart. */
async function pdfWithWidths(widths: number[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const w of widths) doc.addPage([w, 700]);
  return doc.save();
}

async function widthsOf(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => p.getSize().width);
}

// A 1x1 PNG.
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

describe('editPdfPages', () => {
  it('replaces one page and leaves the others in place', async () => {
    const base = await pdfWithWidths([101, 102, 103, 104, 105, 106]);
    const r = await editPdfPages(base, await pdfWithWidths([900]), 'application/pdf', { mode: 'replace', from: 2, to: 2 });
    expect(await widthsOf(r.bytes)).toEqual([101, 900, 103, 104, 105, 106]);
    expect(r).toMatchObject({ pagesBefore: 6, pagesAfter: 6, pagesAdded: 1, pagesRemoved: 1 });
  });

  it('replaces a range with a different number of pages', async () => {
    const base = await pdfWithWidths([101, 102, 103, 104]);
    const r = await editPdfPages(base, await pdfWithWidths([901, 902, 903]), 'application/pdf', { mode: 'replace', from: 2, to: 3 });
    expect(await widthsOf(r.bytes)).toEqual([101, 901, 902, 903, 104]);
  });

  it('replaces the last page', async () => {
    const base = await pdfWithWidths([101, 102]);
    const r = await editPdfPages(base, await pdfWithWidths([900]), 'application/pdf', { mode: 'replace', from: 2, to: 2 });
    expect(await widthsOf(r.bytes)).toEqual([101, 900]);
  });

  it('adds pages at the beginning, in the middle and at the end', async () => {
    const base = await pdfWithWidths([101, 102]);
    const add = await pdfWithWidths([901, 902]);
    expect(await widthsOf((await editPdfPages(base, add, 'application/pdf', { mode: 'insert', after: 0 })).bytes)).toEqual([901, 902, 101, 102]);
    expect(await widthsOf((await editPdfPages(base, add, 'application/pdf', { mode: 'insert', after: 1 })).bytes)).toEqual([101, 901, 902, 102]);
    expect(await widthsOf((await editPdfPages(base, add, 'application/pdf', { mode: 'insert', after: 2 })).bytes)).toEqual([101, 102, 901, 902]);
  });

  it('turns a picture into one page the size of the page it replaces', async () => {
    const base = await pdfWithWidths([101, 102, 103]);
    const r = await editPdfPages(base, PNG, 'image/png', { mode: 'replace', from: 2, to: 2 });
    expect(await widthsOf(r.bytes)).toEqual([101, 102, 103]);
    expect(r.pagesAdded).toBe(1);
  });

  it('refuses page numbers outside the document', async () => {
    const base = await pdfWithWidths([101, 102]);
    const add = await pdfWithWidths([900]);
    await expect(editPdfPages(base, add, 'application/pdf', { mode: 'replace', from: 3, to: 3 })).rejects.toBeInstanceOf(PageEditError);
    await expect(editPdfPages(base, add, 'application/pdf', { mode: 'replace', from: 2, to: 1 })).rejects.toBeInstanceOf(PageEditError);
    await expect(editPdfPages(base, add, 'application/pdf', { mode: 'insert', after: 3 })).rejects.toBeInstanceOf(PageEditError);
    await expect(editPdfPages(base, add, 'application/pdf', { mode: 'replace', from: NaN, to: 1 })).rejects.toBeInstanceOf(PageEditError);
  });

  it('refuses an upload that is not really a PDF or picture', async () => {
    const base = await pdfWithWidths([101]);
    const junk = new TextEncoder().encode('not a pdf');
    await expect(editPdfPages(base, junk, 'application/pdf', { mode: 'insert', after: 1 })).rejects.toThrow(/uploaded file could not be read/);
    await expect(editPdfPages(base, junk, 'image/jpeg', { mode: 'insert', after: 1 })).rejects.toThrow(/picture could not be read/);
  });
});

describe('page edit helpers', () => {
  it('counts pages', async () => {
    expect(await pdfPageCount(await pdfWithWidths([1, 2, 3]))).toBe(3);
  });

  it('explains a bad range in plain words', () => {
    expect(pageEditError({ mode: 'replace', from: 2, to: 2 }, 6)).toBeNull();
    expect(pageEditError({ mode: 'replace', from: 0, to: 2 }, 6)).toMatch(/between 1 and 6/);
    expect(pageEditError({ mode: 'replace', from: 2, to: 7 }, 6)).toMatch(/between 2 and 6/);
    expect(pageEditError({ mode: 'insert', after: 6 }, 6)).toBeNull();
  });

  it('describes the edit for the audit line', () => {
    expect(describePageEdit({ mode: 'replace', from: 2, to: 2 }, 1, 6)).toBe('Replaced page 2 with 1 page');
    expect(describePageEdit({ mode: 'replace', from: 2, to: 4 }, 2, 6)).toBe('Replaced pages 2 to 4 with 2 pages');
    expect(describePageEdit({ mode: 'insert', after: 0 }, 1, 6)).toBe('Added 1 page at the beginning');
    expect(describePageEdit({ mode: 'insert', after: 6 }, 3, 6)).toBe('Added 3 pages at the end');
    expect(describePageEdit({ mode: 'insert', after: 4 }, 2, 6)).toBe('Added 2 pages after page 4');
  });
});
