import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { requireReferralAccess } from '@/lib/referralAccessServer';
import { listReferralActivity, addReferralActivity } from '@/lib/referrals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await requireReferralAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  const activity = await listReferralActivity(id);
  return NextResponse.json({ activity });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let caller;
  try {
    caller = await requireReferralAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  let body: { type?: string; text?: string; nextFollowUp?: string | null };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const type = body.type === 'contact' ? 'contact' : 'note';
  const text = typeof body.text === 'string' ? body.text : '';
  if (!text.trim()) {
    return NextResponse.json({ error: 'Note text is required.' }, { status: 400 });
  }

  let entry;
  try {
    entry = await addReferralActivity(id, { type, text, nextFollowUp: body.nextFollowUp }, caller);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not add note.' },
      { status: 400 }
    );
  }
  if (!entry) {
    return NextResponse.json({ error: 'Referral not found.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, entry });
}
