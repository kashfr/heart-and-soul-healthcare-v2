import 'server-only';
import { requireRole, AdminAuthError, type AuthedCaller } from './adminAuthGuard';
import { getServerSettings } from './settingsServer';
import { canViewReferrals } from './referralPermissions';
import { isAssistantRole } from './roles';

/**
 * Role check plus the Settings > Referrals Access grant; throws
 * AdminAuthError like requireRole. Admins always pass. An office assistant
 * (either role) passes only while checked in Settings, read live on every
 * call; nobody is admitted by default. `supervisor: true` is for the few referral routes supervisors also
 * use (referral documents, creating a client record); a supervisor's access
 * there is by role, as before.
 */
export async function requireReferralAccess(
  request: Request,
  options: { supervisor?: boolean } = {},
): Promise<AuthedCaller> {
  const caller = await requireRole(
    request,
    options.supervisor ? ['admin', 'supervisor', 'va', 'assistant'] : ['admin', 'va', 'assistant'],
  );
  if (!isAssistantRole(caller.role)) return caller;
  const settings = await getServerSettings();
  if (!canViewReferrals(settings.referralAccess, caller.uid, caller.role)) {
    throw new AdminAuthError(403, 'You do not have Referrals access. Ask an admin to add you in Settings.');
  }
  return caller;
}
