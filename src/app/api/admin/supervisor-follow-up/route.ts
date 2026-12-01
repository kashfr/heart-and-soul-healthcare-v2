import { NextResponse } from 'next/server';
import { requireRole, AdminAuthError } from '@/lib/adminAuthGuard';
import { todayEasternISO } from '@/lib/documentDate';
import { recordOversightReport } from '@/lib/reportedOversightServer';
import { supervisorFollowUp } from '@/lib/supervisorFollowUpServer';

export async function GET(request: Request) {
  try {
    await requireRole(request, ['admin', 'supervisor']);
    return NextResponse.json(await supervisorFollowUp(todayEasternISO()), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof AdminAuthError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Supervisor follow-up unavailable', error);
    return NextResponse.json({ error: 'Follow-up list could not be loaded.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(request, ['admin', 'supervisor']);
    await recordOversightReport(await request.json().catch(() => null), actor, todayEasternISO());
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AdminAuthError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Could not record oversight report', error);
    return NextResponse.json({ error: 'Could not save the visit report.' }, { status: 500 });
  }
}
