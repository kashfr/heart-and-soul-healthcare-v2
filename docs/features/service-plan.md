# Service Plan

The agency's paper "Service Plan" form (2 pages, revised): the services a
client receives, how often and for how long, diet and personal-care answers,
goals and objectives, medications, and discharge plans, signed by the
supervisor. Built 09/28/2026 at the owner's request.

## Who and where

- Tab "Service Plan" on the client dashboard (`?tab=serviceplan`), visible
  to everyone who can open the client page. It shows the current (newest)
  plan in full, chips for every earlier plan, "View PDF", and the author
  button.
- Form: `/admin/clients/{patientId}/service-plan/new`
  (`?from=<planId>` starts from a specific earlier plan). Authors: role
  `supervisor` or `admin`, never during view-as.
- Every submission is a new, signed, immutable plan. The newest plan is the
  current one; earlier plans stay on record and are marked superseded.
- Review, no changes: `/admin/clients/{patientId}/service-plan/review`.
  Same authors. See "Reviews" below.

## How often (the rule)

Ga. Comp. R. and Regs. 111-8-65-.11(2): the plan is completed within 7
working days of starting services; nursing service plans are reviewed and
updated at least every 62 days; parts are revised whenever an item on the
plan changes. GAPP manual section 916 adds a minimum of once per renewal
period and asks for the RN's and the caregiver's signatures. The 62-day rule
is the stricter one and drives the readiness clock (`SERVICE_PLAN_MAX_DAYS`).

## Reviews ("reviewed, no changes")

Decided with the owner on 09/28/2026: a routine 62-day review with nothing to
change does not write a new plan and does not re-file the full plan PDF.

- Only the current (newest) plan can be reviewed; the server refuses an
  older one.
- The review page compares the plan to today's record (`planDifferences`):
  diagnosis, allergies and diet on the client record, active MAR orders not
  named in the plan's medications, plan medications whose orders are no
  longer active, and approved care-plan tasks not named in the description
  of services. Case and punctuation are ignored; blank record fields are
  skipped. Any difference shows a "Revise the plan instead" button; the
  reviewer may still sign, but must explain in the note why the plan stands,
  and the listed differences are saved with the review.
- Stored at `servicePlans/{planId}/reviews/{reviewId}` (server-only).
- Files a one-page "Service Plan Review" PDF under the "Service Plan"
  document category, dated the review, which restarts the readiness clock.
  The plan PDF gains a "Reviews Since Signing" log.
- The tab shows the reviews, "last reviewed", and "next review due by" (red
  once overdue).

## Keeping plans from being skipped (09/30/2026)

The owner's rule: nurses must not skip service plans, or at least checking
that the plan is still good. Three layers, none of which blocks a visit:

1. **The supervisory visit asks.** The visit form (rev 3) shows the plan's
   status and, when it is missing, overdue, or due within 30 days of the
   visit, requires an answer: review now, revise now (write now when there is
   none, or only a paper plan), or not today with a reason. See
   docs/features/supervisory-visit.md.
2. **It hands off.** Review or revise sends the supervisor straight from the
   filed visit to the plan page (`?visit=<noteId>`), which shows a
   "Supervisory visit filed. Next: ..." banner (`FromVisitBanner`). The plan
   pages do not autosave a draft.
3. **Daily reminders** (`sweepServicePlanReminders`, run from the morning
   window of `/api/cron/visit-reminders`, so no new scheduler job):
   - a client is due a reminder when the plan is missing, overdue, or due
     within 7 days; once when it enters a stage or its due date moves, and
     every 7 days while overdue or missing (`servicePlanReminders.ts`);
   - it goes to whoever is scheduled for the next supervisory visit, else
     whoever did the last one, else the admins; only active supervisors and
     admins count;
   - one portal bell per client (one bell listing them all past three
     clients, linking to Communications) and one PHI-free digest email per
     person, each recorded in the Communications log;
   - state per client in `servicePlanReminders/{patientId}` (server-only).

**Status** (`servicePlanStatus`): the newest of the portal plan's signing or
reviews and any non-archived "Service Plan" document under Documents (paper
plans count, the same evidence the Survey Readiness card uses). Due 62 days
later.

## Storage

- Top-level collection `servicePlans`, one doc per signed plan. Server-only
  in `firestore.rules` (explicit deny); every read and write goes through
  `/api/service-plans` (GET list by client, POST sign) and
  `/api/service-plans/{id}/pdf`. A nurse is checked against the client's
  `assignedNurseIds` on every request (`canReadServicePlans`).
- `clientName` and `dob` are snapshotted from the client record by the
  server; the form never sends them. `signedDate` is the agency-local date
  at signing. `revisesPlanId` links a revision to the plan it started from.
- Listing sorts in memory, so no composite index is needed.
- Signing renders the PDF (`src/lib/pdf/ServicePlanPDF.tsx`, letterhead
  style) and files it under the client's Documents in the new category
  "Service Plan" (`patientDocuments` doc carries `servicePlanId` and
  `autoFiled`). Filing is non-fatal: the plan exists even if the PDF step
  fails, and the PDF can always be opened from the tab.

## Form rules (`src/lib/servicePlanShared.ts`)

- Same lines and order as the paper form. Types of services and special
  diets are chip toggles; Regular diet, Tub bath, Bed bath and Applying
  lotion to back are Yes/No.
- Required: address, diagnosis, functional limitations, at least one type
  of service, nutritional needs, allergies, times and frequency, expected
  duration, description of services, regular diet, the three personal-care
  answers, at least one goal with its objective (a used row needs both
  halves; blank spare rows are ignored), medications, discharge plans,
  supervisor name and credentials, signature. Optional: special diet boxes
  and "other", special treatments, special equipment, behaviors.
- Prefill for a first plan: address and diagnosis from the client record,
  allergies and diet from the clinical profile, medications from the active
  MAR orders, description of services from the approved active care-plan
  tasks. A revision starts from the earlier plan; "Refresh from the MAR" and
  "Use the approved care-plan tasks" buttons re-pull those two fields.
  Signer name and credentials come from the profile; the signature is
  always fresh.
- "Plan developed with" (optional): client, responsible party / caregiver,
  personal physician, plus names. Cleared on a revision.
- Caregiver signature (optional, for GAPP section 916): printed name,
  relationship, signature. A name needs a signature and vice versa. Cleared
  on a revision.
- Blocked submits outline and escort to the first field, with the list of
  issues at the top (`applyFieldErrors` pattern, ids `sp-field-*`).

## Elsewhere in the app

- Survey Readiness: "Service Plan" card and an Overview alert from the
  newest "Service Plan" document (a signed plan or a review), 62 days.
- Documents tab: the filed PDFs show a "From service plan" or "From plan
  review" chip. Like the
  other auto-filed PDFs, Replace and Move are hidden (Edit, Archive and
  Delete remain); the admin delete confirmation explains the signed plan
  stays on the tab.

## PDF gotchas

- react-pdf resolves a unitless `lineHeight` against its default 18 pt font
  size when the style inherits its size from the page, so 1.3 came out as
  23.4 pt. Every style with a `lineHeight` sets `fontSize` explicitly.
- Multi-line values render one `Text` per line (`Lines`), and
  `hyphenationCallback` keeps whole words (the default split "in-juries").
- The PDF is rebuilt from the record on every "View PDF"; the copy filed
  under Documents is the one rendered at signing. Its **Refresh PDF** button
  (staff) re-renders that stored copy in place with the current layout
  (`refreshServicePlanDocument`, `POST /api/documents/[id]/refresh-service-plan`):
  a plan as signed, without the later reviews; a review as recorded.
- Signature blocks align their two columns to the bottom so the printed
  name and the signature share one line (10/2026).

## Tests

`src/lib/servicePlanShared.test.ts`, `src/lib/pdf/servicePlanPdfRender.test.tsx`,
`src/app/(app)/admin/clients/[patientId]/ServicePlanSection.test.tsx`.

## Form revision 2 (12/2026)

The form follows the paper Service Plan in the policy manual, written against
PHCP Rule 111-8-65-.11 and the state's surveyor guidance for it. Each plan
stores `formRev`. A plan signed before this change is `formRev` 1: it has none
of the fields below and its tab view and PDF are unchanged. Every new plan and
every revision (even one started from a rev 1 plan) is written on rev 2.

What rev 2 adds, and why:

- **Weekly schedule grid** (`schedule`: time in and time out per day,
  `visitLength`, `scheduleNotes`). The guidance reads "times and frequency" as
  which days and what time of day, and "duration" as how long staff remain in
  the home. Replaces the free-text `expectedTimesFrequency`. A time out at or
  before the time in is an overnight shift.
- **Cognitive and emotional status**, **responsible party / legal guardian**,
  **start of service date**, **shower** (beside tub bath and bed bath).
- **Tasks as signed** (`tasks`). See the next section.
- **Nursing only**: the physician and date of the orders on file, and a target
  date on every goal (skilled-care goals must be time referenced). Both are
  required when Nursing is checked and not asked for otherwise.
- **Plan Development** (required): who took part, each participant's name and
  relationship, the date, the method (in person, telephone, video), and the
  confirmation that they were told of their right to take part and to accept
  or refuse services. Or: that they declined, and why. This is the record of
  collaboration the rule asks for. **The rule does not require the client or
  guardian to sign the Service Plan, and the form has no such line.** Do not
  add one. The optional caregiver signature is still there for GAPP (manual
  section 916) and prints labeled as the GAPP nursing care plan signature.
- **Plan type** (Initial or Revision, from `revisesPlanId`) and plan date (the
  signing date) print at the top.

## Tasks and the Service Plan

One task list, two places it shows:

- The live list is still the `careTasks` collection and the same editor
  (`CarePlanSection`). Approved active tasks render on progress notes and
  drive the TAR. Nothing about that changed.
- The editor is now also embedded on the Service Plan tab, under the plan
  (`#tasks`), for staff. Nobody has to leave the tab to change a task. The
  Care Plan tab still exists and is the same editor.
- **The form's first card is the task editor** (revised 12/09/2026). On a
  first plan for a client with no tasks it is titled "Step 1: Add This
  Client's Tasks"; otherwise "Tasks Staff Perform". It is the same
  `CarePlanSection` editing the same `careTasks` list, with `onTasksChange`
  feeding every change into the form, so there is no second tab and no
  Refresh button. The services section shows the approved tasks read-only,
  as they will print, with "Change the Tasks" scrolling back to the card.
  (Before this, a first plan had no tasks and no prompt to add any: the
  only cue was a grey hint and a link to another tab.)
- **Nurses drafting the plan propose tasks.** In the form a nurse gets the
  editor with `canApprove={false}` and `canManage={false}`: she can add tasks,
  which are created pending, and remove her own pending ones
  (`removePendingCareTask`). Approve, edit and discontinue stay with
  supervisors. The rules allow exactly that: a nurse on the client's care team
  (`assignedNurseIds`) may create a care task with no approval fields, and may
  delete one she created that was never approved. Pending tasks never reach a
  progress note or the TAR.
- **Pending tasks block signing.** The plan is signed with approved tasks
  only, so a pending task would silently drop off the plan. The form shows the
  signer "N tasks are waiting for your approval" in the task card and refuses
  to sign; `POST /api/service-plans` returns 409 with `pendingTasksMessage`
  when any active task for the client is pending (`pendingTaskNames` in
  `servicePlanServer.ts`). For a nurse's Send to Supervisor, pending tasks
  count in place of the description of services
  (`validateDraftForSigning(input, { pendingTasks })`; the server counts them
  itself).
- When a plan is signed it takes a dated copy of the approved active tasks
  (`tasks`: name, frequency, instructions). Tasks are changed in the editor,
  never typed into the plan. The PDF prints them numbered under "Description of
  Services and Specific Tasks to be Performed by Staff", which is what the
  guidance means by "types of service". The free-text description is then
  optional (it is required only when there are no tasks).
- The plan PDF prints only the tasks. Approval stamps, TAR boxes per day,
  ordering physician and other working metadata stay in the task editor.
- Drift: `taskListChanges(plan, liveNames)` compares the signed copy with
  today's approved list. The tab shows authors a notice ("The task list has
  changed since this plan was signed") naming what was added or removed, and
  the review page lists the same differences, so "Review, No Changes" cannot
  quietly paper over a changed task list. The fix is always to revise the plan.

The GAPP Nursing Care Plan is described below.

## Staff Review Log (read receipts)

Policy has every staff member read the Service Plan before giving care and
again when it is revised. The paper form does that with the Staff Review Log on
page 3. The portal does it with read receipts, built the same way as the
Healthcare Plan receipts (read `healthcare-plan-review.md` first; the decisions
there apply here too).

- **For a nurse.** A new progress note shows a **Service Plan** panel at the
  top of the Safety Checklist: **Open Plan**, then **I Have Read This Plan**
  (disabled until she has opened it). Once per plan. Until then "Care plan
  reviewed at start of shift" cannot be ticked and the note will not submit.
  The same confirmation is offered on the Service Plan tab, where View PDF
  counts as opening the plan.
- **A revision asks again.** A receipt is `{planId}__{uid}`, and a revision is
  a new plan. "Review, No Changes" keeps the same plan, so it does not ask
  anyone again.
- **The author is not asked.** The supervisor who signed the plan is shown in
  the log as "Wrote and signed the plan".
- **For supervisors and admins.** The tab shows the **Staff Review Log** under
  the current plan: who confirmed and when, and who on the care team has not.
  The PDF rebuilt by View PDF prints the log as its last section. The copy
  filed under Documents is the snapshot taken at signing and has no log.
- **The note keeps a snapshot.** `spReviewMeta` (JSON in the note's values):
  the plan and when this nurse confirmed. New notes only, never refreshed on
  edit. The note PDF and the admin note view print it under the Safety
  Checklist.

Decisions to keep:

- Receipts are in `servicePlanStaffReviews`, server-only (default deny). No
  rules or indexes to deploy.
- The staff-review routes let any active admin, supervisor or nurse open a
  client's **current** plan, care team or not, because a nurse joins the care
  team only when she files her first note. They serve the current plan only;
  earlier plans still go through `/api/service-plans/[id]/pdf` and its
  care-team check.
- The gate fails open: no plan on file, or a plan that could not be loaded,
  does not hold the note.

| Piece | File |
| --- | --- |
| Snapshot, gate helper, printed lines (pure) | `src/lib/servicePlanStaffReview.ts` |
| Receipts, serving the plan, the log (Admin SDK) | `src/lib/servicePlanStaffReviewServer.ts` |
| Routes | `src/app/api/service-plans/staff-review`, `[id]/staff-review`, `[id]/staff-review/file` |
| Note panel | `src/app/(marketing)/progress-note/components/ServicePlanReviewPanel.tsx` |
| Submit gate | `handleSubmit` in `src/app/(marketing)/progress-note/page.tsx` |
| Tab log and confirmation | `src/app/(app)/admin/clients/[patientId]/ServicePlanStaffReview.tsx` |

## GAPP Nursing Care Plan

GAPP manual section 916 asks for a provider nursing care plan that carries out
the physician's plan of treatment, names the individualized teaching plan
(Caregiver Skills Checklist), reports progress on the goals, and is **signed
and dated by the provider RN and the member's caregiver**. PHCP asks for no
client or caregiver signature on the Service Plan. So the two stay separate
documents printed from one signed plan: the Service Plan a state surveyor
reads is unchanged, and GAPP gets its own page with the labeled signature.

- **Who it applies to.** A plan on the current form whose client record says
  `program: 'gapp'` (`isGappPlan`). The server copies the program from the
  client record onto the plan before validating; the browser's value is never
  trusted, because it decides whether the caregiver signature is required.
- **On the form.** A **GAPP Nursing Care Plan** card (approval period, teaching
  plan, progress on the goals) and the signature card, which becomes
  **Caregiver or DFCS Signature** and is required: who is signing, printed
  name, relationship (or title and county office), signature. For a child in
  foster care the signer is the DFCS county supervisor or designee (manual
  603.3.3), and the lines print as "DFCS Representative".
- **Required for GAPP:** teaching plan, signer type, name, relationship,
  signature. Progress on the goals is required on a revision. The approval
  period is optional (the first plan is written before approval) but must be
  both dates or neither.
- **What is filed.** Signing files two PDFs: the Service Plan under "Service
  Plan" and the Nursing Care Plan under **"Nursing Care Plan (GAPP)"**, its own
  category so it never counts toward the Service Plan's 62-day clock. The
  document entry carries `servicePlanId` and `nursingCarePlan: true`; Refresh
  PDF re-renders the right one.
- **On the tab.** GAPP plans show a **Nursing Care Plan** button beside View
  PDF (`/api/service-plans/[id]/nursing-care-plan/pdf`, same care-team check).
- **A revision is signed afresh.** The caregiver signs every revision; the
  teaching plan and approval period carry over to be updated, progress on the
  goals starts blank.
- Plans signed before this (no `program` on the plan) have no Nursing Care
  Plan. Revise the plan to produce one.

| Piece | File |
| --- | --- |
| `isGappPlan`, signer types, GAPP validation | `src/lib/servicePlanShared.ts` |
| The printed document | `src/lib/pdf/NursingCarePlanPDF.tsx` |
| Render, file at signing, refresh | `src/lib/servicePlanServer.ts` |
| Route | `src/app/api/service-plans/[id]/nursing-care-plan/pdf` |

## Drafts: a nurse prepares, the supervisor signs

A nurse on the client's care team can prepare the Service Plan; a supervisor or
admin reviews it and signs. Signing is what makes it the plan, so the PHCP
requirement that the supervisor establishes the plan is met by the signature,
and the form the supervisor signs is the same one, with every line editable.

- **One working draft per client** (`servicePlanDrafts/{patientId}`,
  server-only, default deny). It holds the form as typed and **never a
  signature**: the supervisor and, for GAPP, the caregiver sign on the device
  on the day the plan is signed. A draft is never filed or printed, and the
  signed plan on file stays in effect until the draft is signed.
- **Nurse.** The Service plan tab shows **Draft a Revision** (or Draft the
  Service Plan) to a nurse on the care team. The form has **Save Draft** and
  **Send to Supervisor**; the signature cards are replaced by a note. Send to
  Supervisor checks everything except the signing lines
  (`validateDraftForSigning`), marks the draft ready and notifies supervisors
  and admins on the bell.
- **Supervisor.** The tab shows the draft with **Review and Sign Draft**. The
  form opens on the draft (an explicit "Revise from This Plan" starts over
  instead), with today's approved task list and the client's current program.
  Supervisors also get Save Draft for their own unfinished work.
- **Signing** is the ordinary `POST /api/service-plans` (supervisors and
  admins only). It records `draftedByName` on the plan when someone else
  started the draft, then deletes the draft. The plan view shows "Drafted by".
- **Discard.** Supervisors and admins may discard any draft; a nurse only one
  she started.
- A nurse who is not yet on the care team cannot draft (she cannot read the
  client's plans either). The first plan for a new client is usually the
  supervisor's. A nurse on the care team can propose the tasks in the draft's
  Tasks step; the supervisor approves them before signing (see "Tasks and the
  Service Plan").

| Piece | File |
| --- | --- |
| `ServicePlanDraft`, `draftInput`, `validateDraftForSigning` | `src/lib/servicePlanShared.ts` |
| Save, read, discard, notify | `src/lib/servicePlanDraftServer.ts` |
| Route | `src/app/api/service-plans/draft` |
| Crediting the drafter and closing the draft at signing | `createServicePlan` in `src/lib/servicePlanServer.ts` |
