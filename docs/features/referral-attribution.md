# Referral attribution ("How They Found Us")

Every referral submitted on the public site carries a short record of how the
submitter got there. It shows on the referral card under **How They Found Us**
and as one line in the notification email.

## What is recorded

| Card row | Meaning |
|---|---|
| Came from | The outside site that sent them (host and page, no query string), plus any `utm_` campaign tags. "Direct" means a typed address, a bookmark, or a link in an email or document. |
| Landed on | The first public page of the visit. |
| Pages viewed | Public pages opened during the visit, in order (up to 30). |
| Time on form | Seconds from opening `/referral` to submitting. |
| Earlier visits | Shown from the second visit on: visit count on this browser, first visit date, and where that first visit came from. |
| Device | Browser, operating system and desktop/phone/tablet, read from the request by the server. |

## Privacy rules

These are enforced in `src/lib/visitAttribution.ts`, on the browser and again
on the server. Do not loosen them without thinking about PHI.

- Only allowlisted public paths are recorded (`/`, `/about`, `/blog`,
  `/contact`, `/programs`, `/sms-terms`, `/referral`). `/admin`, `/shared`,
  `/progress-note` and every other route are skipped, so a URL with a patient
  id or share token can never land in a trail. A new public section is
  untracked until it is added to `TRACKED_PREFIXES`.
- Query strings are never kept, apart from the five standard `utm_` tags.
- No IP address is stored.
- Nothing is sent to an analytics service. The visit sits in the visitor's own
  browser (`sessionStorage` key `hs.visit`, `localStorage` key
  `hs.firstVisit`) and leaves it only as part of a referral they submit.
- A visitor who presses **Decline** on the cookie banner is not recorded, and
  anything recorded before they pressed it is erased (`VisitTracker` reads the
  banner's `heartandsoul_cookie_consent` key).
- The record is the top-level `attribution` field on the `referrals` document.
  It is not part of `details`, so it is not shared with partner agencies,
  printed on the call sheet, or exported.

## How it flows

1. `VisitTracker` (mounted in the root layout) calls `recordPageView` on every
   path change.
2. The referral form calls `readVisitAttribution(formSeconds)` at submit and
   passes it as the second argument of `processReferralSubmission`.
3. The server action rebuilds it field by field with `sanitizeAttribution`,
   adds the device from the `User-Agent` header, and hands it to
   `createReferral`. Any failure here is non-fatal: the referral is created
   without a path.
4. `ReferralDetail` renders `attributionRows`.

## Limits worth knowing

- A cross-site click only tells the browser the site it came from, not the
  page. To learn which page of the GAPP site sent a visitor, tag that link
  (`?utm_source=gapp-site&utm_content=<page>`); the tags are picked up here.
- Referrals from before 12/2026, phone referrals, and referrals forwarded from
  the GAPP site's own form have no attribution, and the section is hidden.
- Private windows and browsers that block storage send nothing.
- For an older referral, the only evidence is the Cloud Run request log
  (about 30 days): find the `POST /referral` at the submission time, then
  query that `httpRequest.remoteIp`.

## Lead clicks in Google Analytics

Separate from the per-referral path above, `SiteAnalytics` sends three GA4
events from the public pages (`src/lib/leadClicks.ts` decides which links
count):

- `referral_click`: any link to `/referral` (header, footer, page buttons)
- `contact_click`: any link to `/contact`
- `phone_click`: a tap on a `tel:` link

Only the click is sent, with the page it happened on (`link_page`). The hit
goes out from the public page in the capture phase, before Next navigates;
`/referral` itself still never loads or fires GA. The owner marks these as
key events in GA Admin (Data display, then Key events), so the Traffic
acquisition report shows lead clicks per channel. GA property: account
391654711, property 533334650, tag `G-26HBSM36Q3`.
