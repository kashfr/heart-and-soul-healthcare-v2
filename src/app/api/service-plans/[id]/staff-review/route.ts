import { NextResponse } from 'next/server';
import { AdminAuthError, requireRole } from '@/lib/adminAuthGuard';
import { acknowledgeServicePlan, ServicePlanReviewError } from '@/lib/servicePlanStaffReviewServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/service-plans/[id]/staff-review
 *
 * The caller's "I have read this plan" for the client's current Service Plan.
 * Refused until the server has served her the plan.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let caller;
  try {
    caller = await requireRole(request, ['admin', 'supervisor', 'nurse']);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  try {
    return NextResponse.json(await acknowledgeServicePlan(id, caller));
  } catch (err) {
    if (err instanceof ServicePlanReviewError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('service plan acknowledgment failed:', err);
    return NextResponse.json({ error: 'Could not save your review.' }, { status: 500 });
  }
}
