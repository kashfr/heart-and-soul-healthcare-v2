/**
 * Which referrals need someone to reach out today. Pure, so the Referrals
 * table ("Needs Follow-Up"), the Settings page and the weekday digest
 * (referralFollowUpServer.ts) share one rule (referralFollowUp.test.ts).
 *
 * A referral needs follow-up when any of these is true:
 *  - 'due': its Next follow-up date is today or earlier (any stage but Closed).
 *  - 'no-contact': it is still New, nobody has logged a contact, and it has
 *    waited `firstContactDays` business days since it arrived.
 *  - 'quiet': it is open (New through Authorization), has no follow-up date
 *    ahead of it, and `quietDays` business days have passed since the last
 *    logged contact (or since it arrived, when there is none).
 *
 * A follow-up date in the future silences the other two: staff have a plan.
 * Days are business days (Mon to Fri) in the agency's Eastern time, so a
 * referral that arrives Friday night is not "one day old" on Saturday.
 */

export interface ReferralFollowUpSettings {
  /** Send the weekday digest (bell + email). The table filter works either way. */
  digest: boolean;
  /** Business days a New referral may wait for its first logged contact. */
  firstContactDays: number;
  /** Business days an open referral may go without a logged contact. */
  quietDays: number;
}

export const DEFAULT_REFERRAL_FOLLOW_UP: ReferralFollowUpSettings = { digest: true, firstContactDays: 1, quietDays: 2 };
export const REFERRAL_FOLLOW_UP_MAX_DAYS = 30;

export type FollowUpReason = 'due' | 'no-contact' | 'quiet';

export interface FollowUpSubject {
  stage: string;
  submittedAt?: string | null;
  lastOutreachAt?: string | null;
  nextFollowUp?: string | null;
}

/** Stages where the agency is still working to win or place the referral. */
const OPEN_STAGES = new Set(['new', 'contacted', 'assessment', 'authorization']);

const ET_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/** An ISO timestamp as its Eastern calendar date (YYYY-MM-DD); '' if unreadable. */
export function easternDateOf(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : ET_DATE.format(new Date(t));
}

/** Mon to Fri days after `fromYmd`, up to and including `toYmd`. 0 when not later. */
export function businessDaysBetween(fromYmd: string, toYmd: string): number {
  const from = Date.parse(`${fromYmd}T00:00:00Z`);
  const to = Date.parse(`${toYmd}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to <= from) return 0;
  const days = Math.round((to - from) / 86_400_000);
  const weeks = Math.floor(days / 7);
  let count = weeks * 5;
  // Walk the leftover days (at most six) one at a time.
  for (let i = weeks * 7 + 1; i <= days; i++) {
    const dow = new Date(from + i * 86_400_000).getUTCDay();
    if (dow !== 0 && dow !== 6) count++;
  }
  return count;
}

export function referralFollowUpReason(r: FollowUpSubject, today: string, cfg: ReferralFollowUpSettings): FollowUpReason | null {
  if (r.stage === 'closed') return null;
  if (r.nextFollowUp) return r.nextFollowUp <= today ? 'due' : null;
  if (!OPEN_STAGES.has(r.stage)) return null;
  const lastContact = easternDateOf(r.lastOutreachAt);
  if (!lastContact) {
    const arrived = easternDateOf(r.submittedAt);
    if (!arrived) return null;
    const waited = businessDaysBetween(arrived, today);
    if (r.stage === 'new') return waited >= cfg.firstContactDays ? 'no-contact' : null;
    return waited >= cfg.quietDays ? 'quiet' : null;
  }
  return businessDaysBetween(lastContact, today) >= cfg.quietDays ? 'quiet' : null;
}

/** Short label for the table's Next follow-up cell when no date is set. */
export function followUpReasonLabel(reason: FollowUpReason): string {
  return reason === 'due' ? 'Due' : reason === 'no-contact' ? 'No contact yet' : 'Gone quiet';
}

export interface FollowUpDigest {
  due: string[];
  noContact: string[];
  quiet: string[];
  total: number;
}

/** Client names per reason, in the order given (callers pass newest first). */
export function buildFollowUpDigest(referrals: (FollowUpSubject & { clientName?: string })[], today: string, cfg: ReferralFollowUpSettings): FollowUpDigest {
  const out: FollowUpDigest = { due: [], noContact: [], quiet: [], total: 0 };
  for (const r of referrals) {
    const reason = referralFollowUpReason(r, today, cfg);
    if (!reason) continue;
    const name = (r.clientName || '').trim() || 'Unknown name';
    (reason === 'due' ? out.due : reason === 'no-contact' ? out.noContact : out.quiet).push(name);
    out.total++;
  }
  return out;
}

function nameList(names: string[]): string {
  const shown = names.slice(0, 4).join(', ');
  return names.length > 4 ? `${shown} and ${names.length - 4} more` : shown;
}

/** Bell text. Names are fine here: the bell lives behind the portal login. */
export function followUpDigestBellText(d: FollowUpDigest): string {
  const parts: string[] = [];
  if (d.due.length) parts.push(`${d.due.length} with a follow-up due (${nameList(d.due)})`);
  if (d.noContact.length) parts.push(`${d.noContact.length} new with no contact logged (${nameList(d.noContact)})`);
  if (d.quiet.length) parts.push(`${d.quiet.length} gone quiet (${nameList(d.quiet)})`);
  return `${d.total} referral${d.total === 1 ? ' needs' : 's need'} follow-up today: ${parts.join('; ')}.`;
}

/** Counts only: the email leaves the portal, so it names no one. */
export function followUpDigestEmailLines(d: FollowUpDigest): string[] {
  const lines: string[] = [];
  if (d.due.length) lines.push(`${d.due.length} with a follow-up date that is due today or overdue`);
  if (d.noContact.length) lines.push(`${d.noContact.length} new with no contact logged yet`);
  if (d.quiet.length) lines.push(`${d.quiet.length} with no recent contact and no follow-up date set`);
  return lines;
}

export function mergeReferralFollowUp(input: unknown): ReferralFollowUpSettings {
  const src = (input ?? {}) as Partial<ReferralFollowUpSettings>;
  const days = (v: unknown, fallback: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= REFERRAL_FOLLOW_UP_MAX_DAYS ? (v as number) : fallback);
  return {
    digest: typeof src.digest === 'boolean' ? src.digest : DEFAULT_REFERRAL_FOLLOW_UP.digest,
    firstContactDays: days(src.firstContactDays, DEFAULT_REFERRAL_FOLLOW_UP.firstContactDays),
    quietDays: days(src.quietDays, DEFAULT_REFERRAL_FOLLOW_UP.quietDays),
  };
}
