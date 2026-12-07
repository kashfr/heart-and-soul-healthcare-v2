/**
 * PPOT (GAPP Appendix T, Physician Plan of Treatment) requests: pure helpers
 * shared by the Fax Center, the /api/fax/ppot routes, the recertification
 * sweep, and vitest. No Firebase imports.
 *
 * The GAPP manual (913.3) says providers cannot complete the PPOT and send it
 * for signature; the physician completes it. So a request is a cover sheet
 * that identifies the member (name, DOB, Medicaid ID) plus the BLANK form.
 * Nothing here ever writes onto the Appendix T itself.
 */
import { normalizeUSFaxNumber } from './verbalOrderShared';

/** A referral's label/value submission row (mirrors referrals.ts, which is server-only). */
export interface ReferralDetail {
  label: string;
  value: string;
}

export type PpotRequestType = 'new' | 'recert';
export type PpotSubjectKind = 'referral' | 'client';

export const PPOT_REQUEST_LABEL: Record<PpotRequestType, string> = {
  new: 'New case (initial request)',
  recert: 'Recertification',
};

/** Who a PPOT is being requested for, as the picker and the cover sheet see
 *  them. Deliberately minimal: identity plus the physician to fax. */
export interface PpotSubject {
  kind: PpotSubjectKind;
  id: string;
  name: string;
  /** As printed (MM/DD/YYYY). '' when unknown. */
  dob: string;
  /** '' when unknown; the physician's office fills it in on the form. */
  medicaidId: string;
  physicianName: string;
  physicianOffice: string;
  /** 10 digits, or '' when none on file. */
  physicianFax: string;
  /** Referral: the board stage. Client: the payer program. */
  context: string;
  /** Clients only: latest authorization end (YYYY-MM-DD), '' if none. */
  authEnd: string;
  /** Every physician on the record, for the request's dropdown. */
  physicians: PpotPhysicianOption[];
  /** Clients only: the referral this record was created from, '' if none. */
  fromReferralId: string;
}

/** One physician the request can be addressed to. */
export interface PpotPhysicianOption {
  name: string;
  /** The practice. '' when unknown. */
  office: string;
  /** 10 digits, or '' when none on file. */
  fax: string;
  /** "Primary Care", "Neurology", ... or '' when unknown. */
  specialty: string;
}

/** "Dana R. Sample, MD" and "Dr. Dana Sample MD" name the same doctor. */
function physicianKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(dr|md|do|np|pa|aprn|fnp)\b/g, '')
    .replace(/[^a-z]/g, '');
}

/**
 * The physicians a request can go to: the client's Physicians card (which
 * carries the practice), plus the clinical profile's attending physician when
 * the card doesn't already list that doctor. A card entry for the attending
 * fills a fax the profile has and the card lacks.
 */
export function ppotPhysicianOptions(
  attending: { name: string; fax: string; office?: string },
  list: Array<{ name?: string; specialty?: string; practice?: string; fax?: string }>,
): PpotPhysicianOption[] {
  const out: PpotPhysicianOption[] = [];
  const seen = new Set<string>();
  for (const p of list) {
    const name = String(p.name || '').trim();
    const key = physicianKey(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, office: String(p.practice || '').trim(), fax: normalizeUSFaxNumber(String(p.fax || '')), specialty: String(p.specialty || '').trim() });
  }
  const aName = attending.name.trim();
  if (aName) {
    const aFax = normalizeUSFaxNumber(attending.fax);
    const hit = out.find((o) => physicianKey(o.name) === physicianKey(aName));
    if (hit) {
      if (!hit.fax) hit.fax = aFax;
      if (!hit.office) hit.office = String(attending.office || '').trim();
    } else {
      out.unshift({ name: aName, office: String(attending.office || '').trim(), fax: aFax, specialty: '' });
    }
  }
  return out;
}

/** Whether a request addressed to `recipient` is going to the record's attending physician. */
export function samePhysician(a: string, b: string): boolean {
  return !!physicianKey(a) && physicianKey(a) === physicianKey(b);
}

/**
 * The request type to start with. A referral is always a new case. A client
 * is a recertification only once an authorization is on file; a client with
 * none yet (just created from a referral) could be either, so nothing is
 * chosen for the sender.
 */
export function defaultPpotRequestType(s: Pick<PpotSubject, 'kind' | 'authEnd'>): PpotRequestType | '' {
  if (s.kind === 'referral') return 'new';
  return s.authEnd ? 'recert' : '';
}

// Referral detail labels, per intake path. Our own form writes "Medicaid #";
// the GAPP website writes "Member's Medicaid ID" (or "Will provide later").
const MEDICAID_LABELS = ["Member's Medicaid ID", 'Medicaid #'];
const DOB_LABEL = 'Date of birth';
const PHYSICIAN_LABELS = { name: "Child's physician", office: 'Physician office', fax: 'Physician fax' };

/** Keep letters and digits only; '' for placeholders like "Will provide later". */
export function cleanMedicaidId(raw: string): string {
  const v = String(raw || '').trim();
  if (!v || /later/i.test(v) || /^(n\/?a|none|unknown|pending)$/i.test(v)) return '';
  const id = v.replace(/[^A-Za-z0-9]/g, '');
  return id.length >= 6 && id.length <= 20 ? id.toUpperCase() : '';
}

function detail(details: ReferralDetail[], labels: string[]): string {
  for (const label of labels) {
    const hit = details.find((d) => d.label === label);
    if (hit && String(hit.value || '').trim()) return String(hit.value).trim();
  }
  return '';
}

export function ppotSubjectFromReferral(r: { id: string; clientName: string; stage?: string; details: ReferralDetail[] }): PpotSubject {
  const physicianName = detail(r.details, [PHYSICIAN_LABELS.name]);
  const physicianOffice = detail(r.details, [PHYSICIAN_LABELS.office]);
  const physicianFax = normalizeUSFaxNumber(detail(r.details, [PHYSICIAN_LABELS.fax]));
  return {
    kind: 'referral',
    id: r.id,
    name: r.clientName,
    dob: detail(r.details, [DOB_LABEL]),
    medicaidId: cleanMedicaidId(detail(r.details, MEDICAID_LABELS)),
    physicianName,
    physicianOffice,
    physicianFax,
    context: r.stage || '',
    authEnd: '',
    physicians: ppotPhysicianOptions({ name: physicianName, fax: physicianFax, office: physicianOffice }, []),
    fromReferralId: '',
  };
}

/** The latest end date across a client's authorization lines ('' if none). */
export function latestAuthEnd(lines: Array<{ to?: string | null }>): string {
  let best = '';
  for (const l of lines) {
    const to = String(l.to || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(to) && to > best) best = to;
  }
  return best;
}

export function daysBetween(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** How far past an authorization's end we keep nagging before giving up
 *  (the case has most likely closed, or the next authorization just hasn't
 *  been entered). */
export const RECERT_GRACE_DAYS = 30;

/**
 * Whether a client is inside the recertification window: the authorization
 * ends within leadDays (or ended no more than RECERT_GRACE_DAYS ago), and no
 * PPOT request has gone out for this cycle. A request counts for the cycle
 * when it was sent after the window opened, less a 30-day allowance for an
 * office that started early.
 */
export function recertStatus(p: {
  today: string;
  authEnd: string;
  leadDays: number;
  /** YYYY-MM-DD of the latest PPOT request sent for this client, '' if none. */
  lastRequestDate: string;
}): { due: boolean; daysLeft: number | null; requestedThisCycle: boolean } {
  if (!p.authEnd) return { due: false, daysLeft: null, requestedThisCycle: false };
  const daysLeft = daysBetween(p.today, p.authEnd);
  const inWindow = daysLeft <= p.leadDays && daysLeft >= -RECERT_GRACE_DAYS;
  const requestedThisCycle = !!p.lastRequestDate && daysBetween(p.lastRequestDate, p.authEnd) <= p.leadDays + 30;
  return { due: inWindow && !requestedThisCycle, daysLeft, requestedThisCycle };
}

export interface PpotSendInput {
  subjectKind: PpotSubjectKind;
  subjectId: string;
  requestType: PpotRequestType;
  recipientName: string;
  recipientOrg: string;
  toNumber: string;
  confirmNumber: string;
  medicaidId: string;
  note: string;
}

export type PpotSendField = 'subject' | 'requestType' | 'recipientName' | 'toNumber' | 'confirmNumber' | 'medicaidId' | 'note';
export type PpotSendErrors = Partial<Record<PpotSendField, string>>;

export function validatePpotSendInput(input: Partial<PpotSendInput>): PpotSendErrors {
  const e: PpotSendErrors = {};
  if ((input.subjectKind !== 'referral' && input.subjectKind !== 'client') || !String(input.subjectId || '').trim()) {
    e.subject = 'Choose who the plan of treatment is for.';
  }
  if (input.requestType !== 'new' && input.requestType !== 'recert') e.requestType = 'Choose new case or recertification.';
  const name = String(input.recipientName || '').trim();
  if (!name) e.recipientName = "Enter the physician's name.";
  else if (name.length > 80) e.recipientName = 'Keep the name under 80 characters.';
  const to = normalizeUSFaxNumber(String(input.toNumber || ''));
  if (!to) e.toNumber = "Enter the physician's 10-digit fax number.";
  const confirm = normalizeUSFaxNumber(String(input.confirmNumber || ''));
  if (to && !confirm) e.confirmNumber = 'Type the fax number again to confirm it.';
  else if (to && confirm !== to) e.confirmNumber = 'The two fax numbers do not match. Check the number and type it again.';
  const med = String(input.medicaidId || '').trim();
  if (med && !cleanMedicaidId(med)) e.medicaidId = 'Enter the Medicaid ID as printed (letters and numbers), or leave it blank for the office to fill in.';
  if (String(input.note || '').trim().length > 1200) e.note = 'Keep the note under 1200 characters.';
  return e;
}

/** The cover-sheet message when the sender doesn't write one. */
export function defaultPpotNote(requestType: PpotRequestType, hasMedicaidId: boolean): string {
  const lead =
    requestType === 'recert'
      ? 'This member is due for GAPP recertification. Please complete and sign the attached Appendix T (Physician Plan of Treatment) for the upcoming period'
      : 'Heart and Soul Healthcare has received a GAPP referral for this member. Please complete and sign the attached Appendix T (Physician Plan of Treatment)';
  const medicaid = hasMedicaidId ? '' : ' Please also fill in the member’s Medicaid number on the form.';
  return `${lead} and fax it back to us along with any office notes that support the hours recommended.${medicaid} Thank you.`;
}

/** A PPOT request still waiting on the signed form (ppotRequests, status 'sent'). */
export interface PpotOpenRequest {
  /** ppotRequests doc id: `${subjectKind}_${subjectId}`. */
  key: string;
  subjectKind: PpotSubjectKind;
  subjectId: string;
  memberName: string;
  requestType: PpotRequestType;
  recipientName: string;
  /** 10 digits: the number the request went to. */
  toNumber: string;
  /** YYYY-MM-DD the request went out. */
  date: string;
  /** YYYY-MM-DD the automatic reminder was re-faxed, or '' if not yet. */
  remindedDate: string;
  followupDate?: string;
  followupAttemptDate?: string;
  followupPending?: boolean;
  followupError?: string;
}

/**
 * Where a PPOT request stands against its follow-up thresholds in
 * Settings: 'overdue' re-faxes the request once, 'escalated' rings the Fax
 * Center users one more time so someone calls the office.
 */
export type PpotRequestUrgency = 'open' | 'overdue' | 'escalated';

export function ppotRequestUrgency(
  sentYmd: string,
  todayYmd: string,
  thresholds: { overdueDays: number; escalateDays: number },
): PpotRequestUrgency {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sentYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) return 'open';
  const age = daysBetween(sentYmd, todayYmd);
  if (age >= thresholds.escalateDays) return 'escalated';
  if (age >= thresholds.overdueDays) return 'overdue';
  return 'open';
}

/** Cover-sheet note for manual and scheduled follow-ups. */
export function ppotReminderNote(requestType: PpotRequestType, firstSentUS: string, hasMedicaidId: boolean): string {
  return `Follow-up request. We faxed this Appendix T request on ${firstSentUS} and have not received the signed form yet. ${defaultPpotNote(requestType, hasMedicaidId)}`;
}

/**
 * Whether filing a signed Appendix T dated `signedYmd` should move an order's
 * signed date. Only forward: an older form never overwrites a newer date
 * already on the order (a renewal the RN entered by hand, say).
 */
export function shouldAdvanceOrderDate(currentYmd: string | undefined, signedYmd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(signedYmd)) return false;
  const cur = String(currentYmd || '').trim();
  return !/^\d{4}-\d{2}-\d{2}$/.test(cur) || cur < signedYmd;
}

/** An active care-plan task or MAR medication the signed Appendix T can date. */
export interface PpotOrderLine {
  id: string;
  kind: 'task' | 'med';
  name: string;
  /** Current signed-order date on the line, '' when unknown. */
  orderSignedDate: string;
}

/**
 * Open requests whose physician fax matches the number an inbound fax came
 * from (SRFax caller ID or the sending machine's station ID). A suggestion
 * only: a person looks at the fax before anything is filed, because the same
 * office also sends labs, records requests, and signed verbal orders.
 */
export function ppotCandidatesForInbound(fromNumbers: string[], open: PpotOpenRequest[]): string[] {
  const froms = new Set(fromNumbers.map(normalizeUSFaxNumber).filter(Boolean));
  if (froms.size === 0) return [];
  return open.filter((r) => froms.has(normalizeUSFaxNumber(r.toNumber))).map((r) => r.key);
}

/** Validate the office's "file this fax as the signed PPOT" step. */
export function validatePpotFiling(input: { requestKey?: string; signedDate?: string }, today: string): string | null {
  if (!/^(referral|client)_[A-Za-z0-9_-]{1,128}$/.test(String(input.requestKey || ''))) return 'Choose which PPOT request this fax answers.';
  const d = String(input.signedDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return 'Enter the date the physician signed the form.';
  if (d > today) return 'The signed date cannot be in the future.';
  return null;
}

// ---------------------------------------------------------------------------
// Catching a signed PPOT that was filed as an ordinary document
// ---------------------------------------------------------------------------

/** The Documents category a signed Appendix T is filed under. */
export const PPOT_DOC_CATEGORY = 'ISP / Plan of Treatment';

const PPOT_WORDS = /\bppot\b|plan\s+of\s+treatment|appendix\s*t\b/i;

/**
 * Whether a document's labeling suggests it is a signed Appendix T: its title
 * or file name says PPOT, "plan of treatment" or "Appendix T", or it sits in
 * the plan-of-treatment category. Only asked while a PPOT request is still
 * waiting, so an ISP on a client with nothing outstanding is never flagged.
 * Deliberately loose: a wrong guess costs one "No" click, a miss costs
 * follow-up faxes to a physician who already answered.
 */
export function looksLikePpot(d: { title?: string; fileName?: string; category?: string }): boolean {
  const words = (s?: string) => (s || '').replace(/[_\-.]+/g, ' ');
  return d.category === PPOT_DOC_CATEGORY || PPOT_WORDS.test(words(d.title)) || PPOT_WORDS.test(words(d.fileName));
}

/** A document the open-request check should ask about. */
export function isPpotLookalike(d: { title?: string; fileName?: string; category?: string; contentType?: string; archived?: boolean; ppotCheck?: string; ppotRequestKey?: string }): boolean {
  if (d.archived || d.ppotCheck === 'no' || d.ppotRequestKey) return false;
  if (d.contentType && d.contentType !== 'application/pdf') return false;
  return looksLikePpot(d);
}
