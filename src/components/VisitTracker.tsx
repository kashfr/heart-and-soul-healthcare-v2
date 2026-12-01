'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import {
  recordPageView, recordVisitStart, type FirstTouch, type VisitSession,
} from '@/lib/visitAttribution';

// The visit is kept in the visitor's own browser: this tab's visit in
// sessionStorage, the "first seen" note in localStorage. It leaves the browser
// only when they submit a referral (see readVisitAttribution below). The rules
// about what may be recorded live in src/lib/visitAttribution.ts.
const SESSION_KEY = 'hs.visit';
const FIRST_KEY = 'hs.firstVisit';
// Written by CookieConsent. A visitor who pressed Decline is not recorded, and
// anything recorded before they pressed it is erased.
const CONSENT_KEY = 'heartandsoul_cookie_consent';

function declined(): boolean {
  if (window.localStorage.getItem(CONSENT_KEY) !== 'declined') return false;
  window.sessionStorage.removeItem(SESSION_KEY);
  window.localStorage.removeItem(FIRST_KEY);
  return true;
}

function readJson<T>(store: Storage, key: string): T | null {
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Records public page views for the "How They Found Us" block on a referral. Renders nothing. */
export default function VisitTracker() {
  const pathname = usePathname();

  useEffect(() => {
    try {
      if (declined()) return;
      const before = readJson<VisitSession>(window.sessionStorage, SESSION_KEY);
      const after = recordPageView(before, {
        pathname,
        search: window.location.search,
        referrer: document.referrer,
        ownHost: window.location.hostname,
        now: new Date(),
      });
      if (!after || after === before) return;
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(after));
      if (!before) {
        const first = recordVisitStart(readJson<FirstTouch>(window.localStorage, FIRST_KEY), after);
        window.localStorage.setItem(FIRST_KEY, JSON.stringify(first));
      }
    } catch {
      // Storage blocked (private window, strict settings): the referral simply
      // arrives without a path.
    }
  }, [pathname]);

  return null;
}

/** The visit so far, for the referral form to send with a submission. */
export function readVisitAttribution(formSeconds: number | null): Record<string, unknown> | null {
  try {
    if (declined()) return null;
    const session = readJson<VisitSession>(window.sessionStorage, SESSION_KEY);
    if (!session) return null;
    const first = readJson<FirstTouch>(window.localStorage, FIRST_KEY);
    return { ...session, ...(first ?? {}), formSeconds };
  } catch {
    return null;
  }
}
