import 'server-only';
import { FieldValue, type Timestamp } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import type { AuthedCaller } from './adminAuthGuard';
import { isAssistantRole } from './roles';
import { listServicePlans, renderServicePlanPdf, servicePlanPdfFileName } from './servicePlanServer';
import type { ServicePlanRecord } from './servicePlanShared';
import { staffLogRows, type ServicePlanReader, type ServicePlanReviewStatus } from './servicePlanStaffReview';

/**
 * Service Plan read receipts (the electronic Staff Review Log), server side.
 *
 * Receipts live in `servicePlanStaffReviews`, which no browser can read or
 * write (the rules' default deny covers it). Same decisions as the Healthcare
 * Plan receipts, for the same reasons:
 *  - Access does not depend on care-team membership. assignedNurseIds is only
 *    seeded when a nurse submits her first note for a client, and she must
 *    read the plan BEFORE that note. Any active admin, supervisor or nurse may
 *    open a client's CURRENT Service Plan here, and only the current one.
 *  - A receipt is proof: the server stamps the open when it serves the plan,
 *    and accepts a confirmation only for a plan it served to that user.
 *
 * One receipt per (plan, user). A revision is a new plan with a new id, so
 * earlier receipts stop covering it and stay on file as history.
 */

const COLLECTION = 'servicePlanStaffReviews';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export class ServicePlanReviewError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const receiptId = (planId: string, uid: string) => `${planId}__${uid}`;

function iso(value: unknown): string {
  const t = value as Timestamp | undefined;
  return t && typeof t.toDate === 'function' ? t.toDate().toISOString() : '';
}

/** The author's signature is her review: the signing time, or noon on the plan date. */
const authorReviewedAt = (plan: ServicePlanRecord): string => plan.createdAt || `${plan.signedDate}T12:00:00.000Z`;

async function currentPlan(patientId: string): Promise<ServicePlanRecord | null> {
  if (!ID_RE.test(patientId)) throw new ServicePlanReviewError(400, 'patientId is required.');
  return (await listServicePlans(patientId))[0] || null;
}

/** The plan, only while it is still its client's current plan. */
async function loadCurrent(planId: string): Promise<ServicePlanRecord> {
  if (!ID_RE.test(planId)) throw new ServicePlanReviewError(400, 'Invalid id.');
  const snap = await adminDb().collection('servicePlans').doc(planId).get();
  const patientId = String(snap.data()?.patientId || '');
  if (!snap.exists || !patientId) throw new ServicePlanReviewError(404, 'That service plan was not found.');
  const plan = await currentPlan(patientId);
  if (!plan || plan.id !== planId) throw new ServicePlanReviewError(409, 'The service plan has been revised. Reload to see the current plan.');
  return plan;
}

export interface ServicePlanReviewListing {
  plan: ServicePlanReviewStatus | null;
  /** Present for staff only: the Staff Review Log for the current plan. */
  readers?: ServicePlanReader[];
}

async function readersFor(plan: ServicePlanRecord): Promise<ServicePlanReader[]> {
  const db = adminDb();
  const [receiptSnap, patientSnap] = await Promise.all([
    db.collection(COLLECTION).where('planId', '==', plan.id).get(),
    db.collection('patients').doc(plan.patientId).get(),
  ]);
  const team: string[] = Array.isArray(patientSnap.data()?.assignedNurseIds) ? patientSnap.data()!.assignedNurseIds : [];
  const byUid = new Map<string, ServicePlanReader>();
  const ensure = (uid: string) => {
    let r = byUid.get(uid);
    if (!r) {
      r = { uid, name: '', credential: '', onCareTeam: team.includes(uid), isAuthor: uid === plan.createdBy, reviewedAt: '' };
      byUid.set(uid, r);
    }
    return r;
  };
  for (const uid of team) if (typeof uid === 'string' && uid) ensure(uid);
  if (plan.createdBy) {
    const author = ensure(plan.createdBy);
    author.reviewedAt = authorReviewedAt(plan);
    author.name = plan.supervisorName || plan.createdByName;
    author.credential = plan.supervisorCredentials;
  }
  for (const d of receiptSnap.docs) {
    const r = d.data();
    const reviewedAt = iso(r.reviewedAt);
    if (!reviewedAt || typeof r.uid !== 'string') continue;
    const reader = ensure(r.uid);
    if (!reader.isAuthor) reader.reviewedAt = reviewedAt;
    if (!reader.name) reader.name = String(r.name || '');
    if (!reader.credential) reader.credential = String(r.credential || '');
  }
  const uids = [...byUid.keys()];
  if (uids.length > 0) {
    const userSnaps = await db.getAll(...uids.map((uid) => db.collection('users').doc(uid)));
    for (const s of userSnaps) {
      const reader = byUid.get(s.id);
      const u = s.data();
      if (!reader || !u) continue;
      // Deactivated accounts and non-clinical roles drop off unless they hold a receipt.
      if ((u.active === false || isAssistantRole(u.role)) && !reader.reviewedAt) {
        byUid.delete(s.id);
        continue;
      }
      if (!reader.isAuthor) {
        reader.name = String(u.displayName || u.name || reader.name || u.email || 'Unknown');
        reader.credential = String(u.credential || reader.credential || '');
      }
    }
  }
  return [...byUid.values()].sort((a, b) => Number(!!b.reviewedAt) - Number(!!a.reviewedAt) || a.name.localeCompare(b.name));
}

/** The client's current plan with the caller's receipt state; the log for staff. */
export async function getServicePlanReviewStatus(patientId: string, caller: AuthedCaller): Promise<ServicePlanReviewListing> {
  const plan = await currentPlan(patientId);
  if (!plan) return { plan: null };
  const db = adminDb();
  const isAuthor = plan.createdBy === caller.uid;
  const mine = await db.collection(COLLECTION).doc(receiptId(plan.id, caller.uid)).get();
  const reviewedAt = isAuthor ? authorReviewedAt(plan) : iso(mine.data()?.reviewedAt);
  let previousReviewedAt = '';
  if (!reviewedAt) {
    const earlier = await db.collection(COLLECTION).where('patientId', '==', patientId).where('uid', '==', caller.uid).get();
    previousReviewedAt = earlier.docs.map((d) => iso(d.data().reviewedAt)).filter(Boolean).sort().at(-1) || '';
  }
  const status: ServicePlanReviewStatus = {
    planId: plan.id,
    signedDate: plan.signedDate,
    supervisorName: plan.supervisorName,
    isAuthor,
    openedAt: iso(mine.data()?.openedAt),
    reviewedAt,
    previousReviewedAt,
  };
  if (caller.role !== 'admin' && caller.role !== 'supervisor') return { plan: status };
  return { plan: status, readers: await readersFor(plan) };
}

/** Stamp the caller's "opened" time for this plan (first open wins). */
export async function stampServicePlanOpened(plan: ServicePlanRecord, caller: AuthedCaller): Promise<void> {
  if (plan.createdBy === caller.uid) return;
  try {
    await adminDb().collection(COLLECTION).doc(receiptId(plan.id, caller.uid)).create({
      planId: plan.id,
      patientId: plan.patientId,
      planSignedDate: plan.signedDate,
      uid: caller.uid,
      name: caller.profile.displayName || caller.email || '',
      role: caller.role,
      credential: caller.profile.credential || '',
      openedAt: FieldValue.serverTimestamp(),
      reviewedAt: null,
    });
  } catch (err) {
    // ALREADY_EXISTS (gRPC code 6): she has opened this plan before.
    if ((err as { code?: number }).code !== 6) throw err;
  }
}

/** The current plan's PDF for reading. Serving it stamps the open. */
export async function openServicePlanForReview(planId: string, caller: AuthedCaller): Promise<{ bytes: Buffer; fileName: string }> {
  const plan = await loadCurrent(planId);
  const bytes = await renderServicePlanPdf(plan);
  await stampServicePlanOpened(plan, caller);
  return { bytes, fileName: servicePlanPdfFileName(plan) };
}

/** Stamp the open when a plan served some other way is the client's current one. */
export async function stampIfCurrent(plan: ServicePlanRecord, caller: AuthedCaller): Promise<void> {
  const current = await currentPlan(plan.patientId).catch(() => null);
  if (current && current.id === plan.id) await stampServicePlanOpened(plan, caller);
}

/**
 * Record the caller's "I have read this plan". Refused unless the server has
 * served her the plan. Idempotent: the first confirmation's time is kept.
 */
export async function acknowledgeServicePlan(planId: string, caller: AuthedCaller): Promise<{ reviewedAt: string }> {
  const plan = await loadCurrent(planId);
  if (plan.createdBy === caller.uid) return { reviewedAt: authorReviewedAt(plan) };
  const db = adminDb();
  const ref = db.collection(COLLECTION).doc(receiptId(plan.id, caller.uid));
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.data()?.openedAt) {
      throw new ServicePlanReviewError(409, 'Open the plan and read it before marking it as read.');
    }
    if (!snap.data()?.reviewedAt) tx.update(ref, { reviewedAt: FieldValue.serverTimestamp() });
  });
  return { reviewedAt: iso((await ref.get()).data()?.reviewedAt) };
}

/** The printed Staff Review Log for a plan (who has confirmed reading it). */
export async function staffLogFor(plan: ServicePlanRecord) {
  return staffLogRows(await readersFor(plan));
}
