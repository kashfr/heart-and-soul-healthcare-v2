import { describe, it, expect } from 'vitest';
import {
  attributionRows, describeSource, describeUserAgent, formatDuration, parseReferrer,
  recordPageView, recordVisitStart, sanitizeAttribution, trackablePath, type VisitSession,
} from './visitAttribution';

const OWN = 'www.heartandsoulhc.org';
const at = (iso: string) => new Date(iso);
const view = (pathname: string, extra: Partial<{ search: string; referrer: string; now: Date }> = {}) => ({
  pathname, search: '', referrer: '', ownHost: OWN, now: at('2026-11-19T19:53:39Z'), ...extra,
});

describe('trackablePath', () => {
  it('records public pages and the referral form', () => {
    expect(trackablePath('/')).toBe('/');
    expect(trackablePath('/programs/gapp/trach-and-ventilator-care')).toBe('/programs/gapp/trach-and-ventilator-care');
    expect(trackablePath('/referral')).toBe('/referral');
  });

  it('never records app, share-link or charting pages', () => {
    for (const p of ['/admin/clients/abc123', '/shared/referral/sometoken', '/progress-note', '/login', '/referrals-old']) {
      expect(trackablePath(p)).toBeNull();
    }
  });

  it('drops query strings', () => {
    expect(trackablePath('/blog/post?name=someone')).toBe('/blog/post');
  });
});

describe('parseReferrer', () => {
  it('keeps the outside host and path, without the query', () => {
    expect(parseReferrer('https://www.bing.com/search?q=private+words', OWN)).toEqual({ host: 'bing.com', path: '/search' });
    expect(parseReferrer('https://www.georgiapediatricprogram.health/', OWN)).toEqual({ host: 'georgiapediatricprogram.health', path: '' });
  });

  it('treats our own site, with or without www, as no referrer', () => {
    expect(parseReferrer('https://heartandsoulhc.org/about', OWN)).toEqual({ host: '', path: '' });
  });

  it('ignores junk', () => {
    expect(parseReferrer('not a url', OWN)).toEqual({ host: '', path: '' });
    expect(parseReferrer('android-app://com.google.android.gm/', OWN)).toEqual({ host: '', path: '' });
  });
});

describe('recordPageView', () => {
  it('starts a visit on the first public page with the referrer and campaign tags', () => {
    const s = recordPageView(null, view('/', {
      referrer: 'https://www.georgiapediatricprogram.health/',
      search: '?utm_source=gapp-site&utm_medium=referral&gclid=abc',
    }));
    expect(s).toMatchObject({
      landingPage: '/', referrerHost: 'georgiapediatricprogram.health',
      utmSource: 'gapp-site', utmMedium: 'referral', utmCampaign: '',
    });
    expect(s?.pages).toEqual([{ path: '/', at: '2026-11-19T19:53:39.000Z' }]);
  });

  it('adds later pages but keeps the original source', () => {
    const first = recordPageView(null, view('/', { referrer: 'https://www.bing.com/' }));
    const second = recordPageView(first, view('/referral', { referrer: 'https://other.example/', now: at('2026-11-19T19:53:43Z') }));
    expect(second?.referrerHost).toBe('bing.com');
    expect(second?.pages.map((p) => p.path)).toEqual(['/', '/referral']);
  });

  it('skips private pages and repeats of the same page', () => {
    const first = recordPageView(null, view('/about'));
    expect(recordPageView(first, view('/admin/clients/abc'))).toBe(first);
    expect(recordPageView(first, view('/about'))).toBe(first);
    expect(recordPageView(null, view('/admin'))).toBeNull();
  });

  it('caps the trail', () => {
    let s: VisitSession | null = null;
    for (let i = 0; i < 80; i++) s = recordPageView(s, view(`/blog/post-${i}`));
    expect(s?.pages.length).toBe(30);
  });
});

describe('recordVisitStart', () => {
  it('remembers the first visit and counts later ones', () => {
    const session = recordPageView(null, view('/', { referrer: 'https://www.google.com/' }))!;
    const first = recordVisitStart(null, session);
    expect(first).toEqual({ firstVisitAt: session.startedAt, firstSource: 'google.com', visitCount: 1 });
    expect(recordVisitStart(first, { ...session, startedAt: '2026-11-25T10:00:00.000Z' })).toEqual({ ...first, visitCount: 2 });
  });
});

describe('sanitizeAttribution', () => {
  const good = {
    landingPage: '/', referrerHost: 'georgiapediatricprogram.health', referrerPath: '',
    utmSource: '', utmMedium: '', utmCampaign: '', utmTerm: '', utmContent: '',
    startedAt: '2026-11-19T19:53:39.000Z',
    pages: [{ path: '/', at: '2026-11-19T19:53:39.000Z' }, { path: '/referral', at: '2026-11-19T19:53:43.000Z' }],
    firstVisitAt: '2026-11-19T19:53:39.000Z', firstSource: 'georgiapediatricprogram.health', visitCount: 1,
    formSeconds: 448,
  };

  it('passes a normal visit through and adds the device', () => {
    expect(sanitizeAttribution(good, 'Microsoft Edge on Windows (Desktop)')).toEqual({
      ...good, device: 'Microsoft Edge on Windows (Desktop)',
    });
  });

  it('returns null for nothing usable', () => {
    expect(sanitizeAttribution(null, '')).toBeNull();
    expect(sanitizeAttribution('x', '')).toBeNull();
    expect(sanitizeAttribution({ ...good, landingPage: '/admin/clients/abc' }, '')).toBeNull();
    expect(sanitizeAttribution({ ...good, startedAt: 'yesterday' }, '')).toBeNull();
  });

  it('strips anything the browser should not have sent', () => {
    const out = sanitizeAttribution({
      ...good,
      referrerHost: 'Evil.com/<script>',
      referrerPath: '/search?q=secret',
      utmCampaign: 'x'.repeat(500),
      pages: [{ path: '/shared/referral/token', at: good.startedAt }, { path: '/about', at: 'bad' }, ...good.pages, 'junk'],
      formSeconds: -5,
      visitCount: 1e9,
      extra: { anything: true },
    }, '')!;
    expect(out.referrerHost).toBe('evil.comscript');
    expect(out.referrerPath).toBe('/search');
    expect(out.utmCampaign.length).toBe(120);
    expect(out.pages.map((p) => p.path)).toEqual(['/', '/referral']);
    expect(out.formSeconds).toBeNull();
    expect(out.visitCount).toBe(9999);
    expect(out).not.toHaveProperty('extra');
  });
});

describe('describeUserAgent', () => {
  it('names the common browsers', () => {
    expect(describeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0')).toBe('Microsoft Edge on Windows (Desktop)');
    expect(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iOS (Phone)');
    expect(describeUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36')).toBe('Chrome on Android (Phone)');
    expect(describeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36')).toBe('Chrome on Mac (Desktop)');
    expect(describeUserAgent('')).toBe('');
  });
});

describe('display', () => {
  const base = { referrerHost: '', referrerPath: '', utmSource: '', utmMedium: '', utmCampaign: '' };

  it('names where the visit came from', () => {
    expect(describeSource({ ...base, referrerHost: 'georgiapediatricprogram.health' })).toBe('Our GAPP Site (georgiapediatricprogram.health)');
    expect(describeSource({ ...base, referrerHost: 'google.com' })).toBe('Google Search');
    expect(describeSource({ ...base, referrerHost: 'gradyhealth.org', referrerPath: '/resources' })).toBe('gradyhealth.org, page /resources');
    expect(describeSource({ ...base, utmSource: 'newsletter', utmMedium: 'email', utmCampaign: 'case-managers' })).toBe('Tagged link: newsletter / email / case-managers');
    expect(describeSource(base)).toMatch(/^Direct/);
  });

  it('formats durations', () => {
    expect(formatDuration(45)).toBe('45 sec');
    expect(formatDuration(448)).toBe('7 min 28 sec');
    expect(formatDuration(120)).toBe('2 min');
    expect(formatDuration(3900)).toBe('1 hr 5 min');
  });

  it('builds the card rows, leaving out what does not apply', () => {
    const a = sanitizeAttribution({
      landingPage: '/', referrerHost: 'georgiapediatricprogram.health', startedAt: '2026-11-19T19:53:39.000Z',
      pages: [{ path: '/', at: '2026-11-19T19:53:39.000Z' }, { path: '/referral', at: '2026-11-19T19:53:43.000Z' }],
      formSeconds: 448, visitCount: 1,
    }, 'Microsoft Edge on Windows (Desktop)')!;
    expect(attributionRows(a, (iso) => iso)).toEqual([
      { label: 'Came from', value: 'Our GAPP Site (georgiapediatricprogram.health)' },
      { label: 'Landed on', value: 'Home Page (/)' },
      { label: 'Pages viewed', value: 'Home Page (/)\n/referral' },
      { label: 'Time on form', value: '7 min 28 sec' },
      { label: 'Device', value: 'Microsoft Edge on Windows (Desktop)' },
    ]);
    const again = attributionRows({ ...a, visitCount: 3, firstSource: 'bing.com' }, () => '11/12/2026');
    expect(again.find((r) => r.label === 'Earlier visits')?.value).toBe('Visit 3 on this browser. First visit 11/12/2026, from bing.com');
  });
});
