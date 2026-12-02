/**
 * Which link clicks on the public site count as a lead signal for Google
 * Analytics. Only the CLICK is reported (event name + the page it happened
 * on); nothing typed into the referral or contact forms ever reaches GA, and
 * /referral itself never loads GA (see SiteAnalytics.tsx).
 *
 * The event names are what the owner marks as key events in GA Admin:
 *   referral_click  a link to the referral form (header, footer, page CTAs)
 *   contact_click   a link to the contact page
 *   phone_click     a tap on the office phone number
 */
export type LeadClickEvent = 'referral_click' | 'contact_click' | 'phone_click';

/**
 * Classify a link by its raw href. `origin` is the current site origin, so an
 * absolute link back to this site counts the same as a relative one, while a
 * link to another site's /referral page does not.
 */
export function leadClickEvent(href: string | null | undefined, origin: string): LeadClickEvent | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (/^tel:/i.test(trimmed)) return 'phone_click';

  let url: URL;
  try {
    url = new URL(trimmed, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;

  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/referral') return 'referral_click';
  if (path === '/contact') return 'contact_click';
  return null;
}
