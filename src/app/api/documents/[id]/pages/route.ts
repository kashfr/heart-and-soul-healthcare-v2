import { NextResponse } from 'next/server';
import { AdminAuthError, requireStaffOrAssistant } from '@/lib/adminAuthGuard';
import { editDocumentPages, getDocumentPageCount } from '@/lib/patientDocumentsServer';
import { PAGE_SOURCE_TYPES, type PageEdit, type PageSourceType } from '@/lib/pdfPageEdit';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
/** Same ceiling as a document upload (storage.rules). */
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

async function authed(request: Request, write: boolean) {
  try {
    return { caller: await requireStaffOrAssistant(request, { write }) };
  } catch (err) {
    if (err instanceof AdminAuthError) return { response: NextResponse.json({ error: err.message }, { status: err.status }) };
    throw err;
  }
}

/**
 * GET /api/documents/[id]/pages  ->  { pageCount }
 *
 * How many pages the stored PDF has, so the Pages dialog can offer real page
 * numbers. Staff only. 400 with a plain reason when the document is not an
 * editable PDF (a picture, a Word file, a PDF generated from a note).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await authed(request, false);
  if (auth.response) return auth.response;
  if (!ID_RE.test(id)) return NextResponse.json({ error: 'Invalid id.' }, { status: 400 });
  const result = await getDocumentPageCount(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ pageCount: result.pageCount });
}

/**
 * POST /api/documents/[id]/pages  (multipart form)
 *   file          the page(s) to put in: a PDF (all of its pages) or one JPG/PNG
 *   mode          "replace" | "insert"
 *   from, to      replace: the 1-based page range to take out
 *   after         insert: the page to add after (0 = at the beginning)
 *   pageCount     the page count the dialog showed (guards against a stale view)
 *
 * Replace or add pages inside a stored PDF without re-uploading the whole
 * document. Staff only; the edit is recorded on the document (pageEdits).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await authed(request, true);
  if (auth.response) return auth.response;
  if (!ID_RE.test(id)) return NextResponse.json({ error: 'Invalid id.' }, { status: 400 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Send the page file as a form upload.' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: 'Choose the file with the new page(s).' }, { status: 400 });
  if (file.size >= MAX_SOURCE_BYTES) return NextResponse.json({ error: 'That file is too large (20 MB max).' }, { status: 400 });
  if (!(file.type in PAGE_SOURCE_TYPES)) return NextResponse.json({ error: 'Upload the new page(s) as a PDF, JPG, or PNG.' }, { status: 400 });

  const num = (key: string) => {
    const raw = form.get(key);
    return typeof raw === 'string' && /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
  };
  const mode = form.get('mode');
  let edit: PageEdit;
  if (mode === 'replace') edit = { mode, from: num('from'), to: num('to') };
  else if (mode === 'insert') edit = { mode, after: num('after') };
  else return NextResponse.json({ error: 'Choose whether to replace pages or add pages.' }, { status: 400 });
  const expected = num('pageCount');

  const result = await editDocumentPages(
    id,
    { bytes: new Uint8Array(await file.arrayBuffer()), contentType: file.type as PageSourceType, fileName: file.name },
    edit,
    Number.isNaN(expected) ? null : expected,
    auth.caller,
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, summary: result.summary, pageCount: result.pageCount });
}
