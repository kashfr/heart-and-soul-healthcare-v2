import { NextResponse } from 'next/server';
import { AdminAuthError, requireRole, type AuthedCaller } from '@/lib/adminAuthGuard';
import { canReadServicePlans } from '@/lib/servicePlanServer';
import { deleteServicePlanDraft, getServicePlanDraft, saveServicePlanDraft } from '@/lib/servicePlanDraftServer';
import { sanitizeServicePlanInput } from '@/lib/servicePlanShared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 500_000;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * /api/service-plans/draft: the client's working Service Plan draft.
 * GET ?patientId=   read it (null when there is none)
 * PUT               save it; { input, ready } (ready sends it to the supervisor)
 * DELETE ?patientId= discard it
 *
 * Supervisors and admins on any client; a nurse on her care team only.
 * Signing is not here: it is POST /api/service-plans, supervisors and admins.
 */
async function gate(request: Request, patientId: string): Promise<AuthedCaller | NextResponse> {
  let caller;
  try {
    caller = await requireRole(request, ['admin', 'supervisor', 'nurse']);
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  if (!ID_RE.test(patientId)) return NextResponse.json({ error: 'Invalid client.' }, { status: 400 });
  if (!(await canReadServicePlans(caller, patientId))) return NextResponse.json({ error: "Not on this client's care team." }, { status: 403 });
  return caller;
}

export async function GET(request: Request) {
  const patientId = new URL(request.url).searchParams.get('patientId') || '';
  const caller = await gate(request, patientId);
  if (caller instanceof NextResponse) return caller;
  return NextResponse.json({ draft: await getServicePlanDraft(patientId) });
}

export async function PUT(request: Request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) return NextResponse.json({ error: 'Payload too large.' }, { status: 413 });
  let body: { input?: unknown; ready?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  const input = sanitizeServicePlanInput(body?.input);
  const caller = await gate(request, input.patientId);
  if (caller instanceof NextResponse) return caller;
  if (input.revisesPlanId && !ID_RE.test(input.revisesPlanId)) return NextResponse.json({ error: 'Invalid reference.' }, { status: 400 });
  const r = await saveServicePlanDraft(input, body?.ready === true, caller);
  if (!r.ok) return NextResponse.json({ error: r.error, fields: r.fields }, { status: r.status });
  return NextResponse.json({ ok: true, draft: r.draft });
}

export async function DELETE(request: Request) {
  const patientId = new URL(request.url).searchParams.get('patientId') || '';
  const caller = await gate(request, patientId);
  if (caller instanceof NextResponse) return caller;
  const r = await deleteServicePlanDraft(patientId, caller);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
