# Document page edits (Replace or Add Pages)

The Documents tab has a **Pages** button on every staff-uploaded PDF. It
replaces a run of pages, or adds pages at a chosen spot, without downloading
and re-uploading the whole document. Typical use: a signed packet whose one
page was left blank until an authorization arrived.

## How it works

- Dialog: `EditPagesModal` in `DocumentsSection.tsx`. It asks the server for
  the page count (`GET /api/documents/[id]/pages`), then offers "Replace
  Pages" (page, optional "through page") or "Add Pages" (at the end, at the
  beginning, after page N). The upload holds ONLY the new page(s): a PDF (all
  of its pages are used, in order) or one JPG/PNG (becomes one page the size
  of its neighbour).
- `POST /api/documents/[id]/pages` (multipart) calls `editDocumentPages` in
  `patientDocumentsServer.ts`, which downloads the stored PDF, runs the pure
  `editPdfPages` (`src/lib/pdfPageEdit.ts`, pdf-lib), writes the result as a
  new object `pages-<ms>-<name>` in the document's own folder, repoints the
  metadata, and removes the previous file, the same as Replace.
- The edit happens INSIDE the original PDF (remove + insert), not by
  rebuilding it, so untouched pages keep their content exactly.

## Rules that matter

- Staff only (`requireStaffOrAssistant` with write), blocked in view-as.
- Not offered on auto-filed PDFs (notes, service plans: the source re-renders
  them and would wipe the edit) or on non-PDF files. The server refuses both
  too.
- The dialog sends the page count it showed; a mismatch is a 409 so stale
  page numbers never hit the wrong page.
- Audit: `replacedAt/By/ByName` are stamped (the healthcare plan review
  watches `replacedAt`) and each edit is appended to `pageEdits` on the
  document (`at`, `by`, `byName`, `summary`, `sourceFileName`,
  `pagesBefore`, `pagesAfter`). The card reads "pages edited by <name>".
- The previous file is NOT kept, matching Replace. If a prior version must
  survive, upload the new version as its own document and archive the old.
- Password-protected PDFs are refused with a message pointing to Replace.
- A cryptographic signature embedded in a PDF is invalidated by any change
  to the file. E-sign packets carry a visible certificate page, which is
  kept, but a validator would no longer show the file as untouched.
- All writes go through the Admin SDK: no Firestore or Storage rules change.
