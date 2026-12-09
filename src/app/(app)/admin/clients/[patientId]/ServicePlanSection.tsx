'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { useEffect, useState, type CSSProperties } from 'react';
import { btn, btnPrimary, btnSm } from '@/components/buttons';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, FileText, PenLine } from 'lucide-react';
import PdfPreviewModal from '@/components/PdfPreviewModal';
import { formatDateUS } from '@/lib/dateFormat';
import { fetchServicePlanDraft, getServicePlans, nursingCarePlanPdfUrl, servicePlanPdfUrl, servicePlanReviewPdfUrl, type ServicePlanRecord } from '@/lib/servicePlans';
import { addDaysISO, isGappPlan, lastReviewedISO, SERVICE_PLAN_MAX_DAYS, taskListChanges, type ServicePlanDraft } from '@/lib/servicePlanShared';
import { getCareTasks } from '@/lib/careTasks';
import ServicePlanDetails from './ServicePlanDetails';
import ServicePlanStaffReview from './ServicePlanStaffReview';

const NAVY = '#1a3a5c';

interface Props {
  patientId: string;
  /** Supervisors and admins write and review plans; nurses on the care team read them. */
  canAuthor: boolean;
  /** A nurse on the care team: may prepare a draft for the supervisor to sign. */
  canDraft?: boolean;
}

function todayAgencyISO(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/**
 * Client-dashboard tab: the current (newest) signed Service Plan in full, its
 * reviews, the 62-day due date, the earlier plans as a history, and the doors
 * to review (no changes) or revise (a new signed plan).
 */
export default function ServicePlanSection({ patientId, canAuthor, canDraft = false }: Props) {
  const [draft, setDraft] = useState<ServicePlanDraft | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchServicePlanDraft(patientId).then((d) => { if (!cancelled) setDraft(d); }).catch(() => { /* the draft notice is a convenience */ });
    return () => { cancelled = true; };
  }, [patientId]);
  const [plans, setPlans] = useState<ServicePlanRecord[] | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; url: string } | null>(null);
  const [showing, setShowing] = useState<string>('');
  // Bumped when the PDF preview closes: viewing the current plan is what lets
  // the viewer confirm she has read it.
  const [pdfViewedAt, setPdfViewedAt] = useState(0);
  // Names of today's approved tasks, to say when the list has moved on from
  // the one the current plan was signed with. Authors only: they can fix it.
  const [liveTaskNames, setLiveTaskNames] = useState<string[] | null>(null);

  useEffect(() => {
    if (!canAuthor) return;
    let cancelled = false;
    const load = () =>
      getCareTasks(patientId)
        .then((tasks) => { if (!cancelled) setLiveTaskNames(tasks.filter((t) => t.status === 'active' && !!t.approvedAt).map((t) => t.name)); })
        .catch(() => { /* the notice is a convenience; the review page checks again */ });
    void load();
    // The task editor sits under the plan on this tab; pick up its changes
    // when the supervisor comes back to the window or looks up from it.
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(load, 20000);
    return () => { cancelled = true; window.removeEventListener('focus', onFocus); window.clearInterval(timer); };
  }, [patientId, canAuthor]);

  // Keyed by patient on the dashboard, so a mount is always a fresh client.
  useEffect(() => {
    let cancelled = false;
    getServicePlans(patientId)
      .then((list) => { if (!cancelled) { setPlans(list); setShowing(list[0]?.id || ''); } })
      .catch((err) => { console.error('Service plans load failed:', err); if (!cancelled) setLoadError('Could not load the service plan.'); });
    return () => { cancelled = true; };
  }, [patientId]);

  const current = plans?.[0] || null;
  const shown = plans?.find((p) => p.id === showing) || current;
  const base = `/admin/clients/${patientId}/service-plan`;
  const lastISO = current ? lastReviewedISO(current) : '';
  const dueISO = lastISO ? addDaysISO(lastISO, SERVICE_PLAN_MAX_DAYS) : '';
  const overdue = !!dueISO && dueISO < todayAgencyISO();
  const drift = current && liveTaskNames ? taskListChanges(current, liveTaskNames) : { added: [], removed: [] };
  const drifted = drift.added.length + drift.removed.length > 0;

  return (
    <div>
      <div style={headRow}>
        <div style={{ flex: '1 1 320px' }}>
          {current ? (
            <>
              <p style={sub}>
                Current plan signed {formatDateUS(current.signedDate)}{current.createdByName ? ` by ${current.createdByName}` : ''}
                {current.reviews.length > 0 ? `, last reviewed ${formatDateUS(lastISO)}` : ''}.
              </p>
              <p style={{ ...sub, marginTop: 2, color: overdue ? '#b3261e' : '#7f8c8d', fontWeight: overdue ? 700 : 400 }}>
                {overdue ? `Review overdue since ${formatDateUS(dueISO)}.` : `Next review due by ${formatDateUS(dueISO)}.`} Nursing service plans are reviewed at least every {SERVICE_PLAN_MAX_DAYS} days.
              </p>
            </>
          ) : (
            <p style={sub}>The service plan describes the services, frequency, goals and discharge plan for this client, signed by the supervisor.</p>
          )}
        </div>
        {canAuthor && plans !== undefined && !loadError && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {current && (
              <Link href={`${base}/review`} className={btnPrimary}>
                <CheckCircle2 size={14} /> Review, No Changes
              </Link>
            )}
            <Link href={`${base}/new`} className={current ? btn : btnPrimary}>
              <PenLine size={14} /> {current ? 'Revise Service Plan' : 'Write Service Plan'}
            </Link>
          </div>
        )}
        {canDraft && !canAuthor && plans !== undefined && !loadError && !draft && (
          <Link href={`${base}/new`} className={btn}>
            <PenLine size={14} /> {current ? 'Draft a Revision' : 'Draft the Service Plan'}
          </Link>
        )}
      </div>

      {draft && (canAuthor || canDraft) && (
        <div style={draftBox} role="status">
          <div style={{ flex: '1 1 280px' }}>
            <strong>{draft.status === 'ready' ? 'A draft is ready for supervisor signature.' : 'A draft is in progress.'}</strong>{' '}
            Started by {draft.startedByName || 'staff'}, last saved {draft.updatedAt ? formatDateUS(draft.updatedAt.slice(0, 10)) : ''}{draft.updatedByName ? ` by ${draft.updatedByName}` : ''}. {current ? 'The signed plan below stays in effect until the draft is signed.' : 'It is not a Service Plan until a supervisor signs it.'}
          </div>
          <Link href={`${base}/new`} className={`${canAuthor && draft.status === 'ready' ? btnPrimary : btn} ${btnSm}`}>
            <PenLine size={13} /> {canAuthor ? 'Review and Sign Draft' : 'Open Draft'}
          </Link>
        </div>
      )}
      {loadError && <div style={errBox}>{loadError}</div>}
      {!loadError && plans === undefined && <PortalLoadingPanel label="Loading service plans…" compact />}
      {!loadError && plans !== undefined && !current && (
        <div style={muted}>No service plan on file.{canAuthor || canDraft ? ' The form opens with the client\u2019s tasks as its first step: pick them from the catalog, then complete the rest of the plan.' : ''}</div>
      )}

      {drifted && (
        <div style={driftBox} role="status">
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>The task list has changed since this plan was signed.</strong>
            {drift.added.length > 0 && <div>Added: {drift.added.join('; ')}</div>}
            {drift.removed.length > 0 && <div>No longer on the list: {drift.removed.join('; ')}</div>}
            <div>Revise the Service Plan so the signed plan matches the tasks staff are charting.</div>
          </div>
        </div>
      )}

      {shown && (
        <>
          {plans && plans.length > 1 && (
            <div style={historyRow}>
              <span style={historyLabel}>Plans on file:</span>
              {plans.map((p, i) => (
                <button key={p.id} type="button" onClick={() => setShowing(p.id)} style={{ ...historyChip, ...(p.id === shown.id ? historyChipOn : null) }}>
                  {formatDateUS(p.signedDate)}{i === 0 ? ' (current)' : ''}
                </button>
              ))}
            </div>
          )}
          <div style={planCard}>
            <div style={planHead}>
              <div>
                <div style={planTitle}>Service Plan{shown.id !== current?.id ? ' (superseded)' : ''}</div>
                <div style={planMeta}>Signed {formatDateUS(shown.signedDate)} by {shown.supervisorName}{shown.supervisorCredentials ? `, ${shown.supervisorCredentials}` : ''}</div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setPreview({ title: `Service Plan, signed ${formatDateUS(shown.signedDate)}`, url: servicePlanPdfUrl(shown.id) })} className={`${btn} ${btnSm}`}>
                  <FileText size={13} /> View PDF
                </button>
                {isGappPlan(shown) && (
                  <button type="button" onClick={() => setPreview({ title: `Nursing Care Plan (GAPP), signed ${formatDateUS(shown.signedDate)}`, url: nursingCarePlanPdfUrl(shown.id) })} className={`${btn} ${btnSm}`} title="The GAPP nursing care plan, signed by the RN and the caregiver">
                    <FileText size={13} /> Nursing Care Plan
                  </button>
                )}
                {canAuthor && shown.id !== current?.id && (
                  <Link href={`${base}/new?from=${encodeURIComponent(shown.id)}`} className={`${btn} ${btnSm}`}><PenLine size={13} /> Revise from This Plan</Link>
                )}
              </div>
            </div>

            {shown.reviews.length > 0 && (
              <div style={reviewBox}>
                <div style={reviewTitle}>Reviews Since Signing</div>
                <ul style={reviewList}>
                  {[...shown.reviews].reverse().map((r) => (
                    <li key={r.id} style={reviewItem}>
                      <CheckCircle2 size={14} color="#1e5c1e" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong>{formatDateUS(r.reviewedDate)}</strong>: reviewed by {r.reviewerName}{r.reviewerCredentials ? `, ${r.reviewerCredentials}` : ''}, no changes.
                        {r.note && <div style={{ color: '#5c6b7a', whiteSpace: 'pre-wrap' }}>{r.note}</div>}
                      </div>
                      <button type="button" style={linkBtn} onClick={() => setPreview({ title: `Service Plan Review, ${formatDateUS(r.reviewedDate)}`, url: servicePlanReviewPdfUrl(shown.id, r.id) })}>
                        View
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {shown.id === current?.id && <ServicePlanStaffReview patientId={patientId} planId={shown.id} pdfViewedAt={pdfViewedAt} />}

            <ServicePlanDetails plan={shown} />
          </div>
        </>
      )}

      {preview && <PdfPreviewModal title={preview.title} url={preview.url} onClose={() => { setPreview(null); setPdfViewedAt(Date.now()); }} />}
    </div>
  );
}

const headRow: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 12 };
const sub: CSSProperties = { fontSize: 12.5, color: '#7f8c8d', margin: 0, lineHeight: 1.5 };
const linkBtn: CSSProperties = { background: 'transparent', border: 'none', color: NAVY, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'underline', padding: 0, flexShrink: 0 };
const errBox: CSSProperties = { background: '#fdeaea', color: '#b3261e', borderRadius: 6, padding: '8px 11px', fontSize: 13 };
const draftBox: CSSProperties = { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', background: '#f0f6ff', border: '1px solid #b9d2f0', borderRadius: 8, padding: '10px 12px', fontSize: 13, color: '#1a3a5c', lineHeight: 1.5, marginBottom: 12 };
const driftBox: CSSProperties = { display: 'flex', gap: 8, alignItems: 'flex-start', background: '#fff8e6', color: '#7a5200', border: '1px solid #f0dca8', borderRadius: 8, padding: '10px 12px', fontSize: 13, lineHeight: 1.5, marginBottom: 12 };
const muted: CSSProperties = { fontSize: 13, color: '#5c6b7a' };
const historyRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 };
const historyLabel: CSSProperties = { fontSize: 12, fontWeight: 700, color: '#8a949e', textTransform: 'uppercase', letterSpacing: 0.4, marginRight: 4 };
const historyChip: CSSProperties = { background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', padding: '5px 11px', borderRadius: 999, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' };
const historyChipOn: CSSProperties = { background: '#e8eef4', color: NAVY, borderColor: NAVY };
const planCard: CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 10, padding: 16 };
const planHead: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 12, paddingBottom: 12, borderBottom: '1px solid #f1f3f5' };
const planTitle: CSSProperties = { fontSize: 15, fontWeight: 700, color: NAVY };
const planMeta: CSSProperties = { fontSize: 12.5, color: '#5c6b7a', marginTop: 2 };
const reviewBox: CSSProperties = { background: '#f3f9f3', border: '1px solid #d4e8d4', borderRadius: 8, padding: '10px 12px', marginBottom: 14 };
const reviewTitle: CSSProperties = { fontSize: 11.5, fontWeight: 700, color: '#1e5c1e', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 };
const reviewList: CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 };
const reviewItem: CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, color: '#2c3e50', lineHeight: 1.45 };
