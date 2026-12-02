import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import { buildMarAdminFields, cleanTimeLabels, measurementFields, parseValueOptions, DEFAULT_ML_VALUE_OPTIONS } from './marShared';
import type { MarChangeKind, RegimenField } from './marShared';
import { parseSlidingScale, SLIDING_SCALE_DOSE_LABEL, type SlidingScaleRow } from './slidingScale';

// Re-exported so UI code can keep importing these from '@/lib/mar' alongside
// the order types; they live in marShared because the server-only med-change
// route needs them and must not pull in the client Firebase SDK.
export { parseValueOptions, DEFAULT_ML_VALUE_OPTIONS };
export type { MarChangeKind, RegimenField };

/**
 * MAR standing medication orders. One doc per medication per client in the
 * top-level `marOrders` collection, linked by patientId (mirrors how
 * progressNotes link to patients). The order is the regimen built by an
 * admin/supervisor; nurses document administrations against it (Phase 3).
 *
 * Orders are never lossily mutated: a dose/schedule change is a DISCONTINUE
 * (status + endDate) plus a NEW order, so the historical regimen is preserved.
 * A month's MAR materializes from the orders active during that month plus that
 * month's administration entries, which is why standing orders "roll forward".
 */
/**
 * 'voided' = the change that created this order was reverted, so the order is
 * treated as never having existed: it is kept for the audit trail but filtered
 * out of every MAR view (grid, PDF, order lists).
 *
 * LEGACY, READ-ONLY: the admin revert feature that produced voided orders was
 * removed in Aug 2026 (nurses fix mistakes directly — void/amend a dose, or
 * correct/discontinue the order — and revert was staff-only, so it served no
 * one). Nothing writes 'voided' any more, but orders reverted before then
 * still carry it, so every read path MUST keep filtering it out. Dropping the
 * filter would resurrect a withdrawn medication onto a live MAR.
 */
export type MarOrderStatus = 'active' | 'discontinued' | 'voided';

export interface MarOrder {
  id?: string;
  patientId: string;
  medName: string;
  dose: string; // amount, e.g. "10" or "1.5"
  units: string; // e.g. "mg", "mL", "tablet(s)"
  route: string;
  frequencyLabel: string; // free text, e.g. "BID", "Every morning"
  scheduledTimes: string[]; // 'HH:MM' 24h slots; empty for PRN
  /**
   * Meal anchors for scheduled times, keyed by the 'HH:MM' slot: "Before
   * Breakfast", "Before Lunch", "Before Dinner", "At Bedtime". The slot keeps
   * a clock time (the client's usual time for that meal) so due / late colors,
   * shift-window gates, and dose slot keys keep working; the anchor is shown
   * with the time wherever the time is shown. See TIME_ANCHORS in marShared.
   */
  timeLabels?: Record<string, string>;
  /**
   * Sliding-scale dosing (insulin by blood glucose). When present, the order
   * has no fixed dose: `dose` reads "Per sliding scale" and each charted dose
   * records the meter reading, what the scale called for, and the units
   * actually given. A regimen field: editing the scale is a dose change. See
   * slidingScale.ts.
   */
  slidingScale?: SlidingScaleRow[];
  isPRN: boolean;
  /**
   * PRN only: how often the med MAY be given when needed — "Every 4 hours
   * (Q4H)" for an order written "Q4H PRN". Blank when the order sets no
   * interval, and always blank on scheduled orders. describeFrequency() in
   * marShared renders it with the label wherever the frequency is shown.
   */
  prnFrequencyLabel?: string;
  // Structured "what is this for" (e.g. "Moderate pain", "Fever > 101"). Most
  // important for PRN orders, where the nurse documents WHY each dose was given
  // against this standing indication. Snapshotted onto each administration.
  indication?: string;
  /**
   * Turns this row into a MEASUREMENT rather than a dose: the nurse records a
   * number ("Gastric residual", mL) instead of confirming an amount given.
   * Presence of valueLabel is what marks the order as a check, so dose and
   * units stop being required on it. Requested by the RN supervisor, who wants
   * gastric residual charted alongside the tube's other MAR entries rather
   * than on the treatment record.
   */
  valueLabel?: string;
  valueUnit?: string;
  /**
   * Allowed readings, rendered as a DROPDOWN at charting time. A free-text box
   * for a clinical measurement invites a finger slip (300 for 30 on a gastric
   * residual is the difference between continuing a feed and holding it), so
   * the order defines what may be recorded and the nurse picks from it. Empty
   * falls back to a constrained numeric input.
   */
  valueOptions?: string[];
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // null/undefined = ongoing
  // Date on the most recent SIGNED physician order backing this med (D.1
  // requires one dated within the past year). '' = fall back to startDate.
  // Updated by the RN when a renewal comes in; drives the currency tile.
  orderSignedDate?: string;
  orderingPhysician?: string;
  // Author explicitly flagged the ordering physician as unknown at entry time
  // (follow-up queue: the RN fills the real name in later, clearing this).
  // Display code should use physicianAttributionPending() from marShared,
  // which also treats legacy junk values ("N/A") as pending.
  physicianPending?: boolean;
  /**
   * Administration PARAMETERS from the physician's order: the conditions the
   * nurse must check before giving, and when to hold ("Hold if SBP > 140 or
   * HR < 60. Check BP/HR before each dose."). Distinct from `notes` (general
   * instructions) because parameters must be in the nurse's face at charting
   * time: every dose-charting surface (grid modal, progress-note card) shows
   * them and a GIVEN dose requires an explicit "parameters checked"
   * acknowledgment, snapshotted onto the administration. A correction-side
   * field: editing it never starts a new regimen.
   */
  parameters?: string;
  notes?: string;
  status: MarOrderStatus;
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  createdByRole?: string;
  lastEditedAt?: unknown;
  lastEditedBy?: string;
  lastEditedByName?: string;
  discontinuedAt?: unknown;
  discontinuedBy?: string;
  discontinuedByName?: string;
  discontinueReason?: string;
  // Med-change linkage, written by the apply flow: a change discontinues the
  // old order (supersededByOrderId -> its replacement) and creates a new one
  // (supersedesOrderId -> what it replaced) on the same effective date.
  supersedesOrderId?: string;
  supersededByOrderId?: string;
  /** Set when this order came in by telephone: the verbalOrders record, and
   *  whether the physician's signature is still outstanding. Cleared to false
   *  (and orderSignedDate filled) when the signed copy is received. */
  verbalOrderId?: string;
  verbalOrderPending?: boolean;
  /** The verbal order behind this med was cancelled before it was signed, so
   *  the office should review whether the med should stay. */
  verbalOrderCancelled?: boolean;
}

// Who is performing the write (stamped onto the doc for the audit trail).
export interface MarActor {
  uid: string;
  displayName: string;
  role: string;
}

// The editable fields a staff member sets when creating or editing an order.
export interface MarOrderInput {
  medName: string;
  dose: string;
  units: string;
  route: string;
  frequencyLabel: string;
  scheduledTimes: string[];
  timeLabels?: Record<string, string>;
  slidingScale?: SlidingScaleRow[];
  isPRN: boolean;
  prnFrequencyLabel?: string;
  indication?: string;
  valueLabel?: string;
  valueUnit?: string;
  valueOptions?: string[] | string;
  startDate: string;
  endDate?: string | null;
  orderSignedDate?: string;
  orderingPhysician?: string;
  physicianPending?: boolean;
  parameters?: string;
  notes?: string;
}

/** True when this order records a measurement rather than an amount given. */
export function orderRecordsValue(order: { valueLabel?: string }): boolean {
  return !!(order.valueLabel || '').trim();
}

// PRN orders carry no scheduled times; normalize so the stored shape is
// consistent and free of undefined (Firestore rejects undefined values).
function normalizeInput(input: MarOrderInput) {
  const scheduledTimes = input.isPRN
    ? []
    : Array.from(new Set(input.scheduledTimes.filter(Boolean))).sort();
  // A sliding-scale order has no fixed dose and is never a check-style order.
  const slidingScale = parseSlidingScale(input.slidingScale);
  const scaled = slidingScale.length > 0;
  return {
    medName: input.medName.trim(),
    dose: scaled ? SLIDING_SCALE_DOSE_LABEL : input.dose.trim(),
    units: scaled ? '' : input.units.trim(),
    route: input.route.trim(),
    frequencyLabel: input.frequencyLabel.trim(),
    scheduledTimes,
    timeLabels: cleanTimeLabels(input.timeLabels, scheduledTimes, input.isPRN),
    slidingScale,
    isPRN: input.isPRN,
    prnFrequencyLabel: input.isPRN ? input.prnFrequencyLabel?.trim() ?? '' : '',
    indication: input.indication?.trim() ?? '',
    valueLabel: scaled ? '' : input.valueLabel?.trim() ?? '',
    valueUnit: scaled ? '' : input.valueUnit?.trim() ?? '',
    valueOptions: scaled ? [] : parseValueOptions(input.valueOptions),
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    orderSignedDate: input.orderSignedDate?.trim() ?? '',
    orderingPhysician: input.orderingPhysician?.trim() ?? '',
    physicianPending: input.physicianPending === true,
    parameters: input.parameters?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
  };
}

/**
 * All medication orders for a client (active first, then by medication name).
 * Sorted client-side to avoid requiring a composite Firestore index.
 */
export async function getMarOrders(patientId: string): Promise<MarOrder[]> {
  try {
    return await getMarOrdersStrict(patientId);
  } catch (error) {
    console.error('Error fetching MAR orders:', error);
    return [];
  }
}

/** Like getMarOrders but THROWS on a fetch failure. For callers (the
 *  requires-MAR submit gate) that must distinguish "this client has no orders"
 *  from "the check itself failed" — swallowing to [] there would block a note
 *  over a network blip. */
export async function getMarOrdersStrict(patientId: string): Promise<MarOrder[]> {
  const ref = collection(db, 'marOrders');
  const q = query(ref, where('patientId', '==', patientId));
  const snap = await getDocs(q);
  const orders = (snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarOrder[])
    // A voided order was created by a change that has since been reverted; it
    // is audit history, not part of the record. Filtered here so every screen
    // reading orders (grid, order lists, dashboard) drops it consistently.
    .filter((o) => o.status !== 'voided');
  return orders.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return (a.medName || '').localeCompare(b.medName || '');
  });
}

/** Create a new active medication order. Returns the new doc id. */
export async function addMarOrder(
  patientId: string,
  input: MarOrderInput,
  actor: MarActor,
): Promise<string> {
  try {
    const ref = collection(db, 'marOrders');
    const docRef = await addDoc(ref, {
      patientId,
      ...normalizeInput(input),
      status: 'active' as MarOrderStatus,
      createdAt: serverTimestamp(),
      createdBy: actor.uid,
      createdByName: actor.displayName,
      createdByRole: actor.role,
    });
    return docRef.id;
  } catch (error) {
    console.error('Error adding MAR order:', error);
    throw error;
  }
}

/** Edit an order's fields in place (typo/detail corrections). */
export async function updateMarOrder(
  id: string,
  input: MarOrderInput,
  actor: MarActor,
): Promise<void> {
  try {
    const ref = doc(db, 'marOrders', id);
    await updateDoc(ref, {
      ...normalizeInput(input),
      lastEditedAt: serverTimestamp(),
      lastEditedBy: actor.uid,
      lastEditedByName: actor.displayName,
    });
  } catch (error) {
    console.error('Error updating MAR order:', error);
    throw error;
  }
}

/**
 * Whether an order applies on a given date (YYYY-MM-DD): it must be active and
 * the date must fall on/after its start and on/before its end (if any). Used to
 * decide which meds a nurse is due to document for a shift's date of service.
 */
export function orderAppliesOn(order: MarOrder, date: string): boolean {
  if (order.status !== 'active') return false;
  if (!date) return true;
  if (order.startDate && date < order.startDate) return false;
  if (order.endDate && date > order.endDate) return false;
  return true;
}

/**
 * One append-only administration event: a nurse recording that a scheduled (or
 * PRN) dose was given, held, or refused, and by whom. Written once at note
 * submit; never edited or deleted (a correction is a new entry). Med details are
 * snapshotted so the record stays accurate even if the order later changes.
 */
export type AdminStatus = 'given' | 'held' | 'refused';

export interface MarAdministration {
  id?: string;
  patientId: string;
  orderId: string;
  medNameSnapshot: string;
  doseSnapshot: string;
  unitsSnapshot: string;
  routeSnapshot: string;
  indicationSnapshot?: string; // the order's "what for" at the time of this dose
  // The order's administration parameters (hold / check-before-giving
  // criteria) at the time of this dose, and whether the documenter confirmed
  // she checked them before a GIVEN dose. Both blank/false when the order has
  // no parameters; parametersChecked is forced false on held/refused doses.
  parametersSnapshot?: string;
  parametersChecked?: boolean;
  // A given dose someone other than the nurse administered, where the
  // documenter recorded that the parameters were NOT checked first.
  parametersNotChecked?: boolean;
  // The reading(s) the nurse checked against the parameters ("BP 116/74,
  // HR 72") for a given OR held dose, so the record shows what the decision
  // was based on. Blank when the order has no parameters.
  parametersReading?: string;
  // Measurement recorded against a check-style order (see MarOrder.valueLabel):
  // the number the nurse read, e.g. a 30 mL gastric residual. Empty on ordinary
  // dose administrations. The label/unit are snapshotted alongside so the
  // reading stays interpretable if the order is later edited.
  value?: string;
  valueLabelSnapshot?: string;
  valueUnitSnapshot?: string;
  // Sliding-scale dose (see MarOrder.slidingScale): the meter reading in
  // mg/dL, the units the scale called for at that reading, the matched range
  // in words, and (only when the amount given differs from the scale) why.
  // On a given sliding-scale dose, doseSnapshot is the units actually given.
  glucoseReading?: string;
  scaleDose?: string;
  scaleRangeSnapshot?: string;
  scaleDeviationReason?: string;
  date: string; // YYYY-MM-DD (date of service)
  scheduledTime: string; // 'HH:MM' or 'PRN'
  status: AdminStatus;
  administeredByType: string; // 'nurse' | 'family' | 'responsibleParty' | 'self' | 'proxy'
  administratorName: string; // who physically gave it, when not the documenting nurse
  actualTime: string;
  initials: string;
  reason: string; // why held / refused, and why-given for a PRN dose
  // PRN effectiveness follow-up ("what happened" after the dose): the third leg
  // of the why-given -> given -> result loop. Empty until recorded. Write-once
  // via /api/mar/outcome when charted from the grid (corrections go through the
  // amend flow); outcomeBy/At stamp who recorded it and when, since that can be
  // a later visit than the dose itself.
  outcome?: string;
  outcomeBy?: string;
  outcomeByName?: string;
  outcomeAt?: unknown;
  // D.4.d proof trail: the documenter attested (at documentation time) that
  // the prescriber was notified of this held/refused dose. Absent/false on
  // given doses. A later notification is recorded via the amend flow.
  prescriberNotified?: boolean;
  sourceNoteId: string; // the progress note this was documented on
  documentedBy: string; // signed-in RN/LPN who recorded it
  documentedByName: string;
  documentedByCredential: string;
  // Amendment trail. A correction is a NEW administration doc that SUPERSEDES an
  // earlier one (the original is never edited or deleted): `amends` is the
  // superseded doc's id and `amendmentReason` records why. The amender signs the
  // new doc via documentedBy*/`at`, so the chain carries who-changed-what-when.
  amends?: string;
  // The grid modal's no-note-on-file personal attestation admitted this
  // nurse-given dose (no progress note dated that day existed at charting
  // time). Persisted so review surfaces can show which control admitted it.
  noNoteAttestation?: boolean;
  amendmentReason?: string;
  // Entered-in-error trail (the dose twin of a voided ORDER, see MarOrderStatus):
  // a mis-click charted a dose that never belonged on the record (wrong slot,
  // wrong day, wrong client), so amending its status would still leave a false
  // row. Voiding stamps who/when/why on the doc itself (Admin SDK only; the
  // client update rule stays false), keeps it for the audit trail, and every
  // live view drops it via resolveCurrentAdministrations so the slot reopens.
  voided?: boolean;
  voidedAt?: unknown;
  voidedBy?: string;
  voidedByName?: string;
  voidReason?: string;
  at?: unknown;
}

// The per-row data the submit handler hands to writeMarAdministrations.
export interface MarAdministrationDraft {
  patientId: string; // pinned so writeMarAdministrations can re-assert ownership
  orderId: string;
  medName: string;
  dose: string;
  units: string;
  route: string;
  scheduledTime: string;
  status: AdminStatus;
  administeredByType: string;
  administratorName: string;
  actualTime: string;
  /** Ignored at write time — initials are derived from the documenter's
   *  profile name in buildMarAdminFields. Kept optional for draft compat. */
  initials?: string;
  reason: string;
  isPRN: boolean; // a PRN given dose keeps its reason (why it was given)
  indication: string; // the order's standing indication, snapshotted
  parameters?: string; // the order's administration parameters, snapshotted
  parametersChecked?: boolean; // given dose: documenter confirmed she checked them
  parametersNotChecked?: boolean; // dose given by someone else: parameters were not checked
  parametersReading?: string; // given/held: the reading checked against the parameters
  outcome?: string; // PRN effectiveness/result, when known at write time
  prescriberNotified?: boolean; // held/refused: documenter notified the prescriber
  value?: string; // measurement, for a check-style order (e.g. gastric residual)
  valueLabel?: string;
  valueUnit?: string;
  // Sliding-scale dose: reading, what the scale called for, and why the amount
  // given differs (when it does). `dose` carries the units actually given.
  glucoseReading?: string;
  scaleDose?: string;
  scaleRange?: string;
  scaleDeviationReason?: string;
  // Grid modal only: the nurse checked the no-note-on-file personal
  // attestation, persisted so the record shows which control admitted it.
  noNoteAttestation?: boolean;
}

export interface MarDocumenter {
  uid: string;
  name: string;
  credential: string;
}

/**
 * Write a batch of append-only administration entries for one note. All-or-
 * nothing among themselves. The Firestore rule pins documentedBy to the caller
 * and requires `at == request.time`, which serverTimestamp() satisfies on commit.
 */
export async function writeMarAdministrations(
  records: MarAdministrationDraft[],
  meta: { patientId: string; date: string; sourceNoteId: string; documenter: MarDocumenter },
): Promise<void> {
  if (records.length === 0) return;
  // Defense in depth against the cross-note dose leak: only write records that
  // belong to THIS note's client. The submit harvest already filters by
  // patientId (and session id), so in normal operation this drops nothing; it
  // is a structural backstop so a mark stamped for another client can never
  // ride along even if an upstream filter regresses. A record with no pinned
  // patientId (legacy draft) is trusted to meta.patientId.
  const safe = records.filter((r) => !r.patientId || r.patientId === meta.patientId);
  if (safe.length !== records.length) {
    console.error(
      `writeMarAdministrations: dropped ${records.length - safe.length} dose mark(s) not belonging to client ${meta.patientId}`,
    );
  }
  if (safe.length === 0) return;
  try {
    const batch = writeBatch(db);
    const col = collection(db, 'marAdministrations');
    for (const r of safe) {
      batch.set(doc(col), { ...buildMarAdminFields(r, meta), at: serverTimestamp() });
    }
    await batch.commit();
  } catch (error) {
    console.error('Error writing MAR administrations:', error);
    throw error;
  }
}

/** All administrations documented for a client on one calendar day (any nurse,
 *  any note). Powers the "already given" indicator and the medication chart's
 *  day view. Equality-only query (no composite index); fails open to [] when
 *  the caller isn't yet on the client's care team. */
export async function getAdministrationsForDay(
  patientId: string,
  date: string,
): Promise<MarAdministration[]> {
  try {
    return await getAdministrationsForDayStrict(patientId, date);
  } catch (error) {
    console.error('Error fetching day administrations:', error);
    return [];
  }
}

/** Throwing variant of getAdministrationsForDay, for the requires-MAR submit
 *  gate: a failed fetch must skip the gate, not masquerade as "nothing
 *  documented today" (which would demand doses another nurse already gave). */
export async function getAdministrationsForDayStrict(
  patientId: string,
  date: string,
): Promise<MarAdministration[]> {
  const ref = collection(db, 'marAdministrations');
  const q = query(ref, where('patientId', '==', patientId), where('date', '==', date));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarAdministration[];
}

/** Whether an order's active window overlaps a date range at all; used to
 *  decide which meds belong on a month's MAR (discontinued orders still show
 *  for the days they applied). */
export function orderOverlapsRange(order: MarOrder, start: string, end: string): boolean {
  if (order.startDate && order.startDate > end) return false;
  if (order.endDate && order.endDate < start) return false;
  return true;
}

/** All administrations for a client within a date range (inclusive). Backs the
 *  monthly MAR grid. Requires the (patientId, date) composite index. */
export async function getAdministrationsForRange(
  patientId: string,
  start: string,
  end: string,
): Promise<MarAdministration[]> {
  try {
    const ref = collection(db, 'marAdministrations');
    const q = query(
      ref,
      where('patientId', '==', patientId),
      where('date', '>=', start),
      where('date', '<=', end),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarAdministration[];
  } catch (error) {
    console.error('Error fetching range administrations:', error);
    return [];
  }
}

/** Recent administration history for one medication order (the per-med
 *  timeline). Sorted newest first client-side; callers slice to taste. */
export async function getAdministrationsForOrder(
  patientId: string,
  orderId: string,
): Promise<MarAdministration[]> {
  try {
    const ref = collection(db, 'marAdministrations');
    const q = query(ref, where('patientId', '==', patientId), where('orderId', '==', orderId));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarAdministration[];
    return items.sort((a, b) => {
      const byDate = (b.date || '').localeCompare(a.date || '');
      if (byDate !== 0) return byDate;
      return (b.actualTime || '').localeCompare(a.actualTime || '');
    });
  } catch (error) {
    console.error('Error fetching order administrations:', error);
    return [];
  }
}

/** Administrations recorded on a given progress note (for read-back in edit mode). */
export async function getMarAdministrationsByNote(sourceNoteId: string): Promise<MarAdministration[]> {
  try {
    const ref = collection(db, 'marAdministrations');
    const q = query(ref, where('sourceNoteId', '==', sourceNoteId));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarAdministration[];
  } catch (error) {
    console.error('Error fetching MAR administrations:', error);
    return [];
  }
}

/**
 * Discontinue an order going forward. Sets status + endDate (never deletes) so
 * the order still appears on the days it applied and the history is preserved.
 */
export async function discontinueMarOrder(
  id: string,
  endDate: string,
  reason: string,
  actor: MarActor,
): Promise<void> {
  try {
    const ref = doc(db, 'marOrders', id);
    await updateDoc(ref, {
      status: 'discontinued' as MarOrderStatus,
      endDate,
      discontinuedAt: serverTimestamp(),
      discontinuedBy: actor.uid,
      discontinuedByName: actor.displayName,
      discontinueReason: reason.trim(),
    });
  } catch (error) {
    console.error('Error discontinuing MAR order:', error);
    throw error;
  }
}

/**
 * Medication-change record. A nurse (RN/LPN, in scope) can ADD a new med,
 * CHANGE an existing one (dose/route/frequency, handled as discontinue-old +
 * start-new), or DISCONTINUE one, all reflecting a physician's order.
 *
 * Lifecycle: the nurse STAGES the change on her note (status 'staged', written
 * immediately so it survives a reload but takes no effect yet). When she
 * SUBMITS the note, an Admin SDK route APPLIES it (creates/discontinues the
 * order) and flips it to status 'applied'. There is no approval gate and no
 * acknowledgment step, since maintaining the MAR per orders is within the
 * nurse's scope; the record persists as the audit trail of what was changed.
 */
export type MarChangeRequestType = 'add' | 'change' | 'discontinue';
export type MarChangeRequestStatus = 'staged' | 'applied';
/** All LEGACY as of Aug 2026: 'pending' / 'reviewed' came from the supervisor
 *  acknowledgment queue and 'reverted' from the admin revert, both since
 *  removed. Nothing writes any of these now, but records predating the change
 *  still carry them, so the union stays for reads. */
export type MarReviewStatus = 'pending' | 'reviewed' | 'reverted';

export interface ProposedMed {
  medName: string;
  dose: string;
  units: string;
  route: string;
  frequencyLabel: string;
  scheduledTimes: string[];
  timeLabels?: Record<string, string>;
  slidingScale?: SlidingScaleRow[];
  isPRN: boolean;
  prnFrequencyLabel?: string;
  indication: string;
  // Check-style order config (see MarOrder.valueLabel). Left off entirely by a
  // form that cannot edit it; the change then keeps the order's own.
  valueLabel?: string;
  valueUnit?: string;
  valueOptions?: string[];
  startDate: string;
  orderSignedDate: string;
  orderingPhysician: string;
  physicianPending: boolean;
  parameters?: string;
  notes: string;
}

export interface MarChangeRequest {
  id?: string;
  patientId: string;
  patientName: string;
  type: MarChangeRequestType;
  proposedMed?: ProposedMed; // 'add' and 'change' (the NEW values)
  targetOrderId?: string; // 'change' and 'discontinue' (the order acted on)
  targetMedName?: string; // snapshot for display
  effectiveDate?: string; // 'change'/'discontinue': date it takes effect
  doseRecorded?: boolean; // 'add': nurse also staged a dose she gave
  reason: string;
  sourceNoteId: string; // the progress note this rides on
  status: MarChangeRequestStatus;
  // Who staged it (the documenting nurse).
  performedBy: string;
  performedByName: string;
  performedByCredential: string;
  stagedAt?: unknown;
  // Set when applied at note submit.
  appliedAt?: unknown;
  createdOrderId?: string; // new order id for add / regimen change
  /**
   * How a 'change' was applied: 'correction' edited the order in place (only
   * documentation moved — ordering physician, signed date, indication, notes,
   * allowed readings), 'regimen' discontinued it and started a replacement.
   * Absent on changes applied before the correction path existed; those were
   * all discontinue-and-replace, so treat a missing value as 'regimen'.
   */
  changeKind?: MarChangeKind;
  updatedOrderId?: string; // the order edited in place, for a correction
  regimenFieldsChanged?: RegimenField[]; // what forced a new regimen
  /** The documentation fields as they stood BEFORE a correction. */
  previousValues?: Record<string, unknown>;
  // LEGACY, READ-ONLY. Nothing writes these any more: the supervisor review
  // queue and the admin revert were both removed in Aug 2026. Records created
  // before then still carry them, so they stay declared for reads.
  reviewStatus?: MarReviewStatus;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: unknown;
  revertedAt?: unknown;
  revertedBy?: string;
  revertedByName?: string;
  revertReason?: string;
}

export interface MarChangeRequestInput {
  patientId: string;
  patientName: string;
  type: MarChangeRequestType;
  proposedMed?: ProposedMed; // add / change
  targetOrderId?: string; // change / discontinue
  targetMedName?: string; // change / discontinue (snapshot)
  effectiveDate?: string; // change / discontinue
  doseRecorded?: boolean; // add
  reason: string;
}

function normalizeProposed(p: ProposedMed): ProposedMed {
  const scheduledTimes = p.isPRN ? [] : Array.from(new Set(p.scheduledTimes.filter(Boolean))).sort();
  const slidingScale = parseSlidingScale(p.slidingScale);
  const scaled = slidingScale.length > 0;
  return {
    medName: p.medName.trim(),
    dose: scaled ? SLIDING_SCALE_DOSE_LABEL : p.dose.trim(),
    units: scaled ? '' : p.units.trim(),
    route: p.route.trim(),
    frequencyLabel: p.frequencyLabel.trim(),
    scheduledTimes,
    timeLabels: cleanTimeLabels(p.timeLabels, scheduledTimes, p.isPRN),
    slidingScale,
    isPRN: p.isPRN,
    prnFrequencyLabel: p.isPRN ? p.prnFrequencyLabel?.trim() ?? '' : '',
    indication: p.indication.trim(),
    ...measurementFields(p),
    startDate: p.startDate,
    orderSignedDate: p.orderSignedDate?.trim() ?? '',
    orderingPhysician: p.orderingPhysician.trim(),
    physicianPending: p.physicianPending === true,
    parameters: p.parameters?.trim() ?? '',
    notes: p.notes.trim(),
  };
}

/**
 * Stage a medication change on a note (status 'staged'). Takes no effect until
 * the note is submitted (the apply route turns it into a real order change).
 * Written immediately so it survives a draft reload.
 */
export async function stageChangeRequest(
  input: MarChangeRequestInput,
  actor: MarDocumenter,
  sourceNoteId: string,
): Promise<string> {
  try {
    const payload: Record<string, unknown> = {
      patientId: input.patientId,
      patientName: input.patientName,
      type: input.type,
      reason: input.reason.trim(),
      doseRecorded: !!input.doseRecorded,
      sourceNoteId,
      status: 'staged' as MarChangeRequestStatus,
      performedBy: actor.uid,
      performedByName: actor.name,
      performedByCredential: actor.credential,
      stagedAt: serverTimestamp(),
    };
    if ((input.type === 'add' || input.type === 'change') && input.proposedMed) {
      payload.proposedMed = normalizeProposed(input.proposedMed);
    }
    if (input.type === 'change' || input.type === 'discontinue') {
      payload.targetOrderId = input.targetOrderId || '';
      payload.targetMedName = input.targetMedName || '';
      payload.effectiveDate = input.effectiveDate || '';
    }
    const docRef = await addDoc(collection(db, 'marChangeRequests'), payload);
    return docRef.id;
  } catch (error) {
    console.error('Error staging MAR change:', error);
    throw error;
  }
}

/** Delete a still-staged change (e.g. the nurse removes it before submitting). */
export async function removeStagedChange(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'marChangeRequests', id));
  } catch (error) {
    console.error('Error removing staged MAR change:', error);
    throw error;
  }
}

/** Delete all still-staged changes for a note (e.g. when the note is discarded).
 *  Best-effort: never throws. Only touches 'staged' records, never applied ones. */
export async function deleteStagedChangesForNote(sourceNoteId: string): Promise<void> {
  try {
    const q = query(collection(db, 'marChangeRequests'), where('sourceNoteId', '==', sourceNoteId));
    const snap = await getDocs(q);
    const staged = snap.docs.filter((d) => (d.data() || {}).status === 'staged');
    await Promise.all(staged.map((d) => deleteDoc(d.ref)));
  } catch (error) {
    console.error('Error deleting staged changes for note:', error);
  }
}

function reqMillis(t: unknown): number {
  return t && typeof (t as { toMillis?: () => number }).toMillis === 'function'
    ? (t as { toMillis: () => number }).toMillis()
    : 0;
}

/** One-shot list of changes still STAGED on a given note. Same query shape as
 *  subscribeStagedChanges (performedBy == caller's uid, filtered client-side).
 *  THROWS on fetch failure — the requires-MAR submit gate needs to tell
 *  "no staged adds" apart from "couldn't check". */
export async function getStagedChangesForNote(
  sourceNoteId: string,
  performedBy: string,
): Promise<MarChangeRequest[]> {
  const q = query(collection(db, 'marChangeRequests'), where('performedBy', '==', performedBy));
  const snap = await getDocs(q);
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarChangeRequest[];
  return items.filter((r) => r.status === 'staged' && r.sourceNoteId === sourceNoteId);
}

/** Live list of changes still STAGED on a given note (so the nurse sees what
 *  will apply on submit). Queried by performedBy (the caller's own uid) so it
 *  satisfies the nurse read rule, then filtered to this note + 'staged' status
 *  client-side. */
export function subscribeStagedChanges(
  sourceNoteId: string,
  performedBy: string,
  cb: (reqs: MarChangeRequest[]) => void,
): () => void {
  const q = query(collection(db, 'marChangeRequests'), where('performedBy', '==', performedBy));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as MarChangeRequest[];
      cb(
        items
          .filter((r) => r.status === 'staged' && r.sourceNoteId === sourceNoteId)
          .sort((a, b) => reqMillis(a.stagedAt) - reqMillis(b.stagedAt)),
      );
    },
    (err) => {
      console.error('Staged-change subscription error:', err);
      cb([]);
    },
  );
}

// The supervisor review queue that used to live here (subscribePendingReviews /
// subscribePendingReviewCount) was retired in Aug 2026: keeping the MAR current
// per a physician's order is within an LPN's scope, so acknowledging each change
// was paperwork, not safety. It was never a gate — changes always applied
// immediately. The change records themselves are unchanged and still carry who
// applied what, when, why, and from which note.
