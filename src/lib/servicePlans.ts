import { authedFetch } from './authedFetch';
import type { ServicePlanDraft, ServicePlanInput, ServicePlanRecord, ServicePlanReviewInput } from './servicePlanShared';
import type { ServicePlanReader, ServicePlanReviewStatus } from './servicePlanStaffReview';
import { renderDocumentInWindow } from './patientDocuments';

export type { ServicePlanRecord } from './servicePlanShared';

/** Browser API for service plans. Everything goes through the API routes:
 *  the collection is server-only, so a nurse's care-team scope is checked
 *  against the client record on every request. */

export async function getServicePlans(patientId: string): Promise<ServicePlanRecord[]> {
  const res = await authedFetch(`/api/service-plans?patientId=${encodeURIComponent(patientId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return (data.plans || []) as ServicePlanRecord[];
}

export function nursingCarePlanPdfUrl(id: string): string {
  return `/api/service-plans/${encodeURIComponent(id)}/nursing-care-plan/pdf`;
}

export function servicePlanPdfUrl(id: string): string {
  return `/api/service-plans/${encodeURIComponent(id)}/pdf`;
}

/** Sign and file. On a 400 with field errors the thrown Error carries `fields`. */
export async function postServicePlan(input: ServicePlanInput): Promise<{ id: string; filed: boolean }> {
  const res = await authedFetch('/api/service-plans', { method: 'POST', body: JSON.stringify(input) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status}).`) as Error & { fields?: Record<string, string> };
    if (data.fields) err.fields = data.fields;
    throw err;
  }
  return { id: String(data.id), filed: data.filed === true };
}

export function servicePlanReviewPdfUrl(planId: string, reviewId: string): string {
  return `/api/service-plans/${encodeURIComponent(planId)}/reviews/${encodeURIComponent(reviewId)}/pdf`;
}

/** Record "reviewed, no changes". On a 400 with field errors the thrown Error carries `fields`. */
export async function postServicePlanReview(planId: string, input: ServicePlanReviewInput): Promise<{ id: string; filed: boolean }> {
  const res = await authedFetch(`/api/service-plans/${encodeURIComponent(planId)}/reviews`, { method: 'POST', body: JSON.stringify(input) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status}).`) as Error & { fields?: Record<string, string> };
    if (data.fields) err.fields = data.fields;
    throw err;
  }
  return { id: String(data.id), filed: data.filed === true };
}

// ---- Staff review (the electronic Staff Review Log) ----

export interface ServicePlanReviewListing {
  plan: ServicePlanReviewStatus | null;
  readers?: ServicePlanReader[];
}

export async function fetchServicePlanReview(patientId: string): Promise<ServicePlanReviewListing> {
  const res = await authedFetch(`/api/service-plans/staff-review?patientId=${encodeURIComponent(patientId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not load the service plan.');
  return data as ServicePlanReviewListing;
}

/**
 * Open the current plan in a new tab to read. MUST be called straight from a
 * click: the tab is opened synchronously, before the fetch, or the browser
 * blocks it as a popup (same approach as the healthcare plans).
 */
export async function openServicePlanForReview(planId: string): Promise<void> {
  const w = window.open('', '_blank');
  if (!w) throw new Error('Your browser blocked the plan from opening. Allow popups for this site, then try again.');
  w.opener = null;
  try {
    const res = await authedFetch(`/api/service-plans/${encodeURIComponent(planId)}/staff-review/file`);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || 'Could not open the plan. Please try again.');
    }
    const blob = await res.blob();
    renderDocumentInWindow(w, { blob, type: 'application/pdf' }, { title: 'Service Plan', fileName: 'Service Plan.pdf' });
  } catch (err) {
    w.close();
    throw err;
  }
}

export async function acknowledgeServicePlan(planId: string): Promise<string> {
  const res = await authedFetch(`/api/service-plans/${encodeURIComponent(planId)}/staff-review`, { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save your review. Please try again.');
  return String(data.reviewedAt || '');
}

// ---- Drafts ----

export async function fetchServicePlanDraft(patientId: string): Promise<ServicePlanDraft | null> {
  const res = await authedFetch(`/api/service-plans/draft?patientId=${encodeURIComponent(patientId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not load the draft.');
  return (data.draft || null) as ServicePlanDraft | null;
}

/** Save the draft; `ready` sends it to the supervisor. A 400 carries `fields`. */
export async function saveServicePlanDraft(input: ServicePlanInput, ready: boolean): Promise<ServicePlanDraft> {
  const res = await authedFetch('/api/service-plans/draft', { method: 'PUT', body: JSON.stringify({ input: { ...input, signature: '', caregiverSignature: '' }, ready }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'The draft could not be saved.') as Error & { fields?: Record<string, string> };
    if (data.fields) err.fields = data.fields;
    throw err;
  }
  return data.draft as ServicePlanDraft;
}

export async function discardServicePlanDraft(patientId: string): Promise<void> {
  const res = await authedFetch(`/api/service-plans/draft?patientId=${encodeURIComponent(patientId)}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The draft could not be discarded.');
}
