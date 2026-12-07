# Referral follow-up

Keeps referrals from going quiet. A referral that has waited too long for
outreach shows under **Needs Follow-Up** on the Referrals table, and a weekday
digest tells staff the list is waiting. Added December 2026 after a referral
was lost to slow follow-up.

## The rule

One pure function decides it everywhere: `referralFollowUpReason` in
`src/lib/referralFollowUp.ts` (tests in `referralFollowUp.test.ts`). A referral
needs follow-up when any of these is true:

- **Due**: its Next follow-up date is today or earlier (any stage but Closed).
- **No contact yet**: it is still New, no contact is logged, and it has waited
  `firstContactDays` business days since it arrived (default 1).
- **Gone quiet**: it is open (New through Authorization), has no follow-up
  date, and `quietDays` business days have passed since the last logged
  contact (default 2). With no contact logged, the clock runs from arrival.

A follow-up date still in the future silences the other two, because staff
have a plan. Active, Referred Out and Closed referrals are only ever flagged
by a date. Days are business days (Monday to Friday) on the Eastern calendar,
so a referral that arrives Friday night is one day old on Monday.

Only "Log Contact" entries count as contact (`lastOutreachAt`). A plain note,
a fax, or a stage move does not reset the clock.

## Where it shows

- Referrals table: the **Needs Follow-Up** button (with a count) filters to
  these referrals. Without a date, the Next follow-up cell reads "No contact
  yet" or "Gone quiet".
- `/admin/referrals?queue=follow-up` opens the table with the filter on. The
  digest links there.

## The weekday digest

`runReferralFollowUpDigest` (`src/lib/referralFollowUpServer.ts`) runs from
the existing ten-minute sweep (`/api/cron/verbal-orders`, step 9) in its
hourly weekday office-hours slot. A `referralFollowUpDigests/{date}` document
created with `create()` keeps it to once a day, so it goes out at the first
tick, 8 AM Eastern. No new scheduler job is needed.

- Bell: everyone active with Referrals access (admins, plus assistants checked
  in Settings > Referrals Access). The text names the referrals, which is fine
  behind the login.
- Email: the Settings > Referral Emails list. Counts only, no names, because
  it leaves the portal.
- Nothing is sent on a day with nothing to chase.

## Settings

Settings > Referral Follow-Up (Intake & access), stored at
`settings/global.referralFollowUp`: `digest` (on by default),
`firstContactDays` and `quietDays` (1 to 30). The table filter works whether
or not the digest is on.

## Related, but separate

Physician chasing for an Appendix T is its own schedule: Settings > Fax Center
> PPOT automatic follow-up days (automatic re-faxes) and PPOT staff escalation.
Those count calendar days from the request and do not use this rule.

No Firestore rules or index changes. `referralFollowUpDigests` is written only
by the Admin SDK.
