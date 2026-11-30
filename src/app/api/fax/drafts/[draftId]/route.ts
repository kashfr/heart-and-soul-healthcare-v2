import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { FaxAttachmentError, readFaxJson } from '@/lib/faxAttachments';
import { requireFaxAccess } from '@/lib/faxCenterServer';
import { deleteFaxDraft, saveFaxDraft } from '@/lib/faxDraftServer';
import { draftInputFromBody } from '../draftInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * PUT /api/fax/drafts/[draftId]     replace a draft. `attachments` is the
 *   whole list in send order: { keep: <id> } for a saved PDF, or
 *   { fileName, pdfBase64 } for a new one. Saved PDFs left out are deleted.
 * DELETE /api/fax/drafts/[draftId]  discard a draft and its PDFs.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  let caller;
  try {
    caller = await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const { draftId } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(draftId)) return NextResponse.json({ error: 'Invalid draft.' }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    body = await readFaxJson(request);
  } catch (err) {
    if (err instanceof FaxAttachmentError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  }
  const result = await saveFaxDraft({ draftId, input: draftInputFromBody(body), attachments: body.attachments, caller });
  if (!result.ok) return NextResponse.json({ error: result.error, fields: result.fields }, { status: result.status || 500 });
  return NextResponse.json({ ok: true, draft: result.draft });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  try {
    await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const { draftId } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(draftId)) return NextResponse.json({ error: 'Invalid draft.' }, { status: 400 });
  const ok = await deleteFaxDraft(draftId);
  if (!ok) return NextResponse.json({ error: 'That draft was already sent or deleted.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
