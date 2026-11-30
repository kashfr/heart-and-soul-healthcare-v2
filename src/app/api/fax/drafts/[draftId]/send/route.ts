import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { requireFaxAccess } from '@/lib/faxCenterServer';
import { sendFaxDraft } from '@/lib/faxDraftServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/fax/drafts/[draftId]/send { confirmNumber }
 * Sends the saved draft as it stands (save first). The fax number is typed
 * again here and must match the draft's; it is never stored on the draft.
 */
export async function POST(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  let caller;
  try {
    caller = await requireFaxAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const { draftId } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(draftId)) return NextResponse.json({ error: 'Invalid draft.' }, { status: 400 });
  const body = (await request.json().catch(() => ({}))) as { confirmNumber?: unknown };
  const result = await sendFaxDraft(draftId, String(body.confirmNumber || ''), caller);
  if (!result.ok) return NextResponse.json({ error: result.error, fax: result.fax, fields: result.fields }, { status: result.status || 500 });
  return NextResponse.json({ ok: true, fax: result.fax });
}
