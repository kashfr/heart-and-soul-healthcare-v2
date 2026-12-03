import { NextResponse } from 'next/server';
import { AdminAuthError, requireRole } from '@/lib/adminAuthGuard';
import { parseListRequest, readSubmissionList } from '@/lib/submissionListServer';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

// Read-only POST keeps search terms and clinical record IDs out of access-log URLs.
export async function POST(request: Request) {
  try {
    const caller = await requireRole(request, ['admin', 'supervisor', 'nurse']);
    const input = parseListRequest(await request.json().catch(() => null));
    return NextResponse.json(await readSubmissionList(caller, input), { headers });
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers });
    }
    return NextResponse.json({ error: 'Could not load submissions. Please retry.' }, { status: 503, headers });
  }
}
