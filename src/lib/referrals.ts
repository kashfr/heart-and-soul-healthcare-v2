import 'server-only';
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import { isStaleReferredOut, REFERRED_OUT_AUTO_CLOSE_DAYS } from './referralAutoClose';
import type { AuthedCaller } from './adminAuthGuard';
import type { ServiceKey } from './diagnosisCatalog';
import {
  changedPhoneIntakeFields, formatPhone, phoneReferralDetails, programLabel, toPhoneIntake,
  type PhoneIntake, type PhoneReferralInput,
} from './phoneReferralShared';
import {
  addLegacyDob, applyEdits, canAddLegacyDob, currentEditValues, describeEdits, editFieldsFor, isEditableSource, validateEdits, validateLegacyDob,
} from './referralEditShared';
import { isRealISODate } from './documentDate';
import { formatDateUS } from './dateFormat';
import type { VisitAttribution } from './visitAttribution';
import { parseDobToIso } from './referralConvertShared';
import { ageLabel } from './websiteIntake';
import {
  SCREENED_ORDER, buildFor, mergeScreenedRows, readScreened, refusalFor, screenedChanges, screenedValidation,
  serviceAfterEdit, writeScreened, type ScreenedAnswers,
} from './screenedAnswers';

export { REFERRED_OUT_AUTO_CLOSE_DAYS } from './referralAutoClose';

// Unified referral store. Both intake sources write here:
//   - 'gapp-website'  -> the Georgia Pediatric Program site's referral form
//                         (forwarded to /api/referrals/intake)
//   - 'hs-website'    -> this site's own /referral marketing form
//   - 'phone'         -> a call staff logged with "Log Phone Referral"
// The admin Referrals tab reads from this collection and renders it as a
// Trello/ClickUp-style pipeline board.

const COLLECTION = 'referrals';

export type ReferralSource = 'gapp-website' | 'hs-website' | 'phone';

/**
 * Legacy three-value status, kept in sync from `stage` on every write so any
 * older reader (and the CSV export's back-compat path) keeps working.
 */
export type ReferralStatus = 'new' | 'contacted' | 'archived';

/**
 * Pipeline stages for the referrals board, in board column order. This is the
 * source of truth for both the server (validation + activity log text) and the
 * client (column rendering), so the two can never drift.
 */
export type ReferralStage =
  | 'new'
  | 'contacted'
  | 'assessment'
  | 'authorization'
  | 'active'
  | 'referred_out'
  | 'closed';

export const REFERRAL_STAGES: ReferralStage[] = [
  'new',
  'contacted',
  'assessment',
  'authorization',
  'active',
  'referred_out',
  'closed',
];

export const STAGE_LABEL: Record<ReferralStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  assessment: 'Assessment',
  authorization: 'Authorization',
  active: 'Active',
  referred_out: 'Referred Out',
  closed: 'Closed',
};

/** Map the legacy status onto a stage (for documents written before stages). */
export function stageFromStatus(status: string | undefined): ReferralStage {
  if (status === 'archived') return 'closed';
  if (status === 'contacted') return 'contacted';
  return 'new';
}

/** Derive a legacy status from a stage so old readers stay coherent. */
export function statusFromStage(stage: ReferralStage): ReferralStatus {
  // Both terminal stages map to the legacy "archived" status so older readers
  // (which only know new/contacted/archived) treat a handed-off referral as done.
  if (stage === 'closed' || stage === 'referred_out') return 'archived';
  if (stage === 'new') return 'new';
  return 'contacted';
}

/** An ordered label/value pair shown verbatim in the referral detail view. */
export interface ReferralDetail {
  label: string;
  value: string;
}

/** Kinds of entries that can appear on a referral's activity timeline. */
export type ReferralActivityType =
  | 'created'
  | 'stage_change'
  | 'assignment'
  | 'service_change'
  | 'note'
  | 'contact'
  | 'share';

/** A single entry on a referral's activity timeline (timestamp ISO-serialized). */
export interface ReferralActivity {
  id: string;
  type: ReferralActivityType;
  text: string;
  byUid: string | null;
  byName: string;
  byRole: string | null;
  nextFollowUp?: string | null;
  at: string | null;
}

/** What a caller provides to create a referral. */
export interface ReferralInput {
  source: ReferralSource;
  /** Stable id from the origin system; used to dedupe retried deliveries. */
  externalId?: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  county?: string;
  program?: string;
  referrerName?: string;
  /**
   * The GAPP service line the submission points to, inferred at intake from the
   * family's answers (see src/lib/diagnosisCatalog.ts). Drives the board's fit
   * badge and partner matching.
   *
   * Null both when the answers don't support a call and on every referral
   * created before structured intake existed, so readers must treat null as
   * "unknown, look elsewhere" and fall back to the "Primary care need" detail
   * row. serviceForReferral() in the admin types module is the one place that
   * does; nothing else should read this field directly.
   */
  service?: ServiceKey | null;
  /** Full submission, rendered as-is in the detail view. */
  details: ReferralDetail[];
  /** Website referrals: the family's answers as the form sent them, so a staff
   *  edit of a screened answer can be re-screened and the card rebuilt
   *  (src/lib/websiteIntake.ts). Absent on referrals from before 10/2026. */
  intakeAnswers?: unknown;
  /** Phone referrals only: the form answers (for editing) and who took the call. */
  phoneIntake?: PhoneIntake;
  takenByName?: string;
  /** Website referrals: how the submitter reached the site, already sanitized
   *  (src/lib/visitAttribution.ts). Staff-only; never part of `details`, so it
   *  is not shared with partner agencies or printed. */
  attribution?: VisitAttribution | null;
}

/** A referral as returned to the admin UI (timestamps serialized to ISO). */
export interface Referral extends Omit<ReferralInput, 'phoneIntake' | 'takenByName' | 'intakeAnswers' | 'attribution'> {
  id: string;
  /** Pipeline stage — the board column this card sits in. */
  stage: ReferralStage;
  /** Legacy status, derived from stage. Retained for back-compat. */
  status: ReferralStatus;
  /** Sort position within a stage column (ascending). Newer cards sort first. */
  order: number;
  assigneeUid: string | null;
  assigneeName: string | null;
  /** Who last changed the stage/assignment (audit). Null on never-touched docs. */
  statusUpdatedBy: string | null;
  statusUpdatedByName: string | null;
  /** When the GAPP provider list (Appendix P) was sent to the family; null if never. */
  providerListSentAt: string | null;
  /** Family email the list went to; empty string for the no-email-on-file path. */
  providerListSentTo: string | null;
  submittedAt: string | null;
  updatedAt: string | null;
  lastOutreachAt?: string | null;
  nextFollowUp?: string | null;
  /** The client record created from this referral, once there is one. */
  patientId: string | null;
  convertedAt: string | null;
  /** A phone referral's form answers, so it can be reopened for editing. */
  phoneIntake: PhoneIntake | null;
  /** A website referral's answers as sent (from 10/2026), for screened edits. */
  intakeAnswers: unknown;
  /** How the submitter reached the site (website referrals from 12/2026). */
  attribution: VisitAttribution | null;
}

// Upper bounds on stored text, so a single referral can never bloat a Firestore
// document or a notification email. Applied to every write, regardless of caller.
const MAX = {
  name: 200,
  email: 320,
  phone: 40,
  county: 100,
  program: 200,
  referrer: 200,
  detailLabel: 120,
  detailValue: 5000,
  activityText: 5000,
};

function clamp(value: string, max: number): string {
  const s = String(value ?? '');
  return s.length > max ? s.slice(0, max) : s;
}

/** A plain-JSON copy: Firestore rejects `undefined`, which form payloads carry. */
function firestoreSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null));
}

function normalizeDetails(details: ReferralDetail[]): ReferralDetail[] {
  return (details || [])
    .filter((d) => d && d.value != null && String(d.value).trim() !== '')
    .map((d) => ({
      label: clamp(d.label, MAX.detailLabel),
      value: clamp(d.value, MAX.detailValue),
    }));
}

// Deterministic, Firestore-safe document id derived from the origin's id, so
// the same externalId always maps to the same document. That lets create()
// serve as an atomic dedupe (no read-then-write race).
function docIdForExternal(externalId: string): string {
  return `ext_${createHash('sha256').update(externalId).digest('hex').slice(0, 40)}`;
}

function isAlreadyExists(err: unknown): boolean {
  const e = err as { code?: number | string; message?: string };
  return e?.code === 6 || /already exists/i.test(e?.message ?? '');
}

/** Convert a Firestore Timestamp (or null) to an ISO string for JSON. */
function toIso(ts: unknown): string | null {
  const t = ts as { toDate?: () => Date } | null | undefined;
  return t && typeof t.toDate === 'function' ? t.toDate().toISOString() : null;
}

/** Convert a Firestore Timestamp (or null) to epoch millis, or null. */
function toMillis(ts: unknown): number | null {
  const t = ts as { toMillis?: () => number } | null | undefined;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null;
}

/**
 * Create a referral. If `externalId` is supplied and a referral with that id
 * already exists, this is an atomic no-op that returns the existing id and
 * `deduped: true`, so a retried or double-submitted delivery never produces a
 * duplicate document or a second notification email.
 */
export async function createReferral(
  input: ReferralInput,
  /** Who entered it by hand (a phone referral); the timeline says so. */
  createdBy?: { caller: AuthedCaller; text: string }
): Promise<{ id: string; deduped: boolean }> {
  const data = {
    source: input.source,
    externalId: input.externalId ?? null,
    stage: 'new' as ReferralStage,
    status: 'new' as ReferralStatus,
    // Negative creation time => newer referrals sort first in an ascending
    // board column, while still leaving room for fractional manual reordering.
    order: -Date.now(),
    assigneeUid: null as string | null,
    assigneeName: null as string | null,
    lastOutreachAt: null,
    clientName: clamp(input.clientName, MAX.name),
    clientEmail: clamp(input.clientEmail, MAX.email),
    clientPhone: clamp(input.clientPhone, MAX.phone),
    county: clamp(input.county ?? '', MAX.county),
    program: clamp(input.program ?? '', MAX.program),
    referrerName: clamp(input.referrerName ?? '', MAX.referrer),
    service: input.service ?? null,
    details: normalizeDetails(input.details),
    ...(input.phoneIntake ? { phoneIntake: input.phoneIntake, takenByName: clamp(input.takenByName ?? '', MAX.name) } : {}),
    ...(input.intakeAnswers ? { intakeAnswers: firestoreSafe(input.intakeAnswers) } : {}),
    ...(input.attribution ? { attribution: firestoreSafe(input.attribution) } : {}),
    submittedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
  };

  // With a stable externalId: deterministic id + create(). create() rejects if
  // the document already exists, making concurrent/retried deliveries an atomic
  // no-op rather than a duplicate.
  if (input.externalId) {
    const ref = adminDb().collection(COLLECTION).doc(docIdForExternal(input.externalId));
    try {
      await ref.create(data);
      await logCreated(ref.id, createdBy);
      return { id: ref.id, deduped: false };
    } catch (err) {
      if (isAlreadyExists(err)) return { id: ref.id, deduped: true };
      throw err;
    }
  }

  // No externalId (e.g. the on-site marketing form): plain auto-id document.
  const ref = adminDb().collection(COLLECTION).doc();
  await ref.set(data);
  await logCreated(ref.id, createdBy);
  return { id: ref.id, deduped: false };
}

/** Heart & Soul intake used to save the birth date alone. Reconstruct the
 * missing Age at submission so an older referral reads like a new one. */
function withIntakeAge(details: ReferralDetail[], submittedMillis: number): ReferralDetail[] {
  if (details.some(row => row.label === 'Age' && row.value?.trim())) return details;
  const dobIndex = details.findIndex(row => row.label === 'Date of birth');
  if (dobIndex < 0) return details;
  const age = ageLabel(parseDobToIso(details[dobIndex].value), new Date(submittedMillis));
  if (!age) return details;
  const rows = details.slice();
  rows.splice(dobIndex + 1, 0, { label: 'Age', value: age });
  return rows.filter(row => row.label !== 'Age' || row.value?.trim());
}

/** Shape one Firestore doc into the UI Referral, deriving back-compat fields. */
function toReferral(id: string, data: FirebaseFirestore.DocumentData): Referral {
  const stage: ReferralStage = data.stage ?? stageFromStatus(data.status);
  const submittedMillis = toMillis(data.submittedAt) ?? toMillis(data.createdAt);
  const details: ReferralDetail[] = Array.isArray(data.details) ? data.details : [];
  const order =
    typeof data.order === 'number' ? data.order : -(submittedMillis ?? 0);
  return {
    id,
    source: data.source,
    externalId: data.externalId ?? undefined,
    stage,
    status: (data.status as ReferralStatus) ?? statusFromStage(stage),
    order,
    assigneeUid: data.assigneeUid ?? null,
    assigneeName: data.assigneeName ?? null,
    statusUpdatedBy: data.statusUpdatedBy ?? null,
    statusUpdatedByName: data.statusUpdatedByName ?? null,
    providerListSentAt: toIso(data.providerListSentAt),
    providerListSentTo: data.providerListSentTo ?? null,
    clientName: data.clientName ?? '',
    clientEmail: data.clientEmail ?? '',
    clientPhone: data.clientPhone ?? '',
    county: data.county ?? '',
    program: data.program ?? '',
    referrerName: data.referrerName ?? '',
    service: (data.service as ServiceKey | null) ?? null,
    details: data.source === 'hs-website' && submittedMillis !== null ? withIntakeAge(details, submittedMillis) : details,
    submittedAt: toIso(data.submittedAt),
    updatedAt: toIso(data.updatedAt),
    lastOutreachAt: toIso(data.lastOutreachAt),
    nextFollowUp: data.nextFollowUp ?? null,
    patientId: data.patientId ? String(data.patientId) : null,
    convertedAt: toIso(data.convertedAt),
    phoneIntake: data.source === 'phone' && data.phoneIntake ? (data.phoneIntake as PhoneIntake) : null,
    intakeAnswers: data.source !== 'phone' && data.intakeAnswers ? data.intakeAnswers : null,
    attribution: data.attribution ? (data.attribution as VisitAttribution) : null,
  };
}

/** All referrals, newest first. */
export async function listReferrals(): Promise<Referral[]> {
  const snap = await adminDb()
    .collection(COLLECTION)
    .orderBy('submittedAt', 'desc')
    .get();

  // Older referrals stored outreach only in their timelines. Resolve those once
  // in bounded batches. A version precondition protects a concurrent contact.
  const referrals: Referral[] = [];
  for (let start = 0; start < snap.size; start += 20) {
    const batch = snap.docs.slice(start, start + 20);
    referrals.push(...await Promise.all(batch.map(async doc => {
      const data = doc.data();
      if (!Object.hasOwn(data, 'lastOutreachAt')) {
        const contacts = await doc.ref.collection('activity').where('type', '==', 'contact').select('at').get();
        let latest: FirebaseFirestore.Timestamp | null = null;
        for (const contact of contacts.docs) {
          const at = contact.get('at') as FirebaseFirestore.Timestamp | undefined;
          if (at && (!latest || at.toMillis() > latest.toMillis())) latest = at;
        }
        data.lastOutreachAt = latest;
        try {
          await doc.ref.update({ lastOutreachAt: latest }, { lastUpdateTime: doc.updateTime });
        } catch (error) {
          // A concurrent edit or delete wins. The next list read sees its version.
          const code = (error as { code?: number }).code;
          if (code !== 9 && code !== 5) throw error;
        }
      }
      return toReferral(doc.id, data);
    })));
  }
  return referrals;
}

/** A single referral, or null if it doesn't exist. */
export async function getReferral(id: string): Promise<Referral | null> {
  const snap = await adminDb().collection(COLLECTION).doc(id).get();
  if (!snap.exists) return null;
  return toReferral(snap.id, snap.data() as FirebaseFirestore.DocumentData);
}

// --- Activity timeline (subcollection: referrals/{id}/activity) ---

function serializeActivity(
  id: string,
  data: FirebaseFirestore.DocumentData
): ReferralActivity {
  return {
    id,
    type: (data.type as ReferralActivityType) ?? 'note',
    text: data.text ?? '',
    byUid: data.byUid ?? null,
    byName: data.byName ?? 'System',
    byRole: data.byRole ?? null,
    at: toIso(data.at),
    ...(Object.hasOwn(data, 'nextFollowUp') ? { nextFollowUp: data.nextFollowUp } : {}),
  };
}

export interface ActivityWrite {
  type: ReferralActivityType;
  text: string;
  byUid?: string | null;
  byName?: string;
  byRole?: string | null;
}

/** Append an entry to a referral's activity timeline. Exported so sibling
 *  modules (e.g. agency sharing) can record to the same timeline. */
export async function logReferralActivity(referralId: string, entry: ActivityWrite): Promise<void> {
  await adminDb()
    .collection(COLLECTION)
    .doc(referralId)
    .collection('activity')
    .add({
      type: entry.type,
      text: clamp(entry.text, MAX.activityText),
      byUid: entry.byUid ?? null,
      byName: entry.byName ?? 'System',
      byRole: entry.byRole ?? null,
      at: FieldValue.serverTimestamp(),
    });
}

/** Best-effort "created" timeline entry; never blocks the intake write. */
async function logCreated(referralId: string, createdBy?: { caller: AuthedCaller; text: string }): Promise<void> {
  try {
    await logReferralActivity(referralId, createdBy
      ? {
          type: 'created',
          text: createdBy.text,
          byUid: createdBy.caller.uid,
          byName: createdBy.caller.profile.displayName || '',
          byRole: createdBy.caller.role,
        }
      : { type: 'created', text: 'Referral received', byName: 'System' });
  } catch (err) {
    console.error('Referral activity (created) log failed (non-fatal):', err);
  }
}

/** All timeline entries for a referral, newest first. */
export async function listReferralActivity(id: string): Promise<ReferralActivity[]> {
  const snap = await adminDb()
    .collection(COLLECTION)
    .doc(id)
    .collection('activity')
    .orderBy('at', 'desc')
    .get();
  return snap.docs.map((d) => serializeActivity(d.id, d.data()));
}

/** Add a manual note or contact-log entry, returning the created entry. */
export async function addReferralActivity(
  id: string,
  input: { type: 'note' | 'contact'; text: string; nextFollowUp?: string | null },
  caller: AuthedCaller
): Promise<ReferralActivity | null> {
  if (input.type !== 'note' && input.type !== 'contact') {
    throw new Error('Invalid activity type.');
  }
  const text = clamp(input.text ?? '', MAX.activityText);
  if (!text.trim()) throw new Error('Note text is required.');

  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;

  const changeDate = input.nextFollowUp !== undefined;
  if (changeDate && (input.type !== 'contact' || (input.nextFollowUp !== null &&
      (typeof input.nextFollowUp !== 'string' || !isRealISODate(input.nextFollowUp))))) {
    throw new Error('Enter a valid follow-up date.');
  }

  const at = FieldValue.serverTimestamp();
  const entry = {
    type: input.type, text, byUid: caller.uid,
    byName: caller.profile.displayName || '', byRole: caller.role, at,
    ...(changeDate ? { nextFollowUp: input.nextFollowUp } : {}),
  };
  const docRef = ref.collection('activity').doc();
  const batch = adminDb().batch();
  batch.create(docRef, entry);
  batch.update(ref, {
    updatedAt: at,
    ...(input.type === 'contact' ? { lastOutreachAt: at } : {}),
    ...(changeDate ? { nextFollowUp: input.nextFollowUp } : {}),
  });
  const [created] = await batch.commit();
  return serializeActivity(docRef.id, { ...entry, at: created.writeTime });
}

// --- Mutations (board drag, assignment) ---

/**
 * Move a referral to a new stage and/or board position. A stage change is
 * recorded on the activity timeline; a pure reorder (position only) is not, to
 * keep the timeline signal-rich. Returns false if the referral is missing.
 */
export async function moveReferral(
  id: string,
  change: { stage?: ReferralStage; order?: number },
  caller: AuthedCaller
): Promise<boolean> {
  if (change.stage && !REFERRAL_STAGES.includes(change.stage)) {
    throw new Error('Invalid stage.');
  }
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return false;

  const prev = snap.data() as FirebaseFirestore.DocumentData;
  const prevStage: ReferralStage = prev.stage ?? stageFromStatus(prev.status);

  const update: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
    statusUpdatedBy: caller.uid,
    statusUpdatedByName: caller.profile.displayName || '',
  };
  if (typeof change.order === 'number' && Number.isFinite(change.order)) {
    update.order = change.order;
  }
  if (change.stage) {
    update.stage = change.stage;
    update.status = statusFromStage(change.stage);
  }
  // Track when a card entered "Referred Out" so the daily sweep can age it, and
  // clear that clock when it leaves. Only on an actual transition — a reorder
  // within the column must not reset the countdown.
  if (change.stage && change.stage !== prevStage) {
    if (change.stage === 'referred_out') {
      update.referredOutAt = FieldValue.serverTimestamp();
    } else if (prevStage === 'referred_out') {
      update.referredOutAt = null;
    }
  }
  await ref.update(update);

  if (change.stage && change.stage !== prevStage) {
    await logReferralActivity(id, {
      type: 'stage_change',
      text: `Moved from ${STAGE_LABEL[prevStage]} to ${STAGE_LABEL[change.stage]}`,
      byUid: caller.uid,
      byName: caller.profile.displayName || '',
      byRole: caller.role,
    });
  }
  return true;
}

export interface AutoCloseResult {
  /** Referrals currently in the Referred Out stage that were examined. */
  scanned: number;
  /** Referrals moved to Closed by this run. */
  closed: number;
  ids: string[];
}

/**
 * Move referrals that have sat in "Referred Out" for at least `days` days into
 * "Closed", each with a System-actor audit entry so the change is never a
 * mystery (and is reversible — Closed only collapses the card, nothing is
 * deleted). The Referred Out set is small (a terminal stage), so we query by
 * stage and age-filter in memory — no composite index. Entry time is
 * `referredOutAt`; cards predating that field fall back to `updatedAt` then
 * `submittedAt`, so legacy referrals still age out. Driven by the daily cron.
 */
export async function autoCloseStaleReferredOut(
  days: number = REFERRED_OUT_AUTO_CLOSE_DAYS
): Promise<AutoCloseResult> {
  const nowMs = Date.now();
  const snap = await adminDb()
    .collection(COLLECTION)
    .where('stage', '==', 'referred_out')
    .get();

  const ids: string[] = [];
  for (const doc of snap.docs) {
    const data = doc.data();
    const enteredMs =
      toMillis(data.referredOutAt) ?? toMillis(data.updatedAt) ?? toMillis(data.submittedAt);
    if (!isStaleReferredOut(enteredMs, nowMs, days)) continue;

    await doc.ref.update({
      stage: 'closed' as ReferralStage,
      status: statusFromStage('closed'),
      referredOutAt: null,
      statusUpdatedBy: null,
      statusUpdatedByName: 'System',
      updatedAt: FieldValue.serverTimestamp(),
    });
    await logReferralActivity(doc.id, {
      type: 'stage_change',
      text: `Auto-closed after ${days} days in ${STAGE_LABEL.referred_out}`,
      byUid: null,
      byName: 'System',
      byRole: 'system',
    });
    ids.push(doc.id);
  }

  return { scanned: snap.size, closed: ids.length, ids };
}

/**
 * Move a referral to "Referred Out" because it was just shared with a partner
 * agency (the share is the handoff). No-op — returns false — if it's already in
 * a terminal stage (Referred Out or Closed), so re-sharing never un-closes a
 * card or restamps an existing handoff. The move is logged like any other (via
 * moveReferral) and credited to the sharing user.
 */
export async function referOutOnShare(referralId: string, caller: AuthedCaller): Promise<boolean> {
  const snap = await adminDb().collection(COLLECTION).doc(referralId).get();
  if (!snap.exists) return false;
  const data = snap.data() as FirebaseFirestore.DocumentData;
  const stage = (data.stage ?? stageFromStatus(data.status)) as ReferralStage;
  if (stage === 'referred_out' || stage === 'closed') return false;
  return moveReferral(referralId, { stage: 'referred_out' }, caller);
}

/**
 * Record that the family was given the GAPP provider list (Appendix P) because
 * no partner agency matched: stamp the referral, log the activity, and move the
 * card to Referred Out (unless already terminal). The email itself is sent by
 * the route BEFORE this runs — a failed send must not leave a "sent" record.
 * `email` is '' for the no-email-on-file path (staff copied the link instead).
 */
export async function recordProviderListSent(
  referralId: string,
  email: string,
  caller: AuthedCaller
): Promise<{ ok: boolean; moved: boolean }> {
  const ref = adminDb().collection(COLLECTION).doc(referralId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, moved: false };

  await ref.update({
    providerListSentAt: FieldValue.serverTimestamp(),
    providerListSentTo: clamp(email, MAX.email),
    providerListSentBy: caller.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await logReferralActivity(referralId, {
    type: 'share',
    text: email
      ? `GAPP provider list emailed to family (${email})`
      : 'GAPP provider list given to family (no email on file)',
    byUid: caller.uid,
    byName: caller.profile.displayName || '',
    byRole: caller.role,
  });

  const moved = await referOutOnShare(referralId, caller);
  return { ok: true, moved };
}

/**
 * Hard-delete a referral, but first snapshot it (plus its activity timeline and
 * any share links) into `deletedReferrals/{id}` so the deletion is forensically
 * recoverable and audited — mirroring the progress-note deletion pattern. The
 * snapshot + deletes run as one batch so we never lose the audit trail. Admin
 * gates this at the route. Returns false if the referral is missing.
 */
export async function deleteReferral(id: string, caller: AuthedCaller): Promise<boolean> {
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return false;

  const [activitySnap, sharesSnap] = await Promise.all([
    ref.collection('activity').get(),
    adminDb().collection('referralShares').where('referralId', '==', id).get(),
  ]);
  const activity = activitySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const shares = sharesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const batch = adminDb().batch();
  batch.set(adminDb().collection('deletedReferrals').doc(id), {
    referral: snap.data() || {},
    activity,
    shares,
    originalId: id,
    deletedAt: FieldValue.serverTimestamp(),
    deletedBy: caller.uid,
    deletedByName: caller.profile.displayName || caller.email || '',
    deletedByRole: caller.role,
  });
  batch.delete(ref);
  for (const d of sharesSnap.docs) batch.delete(d.ref);
  await batch.commit();

  // Clean up the activity subcollection (not covered by the batch delete of the
  // parent). Best-effort: the snapshot already captured it.
  try {
    await adminDb().recursiveDelete(ref);
  } catch {
    /* ignore */
  }
  return true;
}

const SERVICE_ACTIVITY_LABEL: Record<ServiceKey, string> = {
  nursing: 'Skilled Nursing',
  pss: 'Personal Support Services (PSS)',
  behavioral: 'Behavioral Support Aide Services (BSS)',
};

/**
 * Set (or, with null, clear) the GAPP service line on a referral.
 *
 * The line is inferred at intake, but the inference only sees what the family
 * answered — and it sees nothing at all on referrals taken before the structured
 * form existed, where the diagnosis is free text the board never reads. Without
 * a manual override there is no way to tell the board that an autism referral
 * filed as "hands-on personal care" is really a behavioral case.
 *
 * Passing null clears the override, putting the card back on the fallback in
 * serviceForReferral() (the "Primary care need" row).
 */
export async function setReferralService(
  id: string,
  service: ServiceKey | null,
  caller: AuthedCaller
): Promise<boolean> {
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return false;

  const prev = snap.data() as FirebaseFirestore.DocumentData;
  const prevService: ServiceKey | null = prev.service ?? null;
  if (prevService === service) return true; // no-op; don't log a non-change

  await ref.update({
    service,
    updatedAt: FieldValue.serverTimestamp(),
    statusUpdatedBy: caller.uid,
    statusUpdatedByName: caller.profile.displayName || '',
  });

  await logReferralActivity(id, {
    type: 'service_change',
    text: service
      ? `Care need set to ${SERVICE_ACTIVITY_LABEL[service]}`
      : 'Care need cleared (back to what the family selected)',
    byUid: caller.uid,
    byName: caller.profile.displayName || '',
    byRole: caller.role,
  });
  return true;
}

/** Assign (or, with null, unassign) a referral to a staff member. */
export async function assignReferral(
  id: string,
  assignee: { uid: string; name: string } | null,
  caller: AuthedCaller
): Promise<boolean> {
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return false;

  const prev = snap.data() as FirebaseFirestore.DocumentData;
  const prevUid: string | null = prev.assigneeUid ?? null;
  const nextUid = assignee?.uid ?? null;

  await ref.update({
    assigneeUid: nextUid,
    assigneeName: assignee?.name ?? null,
    updatedAt: FieldValue.serverTimestamp(),
    statusUpdatedBy: caller.uid,
    statusUpdatedByName: caller.profile.displayName || '',
  });

  if (prevUid !== nextUid) {
    await logReferralActivity(id, {
      type: 'assignment',
      text: assignee ? `Assigned to ${assignee.name.trim() || 'a team member'}` : 'Unassigned',
      byUid: caller.uid,
      byName: caller.profile.displayName || '',
      byRole: caller.role,
    });
  }
  return true;
}

// --- Phone referrals (logged by staff from a call) ---

/** The referral fields a phone referral's answers become (create and edit). */
export function phoneReferralRecord(input: PhoneReferralInput, today: string, takenByName: string) {
  return {
    clientName: clamp(input.clientName.trim(), MAX.name),
    clientEmail: clamp(input.callerEmail.trim(), MAX.email),
    clientPhone: clamp(formatPhone(input.callerPhone), MAX.phone),
    county: clamp(input.county, MAX.county),
    program: clamp(programLabel(input.program), MAX.program),
    referrerName: clamp(input.callerName.trim(), MAX.referrer),
    service: (input.service || null) as ServiceKey | null,
    details: normalizeDetails(phoneReferralDetails(input, today, takenByName)),
    phoneIntake: toPhoneIntake(input),
  };
}

export type PhoneEditResult =
  | { ok: true; changed: string[] }
  | { ok: false; status: number; error: string };

/**
 * Correct a phone referral: re-derive every field from the edited answers and
 * note on the timeline which ones changed. Only phone referrals (the website
 * ones carry the family's own words), and not once a client record exists,
 * since the record was built from these answers and would silently diverge.
 */
export async function updatePhoneReferral(
  id: string,
  input: PhoneReferralInput,
  today: string,
  caller: AuthedCaller
): Promise<PhoneEditResult> {
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, error: 'Referral not found.' };
  const prev = snap.data() as FirebaseFirestore.DocumentData;
  if (prev.source !== 'phone') return { ok: false, status: 400, error: 'Only phone referrals can be edited.' };
  if (prev.patientId) {
    return { ok: false, status: 409, error: 'This referral already has a client record. Make corrections on the client’s record instead.' };
  }
  const record = phoneReferralRecord(input, today, String(prev.takenByName || ''));
  const changed = changedPhoneIntakeFields(prev.phoneIntake, record.phoneIntake);
  if (changed.length === 0) return { ok: true, changed };
  await ref.update({
    ...record,
    updatedAt: FieldValue.serverTimestamp(),
    statusUpdatedBy: caller.uid,
    statusUpdatedByName: caller.profile.displayName || '',
  });
  await logReferralActivity(id, {
    type: 'note',
    text: `Phone referral edited: ${changed.join(', ')}.`,
    byUid: caller.uid,
    byName: caller.profile.displayName || '',
    byRole: caller.role,
  });
  return { ok: true, changed };
}

// --- Website referrals: correcting details the screening never reads ---

export type DetailsEditResult =
  | { ok: true; changed: number }
  | { ok: false; status: number; error: string; fieldErrors?: Record<string, string>; refused?: string };

/**
 * Correct a website referral's contact details, Medicaid ID, address,
 * physician, insurance, or notes (the fields in referralEditShared). Every
 * other answer and every ⚠ flag is kept as the family submitted it, so the
 * GAPP screening's result can't change. Old and new values go on the timeline.
 */
export async function updateWebsiteReferralDetails(
  id: string,
  values: Record<string, string>,
  caller: AuthedCaller,
  /** Screened answers to change (see screenedAnswers.ts); re-screened first. */
  screened: Partial<ScreenedAnswers> = {},
  /** A missing date of birth on an old referral (YYYY-MM-DD); see canAddLegacyDob. */
  legacyDob = ''
): Promise<DetailsEditResult> {
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, error: 'Referral not found.' };
  const prev = snap.data() as FirebaseFirestore.DocumentData;
  if (!isEditableSource(String(prev.source))) {
    return { ok: false, status: 400, error: 'Only website referrals are edited here.' };
  }
  if (prev.patientId) {
    return { ok: false, status: 409, error: 'This referral already has a client record. Make corrections on the client’s record instead.' };
  }
  const specs = editFieldsFor(prev.source);
  const current = {
    clientName: String(prev.clientName ?? ''),
    referrerName: String(prev.referrerName ?? ''),
    clientPhone: String(prev.clientPhone ?? ''),
    clientEmail: String(prev.clientEmail ?? ''),
    county: String(prev.county ?? ''),
    details: Array.isArray(prev.details) ? (prev.details as ReferralDetail[]) : [],
  };
  // Only keys this source allows; anything else in the body is ignored.
  const allowed: Record<string, string> = {};
  for (const sp of specs) if (typeof values[sp.key] === 'string') allowed[sp.key] = values[sp.key];
  const fieldErrors = validateEdits(specs.filter((sp) => sp.key in allowed), allowed, currentEditValues(current, specs));
  if (Object.keys(fieldErrors).length) {
    return { ok: false, status: 400, error: Object.values(fieldErrors)[0], fieldErrors };
  }
  // Screened answers: only on a referral that kept the family's answers, and
  // only if the website would accept the edited answers. Refused exactly as
  // the website refuses, with its message; nothing is written.
  const screenedEdits: Partial<ScreenedAnswers> = {};
  for (const k of SCREENED_ORDER) if (typeof screened[k] === 'string') screenedEdits[k] = String(screened[k]).trim();
  let screenedResult: { answers: unknown; changes: { label: string; from: string; to: string }[]; service: ServiceKey | null } | null = null;
  if (Object.keys(screenedEdits).length) {
    const answers = prev.intakeAnswers as Parameters<typeof readScreened>[1] | undefined;
    if (!answers) {
      return { ok: false, status: 409, error: 'This referral came in before the website saved its answers, so these answers can’t be changed here. Have the family submit the form again.' };
    }
    const before = readScreened(prev.source, answers);
    const nextAnswers = writeScreened(prev.source, answers, screenedEdits);
    const after = readScreened(prev.source, nextAnswers);
    const changes = screenedChanges(before, after);
    if (changes.length) {
      const invalid = screenedValidation(prev.source, nextAnswers);
      if (Object.keys(invalid).length) {
        const fe = Object.fromEntries(Object.entries(invalid).map(([k, v]) => [`screened:${k}`, String(v)]));
        return { ok: false, status: 400, error: Object.values(fe)[0], fieldErrors: fe };
      }
      const refusal = refusalFor(prev.source, nextAnswers);
      if (refusal) return { ok: false, status: 422, error: refusal.reason, refused: refusal.code };
      const rebuilt = buildFor(prev.source, nextAnswers);
      current.details = mergeScreenedRows(current.details, rebuilt.details);
      screenedResult = {
        answers: nextAnswers,
        changes,
        service: serviceAfterEdit((prev.service as ServiceKey | null) ?? null, buildFor(prev.source, answers), rebuilt),
      };
    }
  }

  // A missing date of birth on an old referral: filled in once, never changed.
  const dobChanges: { label: string; from: string; to: string }[] = [];
  const dob = legacyDob.trim();
  if (dob) {
    if (!canAddLegacyDob({ details: current.details, intakeAnswers: prev.intakeAnswers })) {
      return { ok: false, status: 409, error: 'This referral already has a date of birth, or kept the family’s answers. Change it under Screened Answers if the form shows them.' };
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const dobError = validateLegacyDob(dob, today);
    if (dobError) return { ok: false, status: 400, error: dobError, fieldErrors: { legacyDob: dobError } };
    current.details = addLegacyDob(current.details, dob, today);
    dobChanges.push({ label: 'Date of birth', from: '', to: formatDateUS(dob) });
  }

  const { top, details, changes: detailChanges } = applyEdits(current, specs, allowed);
  const changes = [...(screenedResult?.changes ?? []), ...dobChanges, ...detailChanges];
  if (changes.length === 0) return { ok: true, changed: 0 };
  await ref.update({
    ...(top.clientName !== undefined ? { clientName: clamp(top.clientName, MAX.name) } : {}),
    ...(top.referrerName !== undefined ? { referrerName: clamp(top.referrerName, MAX.referrer) } : {}),
    ...(top.clientPhone !== undefined ? { clientPhone: clamp(top.clientPhone, MAX.phone) } : {}),
    ...(top.clientEmail !== undefined ? { clientEmail: clamp(top.clientEmail, MAX.email) } : {}),
    ...(top.county !== undefined ? { county: clamp(top.county, MAX.county) } : {}),
    details: normalizeDetails(details),
    ...(screenedResult ? { intakeAnswers: firestoreSafe(screenedResult.answers), service: screenedResult.service } : {}),
    updatedAt: FieldValue.serverTimestamp(),
    statusUpdatedBy: caller.uid,
    statusUpdatedByName: caller.profile.displayName || '',
  });
  await logReferralActivity(id, {
    type: 'note',
    text: describeEdits(changes),
    byUid: caller.uid,
    byName: caller.profile.displayName || '',
    byRole: caller.role,
  });
  return { ok: true, changed: changes.length };
}
