import { NextResponse } from 'next/server';
import { AdminAuthError, requireStaffOrAssistant } from '@/lib/adminAuthGuard';
import { openPpotForClient } from '@/lib/ppotDocumentLinkServer';

export const dynamic = 'force-dynamic';

/**
 * GET /api/documents/ppot-open?patientId=...  ->  { open: {...} | null }
 *
 * Whether the client has a PPOT request still waiting on the signed Appendix
 * T. The Documents tab uses it to ask about documents that look like one.
 */
export async function GET(request: Request) {
  try {
    await requireStaffOrAssistant(request);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const patientId = new URL(request.url).searchParams.get('patientId') || '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(patientId)) return NextResponse.json({ error: 'Invalid client.' }, { status: 400 });
  return NextResponse.json({ open: await openPpotForClient(patientId) });
}
