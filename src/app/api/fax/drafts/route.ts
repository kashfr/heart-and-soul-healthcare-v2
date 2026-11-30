import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { FaxAttachmentError, readFaxJson } from '@/lib/faxAttachments';
import { requireFaxAccess } from '@/lib/faxCenterServer';
import { listFaxDrafts, saveFaxDraft } from '@/lib/faxDraftServer';
import { draftInputFromBody } from './draftInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/fax/drafts   faxes staged to send later (newest change first).
 * POST /api/fax/drafts  { recipientName, recipientOrg, toNumber, regarding,
 *                         note, includeCover, attachments: [{ fileName, pdfBase64 }] }
 *
 * Same access as the rest of the Fax Center. Drafts are shared, like the outbox.
 */
export async function GET(request: Request) {
  try {
    await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  return NextResponse.json({ drafts: await listFaxDrafts(100) });
}

export async function POST(request: Request) {
  let caller;
  try {
    caller = await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  let body: Record<string, unknown>;
  try {
    body = await readFaxJson(request);
  } catch (err) {
    if (err instanceof FaxAttachmentError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  }
  const result = await saveFaxDraft({ input: draftInputFromBody(body), attachments: body.attachments, caller });
  if (!result.ok) return NextResponse.json({ error: result.error, fields: result.fields }, { status: result.status || 500 });
  return NextResponse.json({ ok: true, draft: result.draft });
}
