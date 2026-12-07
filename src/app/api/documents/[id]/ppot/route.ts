import { NextResponse } from 'next/server';
import { AdminAuthError, requireStaffOrAssistant } from '@/lib/adminAuthGuard';
import { dismissPpotLookalike, markDocumentAsSignedPpot } from '@/lib/ppotDocumentLinkServer';
import { agencyTodayISO } from '@/lib/verbalOrderServer';

/**
 * POST /api/documents/[id]/ppot
 *   { signedDate }        this document IS the signed Appendix T: mark the
 *                         client's open PPOT request received
 *   { notPpot: true }     it is not; stop asking about this document
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let caller;
  try {
    caller = await requireStaffOrAssistant(request, { write: true });
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: 'Invalid id.' }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  if (body.notPpot === true) {
    const r = await dismissPpotLookalike(id, caller);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
  }
  const signedDate = String(body.signedDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(signedDate)) return NextResponse.json({ error: 'Enter the date the physician signed it.' }, { status: 400 });
  if (signedDate > agencyTodayISO()) return NextResponse.json({ error: 'The signed date cannot be in the future.' }, { status: 400 });
  const r = await markDocumentAsSignedPpot(id, signedDate, caller);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
}
