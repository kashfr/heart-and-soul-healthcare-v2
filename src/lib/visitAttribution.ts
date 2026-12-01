// How a referral's submitter reached the site: the outside site they came
// from, the page they landed on, the public pages they looked at, and how long
// the form took. First-party only. It is kept in the visitor's own browser
// until they submit a referral, then stored on that referral and nowhere else;
// nothing here is sent to an analytics service.
//
// PRIVACY RULES (do not loosen without thinking about PHI):
//  - Only allowlisted PUBLIC paths are ever recorded. /admin, /shared,
//    /progress-note and every other route is skipped, so a URL that carries a
//    patient id or a share token can never land in a trail.
//  - Query strings are never kept, on our own pages or on the outside
//    referrer, apart from the five standard utm_ campaign tags.
//  - No IP address is stored.
//
// Pure functions only (shared by the browser tracker, the server action, the
// referral card and the tests). Browser storage lives in VisitTracker.tsx.

/** Public marketing pages plus the referral form itself. */
const TRACKED_PREFIXES = ['/about', '/blog', '/contact', '/programs', '/sms-terms', '/referral'];

const MAX_PAGES = 30;
const MAX_TEXT = 120;
const MAX_PATH = 200;

export interface VisitPage {
  path: string;
  /** ISO time the page was opened. */
  at: string;
}

/** One browser visit (a tab session), built up page by page. */
export interface VisitSession {
  landingPage: string;
  /** Outside site that sent the visitor; '' for a typed address, bookmark or email link. */
  referrerHost: string;
  referrerPath: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  startedAt: string;
  pages: VisitPage[];
}

/** What this browser remembers across visits. */
export interface FirstTouch {
  firstVisitAt: string;
  /** Where the very first visit came from (utm source, else referrer host, else ''). */
  firstSource: string;
  visitCount: number;
}

/** What is stored on a referral. */
export interface VisitAttribution extends VisitSession, FirstTouch {
  /** Seconds between opening the referral form and submitting it. */
  formSeconds: number | null;
  /** Browser and device, read from the request by the server. */
  device: string;
}

/** The path to record for a page, or null when the page must not be recorded. */
export function trackablePath(pathname: string): string | null {
  const path = (pathname || '').split('?')[0].split('#')[0];
  if (path === '/') return '/';
  const ok = TRACKED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
  return ok ? path.slice(0, MAX_PATH) : null;
}

function isOwnHost(host: string, ownHost: string): boolean {
  const strip = (h: string) => h.toLowerCase().replace(/^www\./, '');
  return strip(host) === strip(ownHost);
}

/** The outside site in a document.referrer value. Query strings are dropped. */
export function parseReferrer(referrer: string, ownHost: string): { host: string; path: string } {
  if (!referrer) return { host: '', path: '' };
  try {
    const url = new URL(referrer);
    if (!/^https?:$/.test(url.protocol) || isOwnHost(url.hostname, ownHost)) return { host: '', path: '' };
    return {
      host: url.hostname.toLowerCase().replace(/^www\./, '').slice(0, MAX_TEXT),
      path: url.pathname === '/' ? '' : url.pathname.slice(0, MAX_PATH),
    };
  } catch {
    return { host: '', path: '' };
  }
}

function utm(search: string, key: string): string {
  try {
    return (new URLSearchParams(search).get(key) ?? '').trim().slice(0, MAX_TEXT);
  } catch {
    return '';
  }
}

export interface PageViewInput {
  pathname: string;
  search: string;
  referrer: string;
  ownHost: string;
  now: Date;
}

/**
 * Add a page view to the visit. Returns the visit unchanged when the page is
 * not a recordable public page (and null when there is no visit yet), so a
 * visit only begins on a public page.
 */
export function recordPageView(session: VisitSession | null, input: PageViewInput): VisitSession | null {
  const path = trackablePath(input.pathname);
  if (!path) return session;
  const at = input.now.toISOString();

  if (!session) {
    const ref = parseReferrer(input.referrer, input.ownHost);
    return {
      landingPage: path,
      referrerHost: ref.host,
      referrerPath: ref.path,
      utmSource: utm(input.search, 'utm_source'),
      utmMedium: utm(input.search, 'utm_medium'),
      utmCampaign: utm(input.search, 'utm_campaign'),
      utmTerm: utm(input.search, 'utm_term'),
      utmContent: utm(input.search, 'utm_content'),
      startedAt: at,
      pages: [{ path, at }],
    };
  }

  const last = session.pages[session.pages.length - 1];
  if (last && last.path === path) return session; // re-render or refresh of the same page
  if (session.pages.length >= MAX_PAGES) return session;
  return { ...session, pages: [...session.pages, { path, at }] };
}

/** The first-touch record after a new visit begins. */
export function recordVisitStart(first: FirstTouch | null, session: VisitSession): FirstTouch {
  if (!first) {
    return {
      firstVisitAt: session.startedAt,
      firstSource: session.utmSource || session.referrerHost,
      visitCount: 1,
    };
  }
  return { ...first, visitCount: Math.min(first.visitCount + 1, 9999) };
}

// ---------------------------------------------------------------------------
// Server side: never trust what the browser sent.
// ---------------------------------------------------------------------------

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
}

function isoOrEmpty(value: unknown): string {
  if (typeof value !== 'string') return '';
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

/** A storable copy of whatever the browser sent, or null when there is nothing usable. */
export function sanitizeAttribution(raw: unknown, device: string): VisitAttribution | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const landingPage = trackablePath(text(r.landingPage, MAX_PATH));
  const startedAt = isoOrEmpty(r.startedAt);
  if (!landingPage || !startedAt) return null;

  const pages: VisitPage[] = [];
  if (Array.isArray(r.pages)) {
    for (const p of r.pages.slice(0, MAX_PAGES)) {
      const page = (p ?? {}) as Record<string, unknown>;
      const path = trackablePath(text(page.path, MAX_PATH));
      const at = isoOrEmpty(page.at);
      if (path && at) pages.push({ path, at });
    }
  }

  const seconds = typeof r.formSeconds === 'number' && Number.isFinite(r.formSeconds) ? Math.round(r.formSeconds) : null;
  const visits = typeof r.visitCount === 'number' && Number.isFinite(r.visitCount) ? Math.round(r.visitCount) : 1;

  return {
    landingPage,
    referrerHost: text(r.referrerHost).toLowerCase().replace(/[^a-z0-9.-]/g, ''),
    referrerPath: text(r.referrerPath, MAX_PATH).split('?')[0],
    utmSource: text(r.utmSource),
    utmMedium: text(r.utmMedium),
    utmCampaign: text(r.utmCampaign),
    utmTerm: text(r.utmTerm),
    utmContent: text(r.utmContent),
    startedAt,
    pages,
    firstVisitAt: isoOrEmpty(r.firstVisitAt) || startedAt,
    firstSource: text(r.firstSource),
    visitCount: Math.min(Math.max(visits, 1), 9999),
    formSeconds: seconds !== null && seconds >= 0 && seconds <= 86400 ? seconds : null,
    device: text(device),
  };
}

/** "Microsoft Edge on Windows (Desktop)" from a User-Agent header. */
export function describeUserAgent(ua: string): string {
  if (!ua) return '';
  const browser =
    /Edg(e|A|iOS)?\//.test(ua) ? 'Microsoft Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : 'Other Browser';
  const os =
    /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux'
    : 'Other';
  const kind = /iPad|Tablet/.test(ua) ? 'Tablet' : /Mobi|iPhone|Android/.test(ua) ? 'Phone' : 'Desktop';
  return `${browser} on ${os} (${kind})`;
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

const KNOWN_SOURCES: Array<[RegExp, string]> = [
  [/(^|\.)georgiapediatricprogram\.health$/, 'Our GAPP Site (georgiapediatricprogram.health)'],
  [/(^|\.)hshcga\.org$/, 'Our Old Site (hshcga.org)'],
  [/(^|\.)google\.[a-z.]+$/, 'Google Search'],
  [/(^|\.)bing\.com$/, 'Bing Search'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo Search'],
  [/(^|\.)yahoo\.com$/, 'Yahoo Search'],
  [/(^|\.)(facebook\.com|fb\.com)$/, 'Facebook'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, 'ChatGPT'],
  [/(^|\.)(claude\.ai|perplexity\.ai|copilot\.microsoft\.com|gemini\.google\.com)$/, 'An AI Assistant'],
];

/** A plain-words name for where the visit came from. */
export function describeSource(a: Pick<VisitSession, 'referrerHost' | 'referrerPath' | 'utmSource' | 'utmMedium' | 'utmCampaign'>): string {
  const parts: string[] = [];
  if (a.referrerHost) {
    const known = KNOWN_SOURCES.find(([re]) => re.test(a.referrerHost));
    parts.push(known ? known[1] : a.referrerHost);
    if (a.referrerPath) parts[0] += `, page ${a.referrerPath}`;
  }
  if (a.utmSource || a.utmCampaign) {
    const tag = [a.utmSource, a.utmMedium, a.utmCampaign].filter(Boolean).join(' / ');
    parts.push(`Tagged link: ${tag}`);
  }
  return parts.length ? parts.join('. ') : 'Direct (typed address, bookmark, or a link in an email or document)';
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m >= 60) return `${Math.floor(m / 60)} hr ${m % 60} min`;
  return s ? `${m} min ${s} sec` : `${m} min`;
}

/** A page path as staff should read it: the bare "/" is the home page. */
export function pageLabel(path: string): string {
  return path === '/' ? 'Home Page (/)' : path;
}

/** Label and value rows for the referral card. `formatDate` renders an ISO time. */
export function attributionRows(
  a: VisitAttribution,
  formatDate: (iso: string) => string
): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Came from', value: describeSource(a) },
    { label: 'Landed on', value: pageLabel(a.landingPage) },
  ];
  if (a.pages.length > 1) {
    rows.push({ label: 'Pages viewed', value: a.pages.map((p) => pageLabel(p.path)).join('\n') });
  }
  if (a.formSeconds !== null) {
    rows.push({ label: 'Time on form', value: formatDuration(a.formSeconds) });
  }
  if (a.visitCount > 1) {
    const from = a.firstSource ? `, from ${a.firstSource}` : '';
    rows.push({
      label: 'Earlier visits',
      value: `Visit ${a.visitCount} on this browser. First visit ${formatDate(a.firstVisitAt)}${from}`,
    });
  }
  if (a.device) rows.push({ label: 'Device', value: a.device });
  return rows;
}
