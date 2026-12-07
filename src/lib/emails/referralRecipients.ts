import 'server-only';
import { adminDb } from '@/lib/firebaseAdmin';
import { getServerSettings } from '@/lib/settingsServer';
import { DEFAULT_REFERRAL_EMAIL, pickReferralRecipients, type ReferralEmailStaff } from '@/lib/referralEmailRecipients';

/**
 * The To list for a new-referral email, read live from Settings > Referral
 * Emails on every send. Any failure (settings unreadable, staff lookup down)
 * falls back to the office inbox: a referral email must still go out.
 */
export async function resolveReferralRecipients(): Promise<string[]> {
  try {
    const settings = await getServerSettings();
    const uids = settings.referralEmails.userUids;
    let staff: ReferralEmailStaff[] = [];
    if (uids.length > 0) {
      const snaps = await adminDb().getAll(...uids.map((uid) => adminDb().doc(`users/${uid}`)));
      staff = snaps
        .filter((s) => s.exists)
        .map((s) => {
          const d = s.data() as { email?: string; role?: string; active?: boolean };
          return { uid: s.id, email: d.email, role: d.role, active: d.active };
        });
    }
    return pickReferralRecipients(settings.referralEmails, settings.referralAccess, staff);
  } catch (err) {
    console.error('Referral recipients lookup failed; using the office inbox.', err);
    return [DEFAULT_REFERRAL_EMAIL];
  }
}
