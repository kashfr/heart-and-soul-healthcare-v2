# Fax Center: incoming faxes, referrals, and client records

Read this before changing how incoming faxes are recorded or filed, or how a
referral becomes a client.

## Where incoming faxes come from

Every incoming fax is a document in `verbalOrderInbound/{id}` (shared with the
Verbal Orders queue). Two sources:

- **The portal line (SRFax).** The 10-minute cron sweep records each unread
  fax by its SRFax `FaxDetailsID` (numeric). The PDF is not stored; it is
  fetched from SRFax by `fileName` when viewed or filed.
- **Added by hand** (`source: 'upload'`, ids start with `up_`). "Add a Received
  Fax" in the Fax Center stores the PDF under `faxes/inbound-uploads/{id}/`
  and records `storagePath`. Use this for faxes that reached another fax
  number (the old MetroFax line) or came on paper.

`readInboundFaxBytes()` in `src/lib/inboundFaxPdf.ts` reads either kind. Every
reader of an inbound fax (preview, File to Client, File as Signed PPOT, the
Verbal Orders signed-copy route) must go through it, and every id check must
use `INBOUND_FAX_ID_RE`.

Both kinds are matched the same way on arrival: the sender's number against
open PPOT requests (`ppotCandidateKeys`) and open verbal orders
(`candidateOrderIds`). Nothing is filed automatically.

## Filing

- **File to Client** files into a client's Documents (`patientDocuments`), or,
  when the person is still a referral, into `referralDocuments/{id}` (file
  under `referrals/{referralId}/documents/`). Referral documents show on the
  referral's card and are copied into the client's Documents when the client
  record is created.
- **File as Signed PPOT** files against the open PPOT request. A client's copy
  goes to Documents (ISP / Plan of Treatment); a referral's copy stays with
  the request under `ppot/signed/` until the record is created. The referral
  card's Documents list still shows it, first, with a Signed PPOT badge
  (`signedPpotRow` in `referralDocumentsServer.ts`, served at document id
  `signed-ppot`), so everything filed for a referral is visible in one place.

## Creating the client record from a referral

"Create Client Record" on the referral card (admins, and assistants with Referrals Access who are individually checked) calls
`convertReferralToClient()` in `src/lib/referralConvertServer.ts`. It does what
the Clients page does by hand: the directory doc with the next record number
from `counters/patients`, the clinical profile (physician, Medicaid ID), then
copies the referral's documents and signed PPOT into Documents, carries the
PPOT request over under the client's key, logs the activity, sets
`referral.patientId`, and moves the referral to Active. The transaction that
creates the record also claims the referral, so it can only happen once.

What the intake answers become is decided in `referralConvertShared.ts`
(`planFromReferral`), which is where to add a new field mapping.

## Requesting a PPOT: who is listed and what is filled in

`listPpotSubjects()` lists open referrals that have no client record yet, and
every client. A referral with `patientId` set is left out, so a person who
became a client appears once, as the client; the referral card's
`?ppot=referral:<id>` link opens that client (`fromReferralId`).

The request modal chooses as little as it can for the sender:

- **Request type** (`defaultPpotRequestType`): a referral is a new case; a
  client is a recertification only when an authorization is on file. A client
  with none yet starts with neither chosen.
- **Physician**: nothing is filled in until the sender picks from the
  "Physician on the record" dropdown (`ppotPhysicianOptions`): the client's
  Physicians card, plus the clinical profile's attending physician when the
  card does not list that doctor. The practice ("Office") comes from the card;
  the clinical profile has no office field.
- After sending, the fax number is saved back to the clinical profile only
  when the request went to the attending physician (`samePhysician`), so a
  request to a specialist never puts the specialist's fax under the
  attending's name.

## PPOT follow-ups

Waiting on Physicians includes Send Follow-up Fax for authorized Fax Center
users. It confirms the saved physician and fax number, sends Appendix T with a
follow-up cover sheet, and records the staff sender and submission date. The
original request date stays unchanged. Delivery is checked in Sent Faxes.
Cancelled or received requests cannot be followed up. Each request allows one
follow-up attempt per Eastern calendar day, with a transactional claim shared
by manual and automatic sends. Failed submissions remain retryable in Sent
Faxes. Unknown provider outcomes retain the claim for investigation; never
clear it without checking the outbox/provider status first.

Settings > Fax Center accepts a list of increasing calendar-day offsets from
the original request, such as 3, 7, 10. The preset button fills these values;
an empty list disables automatic follow-up faxes. Staff escalation remains a
separate one-time notification and does not stop later scheduled faxes.
Existing settings without the list retain the old single follow-up interval.
The existing cron runs during weekday office hours in Eastern time.

A transaction selects only the latest outstanding milestone and records the
request age covered by the attempt. Earlier missed milestones are skipped,
not sent in a burst or on subsequent days. Manual attempts cover all milestones
through that day; later ones remain eligible. Known failed submissions consume
the milestone (retry through Sent Faxes); unknown outcomes keep the pending
claim, blocking further automatic or manual follow-ups until investigated.
Original request dates are never reset. Filing/cancellation blocks future claims.
Schedule edits apply to existing requests on the next scheduled check and never
send anything directly from the settings screen. No SMS is sent.

## Catching a signed PPOT filed as an ordinary document

A signed Appendix T that is uploaded or filed as a plain document leaves its
request at `sent`, and the Fax Center keeps faxing the physician (this
happened: six follow-ups for a form already on the chart). Three catches:

- **Referral upload.** While the referral's PPOT request is waiting, Upload
  Document will not submit until staff answer "Is this the signed Appendix T
  (PPOT)?". Yes files it against the request (`uploadSignedPpotForReferral`);
  No sends `notSignedPpot: true`. The route returns 409 for a lookalike
  uploaded without that answer.
- **Client Documents tab.** While `ppotRequests/client_{id}` is waiting
  (`GET /api/documents/ppot-open`), every document that looks like a PPOT
  (`isPpotLookalike` in `ppotShared.ts`: title or file name says PPOT, "plan
  of treatment" or "Appendix T", or the category is ISP / Plan of Treatment)
  gets an amber prompt. "Yes, Mark Received" asks the signed date and calls
  `markDocumentAsSignedPpot` (`ppotDocumentLinkServer.ts`): the request
  becomes received with `received.source: 'document'`, and the document gets
  the category, the signed date, `ppotRequestKey` and `ppotCheck: 'yes'`. The
  file is not touched. "No" stores `ppotCheck: 'no'` so it is not asked again.
  This covers every way a document reaches the chart: upload, Edit, a fax
  filed to the client, and documents carried over when a referral converts.
- **Automatic follow-ups.** `runPpotReminderSweep` holds the scheduled fax
  for a client request while an unanswered lookalike is on the chart, and
  sends Fax Center users one bell a day linking to the Documents tab
  (`heldNoticeDate` on the request). Answering either way releases it.
  Manual Send Follow-up Fax is not held.

Not covered: order dates on the care plan and MAR are not advanced when a
request is closed from a document (File as Signed PPOT in the Fax Center
offers that checklist); set them by hand. A fax filed to a REFERRAL as an
ordinary document is only caught once the referral becomes a client.

## Correcting a referral PDF before conversion

The referral drawer offers Replace PDF on ordinary documents and the signed
PPOT. Admin, supervisor, and VA staff can preview and upload a corrected,
unencrypted PDF (up to 20 MB). This replaces the file only: signed date,
receipt status, category, and original inbound fax link remain unchanged.
It does not undo an erroneous PPOT receipt classification.

Replacement files have unique storage paths. The old metadata and path are
retained in the document/request's `revisions` subcollection and a referral
activity entry records the staff member. A version token rejects concurrent
replacement. The transaction reads and writes the referral alongside the
document, serializing against conversion's patientId claim; after conversion,
corrections must use the client's Documents. Conversion copies the latest
replacement. The original inbound fax is never modified.

## Undoing mistaken PPOT filing on a referral

Before client conversion, Undo PPOT filing on the signed-PPOT document row
refiles the current PDF as an ordinary referral document with a staff-selected
title, category, and date. This keeps any cleaned-up/replaced copy. The inbound
fax stays filed and points to the ordinary document, preventing double filing.
The PPOT receipt is cleared and the request returns to sent/Waiting on Physicians.
Its original date and follow-up/escalation history remain; scheduled follow-ups
may resume. The confirmation explicitly states this, and undo sends no fax.

The correction is one transaction across the referral, request, inbound fax,
new document, activity, and request filingCorrections history. It checks the
PDF version and inbound filing link, rejects duplicate/concurrent corrections,
and serializes against client conversion. Old receipt metadata/files are kept.
This action is limited to referrals without a client record; it does not undo
clinical order dates on existing clients.

## Correcting document details

Edit details on an unconverted referral corrects the physician signed date
for signed PPOTs, or the title/category/document date for ordinary documents.
It leaves PDF bytes, PPOT receipt status, original filing attribution, and
follow-up history unchanged. Dates must be real calendar dates, no later than
today in Eastern time. A transaction stores the previous metadata in revisions,
logs the correction to referral activity, and blocks edits after conversion.

The opaque revision token includes both the file path and the latest revision
id. Detail edits and PDF replacements advance that id; replace, edit, and undo
all reject stale versions. Existing records without a revision id remain valid.

Settings > Create Client Records from Referrals is opt-in (December 2026).
Admins can always create a client record. Nobody else can by default: an
assistant of either role needs Referrals Access AND her own check in this
section (`referralConversion.userUids`, empty by default). Supervisors and
nurses have no Referrals page and cannot be granted it. One rule,
`canCreateClientFromReferral(referralConversion, referralAccess, uid, role)`,
decides it for the button on the referral card, the Settings checkboxes, and
both the preview and conversion endpoints, which read the current server
settings on every request, so a revocation (of either setting) takes effect
at once. The Settings list shows assistants only; one without Referrals
Access is disabled with "Needs Referrals Access", and her saved check comes
back when that access does. This grant does not expand Firestore clinical
read permissions or general client-edit permissions.

Until December 2026 admins and supervisors had this by role and could be
individually excluded through `referralConversion.excludedUserUids`. That
list is no longer read; a value left in `settings/global` is ignored.

## Uploading to a referral (no fax involved)

"Upload Document" in a referral card's Documents section takes any PDF,
however it arrived (PandaDoc, email, the family, a scan), with a category,
date, and title, and files it like a fax filed to the referral
(`uploadReferralDocument` in `src/lib/referralUploadServer.ts`). When the
referral has a PPOT request still waiting, the upload can instead be filed as
the signed Appendix T (`uploadSignedPpotForReferral`): it marks the request
received exactly as File as Signed PPOT does, with `received.source: 'upload'`
and no inbound fax. Undo PPOT filing handles that case (no fax to unlink).
Once the referral has a client record, uploads go on the client's Documents.

## Releases signed elsewhere

Release of Information has two more form types besides DBHDD and CHOA:
"Georgia HIPAA authorization (signed elsewhere)" (`ga-hipaa`, good two years
from signing, as the form states) and "Other release (signed elsewhere)"
(`outside`, with the expiration written on it, or none). Nothing is prepared:
`POST /api/fax/roi` with `{ signedDate, pdfBase64 }` records the release and
files its signed copy in one step (`recordOutsideRoi`), so it is tracked,
expires, can be faxed with the introduction letter, and feeds File to Client
suggestions like any other release.

## Editing a release

Every release that isn't cancelled has **Edit** in the list.
`roiEditableFields` (src/lib/roiShared.ts) decides what can change without
changing what someone signed: phone and fax always; everything recorded on a
release signed elsewhere (including the signed date, and the expiration on an
"Other" release, which recompute when it expires); the facility and wording
of a DBHDD release still waiting on a signature (it is reprinted). A signed
DBHDD or CHOA release keeps its name, address, and wording: cancel and prepare
a new one to change those. `PATCH /api/fax/roi/[id]` (`editRoi`) ignores
anything not allowed, keeps an `edits` history on the record, notes old and
new values on the referral's timeline, and carries the audit actor so a
client's activity history shows it. The filed PDF is never changed, but its
title and date follow a corrected facility or signed date (`syncRoiDocument`),
unless staff renamed the document by hand. On a referral card, a release's
signed copy (`roiId` on the document row) shows **Edit Release**, which opens
this editor, instead of the generic Edit details.

## Sending multiple PDF attachments

Send a Fax accepts up to 10 PDFs, with a 10 MB combined input limit. Staff can
add batches, remove files, and move them up/down; the confirmation lists the
final order. `/api/fax` accepts `attachments: [{fileName, pdfBase64}]` while
retaining the legacy single-file payload for older browser tabs. The endpoint
bounds the actual request body as well as the decoded total.

`prepareFaxAttachments` validates every PDF before sending, flattens filled
form fields, and copies pages in attachment order. It rejects unreadable,
encrypted, empty, oversized, and over-page-limit packets as a whole. The limit
is 50 pages including the optional cover. The existing outbound path adds one
cover sheet, stores the exact combined audit PDF, and queues one fax. Sent Faxes
and retries use that same complete packet; no documents are sent separately.

## Supporting attachments and client batch uploads

General Send a Fax accepts multiple PDFs. PPOT requests (new/recertification),
manual PPOT follow-ups, ROI Fax to Facility, and verbal-order creation/resends
also accept optional supporting PDFs. The picker permits up to 10 PDFs totaling
10 MB, with reorder/remove controls. Generated forms remain first. The server
validates and combines the complete packet, capped at 50 pages including covers
and 10 MB. Fax attachments remain PDF-only.

PPOT and verbal-order supporting packets are stored separately and retained for
later manual and automatic follow-ups. New follow-up attachments append to the
saved supporting packet. Sent Faxes Retry sends the exact stored packet; it does
not change a historical fax. A known pre-send PPOT validation failure releases
the daily claim so staff can correct their files; an uncertain provider outcome
retains the existing duplicate-send guard.

Client Documents and the permission-gated assistant workspace support batches of
up to 20 PDFs, JPEG/PNG/HEIC photos, or Word files, each under 20 MB. Files remain
separate originals with individual titles, categories, and MM/DD/YYYY dates.
Defaults may be applied to pending files. Sequential progress and per-file errors
keep confirmed successful uploads out of subsequent retries. Existing upload
permissions, storage rules, and audit paths are unchanged. Replacement of an
existing document remains a single-file action. No migration or rule change.

## Outbound sender identity (every fax names the organization)

Every fax the portal sends names Heart and Soul Healthcare beside the sender,
through one helper in `src/lib/faxShared.ts`:

- `faxSenderLine(name)` gives "<Name>, Heart and Soul Healthcare", or the
  organization alone when no name is known (automatic PPOT and verbal-order
  reminders). It never doubles the organization. The cover sheet's From line
  uses it.
- `faxHeaderLine(name)` is the SRFax header (`sFaxFromHeader`, printed across
  the top of every page, so it also covers faxes sent without a cover sheet and
  every verbal-order fax). If the full line passes SRFax's 50-character limit
  it falls back to the organization alone, so a long name never cuts it off.
- `srfaxQueueFax` takes a required `senderName` and always builds the header
  itself; no caller can send a bare name or leave the header off.
- A Resend keeps the original sender (`sentByName`), not whoever pressed it.

Tests: `src/lib/faxSender.test.ts` (helper, wire header, cover From line),
`src/lib/faxCenterSender.test.ts` (Fax Center, ROI, PPOT send + retry),
`src/lib/verbalOrderAttachments.test.ts` (verbal orders and the reminder).

Faxes sent outside the portal (the SRFax web site or email-to-fax) use the
SRFax account's own header and cover settings, which the portal cannot change.
