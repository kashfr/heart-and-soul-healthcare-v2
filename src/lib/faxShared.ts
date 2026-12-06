/**
 * Fax Center: types, access rule, and send-form validation shared by the
 * /admin/fax page and the /api/fax routes. No Firebase imports, so it stays
 * unit-testable (faxShared.test.ts).
 */
import type { Role } from './auth';
import type { FaxSettings } from './settings';
import { normalizeUSFaxNumber } from './verbalOrderShared';

/** Roles the settings picker can grant. Admins always have access once the
 *  feature is on; nurses never do (it is an office tool). */
export const FAX_GRANTABLE_ROLES: readonly Role[] = ['supervisor', 'va', 'assistant'];

/**
 * Who may use the Fax Center. The feature must be switched on in Settings;
 * then admins always may, and a supervisor or VA may when an admin checked
 * them. The server repeats this check on every route.
 */
export function canUseFax(fax: Pick<FaxSettings, 'enabled' | 'userUids'> | undefined, uid: string | null | undefined, role: Role | null | undefined): boolean {
  if (!fax || !fax.enabled || !uid || !role) return false;
  if (role === 'admin') return true;
  if (!FAX_GRANTABLE_ROLES.includes(role)) return false;
  return fax.userUids.includes(uid);
}

export const FAX_TEXT_MAX = { recipientName: 80, recipientOrg: 80, regarding: 120, note: 1200 } as const;
/** Largest document a person may upload (the cover sheet is added on top). */
export const FAX_MAX_PDF_BYTES = 10 * 1024 * 1024;
export const FAX_MAX_PAGES = 50;

export interface FaxSendInput {
  recipientName: string;
  recipientOrg: string;
  toNumber: string;
  /** The number typed a second time. A misdialed fax of client records is a
   *  reportable breach, so the two must match before anything is sent. */
  confirmNumber: string;
  regarding: string;
  note: string;
  includeCover: boolean;
}

export type FaxSendField = 'recipientName' | 'toNumber' | 'confirmNumber' | 'regarding' | 'note' | 'file';
export type FaxSendErrors = Partial<Record<FaxSendField, string>>;

export function validateFaxSendInput(input: Partial<FaxSendInput>, hasFile: boolean): FaxSendErrors {
  const e: FaxSendErrors = {};
  const name = String(input.recipientName || '').trim();
  if (!name) e.recipientName = 'Enter who the fax is for (a person or an office).';
  else if (name.length > FAX_TEXT_MAX.recipientName) e.recipientName = `Keep the name under ${FAX_TEXT_MAX.recipientName} characters.`;
  const to = normalizeUSFaxNumber(String(input.toNumber || ''));
  if (!to) e.toNumber = 'Enter a 10-digit US fax number.';
  const confirm = normalizeUSFaxNumber(String(input.confirmNumber || ''));
  if (to && !confirm) e.confirmNumber = 'Type the fax number again to confirm it.';
  else if (to && confirm !== to) e.confirmNumber = 'The two fax numbers do not match. Check the number and type it again.';
  if (String(input.regarding || '').trim().length > FAX_TEXT_MAX.regarding) e.regarding = `Keep this under ${FAX_TEXT_MAX.regarding} characters.`;
  if (String(input.note || '').trim().length > FAX_TEXT_MAX.note) e.note = `Keep the note under ${FAX_TEXT_MAX.note} characters.`;
  if (!hasFile) e.file = 'Choose the PDF to fax.';
  return e;
}

/** Delivery state shown in the outbox. SRFax reports 'In Progress', 'Sent',
 *  'Failed' (and 'Sending Email', which is still in flight for us). */
export type FaxDeliveryState = 'sending' | 'sent' | 'failed';

export function faxDeliveryState(sentStatus: string): FaxDeliveryState {
  if (sentStatus === 'Sent') return 'sent';
  if (sentStatus === 'Failed') return 'failed';
  return 'sending';
}

/** What a PPOT request fax is about (stored on the outbox row). */
export interface OutboundFaxPpot {
  requestType: 'new' | 'recert';
  subjectKind: 'referral' | 'client';
  subjectId: string;
  memberName: string;
  dob: string;
  medicaidId: string;
}

export interface OutboundFax {
  id: string;
  /** 'ppot' for an Appendix T request, 'general' for anything else. */
  kind: 'general' | 'ppot';
  ppot: OutboundFaxPpot | null;
  recipientName: string;
  recipientOrg: string;
  toNumber: string;
  regarding: string;
  note: string;
  includeCover: boolean;
  fileName: string;
  /** Pages sent, cover sheet included. */
  pages: number;
  faxDetailsId: string;
  sentStatus: string;
  error: string;
  attempts: number;
  queuedAt: string | null;
  sentAt: string | null;
  sentBy: string;
  sentByName: string;
  createdAt: string | null;
  /** Hidden from the outbox by staff. Kept as the record of the disclosure. */
  archived: boolean;
}

/** A safe download name for the uploaded PDF. */
export function cleanFaxFileName(raw: string): string {
  const base = String(raw || '').split(/[\\/]/).pop() || '';
  const stem = base.replace(/\.pdf$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 60);
  return `${stem || 'document'}.pdf`;
}

// ---------------------------------------------------------------------------
// Who a fax is from
// ---------------------------------------------------------------------------

/** The organization every outbound fax names. */
export const FAX_ORG_NAME = 'Heart and Soul Healthcare';
/** SRFax's limit for sFaxFromHeader (the line printed across the top of every page). */
export const FAX_HEADER_MAX = 50;

/**
 * The one place a fax's sender is written: "<Name>, Heart and Soul Healthcare",
 * or the organization alone when no name is known. A fax goes out on the
 * agency's line, so the organization is never left off, whoever sends it.
 * A name that already carries the organization is not doubled.
 */
export function faxSenderLine(name: string | null | undefined): string {
  const n = String(name || '').replace(/\s+/g, ' ').trim().replace(/[,\s]+$/, '');
  if (!n) return FAX_ORG_NAME;
  if (n.toLowerCase().includes(FAX_ORG_NAME.toLowerCase())) return n;
  return `${n}, ${FAX_ORG_NAME}`;
}

/**
 * The SRFax header line (top of every page, cover or not). Uses the full
 * sender line when it fits SRFax's limit; otherwise the organization alone,
 * so a long name can never push the organization off the end.
 */
export function faxHeaderLine(name: string | null | undefined): string {
  const line = faxSenderLine(name);
  if (line.length <= FAX_HEADER_MAX && line.toLowerCase().includes(FAX_ORG_NAME.toLowerCase())) return line;
  return FAX_ORG_NAME;
}

// ---------------------------------------------------------------------------
// Drafts: a fax staged to send later
// ---------------------------------------------------------------------------

/** One PDF saved on a draft, in send order. */
export interface FaxDraftAttachment {
  id: string;
  fileName: string;
  size: number;
}

/**
 * A fax staged in the Fax Center to send later. Shared by everyone with Fax
 * Center access (like the outbox), so one person can set it up and another
 * can send it. Sending turns it into an outbox row and removes the draft.
 * The second typing of the fax number is never saved: it is typed again at
 * send time, so a staged fax still gets the misdial check.
 */
export interface FaxDraft {
  id: string;
  recipientName: string;
  recipientOrg: string;
  toNumber: string;
  regarding: string;
  note: string;
  includeCover: boolean;
  attachments: FaxDraftAttachment[];
  createdBy: string;
  createdByName: string;
  createdAt: string | null;
  updatedByName: string;
  updatedAt: string | null;
}

export type FaxDraftInput = Omit<FaxSendInput, 'confirmNumber'>;

/**
 * Saving a draft only asks for something worth keeping and the same length
 * limits as sending. Everything else (a full fax number, a document) is
 * checked when the draft is sent.
 */
export function validateFaxDraftInput(input: Partial<FaxDraftInput>, attachmentCount: number): FaxSendErrors {
  const e: FaxSendErrors = {};
  const name = String(input.recipientName || '').trim();
  if (name.length > FAX_TEXT_MAX.recipientName) e.recipientName = `Keep the name under ${FAX_TEXT_MAX.recipientName} characters.`;
  const digits = String(input.toNumber || '').replace(/\D/g, '');
  if (digits.length > 11) e.toNumber = 'Enter a 10-digit US fax number.';
  if (String(input.regarding || '').trim().length > FAX_TEXT_MAX.regarding) e.regarding = `Keep this under ${FAX_TEXT_MAX.regarding} characters.`;
  if (String(input.note || '').trim().length > FAX_TEXT_MAX.note) e.note = `Keep the note under ${FAX_TEXT_MAX.note} characters.`;
  const anything = name || digits || String(input.recipientOrg || '').trim() || String(input.regarding || '').trim() || String(input.note || '').trim() || attachmentCount > 0;
  if (!anything && Object.keys(e).length === 0) e.recipientName = 'Fill in at least who the fax is for, or add a document, before saving a draft.';
  return e;
}

/** How a draft is named in lists and confirmations. */
export function faxDraftLabel(d: Pick<FaxDraft, 'recipientName' | 'recipientOrg'>): string {
  return [d.recipientName.trim(), d.recipientOrg.trim()].filter(Boolean).join(', ') || 'Untitled draft';
}

/** A draft nobody has saved or opened-and-saved in this many days is deleted
 *  (with its PDFs) by the 10-minute fax sweep, once an hour. */
export const FAX_DRAFT_KEEP_DAYS = 30;

/**
 * Whole days until a draft last saved at `updatedAt` is deleted (0 = it goes
 * on the next hourly sweep). Null when the time is unknown.
 */
export function faxDraftDaysLeft(updatedAt: string | null, now: Date = new Date()): number | null {
  const t = updatedAt ? Date.parse(updatedAt) : NaN;
  if (!Number.isFinite(t)) return null;
  const left = (t + FAX_DRAFT_KEEP_DAYS * 86400000 - now.getTime()) / 86400000;
  return Math.max(0, Math.ceil(left));
}
