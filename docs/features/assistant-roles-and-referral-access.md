# Assistant roles and Referrals Access

## Two office roles (December 2026)

- **Virtual Assistant** (`va`): remote office support working from outside
  the US.
- **Assistant** (`assistant`): office support working in the US.

They share one permission model. Neither role can chart, see notes, manage
staff, or open Settings, and every office area is opened person by person in
Settings: Referrals Access, Assistant Client Access, Fax Center, EDWP
Consents, and Create Client Records from Referrals. Use `isAssistantRole()`
from `src/lib/roles.ts` wherever code means "either office assistant"; never
compare against `'va'` alone unless the difference below is intended.
`ROLE_LABELS` / `roleLabel()` in the same file hold the display names.

The only difference is the "not set yet" default of the older EDWP Consents
picker, which was written for the virtual assistant and stays hers: until
that list is first saved, every virtual assistant has EDWP Consents access
and no Assistant does. Referrals Access has no such default (owner decision,
12/06/2026): nobody but admins has it until checked.

`firestore.rules` (`isAssistantRole()`) and `storage.rules` treat both roles
alike: client data only through the mirrored `users/{uid}.clientAccess`
grant, and no care-task charting. `mirrorAssistantClientAccess` mirrors and
clears grants for both roles.

## Referrals Access

Settings > Referrals Access (`settings.referralAccess.userUids`) decides
which assistants of either role may open Referrals and Agencies. Admins
always may. A missing, unsaved, or `null` list is an empty list: every
person, virtual assistants included, is switched on by hand. Supervisors and nurses never see the pages; a
supervisor still reaches the referral document and create-client routes by
role, as before.

One rule, `canViewReferrals` in `src/lib/referralPermissions.ts`, is shared
by:

- the sidebar (`requiresReferrals` on the Referrals and Agencies items) and
  the Dashboard's Referrals card;
- the page gate `ReferralAccessGate` in the referrals and agencies layouts;
- every server route under `/api/admin/referrals`, `/api/admin/agencies`,
  and the provider-list test email, through `requireReferralAccess`
  (`src/lib/referralAccessServer.ts`), which reads the setting live on each
  call. Pass `{ supervisor: true }` only on the routes supervisors already
  used (referral documents, signed-PPOT undo).

Creating a client record from a referral needs both Referrals Access and the
separate Create Client Records from Referrals check, which is opt-in for
everyone but admins (see fax-center-inbound.md).

Not covered by this toggle: the Fax Center can file an incoming fax to a
referral and send PPOT/ROI faxes for one. That stays behind the Fax Center
grant, so do not give Fax Center access to someone who should not see
referral names.

## Validation and deployment

Run TypeScript, Vitest, and the production build. The rule is covered in
`referralPermissions.test.ts`, `referralAccessServer.test.ts`, and
`AppShell.test.tsx`. `scripts/test-patient-roster-rules.mjs` has Assistant
role cases (needs a local Firestore emulator, which needs Java).

Deploy `firestore.rules` and `storage.rules` after the app
(`DEPLOY-CHECKLIST.md`). Until the rules are deployed, do not give an
Assistant a client-access grant or expect one to work: the old rules do not
know the role, so a granted Assistant is denied client data, and the old
care-task rules do not exclude the role. Referrals themselves are served
only by the server routes, so the Referrals toggle works as soon as the app
is live. No index change and no data migration.
