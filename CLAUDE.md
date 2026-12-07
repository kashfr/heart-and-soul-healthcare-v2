# Heart and Soul Healthcare portal

Next.js + Firebase staff portal and marketing site. Merging to `main` deploys
the app to Cloud Run; Firestore rules and indexes deploy separately (see
DEPLOY-CHECKLIST.md). Run `npx tsc --noEmit`, `npm test`, and `npm run build`
before pushing; CI runs the same three. To see what is live, open
https://www.heartandsoulhc.org/api/version (deployed commit, build id, build
time).

Before any reply that mentions a PR's status (open, merged, live), check it:
`gh pr view <n> --json state,mergedAt,mergeCommit`, then compare the merge
commit with /api/version. PRs here often merge within minutes, and nothing
notifies the session when one merges (the CI monitor only fires on failures,
conflicts and review comments).

## Feature notes

Read the matching note before changing one of these features.

- Assistant roles (Virtual Assistant vs. Assistant) and the Referrals Access
  toggle (who may open Referrals and Agencies): docs/features/assistant-roles-and-referral-access.md
- Referral emails (Settings > Referral Emails: who receives the new-referral
  email, typed addresses plus assistants with Referrals Access): docs/features/referral-emails.md
- Referral follow-up (Needs Follow-Up on the Referrals table, the weekday
  digest, Settings > Referral Follow-Up): docs/features/referral-follow-up.md
- Assistant client access (VA grants mirrored to users/{uid}.clientAccess; the staff dashboard with no deletes, dollars, or charting):
  docs/features/assistant-client-access.md
- Home Supervisory Visit form, shared vitals component, abnormal-vitals
  follow-up: docs/features/supervisory-visit.md
- Supervisory visit scheduling (next visit on filing, open visits offered to
  all supervisors, accept, hand-off, daily sweep): docs/features/supervisory-scheduling.md
- Per-client vitals baselines (client record, note snapshot, how the
  ranges are judged): docs/features/vitals-baselines.md
- Service Plan (per-client signed plan, tab + form + PDF filing):
  docs/features/service-plan.md
- Communications log (visit notices word for word, manual log):
  docs/features/communications-log.md
- RN oversight hours (real visit times, billing capped at the monthly
  authorization, non-billable follow-up visits): docs/features/oversight-hours.md
- RN oversight note vitals (rev 3) and the location dropdown:
  docs/features/oversight-note.md
- Sliding scale insulin and meal-anchored medication times (MAR orders,
  dose charting, printed MAR): docs/features/sliding-scale.md
- Fax Center incoming faxes (portal line and added by hand), filing to a
  referral, creating a client record from a referral: docs/features/fax-center-inbound.md
- Fax Center drafts (Save Draft in Send a Fax, Drafts list, number retyped at
  send time): docs/features/fax-drafts.md
- Phone referrals ("Log Phone Referral" quick capture on the Referrals page):
  docs/features/phone-referrals.md
- Editing referrals (Edit Details: phone referrals fully, website referrals
  only in fields the GAPP screening never reads): docs/features/referral-editing.md
- Referral attribution ("How They Found Us" on the referral card: what is
  recorded about a submitter's visit, and the privacy rules):
  docs/features/referral-attribution.md
- Healthcare plan review (Healthcare Plan documents, read receipts, the
  progress-note panel and submit gate): docs/features/healthcare-plan-review.md
- Document page edits (Pages on the Documents tab: replace or add pages inside
  a stored PDF): docs/features/document-page-edit.md
- Declared test account and test client: TEST-ACCOUNT.md
