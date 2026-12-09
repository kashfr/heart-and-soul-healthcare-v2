import { NextResponse } from 'next/server';
import { AdminAuthError, requireRole } from '@/lib/adminAuthGuard';
import { openServicePlanForReview, ServicePlanReviewError } from '@/lib/servicePlanStaffReviewServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/service-plans/[id]/staff-review/file
 *
 * The client's CURRENT Service Plan as a PDF, for a staff member to read
 * before giving care. Serving it stamps her "opened" time, which is what lets
 * her confirm afterwards. Only the current plan is served here.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let caller;
  try {
    caller = await requireRole(request, ['admin', 'supervisor', 'nurse']);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  try {
    const { bytes, fileName } = await openServicePlanForReview(id, caller);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${fileName}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    if (err instanceof ServicePlanReviewError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('service plan open failed:', err);
    return NextResponse.json({ error: 'Could not open the service plan.' }, { status: 500 });
  }
}
