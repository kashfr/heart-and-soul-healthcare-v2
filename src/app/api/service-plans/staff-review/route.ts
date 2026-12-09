import { NextResponse } from 'next/server';
import { AdminAuthError, requireRole } from '@/lib/adminAuthGuard';
import { getServicePlanReviewStatus, ServicePlanReviewError } from '@/lib/servicePlanStaffReviewServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/service-plans/staff-review?patientId=...
 *
 * The client's current Service Plan with the caller's own read receipt.
 * Staff also get the Staff Review Log (who has confirmed reading it). Any
 * active clinician, on the care team or not: see servicePlanStaffReviewServer.
 */
export async function GET(request: Request) {
  let caller;
  try {
    caller = await requireRole(request, ['admin', 'supervisor', 'nurse']);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const patientId = new URL(request.url).searchParams.get('patientId') || '';
  try {
    return NextResponse.json(await getServicePlanReviewStatus(patientId, caller));
  } catch (err) {
    if (err instanceof ServicePlanReviewError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('service plan review status failed:', err);
    return NextResponse.json({ error: 'Could not load the service plan.' }, { status: 500 });
  }
}
