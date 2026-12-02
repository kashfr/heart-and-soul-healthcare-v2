import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { FaxAttachmentError, prepareFaxAttachments, readFaxJson } from '@/lib/faxAttachments';
import { previewOutboundFax, requireFaxAccess } from '@/lib/faxCenterServer';
import { readFaxDraftAttachment } from '@/lib/faxDraftServer';
import { draftInputFromBody } from '../drafts/draftInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/fax/preview  { recipientName, recipientOrg, toNumber, regarding,
 *                          note, includeCover, draftId?, attachments }
 *
 * Returns the PDF the fax would be right now: the cover sheet (when chosen)
 * followed by the documents in order. `attachments` is the whole list:
 * `{ fileName, pdfBase64 }` for a PDF picked in the window, `{ keep: id }` for
 * one already saved on draft `draftId`. Nothing is stored or sent, and the
 * fax number is not checked, so a half-finished fax can be previewed.
 */
export async function POST(request: Request) {
  let caller;
  try {
    caller = await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const fail = (error: string, status = 400) => NextResponse.json({ error, fields: { file: error } }, { status });
  let body: Record<string, unknown>;
  try {
    body = await readFaxJson(request);
  } catch (err) {
    if (err instanceof FaxAttachmentError) return fail(err.message, 413);
    throw err;
  }
  const input = { ...draftInputFromBody(body), confirmNumber: '' };
  const draftId = typeof body.draftId === 'string' ? body.draftId : '';
  const raw = Array.isArray(body.attachments) ? body.attachments : [];
  if (raw.length === 0) return fail('Add at least one PDF to preview the fax.');

  const attachments: unknown[] = [];
  for (const item of raw) {
    const keep = item && typeof item === 'object' ? (item as { keep?: unknown }).keep : undefined;
    if (typeof keep !== 'string') { attachments.push(item); continue; }
    const saved = draftId ? await readFaxDraftAttachment(draftId, keep) : null;
    if (!saved) return fail('A saved PDF on this draft is gone. Close the draft and open it again.', 404);
    attachments.push({ fileName: saved.fileName, pdfBase64: saved.bytes.toString('base64') });
  }

  let packet;
  try {
    packet = await prepareFaxAttachments(attachments, input.includeCover);
  } catch (err) {
    if (err instanceof FaxAttachmentError) return fail(err.message);
    throw err;
  }
  const built = await previewOutboundFax({ input, pdf: packet.pdf, caller });
  if (!built.ok) return fail(built.error);
  return new NextResponse(new Uint8Array(built.bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="Fax_Preview.pdf"',
      'Cache-Control': 'private, no-store',
    },
  });
}
