import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { Resend } from 'resend';
import { adminDb } from './firebaseAdmin';
import { getServerSettings } from './settingsServer';
import { listReferrals } from './referrals';
import { canViewReferrals } from './referralPermissions';
import { createPortalNotification } from './notificationsServer';
import { todayEasternISO } from './documentDate';
import { formatDateUS } from './dateFormat';
import { SHARE_SITE_URL } from './shareLink';
import { emailLogoBlock } from './emails/logo';
import { resolveReferralRecipients } from './emails/referralRecipients';
import type { Role } from './auth';
import { buildFollowUpDigest, followUpDigestBellText, followUpDigestEmailLines } from './referralFollowUp';

/** One doc per Eastern date; create() makes the digest once a day. */
const DIGESTS = 'referralFollowUpDigests';
/** Opens the Referrals table with the Needs Follow-Up filter on. */
export const FOLLOW_UP_QUEUE_PATH = '/admin/referrals?queue=follow-up';
const FROM_ADDRESS = 'Heart & Soul Healthcare <notifications@heartandsoulhc.org>';

/** Active staff who can open Referrals: admins, plus assistants with access. */
async function referralStaffUids(): Promise<string[]> {
  const settings = await getServerSettings();
  const snap = await adminDb().collection('users').where('role', 'in', ['admin', 'va', 'assistant']).get();
  return snap.docs
    .filter((d) => (d.data() as { active?: boolean }).active !== false)
    .filter((d) => canViewReferrals(settings.referralAccess, d.id, (d.data() as { role?: Role }).role))
    .map((d) => d.id);
}

/**
 * Weekday digest of referrals that need outreach (the cron calls this from
 * its hourly office-hours slot; the create() guard keeps it to the first call
 * of the day). Rings the bell of everyone with Referrals access, naming the
 * referrals, and emails the Settings > Referral Emails list with counts only.
 * Nothing is sent on a day with nothing to chase.
 */
export async function runReferralFollowUpDigest(): Promise<{ sent: boolean; total: number; errors: string[] }> {
  const out = { sent: false, total: 0, errors: [] as string[] };
  const settings = await getServerSettings();
  if (!settings.referralFollowUp.digest) return out;
  const db = adminDb();
  const today = todayEasternISO();
  const claim = db.collection(DIGESTS).doc(today);
  if ((await claim.get()).exists) return out;

  const digest = buildFollowUpDigest(await listReferrals(), today, settings.referralFollowUp);
  out.total = digest.total;
  try {
    await claim.create({ date: today, total: digest.total, due: digest.due.length, noContact: digest.noContact.length, quiet: digest.quiet.length, createdAt: FieldValue.serverTimestamp() });
  } catch {
    return out; // another tick claimed today's digest first
  }
  if (digest.total === 0) return out;

  const text = followUpDigestBellText(digest);
  for (const uid of await referralStaffUids()) {
    await createPortalNotification(db, { userId: uid, kind: 'referral-follow-up', text, href: FOLLOW_UP_QUEUE_PATH });
  }
  out.sent = true;

  if (!process.env.RESEND_API_KEY) return out;
  try {
    const lines = followUpDigestEmailLines(digest).map((l) => `<li style="margin:0 0 4px;">${l}</li>`).join('');
    const url = `${SHARE_SITE_URL}${FOLLOW_UP_QUEUE_PATH}`;
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: FROM_ADDRESS,
      to: await resolveReferralRecipients(),
      subject: `Referrals Needing Follow-Up Today: ${digest.total}`,
      html: `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:640px;">
      ${emailLogoBlock()}
      <h2 style="margin:0 0 4px;">Referrals Needing Follow-Up</h2>
      <p style="margin:0 0 12px;color:#6b7280;font-size:13px;">${formatDateUS(today)}</p>
      <p style="margin:0 0 8px;font-size:14px;">${digest.total} referral${digest.total === 1 ? ' needs' : 's need'} outreach today:</p>
      <ul style="margin:0 0 12px;padding-left:20px;font-size:14px;">${lines}</ul>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;">
        <tr><td style="border-radius:8px;background:#4f46e5;">
          <a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 20px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Open the follow-up list</a>
        </td></tr>
      </table>
      <p style="margin:0;font-size:12px;color:#6b7280;">Names are left out of this email on purpose. Sign in to the staff portal to see who is waiting.</p>
    </div>`,
    });
    if (error) out.errors.push(`referral follow-up email: ${error.message}`);
  } catch (err) {
    out.errors.push(`referral follow-up email: ${err instanceof Error ? err.message : String(err)}`);
  }
  return out;
}
