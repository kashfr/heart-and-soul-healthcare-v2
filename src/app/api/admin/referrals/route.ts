import { NextResponse } from 'next/server';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { requireReferralAccess } from '@/lib/referralAccessServer';
import { createReferral, listReferrals, phoneReferralRecord } from '@/lib/referrals';
import { summarizeSharesByReferral } from '@/lib/referralShares';
import { agencyTodayISO } from '@/lib/verbalOrderServer';
import { phoneReferralFromBody, validatePhoneReferral } from '@/lib/phoneReferralShared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await requireReferralAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  // Fetch the referrals and the per-referral share roll-up in parallel, then
  // attach each summary so the board/table can render the "Shared" badge without
  // a second round-trip. A share-summary hiccup must not sink the whole list.
  const [referrals, shareMap] = await Promise.all([
    listReferrals(),
    summarizeSharesByReferral().catch((err) => {
      console.error('summarizeSharesByReferral failed (non-fatal):', err);
      return {} as Record<string, never>;
    }),
  ]);

  const withShares = referrals.map((r) => ({ ...r, shareSummary: shareMap[r.id] ?? null }));
  return NextResponse.json({ referrals: withShares });
}

/**
 * POST /api/admin/referrals  log a referral taken over the phone.
 * Body: PhoneReferralInput. Creates a 'phone' referral in New, records who
 * took the call. No family or office email: the caller is already talking to us.
 */
export async function POST(request: Request) {
  let caller;
  try {
    caller = await requireReferralAccess(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  const input = phoneReferralFromBody(body);
  const today = agencyTodayISO();
  const errors = validatePhoneReferral(input, today);
  if (Object.keys(errors).length) {
    return NextResponse.json({ error: Object.values(errors)[0], fieldErrors: errors }, { status: 400 });
  }

  const takenBy = caller.profile.displayName || '';
  const { id } = await createReferral(
    { source: 'phone', ...phoneReferralRecord(input, today, takenBy), takenByName: takenBy },
    { caller, text: `Phone referral logged${takenBy ? ` by ${takenBy}` : ''}` },
  );

  return NextResponse.json({ ok: true, id });
}
