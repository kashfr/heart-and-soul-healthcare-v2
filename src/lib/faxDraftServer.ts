import 'server-only';
import { randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminBucket, adminDb } from './firebaseAdmin';
import type { AuthedCaller } from './adminAuthGuard';
import { FAX_MAX_ATTACHMENTS, FaxAttachmentError, prepareFaxAttachments } from './faxAttachments';
import { sendOutboundFax, type SendFaxResult } from './faxCenterServer';
import {
  cleanFaxFileName,
  FAX_DRAFT_KEEP_DAYS,
  FAX_MAX_PDF_BYTES,
  validateFaxDraftInput,
  validateFaxSendInput,
  type FaxDraft,
  type FaxDraftAttachment,
  type FaxDraftInput,
  type FaxSendErrors,
} from './faxShared';

/**
 * Fax Center drafts: a fax staged to send later. Server only; firestore.rules
 * and storage.rules default-deny both locations.
 *
 *   faxDrafts/{id}                          recipient, wording, attachment list
 *   faxes/drafts/{id}/{attachmentId}.pdf    each saved PDF (GCS)
 *
 * Sending a draft goes through sendOutboundFax, exactly like Send a Fax, and
 * then removes the draft and its files: the outbox row and its stored PDF
 * are the record of what went out. A draft is never a record of a disclosure,
 * so deleting one removes it for good.
 */

const COL = 'faxDrafts';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const ATT_ID_RE = /^[a-f0-9]{16}$/;

function toIso(ts: unknown): string | null {
  const t = ts as { toDate?: () => Date } | null | undefined;
  return t && typeof t.toDate === 'function' ? t.toDate().toISOString() : null;
}

function storagePath(draftId: string, attId: string): string {
  return `faxes/drafts/${draftId}/${attId}.pdf`;
}

function readAttachments(raw: unknown): FaxDraftAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
    .map((a) => ({ id: String(a.id || ''), fileName: String(a.fileName || 'document.pdf'), size: Number(a.size || 0) }))
    .filter((a) => ATT_ID_RE.test(a.id));
}

export function serializeFaxDraft(id: string, d: FirebaseFirestore.DocumentData): FaxDraft {
  return {
    id,
    recipientName: String(d.recipientName || ''),
    recipientOrg: String(d.recipientOrg || ''),
    toNumber: String(d.toNumber || ''),
    regarding: String(d.regarding || ''),
    note: String(d.note || ''),
    includeCover: d.includeCover !== false,
    attachments: readAttachments(d.attachments),
    createdBy: String(d.createdBy || ''),
    createdByName: String(d.createdByName || ''),
    createdAt: toIso(d.createdAt),
    updatedByName: String(d.updatedByName || ''),
    updatedAt: toIso(d.updatedAt),
  };
}

export async function listFaxDrafts(limit: number): Promise<FaxDraft[]> {
  const snap = await adminDb().collection(COL).orderBy('updatedAt', 'desc').limit(limit).get();
  return snap.docs.map((d) => serializeFaxDraft(d.id, d.data() || {}));
}

export interface SaveFaxDraftResult {
  ok: boolean;
  draft?: FaxDraft;
  error?: string;
  fields?: FaxSendErrors;
  status?: number;
}

/**
 * Create a draft (no `draftId`) or replace one. `attachments` is the full
 * list in send order: `{ keep: <attachment id> }` for a PDF already on the
 * draft, `{ fileName, pdfBase64 }` for a new one. A saved PDF left out of the
 * list is deleted. New PDFs are checked the same way a send checks them.
 */
export async function saveFaxDraft(p: {
  draftId?: string;
  input: FaxDraftInput;
  attachments: unknown;
  caller: AuthedCaller;
}): Promise<SaveFaxDraftResult> {
  if (p.draftId !== undefined && !ID_RE.test(p.draftId)) return { ok: false, status: 400, error: 'Invalid draft.' };
  const items = p.attachments === undefined ? [] : p.attachments;
  if (!Array.isArray(items)) return { ok: false, status: 400, error: 'Invalid attachments.' };
  if (items.length > FAX_MAX_ATTACHMENTS) {
    const msg = `Attach at most ${FAX_MAX_ATTACHMENTS} PDFs per fax.`;
    return { ok: false, status: 400, error: msg, fields: { file: msg } };
  }
  const fields = validateFaxDraftInput(p.input, items.length);
  if (Object.keys(fields).length > 0) return { ok: false, status: 400, error: Object.values(fields)[0], fields };

  const db = adminDb();
  const ref = p.draftId ? db.collection(COL).doc(p.draftId) : db.collection(COL).doc();
  const before = p.draftId ? await ref.get() : null;
  if (before && !before.exists) return { ok: false, status: 404, error: 'That draft was sent or deleted by someone else.' };
  const existing = before ? readAttachments(before.data()?.attachments) : [];

  // Check every new PDF before writing anything, so a bad file saves nothing.
  type Planned = { kind: 'keep'; att: FaxDraftAttachment } | { kind: 'new'; att: FaxDraftAttachment; bytes: Buffer };
  const planned: Planned[] = [];
  let total = 0;
  try {
    for (const item of items) {
      if (!item || typeof item !== 'object') throw new FaxAttachmentError('Each attachment must be a PDF.');
      const it = item as Record<string, unknown>;
      if (typeof it.keep === 'string') {
        const att = existing.find((a) => a.id === it.keep);
        if (!att) throw new FaxAttachmentError('A saved PDF on this draft is missing. Reopen the draft and try again.');
        if (planned.some((x) => x.att.id === att.id)) throw new FaxAttachmentError('A PDF is listed twice.');
        planned.push({ kind: 'keep', att });
        total += att.size;
      } else {
        await prepareFaxAttachments([it], false);
        const bytes = Buffer.from(String(it.pdfBase64).replace(/^data:application\/pdf;base64,/, ''), 'base64');
        planned.push({ kind: 'new', att: { id: randomBytes(8).toString('hex'), fileName: cleanFaxFileName(String(it.fileName || 'document.pdf')), size: bytes.length }, bytes });
        total += bytes.length;
      }
      if (total > FAX_MAX_PDF_BYTES) throw new FaxAttachmentError('Keep all attachments together under 10 MB.');
    }
  } catch (err) {
    if (err instanceof FaxAttachmentError) return { ok: false, status: 400, error: err.message, fields: { file: err.message } };
    throw err;
  }

  const bucket = adminBucket();
  for (const x of planned) {
    if (x.kind === 'new') await bucket.file(storagePath(ref.id, x.att.id)).save(x.bytes, { contentType: 'application/pdf', resumable: false });
  }
  const who = p.caller.profile.displayName || p.caller.email || '';
  const data: Record<string, unknown> = {
    recipientName: p.input.recipientName.trim(),
    recipientOrg: p.input.recipientOrg.trim(),
    toNumber: p.input.toNumber.trim(),
    regarding: p.input.regarding.trim(),
    note: p.input.note.trim(),
    includeCover: p.input.includeCover,
    attachments: planned.map((x) => x.att),
    updatedBy: p.caller.uid,
    updatedByName: who,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (before) {
    await ref.update(data);
  } else {
    await ref.set({ ...data, createdBy: p.caller.uid, createdByName: who, createdAt: FieldValue.serverTimestamp() });
  }
  const kept = new Set(planned.map((x) => x.att.id));
  for (const a of existing) {
    if (!kept.has(a.id)) await bucket.file(storagePath(ref.id, a.id)).delete({ ignoreNotFound: true });
  }
  const snap = await ref.get();
  return { ok: true, draft: serializeFaxDraft(snap.id, snap.data() || {}) };
}

/** Delete a draft and its saved PDFs. False when it is already gone. */
export async function deleteFaxDraft(draftId: string): Promise<boolean> {
  if (!ID_RE.test(draftId)) return false;
  const ref = adminDb().collection(COL).doc(draftId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const bucket = adminBucket();
  for (const a of readAttachments(snap.data()?.attachments)) {
    await bucket.file(storagePath(draftId, a.id)).delete({ ignoreNotFound: true });
  }
  await ref.delete();
  return true;
}

/** One saved PDF on a draft, for its View link. */
export async function readFaxDraftAttachment(draftId: string, attId: string): Promise<{ bytes: Buffer; fileName: string } | null> {
  if (!ID_RE.test(draftId) || !ATT_ID_RE.test(attId)) return null;
  const snap = await adminDb().collection(COL).doc(draftId).get();
  if (!snap.exists) return null;
  const att = readAttachments(snap.data()?.attachments).find((a) => a.id === attId);
  if (!att) return null;
  const [bytes] = await adminBucket().file(storagePath(draftId, attId)).download();
  return { bytes, fileName: att.fileName };
}

export interface SendFaxDraftResult extends SendFaxResult {
  fields?: FaxSendErrors;
}

/**
 * Send a saved draft. The fax number must be typed again (`confirmNumber`)
 * and must match the saved one. On anything the outbox records (queued, or a
 * failed attempt with a Resend button) the draft is removed; on a check that
 * fails before that, the draft stays so it can be fixed.
 */
export async function sendFaxDraft(draftId: string, confirmNumber: string, caller: AuthedCaller): Promise<SendFaxDraftResult> {
  if (!ID_RE.test(draftId)) return { ok: false, status: 400, error: 'Invalid draft.' };
  const snap = await adminDb().collection(COL).doc(draftId).get();
  if (!snap.exists) return { ok: false, status: 404, error: 'That draft was sent or deleted by someone else.' };
  const d = serializeFaxDraft(snap.id, snap.data() || {});
  const input = {
    recipientName: d.recipientName,
    recipientOrg: d.recipientOrg,
    toNumber: d.toNumber,
    confirmNumber,
    regarding: d.regarding,
    note: d.note,
    includeCover: d.includeCover,
  };
  const fields = validateFaxSendInput(input, d.attachments.length > 0);
  if (Object.keys(fields).length > 0) return { ok: false, status: 400, error: Object.values(fields)[0], fields };

  const bucket = adminBucket();
  const items: Array<{ fileName: string; pdfBase64: string }> = [];
  for (const a of d.attachments) {
    const [bytes] = await bucket.file(storagePath(draftId, a.id)).download();
    items.push({ fileName: a.fileName, pdfBase64: bytes.toString('base64') });
  }
  let packet;
  try {
    packet = await prepareFaxAttachments(items, input.includeCover);
  } catch (err) {
    if (err instanceof FaxAttachmentError) return { ok: false, status: 400, error: err.message, fields: { file: err.message } };
    throw err;
  }
  const result = await sendOutboundFax({ input, ...packet, caller });
  if (result.fax) await deleteFaxDraft(draftId);
  if (!result.ok && result.status === 400 && !result.fax) return { ...result, fields: { file: result.error } };
  return result;
}

/**
 * Delete drafts last saved more than FAX_DRAFT_KEEP_DAYS ago, PDFs included.
 * Called hourly from the fax cron. `now` is for tests.
 */
export async function purgeStaleFaxDrafts(opts: { limit: number; now?: Date }): Promise<{ deleted: number; errors: string[] }> {
  const cutoff = new Date((opts.now ?? new Date()).getTime() - FAX_DRAFT_KEEP_DAYS * 86400000);
  const snap = await adminDb().collection(COL).where('updatedAt', '<', cutoff).limit(opts.limit).get();
  let deleted = 0;
  const errors: string[] = [];
  for (const doc of snap.docs) {
    try {
      if (await deleteFaxDraft(doc.id)) deleted++;
    } catch (err) {
      errors.push(`fax draft ${doc.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { deleted, errors };
}
