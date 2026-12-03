import type { SubmissionSummary } from './submissions';
import type { BillingRate } from './billingRatesData';
import { resolveRate, resolveRateRow } from './billingRatesShared';
import { getProgram } from './programs';
import { fmtDollars, fmtUnits, hoursInRange, oversightVisitBilling, segmentsToDollars, segmentsToUnits,
  splitShiftByDay, touchesRange, totalOfSegments, type DaySegment, type HoursAuthorization,
  type OversightVisitBilling, type OversightVisitWindow, type HoursBucket } from './shiftHours';

export interface HoursPivotRow {
  key: string;
  hours: number;
  /** Billable units (each calendar day rounded up separately). */
  units: number;
  shifts: number;
  rnHours: number;
  rnUnits: number;
  visits: number;
  /** Dollars at each client's line rate; null when any counted row lacks a rate. */
  dollars: number | null;
  rnDollars: number | null;
  /** By-day pivot only: who worked that day. By-nurse pivot: the nurse's credential(s). */
  who?: string;
}

export interface ListBilling {
  rates: BillingRate[];
  programs: [string, string][];
  oversight: [string, OversightVisitBilling][];
}
export function oversightForList(allSubmissions: SubmissionSummary[], authsByPatient: Map<string, HoursAuthorization[]>) {
  const byPatient = new Map<string, OversightVisitWindow[]>();
  for (const s of allSubmissions) {
    if (s.noteType !== 'rn-oversight-visit' || s.archivedAt || !s.patientId || !s.dateISO || !s.shiftStart || !s.shiftEnd) continue;
    const list = byPatient.get(s.patientId) ?? [];
    list.push({ id: s.id, dateISO: s.dateISO, timeIn: s.shiftStart, timeOut: s.shiftEnd });
    byPatient.set(s.patientId, list);
  }
  const out = new Map<string, OversightVisitBilling>();
  for (const [pid, visits] of byPatient) {
    for (const [id, b] of oversightVisitBilling(authsByPatient.get(pid) ?? [], visits)) out.set(id, b);
  }
  return out;
}

export function listHours(billing: ListBilling | null, rangeFrom: string, rangeTo: string) {
  const rates = billing?.rates ?? [];
  const programByPatient = new Map(billing?.programs);
  const oversightBillingById = new Map(billing?.oversight);
  const rangeActive = !!(rangeFrom || rangeTo);
  const segmentCache = new WeakMap<SubmissionSummary, DaySegment[]>();
  const segments = (s: SubmissionSummary): DaySegment[] => {
    const cached = segmentCache.get(s);
    if (cached) return cached;
    const bill = oversightBillingById.get(s.id);
    const days = bill ? [{ dateISO: s.dateISO, hours: bill.billableHours }] : splitShiftByDay(s);
    segmentCache.set(s, days);
    return days;
  };
  const rowSegments = (s: SubmissionSummary) => segments(s).filter((day) =>
    (!rangeFrom || day.dateISO >= rangeFrom) && (!rangeTo || day.dateISO <= rangeTo));
  const rowHours = (s: SubmissionSummary) => {
    const days = segments(s);
    if (!days.length) return null;
    return rangeActive ? hoursInRange(days, rangeFrom, rangeTo) : totalOfSegments(days);
  };
  const noteTouchesRange = (s: SubmissionSummary) => {
    const days = segments(s);
    return days.length ? touchesRange(days, rangeFrom, rangeTo) :
      !!s.dateISO && (!rangeFrom || s.dateISO >= rangeFrom) && (!rangeTo || s.dateISO <= rangeTo);
  };
  const bucketOf = (s: SubmissionSummary): HoursBucket => s.noteType === 'rn-oversight-visit' ? 'oversight' : 'shift';
  const rateResolverFor = (s: SubmissionSummary) => (date: string) =>
    resolveRate(rates, programByPatient.get(s.patientId) || '', bucketOf(s), date, s.credential);
  const rowUnits = (s: SubmissionSummary) => segmentsToUnits(rowSegments(s));
  const rowDollars = (s: SubmissionSummary) => {
    const days = rowSegments(s);
    return s.patientId && days.length ? segmentsToDollars(days, rateResolverFor(s)) : null;
  };
  const rateHint = (s: SubmissionSummary) => {
    const program = s.patientId ? programByPatient.get(s.patientId) || '' : '';
    const segs = rowSegments(s);
    const first = segs[0];
    if (!program || !first) return 'Not linked to a client on the roster, so no program to price by.';
    const row = resolveRateRow(rates, program, bucketOf(s), first.dateISO, s.credential);
    const programLabel = getProgram(program)?.label || program;
    if (!row) return `No billing rate for ${programLabel} ${bucketOf(s) === 'oversight' ? 'RN oversight' : 'shift hours'}${s.credential ? ` (${s.credential})` : ''}. Add one under Settings → Billing Rates.`;
    return `${fmtUnits(segmentsToUnits(segs))} units × ${fmtDollars(row.ratePerUnit)} (${programLabel}, ${row.credential || 'any nurse'}${row.serviceCode ? `, ${row.serviceCode}${row.modifier ? ` ${row.modifier}` : ''}` : ''})`;
  };
  return { segments, rowSegments, rowHours, noteTouchesRange, rowUnits, rowDollars, rateHint, rateResolverFor, oversightBillingById };
}

export function listHourTotals(sorted: SubmissionSummary[], calculations: ReturnType<typeof listHours>) {
  const { rowHours, rowUnits, rowDollars, rateResolverFor, rowSegments } = calculations;
  let hours = 0;
  let shifts = 0;
  let rnHours = 0;
  let visits = 0;
  let dollars: number | null = 0;
  let rnDollars: number | null = 0;
  let unpriced = 0;
  const byClient = new Map<string, HoursPivotRow>();
  const byNurse = new Map<string, HoursPivotRow>();
  const byDay = new Map<string, HoursPivotRow & { nurses: Set<string> }>();
  const credsByNurse = new Map<string, Set<string>>();
  let units = 0;
  let rnUnits = 0;
  const blank = (key: string): HoursPivotRow => ({ key, hours: 0, units: 0, shifts: 0, rnHours: 0, rnUnits: 0, visits: 0, dollars: 0, rnDollars: 0 });
  const addMoney = (cur: number | null, add: number | null) => (cur == null || add == null ? null : cur + add);
  const bump = (m: Map<string, HoursPivotRow>, key: string, h: number, u: number, d: number | null, rn: boolean) => {
    const b = m.get(key) ?? blank(key);
    if (rn) {
      b.rnHours += h;
      b.rnUnits += u;
      b.visits += 1;
      b.rnDollars = addMoney(b.rnDollars, d);
    } else {
      b.hours += h;
      b.units += u;
      b.shifts += 1;
      b.dollars = addMoney(b.dollars, d);
    }
    m.set(key, b);
  };
  for (const s of sorted) {
    const h = rowHours(s);
    if (h == null) continue;
    const rn = s.noteType === 'rn-oversight-visit';
    const u = rowUnits(s);
    const d = rowDollars(s);
    if (d == null) unpriced += 1;
    if (rn) {
      visits += 1;
      rnHours += h;
      rnUnits += u;
      rnDollars = addMoney(rnDollars, d);
    } else {
      shifts += 1;
      hours += h;
      units += u;
      dollars = addMoney(dollars, d);
    }
    bump(byClient, s.clientName || '(no client)', h, u, d, rn);
    bump(byNurse, s.nurseName || '(no nurse)', h, u, d, rn);
    if (s.credential) {
      const set = credsByNurse.get(s.nurseName || '(no nurse)') ?? new Set<string>();
      set.add(s.credential);
      credsByNurse.set(s.nurseName || '(no nurse)', set);
    }
    // By day: each calendar day carries exactly the hours worked on it
    // (an overnight shift lands on two days), rounded and priced per day.
    const rateFor = rateResolverFor(s);
    for (const seg of rowSegments(s)) {
      const b = byDay.get(seg.dateISO) ?? { ...blank(seg.dateISO), nurses: new Set<string>() };
      const segDollars = s.patientId ? segmentsToDollars([seg], rateFor) : null;
      const segUnits = segmentsToUnits([seg]);
      if (rn) {
        b.rnHours += seg.hours;
        b.rnUnits += segUnits;
        b.visits += 1;
        b.rnDollars = addMoney(b.rnDollars, segDollars);
      } else {
        b.hours += seg.hours;
        b.units += segUnits;
        b.shifts += 1;
        b.dollars = addMoney(b.dollars, segDollars);
      }
      if (s.nurseName) b.nurses.add(s.nurseName);
      byDay.set(seg.dateISO, b);
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const roundMoney = (n: number | null) => (n == null ? null : round(n));
  const finish = (m: Map<string, HoursPivotRow>) =>
    Array.from(m.values())
      .map((b) => ({ ...b, hours: round(b.hours), rnHours: round(b.rnHours), dollars: roundMoney(b.dollars), rnDollars: roundMoney(b.rnDollars) }))
      .sort((a, b) => b.hours - a.hours || b.rnHours - a.rnHours || a.key.localeCompare(b.key));
  const days = Array.from(byDay.values())
    .map((b) => ({ ...b, hours: round(b.hours), rnHours: round(b.rnHours), dollars: roundMoney(b.dollars), rnDollars: roundMoney(b.rnDollars), who: Array.from(b.nurses).sort().join(', ') }))
    .sort((a, b) => b.key.localeCompare(a.key));
  return {
    hours: round(hours),
    units,
    shifts,
    rnHours: round(rnHours),
    rnUnits,
    visits,
    dollars: roundMoney(dollars),
    rnDollars: roundMoney(rnDollars),
    unpriced,
    clients: byClient.size,
    nurses: byNurse.size,
    byClient: finish(byClient),
    byNurse: finish(byNurse).map((b) => ({ ...b, who: Array.from(credsByNurse.get(b.key) ?? []).sort().join(' / ') })),
    byDay: days,
  };
}
