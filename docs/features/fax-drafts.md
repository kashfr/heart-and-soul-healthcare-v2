# Fax Center drafts (stage a fax, send it later)

Read this before changing Send a Fax or how drafts are stored or sent.

## What it does

The Send a Fax window has a **Save Draft** button. A draft keeps the
recipient, office, fax number, regarding line, message, cover-sheet choice,
and the PDFs in send order. Drafts are listed under **Drafts** on the Fax
Center page, above Sent Faxes, for everyone with Fax Center access (shared,
like the outbox), so one person can set a fax up and another can send it.
**Open to Send** reopens the draft in the same window; **Delete** discards it.

A draft can be partial: a name alone, a document alone, or half a fax number
saves. Everything a send needs is checked when it is sent.

## Preview

**Preview Fax** in the Send a Fax window shows the whole fax as it would go
out: the cover sheet (when chosen) with the current To, Regarding, and Message,
then every PDF in send order. Each PDF in the list also has its own **View**,
saved on a draft or just picked. Nothing is stored, recorded, or sent, and the
number does not have to be typed twice first. The real fax differs only in the
cover's reference ("PREVIEW" here) and time. Route: `POST /api/fax/preview`
(`previewOutboundFax` in `src/lib/faxCenterServer.ts`).

## Safety rules

- **The second typing of the fax number is never saved.** Whoever sends a
  draft types the number again, and it must match the saved one. Do not add
  the confirm number to the draft or prefill it.
- **A draft sends through `sendOutboundFax`**, the same path as Send a Fax, so
  the cover sheet, sender header, stored audit PDF, and Resend all behave the
  same.
- **The draft is removed once the outbox has a record** (queued, or a failed
  attempt with a Resend button). If a check fails before that (number does not
  match, no document, a PDF that cannot be read, the fax service is off), the
  draft stays so it can be fixed.
- Sending from the window saves the latest edits first, then sends what is
  saved.

## Storage

- `faxDrafts/{id}`: the fields above plus `attachments: [{ id, fileName,
  size }]` in send order, `createdBy/ByName/At`, `updatedBy/ByName/At`.
  Server-only (`firestore.rules` denies it explicitly).
- `faxes/drafts/{draftId}/{attachmentId}.pdf` in Storage, one file per PDF.
  Server-only (default deny in `storage.rules`).

A draft is not a record of a disclosure, so Delete removes it and its PDFs
for good. Drafts are also cleaned up automatically: one not saved for
30 days (`FAX_DRAFT_KEEP_DAYS`) is deleted with its PDFs by step 8 of the
10-minute fax cron (`/api/cron/verbal-orders`, first tick of each hour,
`purgeStaleFaxDrafts`). Saving a draft again restarts its 30 days. The Drafts
list warns in red during a draft's last 7 days. Code: `src/lib/faxDraftServer.ts`, routes under
`src/app/api/fax/drafts/`, UI in `src/app/(app)/admin/fax/page.tsx`
(`SendModal`).

## API

- `GET /api/fax/drafts`: the list (newest change first, 100).
- `POST /api/fax/drafts`: create. Body is the send fields without
  `confirmNumber`, plus `attachments: [{ fileName, pdfBase64 }]`.
- `PUT /api/fax/drafts/[draftId]`: replace. `attachments` is the whole list in
  order: `{ keep: <attachment id> }` for a saved PDF, `{ fileName, pdfBase64 }`
  for a new one. A saved PDF left out is deleted. 404 when someone else sent or
  deleted the draft.
- `DELETE /api/fax/drafts/[draftId]`.
- `POST /api/fax/drafts/[draftId]/send` `{ confirmNumber }`.
- `GET /api/fax/drafts/[draftId]/file/[attachmentId]`: one saved PDF (View).
