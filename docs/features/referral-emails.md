# Referral emails

Settings > Referral Emails (Intake & access group) decides who receives the
"new referral" email. Before December 2026 the address was hard-coded to the
office inbox (info@heartandsoulhc.org); that inbox is still the default until
an admin saves a different list.

## What is covered

- Heart & Soul website referral form (`processReferralSubmission` in
  `src/app/actions.ts`).
- Referrals forwarded from the Georgia Pediatric Program website
  (`sendReferralNotification`, called by `/api/referrals/intake`).

Not covered, by design: the contact form and EDWP consent notices (both still
go to the office inbox), the confirmation sent to the person who submitted the
referral, and every Reply-To address. Phone referrals are logged by staff and
send no email.

## The setting

`settings/global.referralEmails`:

- `emails`: typed addresses, 1 to 10, stored trimmed and lower-cased. The save
  is refused with an empty list or an invalid address.
- `userUids`: office assistants (either role) switched on to receive the email
  too, at the address on their portal profile.

An assistant only receives the email while she is active AND holds Referrals
Access (see assistant-roles-and-referral-access.md). The email shows the same
client details as the Referrals page, so the two are tied together: unchecking
her Referrals Access stops her emails even if her box here was left checked.
The Settings page disables the checkbox and shows "Needs Referrals Access".

## How a send resolves recipients

`resolveReferralRecipients` (`src/lib/emails/referralRecipients.ts`) reads the
settings and the chosen profiles on every send, so a change takes effect on
the next referral with no deploy. The rules live in the pure
`pickReferralRecipients` (`src/lib/referralEmailRecipients.ts`). If the list
resolves to nobody, or the lookup fails, the email goes to the office inbox: a
referral is never announced to no one. All recipients are on one To line and
can see each other.

No Firestore rules or index changes.
