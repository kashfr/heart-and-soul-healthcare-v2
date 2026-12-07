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

/** Grant only referral conversion; this does not grant general clinical access. */
export function canCreateClientFromReferral(
  settings: ReferralConversionSettings | undefined,
  uid: string | null | undefined,
  role: Role | null | undefined,
): boolean {
  if (!uid || settings?.excludedUserUids?.includes(uid)) return false;
  if (role === 'admin' || role === 'supervisor') return true;
  return isAssistantRole(role) && (settings?.userUids.includes(uid) ?? false);
}
