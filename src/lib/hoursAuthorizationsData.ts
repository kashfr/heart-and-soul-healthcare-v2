import type { HoursAuthorization, HoursBucket, RateBasis } from './shiftHours';

export const HOURS_AUTH_COLLECTION = 'hoursAuthorizations';

type Raw = Record<string, unknown>;

export function toAuth(id: string, data: Raw): HoursAuthorization {
  const overridesRaw = (data.monthOverrides as Record<string, unknown> | undefined) ?? {};
  const monthOverrides: Record<string, number> = {};
  for (const [k, v] of Object.entries(overridesRaw)) {
    if (typeof v === 'number' && Number.isFinite(v)) monthOverrides[k] = v;
  }
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  // Lines written before the NOW/COMP work carried only hoursPerWeek; read
  // them as a weekly shift-hours rate so nothing needs a migration to render.
  const legacyWeekly = num(data.hoursPerWeek);
  const rateBasis: RateBasis =
    data.rateBasis === 'day' || data.rateBasis === 'month' || data.rateBasis === 'week' ? data.rateBasis : 'week';
  const covers: HoursBucket = data.covers === 'oversight' ? 'oversight' : 'shift';
  return {
    id,
    ...(typeof data.archived === 'boolean' ? { archived: data.archived } : {}),
    patientId: String(data.patientId || ''),
    paNumber: String(data.paNumber || ''),
    kind: data.kind === 'unskilled' ? 'unskilled' : 'skilled',
    covers,
    rateBasis,
    rateHours: 'rateHours' in data ? num(data.rateHours) : legacyWeekly,
    from: String(data.from || ''),
    to: String(data.to || ''),
    monthOverrides,
    totalUnits: num(data.totalUnits),
    serviceCode: typeof data.serviceCode === 'string' ? data.serviceCode : '',
    note: typeof data.note === 'string' ? data.note : '',
  };
}
