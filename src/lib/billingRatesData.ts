import type { HoursBucket } from './shiftHours';

export const BILLING_RATES_COLLECTION = 'billingRates';

export interface BillingRate {
  id?: string;
  /** Program id from programs.ts ('now-comp' | 'gapp' | 'edwp' | 'icwp'). */
  program: string;
  /** Which hours this rate prices. */
  bucket: HoursBucket;
  /** Nurse type this row is limited to ('LPN', 'RN', 'HHA', 'CNA'); '' = any. */
  credential: string;
  /** Procedure code on the claim, e.g. 'T1003'. Display / reference. */
  serviceCode: string;
  /** Modifier(s), e.g. 'U1'. Display / reference. */
  modifier: string;
  /** Free text, e.g. 'Nursing Services - LPN'. */
  description: string;
  /** Dollars per 15-minute unit. */
  ratePerUnit: number;
  /** 'YYYY-MM-DD' effective window; `to` '' = open-ended. */
  effectiveFrom: string;
  effectiveTo: string;
  note?: string;
}

export type BillingRateInput = Omit<BillingRate, 'id'>;

export function toRate(id: string, d: Record<string, unknown>): BillingRate {
  const n = typeof d.ratePerUnit === 'number' && Number.isFinite(d.ratePerUnit) ? d.ratePerUnit : 0;
  return {
    id,
    program: String(d.program || ''),
    bucket: d.bucket === 'oversight' ? 'oversight' : 'shift',
    credential: String(d.credential || '').toUpperCase(),
    serviceCode: String(d.serviceCode || ''),
    modifier: String(d.modifier || ''),
    description: String(d.description || ''),
    ratePerUnit: n,
    effectiveFrom: String(d.effectiveFrom || ''),
    effectiveTo: String(d.effectiveTo || ''),
    note: typeof d.note === 'string' ? d.note : '',
  };
}
