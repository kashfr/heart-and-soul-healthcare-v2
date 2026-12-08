import type { Role } from './auth';
import { isAssistantRole } from './roles';
import type { ReferralAccessSettings, ReferralConversionSettings } from './settings';

/**
 * Who may open Referrals and Agencies. Pure, so the sidebar, the pages and
 * the API routes share one rule (referralPermissions.test.ts). Admins always
 * may. An office assistant (either role) may only when checked in Settings >
 * Referrals Access. There is no default access: a missing or unsaved list
 * admits no one, virtual assistants included.
 */
export function canViewReferrals(
  settings: ReferralAccessSettings | undefined,
  uid: string | null | undefined,
  role: Role | null | undefined,
): boolean {
  if (!uid || !role) return false;
  if (role === 'admin') return true;
  if (!isAssistantRole(role)) return false;
  return Array.isArray(settings?.userUids) && settings.userUids.includes(uid);
}

/**
 * Who may create a client record from a referral (Settings > Create Client
 * Records from Referrals). Opt-in since December 2026: admins always may;
 * anyone else must hold Referrals Access (they cannot reach a referral
 * without it) AND be individually checked. Nobody has it by role, so a
 * supervisor, who has no Referrals page, never does. This grants referral
 * conversion only, not general clinical access.
 */
export function canCreateClientFromReferral(
  settings: ReferralConversionSettings | undefined,
  referralAccess: ReferralAccessSettings | undefined,
  uid: string | null | undefined,
  role: Role | null | undefined,
): boolean {
  if (!uid || !role) return false;
  if (role === 'admin') return true;
  if (!canViewReferrals(referralAccess, uid, role)) return false;
  return Array.isArray(settings?.userUids) && settings.userUids.includes(uid);
}
