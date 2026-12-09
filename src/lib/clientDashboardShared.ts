/**
 * Pure helpers behind the per-client dashboard (stats tiles, survey-readiness
 * baseline, activity assembly). Firebase-free — structural types only — so the
 * math that drives compliance signals is unit-testable. Fetching lives with the
 * callers (submissions.ts / mar.ts); this file only computes.
 */

// ---------------------------------------------------------------------------
// Dates. Notes store q6_dateofService as either YYYY-MM-DD (native date input)
// or MM/DD/YYYY (legacy typed entries); everything here normalizes to ISO and
// compares lexicographically, mirroring isoFromAnyDate in the PDF route.
// ---------------------------------------------------------------------------

export function normalizeDateISO(v: string | undefined): string {
  const s = (v || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parts = s.split('/');
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
  }
  return '';
}

export function daysBetweenISO(a: string, b: string): number {
  const da = new Date(a + 'T12:00:00').getTime();
  const db = new Date(b + 'T12:00:00').getTime();
  return Math.round((db - da) / 86400000);
}

export function shiftISO(iso: string, deltaDays: number): string {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + deltaDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole years between a YYYY-MM-DD birth date and today-ISO. Null when unknown. */
export function ageYears(dobISO: string, todayISO: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobISO || '')) return null;
  const dob = new Date(dobISO + 'T12:00:00');
  const today = new Date(todayISO + 'T12:00:00');
  let age = today.getFullYear() - dob.getFullYear();
  const beforeBirthday =
    today.getMonth() < dob.getMonth() ||
    (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

// ---------------------------------------------------------------------------
// Notes. The slim per-note shape the dashboard consumes (built by
// getNotesForPatient from the raw progressNotes doc).
// ---------------------------------------------------------------------------

export interface DashboardNote {
  id: string;
  /** '' = shift note, 'rn-oversight-visit' = RN oversight visit note, 'home-supervisory-visit' = home supervisory visit. */
  noteType: string;
  dateISO: string; // normalized q6_dateofService; '' when unparseable
  submittedAt: Date | null;
  nurseId: string;
  nurseName: string;
  credential: string;
  totalHours: string; // q9, free text numeric
  temperature: string;
  bloodPressure: string; // "120/80"
  pulse: string;
  respiration: string;
  oxygenSaturation: string;
  painScore: string;
  medTolerance: string; // q43 radio value
  physNotified: string; // q43_reactionPhysNotified ('Yes' | 'No' | '')
  shiftStart: string; // q7_shiftStart 'HH:MM' ('' when absent)
  shiftEnd: string; // q62_shiftEndTime
  shiftEndDate: string; // q62_shiftEndDate ISO ('' when absent)
  addrLine1: string;
  city: string;
  state: string;
  postal: string;
  /**
   * Later readings in the same shift (vitals rechecks, q16r_reading{n}_*),
   * each holding only the vitals that were retaken. Optional: notes fetched
   * before the feature carry none.
   */
  rechecks?: DashboardRecheck[];
}

/** One later-in-shift vitals reading, slimmed for the trend chart. */
export interface DashboardRecheck {
  time: string; // 'HH:MM'
  context: string; // what the client was doing ('' when not recorded)
  temperature: string;
  bloodPressure: string; // "120/80" or ''
  pulse: string;
  respiration: string;
  oxygenSaturation: string;
}

/** Notes sorted newest-first by date of service (ties by submittedAt). */
export function sortNotesDesc(notes: DashboardNote[]): DashboardNote[] {
  return [...notes].sort((a, b) => {
    const byDate = (b.dateISO || '').localeCompare(a.dateISO || '');
    if (byDate !== 0) return byDate;
    return (b.submittedAt?.getTime() || 0) - (a.submittedAt?.getTime() || 0);
  });
}

export function notesInWindow(notes: DashboardNote[], startISO: string, endISO: string): DashboardNote[] {
  return notes.filter((n) => n.dateISO && n.dateISO >= startISO && n.dateISO <= endISO);
}

// ---------------------------------------------------------------------------
// Survey-readiness metrics (the compliance nurse's baseline).
// ---------------------------------------------------------------------------

/** Documentation timeliness: a note documented on its date of service is
 *  "same-day"; submitted after it is a late entry (late documentation is a
 *  classic survey finding). Notes with no parseable pair are skipped. */
/** The agency operates in Georgia; timeliness must not flip when a viewer's
 *  machine is in another timezone, so the submission DAY is always derived in
 *  the agency's zone. */
const AGENCY_TZ = 'America/New_York';

/** YYYY-MM-DD of a Date in the agency timezone (en-CA locale renders ISO). */
export function agencyDayISO(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: AGENCY_TZ });
}

export function timelinessStats(notes: DashboardNote[]): {
  total: number;
  sameDay: number;
  late: number;
  pctSameDay: number | null;
} {
  let sameDay = 0;
  let late = 0;
  for (const n of notes) {
    if (!n.dateISO || !n.submittedAt) continue;
    const subISO = agencyDayISO(n.submittedAt);
    if (subISO <= n.dateISO) sameDay += 1;
    else late += 1;
  }
  const total = sameDay + late;
  return { total, sameDay, late, pctSameDay: total === 0 ? null : Math.round((sameDay / total) * 100) };
}

/** Continuity of care: the largest gap (in days) between consecutive service
 *  dates within the window, INCLUDING the tail gap from the last visit to
 *  today AND — when the client had visits before the window — the head gap
 *  from the window start to the first in-window visit, so a hiatus straddling
 *  the boundary can't hide. (A client with no prior history isn't penalized
 *  for days before care started.) Null when no visit falls in the window. */
export function largestGapDays(
  notes: DashboardNote[],
  windowStartISO: string,
  todayISO: string,
): number | null {
  const dates = Array.from(
    new Set(notes.map((n) => n.dateISO).filter((d) => d && d >= windowStartISO && d <= todayISO)),
  ).sort();
  if (dates.length === 0) return null;
  const hasPriorHistory = notes.some((n) => n.dateISO && n.dateISO < windowStartISO);
  let largest = hasPriorHistory ? daysBetweenISO(windowStartISO, dates[0]) : 0;
  for (let i = 1; i < dates.length; i += 1) {
    largest = Math.max(largest, daysBetweenISO(dates[i - 1], dates[i]));
  }
  largest = Math.max(largest, daysBetweenISO(dates[dates.length - 1], todayISO));
  return largest;
}

/**
 * Whether a q43 medication-tolerance value reports an adverse reaction. Prefix
 * match, NOT string equality: the stored radio label has shifted punctuation
 * over time ("… intolerance; document below" today, an em-dash variant before
 * 2026-06-10), and an exact match against one variant silently misses the
 * other — a false-green adverse-reaction signal on a survey card.
 */
export function isAdverseTolerance(value: string | undefined): boolean {
  return (value || '').startsWith('Adverse reaction / intolerance');
}

export interface AdverseEvent {
  dateISO: string;
  nurseName: string;
  physNotified: string; // 'Yes' | 'No' | ''
}

/** Adverse drug reactions reported on notes (q43 medication tolerance), newest
 *  first — surveyors check both the event and whether the physician was told. */
export function adverseEvents(notes: DashboardNote[]): AdverseEvent[] {
  return sortNotesDesc(notes)
    .filter((n) => isAdverseTolerance(n.medTolerance))
    .map((n) => ({ dateISO: n.dateISO, nurseName: n.nurseName, physNotified: n.physNotified }));
}

/** Care team derived from note authorship (uid -> most recent name/credential),
 *  so every care-team member can render names without extra permissions. */
export function careTeamFromNotes(
  notes: DashboardNote[],
): Array<{ uid: string; name: string; credential: string }> {
  const seen = new Map<string, { uid: string; name: string; credential: string }>();
  for (const n of sortNotesDesc(notes)) {
    if (!n.nurseId || seen.has(n.nurseId)) continue;
    seen.set(n.nurseId, { uid: n.nurseId, name: n.nurseName || 'Unknown', credential: n.credential || '' });
  }
  return Array.from(seen.values());
}

// ---------------------------------------------------------------------------
// MAR compliance. Structural types mirror MarOrder / MarAdministration without
// importing the Firebase-backed module.
import { classifyDoseAgainstShiftSet } from './marShared';
import { looksLikePpot } from './ppotShared';
// ---------------------------------------------------------------------------

export interface DashOrder {
  id?: string;
  status: string; // 'active' | 'discontinued'
  isPRN?: boolean;
  scheduledTimes?: string[];
  startDate?: string;
  endDate?: string | null;
  // Med-change linkage (a change = discontinue old + start new on the same
  // effective date); used to avoid double-counting the handoff day.
  supersedesOrderId?: string;
  supersededByOrderId?: string;
}

export interface DashAdmin {
  id?: string;
  amends?: string;
  orderId: string;
  date: string;
  scheduledTime: string;
  status: string; // given | held | refused
  outcome?: string;
  prescriberNotified?: boolean;
  documentedBy?: string;
  administeredByType?: string;
  actualTime?: string;
  voided?: boolean;
}

function orderAppliesOnLite(o: DashOrder, date: string): boolean {
  if (o.startDate && date < o.startDate) return false;
  if (o.endDate && date > o.endDate) return false;
  return true;
}

/** Live (non-superseded) records — local mirror of resolveCurrentAdministrations.
 *  Exported so callers (e.g. the activity feed) never render a corrected record
 *  alongside its correction. */
export function currentAdmins<T extends { id?: string; amends?: string; voided?: boolean }>(
  list: T[],
): T[] {
  const superseded = new Set<string>();
  for (const r of list) if (r.amends) superseded.add(r.amends);
  return list.filter((r) => !(r.id && superseded.has(r.id)) && r.voided !== true);
}

/** A dose is PRN-ish when charted against the PRN slot OR as an unscheduled
 *  one-off (documented via the note's med-change flow with isPRN semantics). */
function isPrnSlot(scheduledTime: string): boolean {
  return scheduledTime === 'PRN' || scheduledTime === 'unscheduled';
}

export interface MarComplianceStats {
  expected: number; // scheduled slots due in the window (through today)
  given: number;
  held: number;
  refused: number;
  undocumented: number; // due but nothing recorded
  pctGiven: number | null; // given / expected; null when nothing was due
  prnGiven: number; // PRN doses given in the window
  prnPendingResult: number; // given PRN doses missing their outcome
  // D.4.d: refused doses whose documentation does not (yet) attest that the
  // prescriber was notified. Refusals are the manual's explicit case; holds
  // are often physician-directed (NPO per order), so they don't count here.
  // refusedTotal is the SAME population's denominator (every current refusal
  // in the window, PRN and unscheduled included) — the grid-scoped `refused`
  // count skips PRN orders, so gating the readiness card on it would hide a
  // client whose only refusal was a PRN dose.
  refusedNoNotify: number;
  refusedTotal: number;
}

/**
 * Scheduled-dose compliance across [startISO..min(endISO, todayISO)]: for every
 * day an order's window covers, each scheduled time is one EXPECTED dose;
 * administrations (current, post-amendment) fill them as given/held/refused.
 * Orders are counted regardless of current status so a discontinued order still
 * scores the days it ran. PRN doses are tallied separately (no expectation).
 */
export function marComplianceStats(
  orders: DashOrder[],
  admins: DashAdmin[],
  startISO: string,
  endISO: string,
  todayISO: string,
): MarComplianceStats {
  const end = endISO < todayISO ? endISO : todayISO;
  const current = currentAdmins(admins);
  const byKey = new Map<string, DashAdmin>();
  for (const a of current) {
    if (a.date >= startISO && a.date <= end) byKey.set(`${a.orderId}|${a.date}|${a.scheduledTime}`, a);
  }

  let expected = 0;
  let given = 0;
  let held = 0;
  let refused = 0;
  if (startISO <= end) {
    for (const o of orders) {
      if (o.isPRN || !o.scheduledTimes || o.scheduledTimes.length === 0) continue;
      for (let d = startISO; d <= end; d = shiftISO(d, 1)) {
        if (!orderAppliesOnLite(o, d)) continue;
        // Med-change handoff: the discontinued order ends the same day its
        // replacement starts, so both "apply" that day. The NEW regimen owns
        // the handoff day — skip the superseded order's slots there, or every
        // change would leave one permanently-undocumented phantom dose.
        if (o.supersededByOrderId && o.endDate === d) continue;
        for (const slot of o.scheduledTimes) {
          expected += 1;
          // A dose charted on the handoff day may be keyed to the OLD order
          // (given before the change was entered); accept it for the new
          // order's same slot so it isn't counted as missed.
          const hit =
            byKey.get(`${o.id}|${d}|${slot}`) ||
            (o.supersedesOrderId && o.startDate === d
              ? byKey.get(`${o.supersedesOrderId}|${d}|${slot}`)
              : undefined);
          if (!hit) continue;
          if (hit.status === 'given') given += 1;
          else if (hit.status === 'held') held += 1;
          else if (hit.status === 'refused') refused += 1;
        }
      }
    }
  }

  const prn = current.filter(
    (a) => isPrnSlot(a.scheduledTime) && a.status === 'given' && a.date >= startISO && a.date <= end,
  );
  const prnPendingResult = prn.filter((a) => !(a.outcome || '').trim()).length;
  const refusedInWindow = current.filter(
    (a) => a.status === 'refused' && a.date >= startISO && a.date <= end,
  );
  const refusedNoNotify = refusedInWindow.filter((a) => a.prescriberNotified !== true).length;

  const documented = given + held + refused;
  return {
    expected,
    given,
    held,
    refused,
    undocumented: Math.max(0, expected - documented),
    pctGiven: expected === 0 ? null : Math.round((given / expected) * 100),
    prnGiven: prn.length,
    prnPendingResult,
    refusedNoNotify,
    refusedTotal: refusedInWindow.length,
  };
}

// ---------------------------------------------------------------------------
// Document currency (phase 3). How fresh is the newest document of a category
// (plan of care, supervisory visit)? Structural type mirrors PatientDocument
// without importing the Firebase-backed module.
// ---------------------------------------------------------------------------

export interface DashDocument {
  id?: string;
  category: string;
  docDate: string; // YYYY-MM-DD (the date ON the document)
  archived?: boolean;
}

export interface DocumentCurrency {
  status: 'good' | 'warn' | 'bad' | 'none';
  daysSince: number | null;
  newestDateISO: string;
}

/**
 * Grade a "newest evidence" date against a required interval: 'good' within
 * maxAgeDays, 'warn' up to 25% past it, 'bad' beyond, 'none' when there is no
 * dated evidence. A future date (e.g. a plan of care for a cert period starting
 * next week) clamps to 0 days rather than reporting a negative age.
 */
export function dateCurrency(newestISO: string, maxAgeDays: number, todayISO: string): DocumentCurrency {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newestISO || '')) {
    return { status: 'none', daysSince: null, newestDateISO: '' };
  }
  const daysSince = Math.max(0, daysBetweenISO(newestISO, todayISO));
  const status: DocumentCurrency['status'] =
    daysSince <= maxAgeDays ? 'good' : daysSince <= Math.round(maxAgeDays * 1.25) ? 'warn' : 'bad';
  return { status, daysSince, newestDateISO: newestISO };
}

/** Currency of the newest non-archived document in a category. */
export function documentCurrency(
  docs: DashDocument[],
  category: string,
  maxAgeDays: number,
  todayISO: string,
): DocumentCurrency {
  const dates = docs
    .filter((d) => !d.archived && d.category === category && /^\d{4}-\d{2}-\d{2}$/.test(d.docDate || ''))
    .map((d) => d.docDate)
    .sort();
  if (dates.length === 0) return { status: 'none', daysSince: null, newestDateISO: '' };
  return dateCurrency(dates[dates.length - 1], maxAgeDays, todayISO);
}

/**
 * Currency of a GAPP client's signed Physician Plan of Treatment (Appendix T):
 * the newest document that reads as one (looksLikePpot: the plan-of-treatment
 * category, or a title or file name that says so) and that nobody has marked
 * "not a plan of treatment". Good until 30 days before `maxAgeDays`, amber
 * through `maxAgeDays` (a renewal is coming), red after.
 */
export function planOfTreatmentCurrency(
  docs: Array<DashDocument & { title?: string; fileName?: string; ppotCheck?: string; ppotRequestKey?: string }>,
  maxAgeDays: number,
  soonDays: number,
  todayISO: string,
): DocumentCurrency {
  const dates = docs
    .filter((d) => !d.archived && d.ppotCheck !== 'no' && /^\d{4}-\d{2}-\d{2}$/.test(d.docDate || ''))
    .filter((d) => !!d.ppotRequestKey || d.ppotCheck === 'yes' || looksLikePpot(d))
    .map((d) => d.docDate)
    .filter((iso) => iso <= todayISO)
    .sort();
  if (dates.length === 0) return { status: 'none', daysSince: null, newestDateISO: '' };
  const newestDateISO = dates[dates.length - 1];
  const daysSince = Math.round((Date.parse(`${todayISO}T00:00:00Z`) - Date.parse(`${newestDateISO}T00:00:00Z`)) / 86_400_000);
  const status = daysSince > maxAgeDays ? 'bad' : daysSince > maxAgeDays - soonDays ? 'warn' : 'good';
  return { status, daysSince, newestDateISO };
}

// ---------------------------------------------------------------------------
// Scheduled visits (phase 4). Structural type mirrors PatientVisit without
// importing the Firebase-backed module.
// ---------------------------------------------------------------------------

export interface DashVisit {
  id?: string;
  date: string; // YYYY-MM-DD
  startTime?: string;
  type: string; // 'shift' | 'supervisory'
  status: string; // 'scheduled' | 'completed' | 'cancelled'
  nurseName?: string;
  notes?: string;
}

/** Prefer the visit note when the calendar and note describe the same visit. */
export function lastDocumentedVisit(notes: DashboardNote[], visits: DashVisit[], today: string) {
  const candidates = [
    ...notes.map(n => ({ date: n.dateISO, time: n.shiftStart, nurse: [n.nurseName, n.credential].filter(Boolean).join(', '), noteId: n.id })),
    ...visits.filter(v => v.status === 'completed').map(v => ({ date: v.date, time: v.startTime || '', nurse: v.nurseName || '', noteId: '' })),
  ];
  return candidates.filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v.date) && v.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time))[0];
}

/** The next scheduled visits from today forward, soonest first. */
export function upcomingVisits<T extends DashVisit>(visits: T[], todayISO: string, limit: number): T[] {
  return visits
    .filter((v) => v.status === 'scheduled' && /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') && v.date >= todayISO)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''))
    .slice(0, Math.max(0, limit));
}

/** Scheduled visits whose date has passed without being completed or
 *  cancelled — the schedule needs attention (mark completed, or cancel). */
export function overdueVisits<T extends DashVisit>(visits: T[], todayISO: string): T[] {
  return visits
    .filter((v) => v.status === 'scheduled' && /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') && v.date < todayISO)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Newest COMPLETED visit date of a type ('' when none) — completed
 *  supervisory visits count toward supervisory-visit currency alongside
 *  uploaded visit forms. FUTURE-dated completions are ignored: a visit that
 *  hasn't happened yet must not read as compliance evidence (the clamp in
 *  dateCurrency exists for forward-dated plans of care, not visits). */
export function latestCompletedVisitISO(visits: DashVisit[], type: string, todayISO: string): string {
  const dates = visits
    .filter(
      (v) =>
        v.status === 'completed' &&
        v.type === type &&
        /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') &&
        v.date <= todayISO,
    )
    .map((v) => v.date)
    .sort();
  return dates.length ? dates[dates.length - 1] : '';
}

/** Recently resolved (completed or cancelled) visits, newest first — rendered
 *  as history so a mis-clicked Done/Cancel is visible and restorable rather
 *  than silently vanishing. */
export function recentResolvedVisits<T extends DashVisit>(visits: T[], limit: number): T[] {
  return visits
    .filter((v) => (v.status === 'completed' || v.status === 'cancelled') && /^\d{4}-\d{2}-\d{2}$/.test(v.date || ''))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.startTime || '').localeCompare(a.startTime || ''))
    .slice(0, Math.max(0, limit));
}

/** How many scheduled future visits exist beyond a rendered cap (for the
 *  "and N more" line, so a 6th visit doesn't look like a failed save). */
export function scheduledBeyond(visits: DashVisit[], todayISO: string, cap: number): number {
  const total = visits.filter(
    (v) => v.status === 'scheduled' && /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') && v.date >= todayISO,
  ).length;
  return Math.max(0, total - cap);
}

/** The fresher of two currency readings (a 'none' loses to anything). */
export function bestCurrency(a: DocumentCurrency, b: DocumentCurrency): DocumentCurrency {
  if (a.status === 'none') return b;
  if (b.status === 'none') return a;
  return (a.daysSince ?? Infinity) <= (b.daysSince ?? Infinity) ? a : b;
}

// ---------------------------------------------------------------------------
// Chart series (phase 2). Parsed, bounds-guarded points so a typo ("980/60",
// "9.86") can't blow out a chart's axis; unparseable values are dropped, not
// zeroed.
// ---------------------------------------------------------------------------

export interface VitalPoint {
  dateISO: string;
  /**
   * Set on a point that came from a vitals recheck rather than the note's
   * first set: the 1-based reading number, its 'HH:MM', and what the client
   * was doing. The chart draws these as hollow dots and labels them by time.
   */
  recheck?: { index: number; time: string; context: string };
  temp?: number;
  sys?: number;
  dia?: number;
  pulse?: number;
  resp?: number;
  spo2?: number;
  pain?: number;
}

function inBounds(v: number, low: number, high: number): number | undefined {
  return !isNaN(v) && v >= low && v <= high ? v : undefined;
}

function parseVitals(
  p: VitalPoint,
  v: { temperature: string; bloodPressure: string; pulse: string; respiration: string; oxygenSaturation: string; painScore?: string },
): boolean {
  p.temp = inBounds(parseFloat(v.temperature), 90, 110);
  const bp = /^\s*(\d{2,3})\s*\/\s*(\d{2,3})\s*$/.exec(v.bloodPressure || '');
  if (bp) {
    p.sys = inBounds(Number(bp[1]), 50, 260);
    p.dia = inBounds(Number(bp[2]), 20, 160);
  }
  p.pulse = inBounds(parseFloat(v.pulse), 20, 260);
  p.resp = inBounds(parseFloat(v.respiration), 4, 80);
  p.spo2 = inBounds(parseFloat(v.oxygenSaturation), 50, 100);
  if (v.painScore !== undefined) p.pain = inBounds(parseFloat(v.painScore), 0, 10);
  return (
    p.temp !== undefined ||
    p.sys !== undefined ||
    p.dia !== undefined ||
    p.pulse !== undefined ||
    p.resp !== undefined ||
    p.spo2 !== undefined ||
    p.pain !== undefined
  );
}

/**
 * One point per note carrying at least one plausible vital, oldest first,
 * followed on the same date by one point per vitals recheck (in the order
 * the nurse logged them, then by time). A recheck point carries only the
 * vitals that were retaken, so a pulse-only recheck leaves every other line
 * at its previous value (the chart connects across the gap).
 */
export function vitalSeries(notes: DashboardNote[]): VitalPoint[] {
  const points: VitalPoint[] = [];
  for (const n of notes) {
    if (!n.dateISO) continue;
    const p: VitalPoint = { dateISO: n.dateISO };
    if (parseVitals(p, n)) points.push(p);
    (n.rechecks || []).forEach((r, i) => {
      const rp: VitalPoint = { dateISO: n.dateISO, recheck: { index: i + 1, time: r.time, context: r.context } };
      if (parseVitals(rp, r)) points.push(rp);
    });
  }
  // Stable sort: same-date points keep note order (first set, then rechecks
  // in logged order), and rechecks additionally order by clock time.
  return points
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      const byDate = a.p.dateISO.localeCompare(b.p.dateISO);
      if (byDate !== 0) return byDate;
      const ta = a.p.recheck ? a.p.recheck.time || '99:99' : '';
      const tb = b.p.recheck ? b.p.recheck.time || '99:99' : '';
      if (!!a.p.recheck !== !!b.p.recheck) return a.p.recheck ? 1 : -1;
      const byTime = ta.localeCompare(tb);
      return byTime !== 0 ? byTime : a.i - b.i;
    })
    .map(({ p }) => p);
}

export interface MedWeekBucket {
  weekStartISO: string;
  given: number;
  held: number;
  refused: number;
}

/** Administrations per ISO week (current records only, scheduled + PRN),
 *  trailing `weeks` weeks including empty ones — the med-administration chart. */
export function weeklyMedBuckets(admins: DashAdmin[], weeks: number, todayISO: string): MedWeekBucket[] {
  const thisMonday = mondayOf(todayISO);
  const buckets: MedWeekBucket[] = [];
  const index = new Map<string, MedWeekBucket>();
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const weekStartISO = shiftISO(thisMonday, -7 * i);
    const b = { weekStartISO, given: 0, held: 0, refused: 0 };
    buckets.push(b);
    index.set(weekStartISO, b);
  }
  for (const a of currentAdmins(admins)) {
    if (!a.date) continue;
    const b = index.get(mondayOf(a.date));
    if (!b) continue;
    if (a.status === 'given') b.given += 1;
    else if (a.status === 'held') b.held += 1;
    else if (a.status === 'refused') b.refused += 1;
  }
  return buckets;
}

// ---------------------------------------------------------------------------
// Weekly buckets (visits + hours) — powers the tiles now and charts later.
// ---------------------------------------------------------------------------

export interface WeekBucket {
  weekStartISO: string; // Monday
  visits: number;
  hours: number;
}

function mondayOf(iso: string): string {
  const d = new Date(iso + 'T12:00:00');
  const dow = d.getDay(); // 0 Sun .. 6 Sat
  const delta = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Visits and care hours per ISO week for the trailing `weeks` weeks (oldest
 *  first, empty weeks included so charts show the gaps). */
export function weeklyBuckets(notes: DashboardNote[], weeks: number, todayISO: string): WeekBucket[] {
  const thisMonday = mondayOf(todayISO);
  const buckets: WeekBucket[] = [];
  const index = new Map<string, WeekBucket>();
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const weekStartISO = shiftISO(thisMonday, -7 * i);
    const b = { weekStartISO, visits: 0, hours: 0 };
    buckets.push(b);
    index.set(weekStartISO, b);
  }
  for (const n of notes) {
    if (!n.dateISO) continue;
    const b = index.get(mondayOf(n.dateISO));
    if (!b) continue;
    b.visits += 1;
    const h = parseFloat(n.totalHours);
    if (!isNaN(h) && h > 0 && h < 25) b.hours += h;
  }
  return buckets;
}

// --- Visit calendar (client dashboard) ---

export interface CalendarDay {
  iso: string; // YYYY-MM-DD
  inMonth: boolean;
}

/**
 * The 42 cells (6 fixed weeks, Sunday-first) of a month-view calendar.
 * Built from explicit Y/M/D components — never Date-parsing an ISO string —
 * so the grid is immune to timezone drift. month0 is 0-based (JS convention).
 */
export function monthGridDays(year: number, month0: number): CalendarDay[] {
  const firstDow = new Date(year, month0, 1).getDay();
  const days: CalendarDay[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month0, 1 - firstDow + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    days.push({ iso, inMonth: d.getMonth() === month0 });
  }
  return days;
}

/** 'July 2026' title for a month view. */
export function monthTitle(year: number, month0: number): string {
  return new Date(year, month0, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** Shift a (year, month0) pair by delta months, normalizing across years. */
export function shiftMonth(year: number, month0: number, delta: number): { year: number; month0: number } {
  const d = new Date(year, month0 + delta, 1);
  return { year: d.getFullYear(), month0: d.getMonth() };
}

/** Visits grouped by date, each day's list ordered by start time (untimed last). */
export function groupVisitsByDate<T extends DashVisit>(visits: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const v of visits) {
    if (!v.date) continue;
    const list = map.get(v.date) || [];
    list.push(v);
    map.set(v.date, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99'));
  }
  return map;
}

/**
 * Doses attested as NURSE-GIVEN at times outside the documenting nurse's own
 * shift window (from her note for that date), across [startISO..endISO].
 * Powers the "Shift-window integrity" readiness card (owner request after a
 * nurse repeatedly charted 22:00 doses on a shift ending mid-afternoon).
 * Conservative by construction: only provable mismatches count — family/proxy
 * doses, doses with no matching note, and unparseable times are all skipped
 * (capture-time gates own prevention; this surface is for supervisor review).
 */
export function outOfWindowDoseCount(
  admins: DashAdmin[],
  notes: DashboardNote[],
  startISO: string,
  endISO: string,
): number {
  // ALL of a nurse's windows for a date (split-shift second notes included),
  // plus the next-day TAIL of an overnight note (00:00 -> its end) indexed
  // under the following date, so legitimate early-morning back-charting from
  // an overnight shift is not counted.
  const windowsByNurseDate = new Map<string, Array<{ start: string; end: string; endsNextDay: boolean }>>();
  const push = (key: string, w: { start: string; end: string; endsNextDay: boolean }) => {
    const list = windowsByNurseDate.get(key) || [];
    list.push(w);
    windowsByNurseDate.set(key, list);
  };
  const HHMM_RE = /^\d{2}:\d{2}$/;
  for (const n of notes) {
    if (!n.nurseId || !n.dateISO || !n.shiftStart || !n.shiftEnd) continue;
    const endsNextDay = !!n.shiftEndDate && n.shiftEndDate > n.dateISO;
    push(`${n.nurseId}|${n.dateISO}`, {
      start: n.shiftStart,
      end: n.shiftEnd,
      endsNextDay,
    });
    const overnight =
      endsNextDay || (HHMM_RE.test(n.shiftStart) && HHMM_RE.test(n.shiftEnd) && n.shiftEnd < n.shiftStart);
    if (overnight) {
      push(`${n.nurseId}|${shiftISO(n.dateISO, 1)}`, {
        start: '00:00',
        end: n.shiftEnd,
        endsNextDay: false,
      });
    }
  }
  // The GIVING nurse is the chain root's documenter: an amendment re-stamps
  // documentedBy to the amender (often a supervisor), whose shift windows say
  // nothing about who gave the dose.
  const byId = new Map<string, DashAdmin>();
  for (const a of admins) if (a.id) byId.set(a.id, a);
  const rootDocumenter = (a: DashAdmin): string => {
    let cur: DashAdmin = a;
    for (let hop = 0; hop < 20 && cur.amends; hop += 1) {
      const prev = byId.get(cur.amends);
      if (!prev) break;
      cur = prev;
    }
    return cur.documentedBy || a.documentedBy || '';
  };
  let count = 0;
  for (const a of currentAdmins(admins)) {
    if (a.status !== 'given') continue;
    if (a.administeredByType && a.administeredByType !== 'nurse') continue;
    if (!a.date || a.date < startISO || a.date > endISO) continue;
    const giver = rootDocumenter(a);
    const ws = giver ? windowsByNurseDate.get(`${giver}|${a.date}`) : undefined;
    if (!ws || ws.length === 0) continue;
    const doseTime =
      (a.actualTime || '').trim() ||
      (a.scheduledTime && a.scheduledTime !== 'PRN' && a.scheduledTime !== 'unscheduled' ? a.scheduledTime : '');
    if (classifyDoseAgainstShiftSet(doseTime, ws) === 'outside') {
      count += 1;
    }
  }
  return count;
}
