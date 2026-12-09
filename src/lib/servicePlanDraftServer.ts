import 'server-only';
import { FieldValue, type Timestamp } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import type { AuthedCaller } from './adminAuthGuard';
import { DRAFTS, patientProgram, pendingTaskNames } from './servicePlanServer';
import { draftInput, sanitizeServicePlanInput, validateDraftForSigning, type ServicePlanDraft, type ServicePlanFieldErrors, type ServicePlanInput } from './servicePlanShared';
import { notifyStaffGeneric } from './verbalOrderServer';

/**
 * Service Plan drafts, server side. `servicePlanDrafts/{patientId}`: one
 * working draft per client, server-only (default deny in the rules).
 *
 * A nurse on the client's care team, a supervisor or an admin may save the
 * draft. Only a supervisor or admin can sign it, through the ordinary
 * POST /api/service-plans, which credits the drafter and deletes the draft.
 * A draft never holds a signature and is never filed.
 */

function iso(value: unknown): string {
  const t = value as Timestamp | undefined;
  return t && typeof t.toDate === 'function' ? t.toDate().toISOString() : '';
}

function serialize(patientId: string, d: FirebaseFirestore.DocumentData): ServicePlanDraft {
  return {
    patientId,
    input: draftInput(sanitizeServicePlanInput(d.input)),
    status: d.status === 'ready' ? 'ready' : 'draft',
    startedByUid: String(d.startedByUid || ''),
    startedByName: String(d.startedByName || ''),
    updatedByName: String(d.updatedByName || ''),
    updatedAt: iso(d.updatedAt),
  };
}

export async function getServicePlanDraft(patientId: string): Promise<ServicePlanDraft | null> {
  const snap = await adminDb().collection(DRAFTS).doc(patientId).get();
  return snap.exists ? serialize(patientId, snap.data() || {}) : null;
}

export type SaveDraftResult =
  | { ok: true; draft: ServicePlanDraft }
  | { ok: false; status: number; error: string; fields?: ServicePlanFieldErrors };

/**
 * Save the draft. With `ready`, the drafter is sending it to the supervisor:
 * everything but the signing lines must be complete, and staff are notified.
 */
export async function saveServicePlanDraft(raw: ServicePlanInput, ready: boolean, caller: AuthedCaller): Promise<SaveDraftResult> {
  const db = adminDb();
  const input = draftInput(raw);
  const patSnap = await db.collection('patients').doc(input.patientId).get();
  if (!patSnap.exists) return { ok: false, status: 404, error: 'That client was not found.' };
  input.program = await patientProgram(input.patientId);
  if (ready) {
    const fields = validateDraftForSigning(input, { pendingTasks: (await pendingTaskNames(input.patientId)).length });
    if (Object.keys(fields).length) return { ok: false, status: 400, error: 'Finish the highlighted fields before sending the draft to the supervisor.', fields };
  }
  const ref = db.collection(DRAFTS).doc(input.patientId);
  const prev = (await ref.get()).data();
  const byName = caller.profile.displayName || caller.email || '';
  const wasReady = prev?.status === 'ready';
  await ref.set({
    patientId: input.patientId,
    input,
    status: ready ? 'ready' : 'draft',
    startedByUid: String(prev?.startedByUid || caller.uid),
    startedByName: String(prev?.startedByName || byName),
    startedAt: prev?.startedAt || FieldValue.serverTimestamp(),
    updatedByUid: caller.uid,
    updatedByName: byName,
    updatedAt: FieldValue.serverTimestamp(),
  });
  if (ready && !wasReady && caller.role === 'nurse') {
    const client = String(patSnap.data()?.name || 'a client');
    await notifyStaffGeneric(`${byName} sent a Service Plan draft for ${client} to be reviewed and signed.`, `/admin/clients/${input.patientId}?tab=serviceplan`).catch((err) =>
      console.error('Service plan draft: notifying staff failed:', err),
    );
  }
  return { ok: true, draft: serialize(input.patientId, (await ref.get()).data() || {}) };
}

/** Discard the draft. Staff may discard any; a nurse only one she started. */
export async function deleteServicePlanDraft(patientId: string, caller: AuthedCaller): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const ref = adminDb().collection(DRAFTS).doc(patientId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true };
  if (caller.role === 'nurse' && String(snap.data()?.startedByUid || '') !== caller.uid) {
    return { ok: false, status: 403, error: 'Only the person who started this draft, or a supervisor, can discard it.' };
  }
  await ref.delete();
  return { ok: true };
}
