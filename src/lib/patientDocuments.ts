import type { PageEdit } from './pdfPageEdit';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getBlob, ref, uploadBytesResumable, type UploadTask } from 'firebase/storage';
import { db, storage } from './firebase';
import { authedFetch } from './authedFetch';

/**
 * Client documents: uploaded files (plan of care, initial assessment,
 * supervisory visit forms, physician orders, scans) whose bytes live in Cloud
 * Storage and whose metadata lives in the `patientDocuments` collection.
 * Staff and assigned nurses upload and view. Staff can edit a document's
 * labeling, archive it, or replace its file (the old file is removed
 * server-side); only an admin can hard-delete one, through a privileged
 * route that snapshots it first. RN oversight visit notes file themselves
 * here automatically (sourceNoteId links back to the note).
 */

// Categories live in docCategories.ts (no Firebase imports) so server code
// can validate against the same list; re-exported here for existing imports.
export { DOC_CATEGORY_GROUPS, DOC_CATEGORIES, type DocCategory } from './docCategories';
import type { DocCategory } from './docCategories';


/** Categories that should always show as filter chips (the compliance
 *  checklist), even when the client has none on file yet. */
export const CORE_DOC_CATEGORIES: readonly DocCategory[] = [
  'Plan of Care (485)',
  'Initial Assessment',
  'Supervisory Visit',
  'RN Oversight',
];

export const MAX_DOC_BYTES = 20 * 1024 * 1024; // keep in sync with storage.rules

/** contentType -> short label. Keep in sync with the storage.rules allowlist. */
export const ALLOWED_DOC_TYPES: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/heic': 'HEIC',
  'application/msword': 'DOC',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
};

export interface PatientDocument {
  id?: string;
  patientId: string;
  category: string;
  title: string;
  fileName: string;
  storagePath: string;
  contentType: string;
  size: number;
  docDate: string; // YYYY-MM-DD — the date ON the document (drives currency tracking)
  /** The period the document COVERS (inclusive ISO dates), when it has one:
   *  the month of an eligibility letter, the span of an authorization, a plan
   *  of care's certification period. Both set or neither (see documentPeriod.ts). */
  periodStart?: string;
  periodEnd?: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedByRole: string;
  uploadedAt?: unknown;
  archived: boolean;
  archivedBy?: string;
  archivedByName?: string;
  archivedAt?: unknown;
  /** Set when the file was swapped out after upload. */
  replacedAt?: unknown;
  replacedBy?: string;
  replacedByName?: string;
  /** Set on the signed Appendix T that closed a PPOT request. */
  ppotRequestKey?: string;
  /** Staff's answer to "is this the signed PPOT?" while a request was waiting. */
  ppotCheck?: 'yes' | 'no';
  /** Page-level edits (Pages on the Documents tab), oldest first. */
  pageEdits?: { at: string; by: string; byName: string; summary: string; sourceFileName?: string; pagesBefore?: number; pagesAfter?: number }[];
  /** Set when staff edited the title, category, or date by hand. A note-filed
   *  entry keeps those details when the note is re-filed. */
  detailsEditedAt?: unknown;
  detailsEditedByName?: string;
  /** Present on documents the server filed from a submitted note. */
  sourceNoteId?: string;
  /** The note's noteType (filed since 09/2026); older entries infer it from the category. */
  sourceNoteType?: string;
  autoFiled?: boolean;
  /** Present on the PDF filed when a Service Plan is signed. */
  servicePlanId?: string;
  /** Present on the one-page PDF filed for a "reviewed, no changes" review. */
  servicePlanReviewId?: string;
  /** Present, with servicePlanId, on the GAPP Nursing Care Plan filed at signing. */
  nursingCarePlan?: boolean;
  /** Set when an admin moved the document here from another client's chart. */
  movedFrom?: { patientId: string; documentId: string };
  movedAt?: unknown;
  movedBy?: string;
  movedByName?: string;
}

export interface DocUploader {
  uid: string;
  name: string;
  role: string;
}

function sanitizeFileName(name: string): string {
  const cleaned = (name || '').replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
  return cleaned || 'document';
}

// Extension fallback for browsers that report an empty File.type (Windows/
// Android commonly do for .heic). Only allowlisted types are inferable.
const EXT_CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function resolveContentType(file: File): string {
  if (file.type) return file.type;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return EXT_CONTENT_TYPES[ext] || '';
}

/**
 * Upload one file + write its metadata doc. The Storage path embeds the
 * pre-allocated metadata doc id (the create rule pins storagePath to it, so
 * metadata can never point at another client's file). File first, metadata
 * second: a failed metadata write leaves an orphaned, unreferenced file
 * (invisible, harmless); the reverse order could show metadata for bytes that
 * never arrived.
 */
/** How long an upload may go without moving a single byte before it is
 *  abandoned. The SDK otherwise retries a blocked connection silently for 10
 *  minutes, leaving the modal frozen at 0% with nothing to tell the user. */
export const UPLOAD_STALL_MS = 60_000;

/**
 * Waits for a resumable upload, reporting percent progress, and cancels it
 * with a plain-language error when it stalls (no bytes moving for
 * UPLOAD_STALL_MS) or the SDK gives up. The caller marks the file Failed, so
 * the user can retry instead of watching a frozen bar.
 */
export function awaitUpload(task: UploadTask, onProgress?: (pct: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let sent = -1;
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { stalled = true; task.cancel(); }, UPLOAD_STALL_MS);
    };
    arm();
    task.on(
      'state_changed',
      (snap) => {
        if (snap.bytesTransferred > sent) { sent = snap.bytesTransferred; arm(); }
        onProgress?.(Math.round((snap.bytesTransferred / Math.max(1, snap.totalBytes)) * 100));
      },
      (err) => {
        clearTimeout(timer);
        const code = (err as { code?: string }).code;
        if (stalled || code === 'storage/retry-limit-exceeded') {
          reject(new Error('The upload could not reach the file server. Check your internet connection, and if you use a VPN, ad blocker, or strict tracking protection, turn it off for this site or try another browser, then retry.'));
        } else if (code === 'storage/unauthorized') {
          reject(new Error('You do not have permission to upload documents for this client.'));
        } else {
          reject(err);
        }
      },
      () => { clearTimeout(timer); resolve(); },
    );
  });
}

export async function uploadPatientDocument(
  params: {
    patientId: string;
    file: File;
    category: DocCategory;
    title: string;
    docDate: string;
    /** ISO pair, both or neither; empty strings mean no period. */
    periodStart?: string;
    periodEnd?: string;
    uploader: DocUploader;
  },
  onProgress?: (pct: number) => void,
): Promise<string> {
  const { patientId, file, category, title, docDate, periodStart, periodEnd, uploader } = params;
  const contentType = resolveContentType(file);
  if (!ALLOWED_DOC_TYPES[contentType]) {
    throw new Error(
      `That file type is not supported${file.name.includes('.') ? ` (.${file.name.split('.').pop()})` : ''}. Upload a PDF, image, or Word document.`,
    );
  }
  if (file.size >= MAX_DOC_BYTES) {
    throw new Error('That file is too large (20 MB max).');
  }

  const docRef = doc(collection(db, 'patientDocuments'));
  const fileName = sanitizeFileName(file.name);
  const storagePath = `patients/${patientId}/documents/${docRef.id}/${fileName}`;

  const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType });
  await awaitUpload(task, onProgress);

  await setDoc(docRef, {
    patientId,
    category,
    title: (title || '').trim() || fileName,
    fileName,
    storagePath,
    contentType,
    size: file.size,
    docDate,
    ...(periodStart && periodEnd ? { periodStart, periodEnd } : {}),
    uploadedBy: uploader.uid,
    uploadedByName: uploader.name,
    uploadedByRole: uploader.role,
    uploadedAt: serverTimestamp(),
    archived: false,
  });
  return docRef.id;
}

/** All document metadata for a client (archived included — callers filter),
 *  newest document date first. Equality query: care-team read rule applies. */
export async function getPatientDocuments(patientId: string): Promise<PatientDocument[]> {
  try {
    const q = query(collection(db, 'patientDocuments'), where('patientId', '==', patientId));
    const snap = await getDocs(q);
    const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as PatientDocument[];
    return docs.sort((a, b) => {
      const byDate = (b.docDate || '').localeCompare(a.docDate || '');
      if (byDate !== 0) return byDate;
      const ta = a.uploadedAt as { toMillis?: () => number } | undefined;
      const tb = b.uploadedAt as { toMillis?: () => number } | undefined;
      return (tb?.toMillis?.() || 0) - (ta?.toMillis?.() || 0);
    });
  } catch (error) {
    console.error('Error fetching patient documents:', error);
    return [];
  }
}

/**
 * Fetch a document's bytes for viewing. Fetches UNDER the storage security
 * rules (getBlob) instead of getDownloadURL — the latter mints a long-lived
 * token URL that anyone holding the link could fetch, which is the wrong
 * default for PHI.
 *
 * SECURITY: the render type comes from the STORAGE object (blob.type — the
 * rules-enforced, immutable contentType set at upload) clamped to the
 * allowlist, NEVER from the Firestore metadata field. A blob: URL runs in the
 * app's origin, so rendering a forged metadata type like text/html would be
 * stored XSS; anything off the allowlist falls back to a non-executing
 * download (application/octet-stream).
 */
export async function getDocumentBlob(
  d: PatientDocument,
): Promise<{ blob: Blob; type: string }> {
  const raw = await getBlob(ref(storage, d.storagePath));
  const safeType = ALLOWED_DOC_TYPES[raw.type] ? raw.type : 'application/octet-stream';
  return { blob: new Blob([raw], { type: safeType }), type: safeType };
}

/** iPhone/iPad WebKit (every iOS browser is a WebKit shell). iPadOS reports a
 *  desktop-Mac UA, so a touch-capable "Mac" counts too. */
function isIOSWebKit(w: Window): boolean {
  const nav = w.navigator;
  return /iPad|iPhone|iPod/.test(nav.userAgent)
    || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/**
 * Render a fetched document INSIDE an already-open popup window.
 *
 * Why not just `w.location.href = blobUrl`: Safari/WebKit silently refuses to
 * navigate an about:blank popup to a blob: URL — the tab stays blank with no
 * error (Chrome allows it). Building the viewer into the popup's own document
 * works in every engine. Everything is constructed with DOM APIs (no HTML
 * string interpolation), so file names/titles stay inert text — no XSS
 * surface on top of the blob: URL, which we minted ourselves.
 *
 * The object URL is minted in the POPUP's realm (w.URL), so its lifetime is
 * tied to the popup document: closing the tab auto-revokes it (no per-view
 * memory pinned in the long-lived portal tab), and the URL keeps working even
 * if the portal tab later reloads (download links would otherwise go dead).
 *
 * Known tradeoff: reloading the popup re-creates a blank about:blank document
 * — the viewer doesn't survive a refresh; re-click View instead.
 */
export function renderDocumentInWindow(
  w: Window,
  content: { blob: Blob; type: string },
  d: Pick<PatientDocument, 'title' | 'fileName'>,
): void {
  if (w.closed) return; // user closed the tab while the bytes were in flight
  const doc = w.document;
  const name = d.fileName || 'document';
  const url = ((w as Window & { URL?: typeof URL }).URL ?? URL).createObjectURL(content.blob);
  doc.title = d.title || name;

  // Without a viewport meta, iOS lays the popup out at the legacy 980px
  // viewport — the fallback links would render microscopically small.
  const meta = doc.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, initial-scale=1';
  doc.head.appendChild(meta);

  doc.documentElement.style.height = '100%';
  doc.body.style.cssText =
    'margin:0;height:100%;background:#3a3f44;font:15px system-ui,sans-serif';

  const link = (text: string, opts: { download?: boolean } = {}) => {
    const a = doc.createElement('a');
    a.href = url;
    if (opts.download) a.download = name;
    a.textContent = text;
    a.style.cssText = 'color:#fff;display:inline-block;padding:10px 14px';
    return a;
  };

  // Centered launcher used whenever inline rendering isn't trustworthy.
  const launcher = (...links: HTMLAnchorElement[]) => {
    const wrap = doc.createElement('div');
    wrap.style.cssText = 'padding:48px 16px;text-align:center';
    const label = doc.createElement('div');
    label.textContent = doc.title;
    label.style.cssText = 'color:#c8cdd2;margin-bottom:16px;word-break:break-word';
    wrap.appendChild(label);
    for (const a of links) {
      a.style.cssText += ';font-size:17px;font-weight:600';
      wrap.appendChild(a);
      wrap.appendChild(doc.createElement('br'));
    }
    doc.body.appendChild(wrap);
  };

  if (content.type === 'application/pdf') {
    if (isIOSWebKit(w)) {
      // iOS WebKit renders an iframe-embedded PDF as a static image of page 1
      // ONLY — silent truncation of multi-page clinical documents. Top-level
      // navigation via a real link tap paginates correctly, so iOS gets a
      // launcher instead of an inline frame.
      launcher(link(`Open ${name}`), link('Download a copy', { download: true }));
      return;
    }
    // Desktop: slim header with an always-available escape hatch — "Open"
    // shows the raw PDF top-level (also the path that restores Cmd+P
    // printing, which the wrapper page breaks), "Download" saves it.
    const bar = doc.createElement('div');
    bar.style.cssText =
      'position:fixed;top:0;left:0;right:0;height:38px;display:flex;align-items:center;background:#22262a;color:#fff;z-index:1';
    const ttl = doc.createElement('span');
    ttl.textContent = doc.title;
    ttl.style.cssText =
      'flex:1;padding:0 12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    bar.appendChild(ttl);
    bar.appendChild(link('Open'));
    bar.appendChild(link('Download', { download: true }));
    const frame = doc.createElement('iframe');
    frame.src = url;
    frame.title = doc.title;
    frame.style.cssText =
      'border:0;position:fixed;top:38px;left:0;right:0;bottom:0;width:100%;height:calc(100% - 38px)';
    doc.body.appendChild(bar);
    doc.body.appendChild(frame);
  } else if (content.type.startsWith('image/')) {
    const img = doc.createElement('img');
    img.src = url;
    img.alt = name;
    img.style.cssText = 'display:block;margin:0 auto;max-width:100%';
    // HEIC renders natively in Safari but not Chrome — if the image can't
    // decode, fall back to offering the file instead of a broken glyph.
    img.onerror = () => {
      img.remove();
      launcher(link(`Download ${name}`, { download: true }));
    };
    doc.body.appendChild(img);
  } else {
    // Word docs and anything else browsers can't render inline.
    launcher(link(`Download ${name}`, { download: true }));
  }
}

/** Archive or restore a document (staff-only per rules). The FILE is never
 *  deleted; an archived doc just drops out of the default list. */
export async function setDocumentArchived(
  id: string,
  archived: boolean,
  actor: { uid: string; name: string },
): Promise<void> {
  await updateDoc(doc(db, 'patientDocuments', id), {
    archived,
    archivedBy: archived ? actor.uid : '',
    archivedByName: archived ? actor.name : '',
    archivedAt: archived ? serverTimestamp() : null,
  });
}

/** Staff-only relabel: title, category, date on the document. */
/** Staff: re-render a filed service plan or review PDF in place (current layout). */
export async function refreshServicePlanDocumentPdf(id: string): Promise<void> {
  const res = await authedFetch(`/api/documents/${encodeURIComponent(id)}/refresh-service-plan`, { method: 'POST' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Could not refresh the PDF (${res.status}).`);
  }
}

export async function updateDocumentDetails(
  id: string,
  patch: { title: string; category: DocCategory; docDate: string; periodStart?: string; periodEnd?: string },
): Promise<void> {
  // Through the server so a note-filed entry is marked as edited by hand
  // (a later re-file of the note keeps these details).
  const res = await authedFetch(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: patch.title.trim(), category: patch.category, docDate: patch.docDate, periodStart: patch.periodStart ?? '', periodEnd: patch.periodEnd ?? '' }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Could not save (${res.status}).`);
  }
}

/** A client's PPOT request that is still waiting on the signed Appendix T. */
export interface OpenClientPpot {
  recipientName: string;
  date: string;
  requestType: 'new' | 'recert';
  followupCount: number;
}

/** Staff: the client's open PPOT request, or null when nothing is waiting. */
export async function getOpenClientPpot(patientId: string): Promise<OpenClientPpot | null> {
  const res = await authedFetch(`/api/documents/ppot-open?patientId=${encodeURIComponent(patientId)}`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return (data.open as OpenClientPpot | null) || null;
}

/**
 * Staff: answer "is this document the signed PPOT?". With a signed date the
 * client's open request is marked received from this document; with null the
 * document is remembered as not the PPOT.
 */
export async function answerPpotLookalike(id: string, signedDate: string | null): Promise<void> {
  const res = await authedFetch(`/api/documents/${encodeURIComponent(id)}/ppot`, {
    method: 'POST',
    body: JSON.stringify(signedDate ? { signedDate } : { notPpot: true }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Could not save (${res.status}).`);
  }
}

/** Staff: how many pages a stored PDF has (throws the server's plain reason when its pages cannot be edited). */
export async function getDocumentPageCount(id: string): Promise<number> {
  const res = await authedFetch(`/api/documents/${encodeURIComponent(id)}/pages`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Could not open the document (${res.status}).`);
  return Number(data.pageCount) || 0;
}

/**
 * Staff: replace or add pages inside a stored PDF without re-uploading the
 * whole document. `file` holds only the new page(s): a PDF (all of its pages
 * are used) or one JPG/PNG. Returns the server's one-line summary.
 */
export async function editDocumentPages(
  id: string,
  file: File,
  edit: PageEdit,
  pageCount: number,
): Promise<string> {
  const form = new FormData();
  form.set('file', file);
  form.set('mode', edit.mode);
  if (edit.mode === 'replace') {
    form.set('from', String(edit.from));
    form.set('to', String(edit.to));
  } else {
    form.set('after', String(edit.after));
  }
  form.set('pageCount', String(pageCount));
  const res = await authedFetch(`/api/documents/${encodeURIComponent(id)}/pages`, { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Could not save the pages (${res.status}).`);
  return String(data.summary || 'Pages updated');
}

/**
 * Staff-only: swap the file behind an existing document (wrong file picked,
 * better scan). The new object goes under the SAME document folder with a
 * dated name (Storage objects are immutable, so the old one cannot be
 * overwritten), the metadata is repointed, then a privileged route removes
 * the old object so it does not linger. Title/category/date are untouched.
 */
export async function replaceDocumentFile(
  d: PatientDocument,
  file: File,
  actor: { uid: string; name: string },
  onProgress?: (pct: number) => void,
): Promise<void> {
  if (!d.id) throw new Error('Document is missing an id.');
  const contentType = resolveContentType(file);
  if (!ALLOWED_DOC_TYPES[contentType]) {
    throw new Error('That file type is not supported. Upload a PDF, image, or Word document.');
  }
  if (file.size >= MAX_DOC_BYTES) throw new Error('That file is too large (20 MB max).');
  const stamp = new Date();
  const tag = `${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')}-${stamp.getFullYear()}-${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`;
  const fileName = sanitizeFileName(`replaced-${tag}-${file.name}`);
  const storagePath = `patients/${d.patientId}/documents/${d.id}/${fileName}`;
  const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType });
  await awaitUpload(task, onProgress);
  await updateDoc(doc(db, 'patientDocuments', d.id), {
    fileName,
    storagePath,
    contentType,
    size: file.size,
    replacedAt: serverTimestamp(),
    replacedBy: actor.uid,
    replacedByName: actor.name,
  });
  // Old bytes: removed by the server. Non-fatal if it fails; the metadata
  // already points at the new file and the old one is unreachable from the UI.
  try {
    await authedFetch(`/api/documents/${d.id}/cleanup`, { method: 'POST' });
  } catch (err) {
    console.warn('Replaced-file cleanup failed (non-fatal):', err);
  }
}

/** Admin-only hard delete through the privileged route. */
export async function deletePatientDocument(id: string): Promise<void> {
  const res = await authedFetch(`/api/documents/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Could not delete the document.');
  }
}

/**
 * Ask the server to render a submitted note to PDF and file it under the
 * client's Documents (RN oversight visits, home supervisory visits).
 * Idempotent per note: an entry already on file gets its PDF re-rendered
 * in place, which is what the Documents tab's "Refresh PDF" button does.
 * Non-fatal for the note forms: a failed filing is repaired by
 * syncNoteDocuments.
 */
export async function fileNoteDocument(noteId: string): Promise<void> {
  const res = await authedFetch('/api/documents/file-note', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ noteId }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Could not file the note.');
  }
}

export interface SyncNoteDocumentsSummary {
  filed: number;
  /** PDFs re-rendered in place (only when `refresh` was asked for). */
  refreshed: number;
  skipped: number;
  errors: string[];
}

/**
 * Staff: file every unfiled oversight note and supervisory visit for a
 * client (backfill / repair). With `refresh`, also re-render every visit
 * PDF already on file from the current note and renderer.
 */
export async function syncNoteDocuments(patientId: string, opts: { refresh?: boolean } = {}): Promise<SyncNoteDocumentsSummary> {
  const res = await authedFetch('/api/documents/sync-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ patientId, ...(opts.refresh ? { refresh: true } : {}) }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<SyncNoteDocumentsSummary> & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Could not sync the notes.');
  return { filed: body.filed ?? 0, refreshed: body.refreshed ?? 0, skipped: body.skipped ?? 0, errors: body.errors ?? [] };
}

/** Admin-only: move a wrongly filed document to another client (privileged route). */
export async function movePatientDocument(
  id: string,
  toPatientId: string,
  opts: { title?: string; docDate?: string; category?: DocCategory } = {},
): Promise<{ documentId: string }> {
  const res = await authedFetch(`/api/documents/${id}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toPatientId, ...opts }),
  });
  const body = (await res.json().catch(() => ({}))) as { documentId?: string; error?: string };
  if (!res.ok || !body.documentId) throw new Error(body.error || 'Could not move the document.');
  return { documentId: body.documentId };
}
