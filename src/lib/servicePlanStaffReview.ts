/**
 * Service Plan staff review: pure helpers shared by the progress-note form,
 * its submit gate, the note PDF, the admin note view, the plan tab and the
 * API routes. NO Firebase imports: ProgressNotePDF is server-rendered and
 * imports this.
 *
 * The agency's policy has every staff member read the client's Service Plan
 * before giving care, and again when it is revised. On paper that is the
 * Staff Review Log on page 3 of the form. Here it is a read receipt: the
 * staff member opens the current plan, then confirms she has read it, and
 * the server keeps the dated record. A revision is a new plan, so her receipt
 * no longer covers it and she is asked again. Modeled on the Healthcare Plan
 * receipts (healthcarePlanReview.ts).
 *
 * What a note stores (inside the flat form-values map):
 *   spReviewMeta   JSON snapshot of the client's current Service Plan and
 *                  when THIS nurse confirmed reading it. Written for new
 *                  notes; never refreshed when a submitted note is edited.
 */

/** The current plan with the caller's own receipt state. */
export interface ServicePlanReviewStatus {
  planId: string;
  /** YYYY-MM-DD the plan was signed (the plan date). */
  signedDate: string;
  supervisorName: string;
  /** The caller wrote and signed this plan; nothing to confirm. */
  isAuthor: boolean;
  /** ISO time the caller opened this plan, or ''. */
  openedAt: string;
  /** ISO time the caller confirmed reading it, or ''. */
  reviewedAt: string;
  /** ISO time she confirmed an EARLIER plan for this client, or ''. Set only
   *  while the current plan is unconfirmed, to explain the new ask. */
  previousReviewedAt: string;
}

/** One row of the Staff Review Log. */
export interface ServicePlanReader {
  uid: string;
  name: string;
  credential: string;
  /** On the client's care team (assignedNurseIds). */
  onCareTeam: boolean;
  /** Wrote and signed the plan. */
  isAuthor: boolean;
  /** ISO time she confirmed reading the CURRENT plan, or ''. */
  reviewedAt: string;
}

export interface SpReviewMeta {
  planId: string;
  signedDate: string;
  /** ISO time, or '' when the nurse had not confirmed reading the plan. */
  reviewedAt: string;
}

/** True while the caller still owes a confirmation for this plan. */
export const needsServicePlanReview = (s: Pick<ServicePlanReviewStatus, 'isAuthor' | 'reviewedAt'> | null | undefined): boolean =>
  !!s && !s.isAuthor && !s.reviewedAt;

/** Serialize the snapshot for storage on the note ('' when there is no plan). */
export function buildSpReviewMeta(s: ServicePlanReviewStatus | null): string {
  if (!s) return '';
  // The author's signature is her review; record the signing date for her.
  const meta: SpReviewMeta = { planId: s.planId, signedDate: s.signedDate, reviewedAt: s.reviewedAt || (s.isAuthor ? `${s.signedDate}T12:00:00.000Z` : '') };
  return JSON.stringify(meta);
}

/** Parse a stored spReviewMeta value. Null for missing or corrupt data. */
export function parseSpReviewMeta(raw: unknown): SpReviewMeta | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const e = JSON.parse(raw) as Record<string, unknown> | null;
    if (!e || typeof e !== 'object' || typeof e.planId !== 'string' || !e.planId) return null;
    return {
      planId: e.planId,
      signedDate: typeof e.signedDate === 'string' ? e.signedDate : '',
      reviewedAt: typeof e.reviewedAt === 'string' ? e.reviewedAt : '',
    };
  } catch {
    return null;
  }
}

/** The submit gate: the note's snapshot names a plan the nurse has not confirmed. */
export function servicePlanUnreviewedOnNote(data: Record<string, unknown>): boolean {
  const meta = parseSpReviewMeta(data['spReviewMeta']);
  return !!meta && !meta.reviewedAt;
}

/** MM/DD/YYYY in the agency's time zone for an ISO instant; '' when invalid. */
export function spReviewDateUS(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', year: 'numeric' });
}

const planDateUS = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : '';
};

/**
 * The line printed on the note PDF and the admin note view:
 * "Service Plan dated 12/08/2026: reviewed 12/09/2026". '' when the note has
 * no snapshot.
 */
export function spReviewLine(data: Record<string, unknown>): string {
  const meta = parseSpReviewMeta(data['spReviewMeta']);
  if (!meta) return '';
  const dated = planDateUS(meta.signedDate);
  const reviewed = spReviewDateUS(meta.reviewedAt);
  return `Service Plan${dated ? ` dated ${dated}` : ''}: ${reviewed ? `reviewed ${reviewed}` : 'not reviewed'}`;
}

/** The printed Staff Review Log: who has confirmed, oldest first. */
export interface StaffLogRow {
  name: string;
  credential: string;
  /** MM/DD/YYYY */
  reviewedDate: string;
  note: string;
}

export function staffLogRows(readers: ServicePlanReader[]): StaffLogRow[] {
  return readers
    .filter((r) => r.reviewedAt)
    .sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt))
    .map((r) => ({ name: r.name, credential: r.credential, reviewedDate: spReviewDateUS(r.reviewedAt), note: r.isAuthor ? 'Wrote and signed the plan' : '' }));
}
