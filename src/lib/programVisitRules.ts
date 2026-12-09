/**
 * Which recurring visits each payer program requires, and how often. One
 * place, so Survey Readiness, the supervisory visit scheduler and the
 * reminders agree. Pure (no Firebase).
 *
 * Read from the October 2026 manuals (owner's decision 12/09/2026 to follow
 * each program's own rule rather than 30 days for everyone):
 *
 *  - GAPP: RN supervisory assessment of each LPN once a month, at least 20
 *    days apart (GAPP manual 901.9, 912.1.11). GAPP has no "RN oversight"
 *    visit; that is DBHDD language.
 *  - NOW/COMP: the waiver manual defers to the Private Home Care license rule
 *    for supervision (COMP Part III 2204): a supervisory home visit at least
 *    every 92 days (Rule 111-8-65-.10). Separately, DBHDD policy 02-808 has
 *    the provider RN make a monthly oversight visit where skilled nursing is
 *    authorized. That is the RN Oversight card, not the supervisory visit.
 *  - ICWP: monitoring visit at least every 90 days (ICWP manual 902.2.7).
 *  - EDWP: within 62 days over 24 units a week, otherwise 92 (EDWP Personal
 *    Support Services 1407.1.1). The client record does not hold the units,
 *    so the tighter 62 is used.
 *  - No program on the record: 30 days, the agency's earlier rule, until the
 *    client is classified.
 *
 * GAPP personal support (aide or family caregiver) is supervised every two
 * weeks (manual 919). The record does not say which GAPP service a client
 * has; the agency's GAPP clients are skilled nursing, so 30 is used. Revisit
 * if a GAPP personal support client is admitted.
 */

export interface SupervisoryRule {
  /** Days allowed between supervisory visits. */
  days: number;
  /** Where the number comes from, for the readiness card. */
  basis: string;
}

const DEFAULT_RULE: SupervisoryRule = { days: 30, basis: 'agency baseline until a program is set' };

const SUPERVISORY_RULES: Record<string, SupervisoryRule> = {
  gapp: { days: 30, basis: 'GAPP monthly supervisory assessment, manual 901.9' },
  'now-comp': { days: 92, basis: 'Private Home Care Rule 111-8-65-.10' },
  icwp: { days: 90, basis: 'ICWP manual 902.2.7' },
  edwp: { days: 62, basis: 'EDWP Personal Support Services 1407.1.1' },
};

export function supervisoryRule(program: string | undefined | null): SupervisoryRule {
  return SUPERVISORY_RULES[String(program || '')] ?? DEFAULT_RULE;
}

export const supervisoryIntervalDays = (program: string | undefined | null): number => supervisoryRule(program).days;

/** Days between RN oversight visits where they apply (DBHDD policy 02-808). */
export const RN_OVERSIGHT_DAYS = 30;

/**
 * Whether a monthly RN oversight visit is expected for this client. An RN
 * oversight hours authorization on file always means yes. Otherwise a GAPP
 * client never is, whatever service level was entered (GAPP has no RN
 * oversight visit); NOW/COMP is; and any other program is when its service
 * level is built on RN oversight. The supervisor's monthly reminder
 * (supervisorFollowUp.ts) uses this same test.
 */
export function rnOversightExpected(c: { program?: string | null; serviceLevel?: string | null; hasOversightAuthorization?: boolean }): boolean {
  if (c.hasOversightAuthorization === true) return true;
  if (c.program === 'gapp') return false;
  return c.program === 'now-comp' || c.serviceLevel === 'rn-oversight' || c.serviceLevel === 'rn-lpn-daily';
}
