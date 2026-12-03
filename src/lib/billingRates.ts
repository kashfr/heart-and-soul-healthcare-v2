import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { db } from './firebase';

/**
 * Billing rate table (owner-only): what each payer program pays per
 * 15-minute unit for shift nursing and for RN oversight, with the procedure
 * code + modifier for the claim and an effective window so a rate change is
 * a new row, not an overwrite. The dollar views resolve a note's rate from
 * the client's program, the bucket, and the date of the hours.
 *
 * Firebase-free math lives in billingRatesShared.ts.
 */
import { BILLING_RATES_COLLECTION, toRate, type BillingRate, type BillingRateInput } from './billingRatesData';
export { BILLING_RATES_COLLECTION, type BillingRate, type BillingRateInput } from './billingRatesData';

export async function getBillingRates(): Promise<BillingRate[]> {
  const snap = await getDocs(collection(db, BILLING_RATES_COLLECTION));
  return snap.docs
    .map((d) => toRate(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => a.program.localeCompare(b.program) || a.bucket.localeCompare(b.bucket) || a.credential.localeCompare(b.credential) || b.effectiveFrom.localeCompare(a.effectiveFrom));
}

function payload(input: BillingRateInput, uid: string) {
  return {
    program: input.program,
    bucket: input.bucket,
    credential: (input.credential || '').trim().toUpperCase(),
    serviceCode: input.serviceCode.trim(),
    modifier: input.modifier.trim(),
    description: input.description.trim(),
    ratePerUnit: input.ratePerUnit,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo,
    note: (input.note || '').trim(),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
}

export async function addBillingRate(input: BillingRateInput, uid: string): Promise<string> {
  const ref = await addDoc(collection(db, BILLING_RATES_COLLECTION), { ...payload(input, uid), createdAt: serverTimestamp(), createdBy: uid });
  return ref.id;
}

export async function updateBillingRate(id: string, input: BillingRateInput, uid: string): Promise<void> {
  await updateDoc(doc(db, BILLING_RATES_COLLECTION, id), payload(input, uid));
}

export async function deleteBillingRate(id: string): Promise<void> {
  await deleteDoc(doc(db, BILLING_RATES_COLLECTION, id));
}
