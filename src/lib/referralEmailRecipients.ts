import { canViewReferrals } from './referralPermissions';
import { isAssistantRole } from './roles';

/**
 * Who receives the "new referral" email (Settings > Referral Emails).
 * Pure helpers shared by the settings module, the Settings page, and the
 * server-side resolver (emails/referralRecipients.ts). No Firebase imports.
 */

/** Where every new-referral email went before the setting existed. */
export const DEFAULT_REFERRAL_EMAIL = 'info@heartandsoulhc.org';

/** A referral email carries client details, so the list stays short. */
export const MAX_REFERRAL_EMAILS = 10;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim());
}

/** Trimmed, lower-cased, de-duplicated; anything that is not an address is dropped. */
export function normalizeEmailList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const raw of input) {
    if (!isValidEmailAddress(raw)) continue;
    const email = raw.trim().toLowerCase();
    if (!out.includes(email)) out.push(email);
  }
  return out.slice(0, MAX_REFERRAL_EMAILS);
}

export interface ReferralEmailStaff {
  uid: string;
  email?: string | null;
  role?: string | null;
  active?: boolean;
}

/**
 * An office assistant (either role) may be sent referral emails only while
 * she also holds Referrals Access: the email shows the same client details
 * the Referrals page does. Removing her access stops her emails without
 * anyone having to remember this second switch.
 */
export function canReceiveReferralEmails(
  referralAccess: { userUids?: string[] | null } | undefined,
  staff: ReferralEmailStaff,
): boolean {
  if (staff.active === false) return false;
  if (!isAssistantRole(staff.role)) return false;
  return canViewReferrals(referralAccess as { userUids: string[] } | undefined, staff.uid, staff.role);
}

/**
 * The final To list: the typed addresses, then each switched-on assistant who
 * is active, has Referrals Access, and has a usable email on her profile.
 * Never empty: with nobody left, the email falls back to the office inbox so
 * a referral is never announced to no one.
 */
export function pickReferralRecipients(
  settings: { emails?: string[]; userUids?: string[] } | undefined,
  referralAccess: { userUids?: string[] | null } | undefined,
  staff: ReferralEmailStaff[],
): string[] {
  const recipients = normalizeEmailList(settings?.emails ?? []);
  const chosen = new Set(settings?.userUids ?? []);
  for (const person of staff) {
    if (!chosen.has(person.uid)) continue;
    if (!canReceiveReferralEmails(referralAccess, person)) continue;
    if (!isValidEmailAddress(person.email)) continue;
    const email = person.email.trim().toLowerCase();
    if (!recipients.includes(email)) recipients.push(email);
  }
  return recipients.length > 0 ? recipients : [DEFAULT_REFERRAL_EMAIL];
}
