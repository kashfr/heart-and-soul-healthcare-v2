import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  runTransaction,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type { HoursAuthorization } from './shiftHours';

/**
 * Authorized nursing hours per client, transcribed from the payer's paperwork:
 * a GAPP Letter of Notification (weekly rate plus a per-month block table,
 * shift hours only) or a Therap Service Authorization line (NOW/COMP: hours
 * daily for the LPN line, hours monthly for the RN oversight line, plus an
 * annual total in 15-minute units). Owner-only:
 * the collection is admin-read/admin-write in firestore.rules, so nurses and
 * supervisors cannot see a client's caps or how close she is to them. The
 * math that turns these into "hours left this month" lives in shiftHours.ts.
 *
 * Top-level collection keyed by patientId (rather than a sub-document under
 * the patient) so the roster can load every client's authorizations in one
 * query without a collection-group index.
 */
import { HOURS_AUTH_COLLECTION, toAuth } from './hoursAuthorizationsData';
export { HOURS_AUTH_COLLECTION } from './hoursAuthorizationsData';

function sortByFromDesc(list: HoursAuthorization[]): HoursAuthorization[] {
  return list.sort((a, b) => b.from.localeCompare(a.from));
}

/** All authorizations for one client, newest window first. */
export async function getHoursAuthorizationsForPatient(patientId: string): Promise<HoursAuthorization[]> {
  const q = query(collection(db, HOURS_AUTH_COLLECTION), where('patientId', '==', patientId));
  const snap = await getDocs(q);
  return sortByFromDesc(snap.docs.map((d) => toAuth(d.id, d.data() as Record<string, unknown>)));
}

/** Every client's authorizations (admin roster badges), keyed by patientId. */
export async function getAllHoursAuthorizations(): Promise<Map<string, HoursAuthorization[]>> {
  const snap = await getDocs(collection(db, HOURS_AUTH_COLLECTION));
  const out = new Map<string, HoursAuthorization[]>();
  for (const d of snap.docs) {
    const a = toAuth(d.id, d.data() as Record<string, unknown>);
    if (!a.patientId) continue;
    const list = out.get(a.patientId) ?? [];
    list.push(a);
    out.set(a.patientId, list);
  }
  for (const list of out.values()) sortByFromDesc(list);
  return out;
}

export type HoursAuthorizationInput = Omit<HoursAuthorization, 'id' | 'archived'>;

function toPayload(input: HoursAuthorizationInput, uid: string) {
  return {
    patientId: input.patientId,
    paNumber: input.paNumber.trim(),
    kind: input.kind,
    covers: input.covers,
    rateBasis: input.rateBasis,
    rateHours: input.rateHours,
    from: input.from,
    to: input.to,
    monthOverrides: input.monthOverrides,
    totalUnits: input.totalUnits,
    serviceCode: (input.serviceCode || '').trim(),
    note: (input.note || '').trim(),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
}

export async function addHoursAuthorization(input: HoursAuthorizationInput, uid: string): Promise<string> {
  const ref = await addDoc(collection(db, HOURS_AUTH_COLLECTION), {
    ...toPayload(input, uid),
    createdAt: serverTimestamp(),
    createdBy: uid,
  });
  return ref.id;
}

export async function updateHoursAuthorization(id: string, input: HoursAuthorizationInput, uid: string): Promise<void> {
  await updateDoc(doc(db, HOURS_AUTH_COLLECTION, id), toPayload(input, uid));
}

/** Move a card without modifying its covered dates, hours, or units. */
export async function setHoursAuthorizationArchived(id: string, archived: boolean, todayISO: string, uid: string) {
  const ref = doc(db, HOURS_AUTH_COLLECTION, id);
  return runTransaction(db, async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('This authorization no longer exists.');
    const data = snapshot.data();
    const line = toAuth(id, data);
    // A restored current PA can age into the archive normally. An already
    // expired PA needs an explicit override to return to the main list.
    const followsExpiry = !archived && line.to >= todayISO;
    const override = followsExpiry ? undefined : archived;
    // Earlier weekly lines lack fields now required by the write rules.
    // Fill missing fields from the same interpretation used by the Hours tab.
    const missing = Object.fromEntries(Object.entries(toPayload(line, uid)).filter(([key]) => !(key in data)));
    tx.update(ref, { ...missing, archived: override ?? deleteField(), updatedAt: serverTimestamp(), updatedBy: uid });
    return override;
  });
}

export async function deleteHoursAuthorization(id: string): Promise<void> {
  await deleteDoc(doc(db, HOURS_AUTH_COLLECTION, id));
}
