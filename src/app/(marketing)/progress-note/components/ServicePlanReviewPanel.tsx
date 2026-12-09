'use client';

import { useEffect, useState } from 'react';
import type { FormPageProps } from '../types';
import { btn, btnPrimary, btnSm } from '@/components/buttons';
import { acknowledgeServicePlan, fetchServicePlanReview, openServicePlanForReview } from '@/lib/servicePlans';
import { buildSpReviewMeta, needsServicePlanReview, spReviewDateUS, type ServicePlanReviewStatus } from '@/lib/servicePlanStaffReview';
import { formatDateUS } from '@/lib/dateFormat';

/**
 * The client's current Service Plan, shown in the Safety Checklist of a NEW
 * progress note above the healthcare plans. The nurse opens the plan and then
 * confirms she has read it, once per plan; a revised plan asks again. The
 * receipt is the agency's Staff Review Log.
 *
 * Writes the spReviewMeta snapshot the submit gate, PDF and admin view read.
 * Renders nothing when the client has no Service Plan on file. (No <header>
 * or <footer> here: the progress-note layout hides those elements.)
 */
export default function ServicePlanReviewPanel({ patientId, setValue }: { patientId: string; setValue: FormPageProps['setValue'] }) {
  const [plan, setPlan] = useState<ServicePlanReviewStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!patientId) {
      setPlan(null);
      setLoadError('');
      setValue('spReviewMeta', '');
      return;
    }
    fetchServicePlanReview(patientId)
      .then((listing) => {
        if (cancelled) return;
        setPlan(listing.plan);
        setLoadError('');
        setValue('spReviewMeta', buildSpReviewMeta(listing.plan));
      })
      .catch((err) => {
        if (cancelled) return;
        // Fails open, like the healthcare plans: an empty snapshot does not hold the note.
        setPlan(null);
        setValue('spReviewMeta', '');
        setLoadError(err instanceof Error ? err.message : 'Could not load the service plan.');
      });
    return () => {
      cancelled = true;
    };
  }, [patientId, reloadKey, setValue]);

  const patch = (update: Partial<ServicePlanReviewStatus>) => {
    if (!plan) return;
    const next = { ...plan, ...update };
    setPlan(next);
    setValue('spReviewMeta', buildSpReviewMeta(next));
  };

  const open = async () => {
    if (!plan) return;
    setError('');
    try {
      await openServicePlanForReview(plan.planId);
      if (!plan.openedAt) patch({ openedAt: new Date().toISOString() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the plan.');
    }
  };

  const acknowledge = async () => {
    if (!plan) return;
    setBusy(true);
    setError('');
    try {
      const reviewedAt = await acknowledgeServicePlan(plan.planId);
      patch({ reviewedAt: reviewedAt || new Date().toISOString(), previousReviewedAt: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your review.');
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div id="spReviewPanel" role="alert" style={{ ...box, borderColor: '#e0b4b4', background: '#fff8f8' }}>
        <div style={heading}>Service Plan</div>
        <p style={{ ...intro, color: '#b3261e' }}>{loadError}</p>
        <button type="button" className={`${btn} ${btnSm}`} onClick={() => setReloadKey((k) => k + 1)}>Try Again</button>
      </div>
    );
  }
  if (!plan) return null;

  const pending = needsServicePlanReview(plan);
  return (
    <div id="spReviewPanel" style={{ ...box, ...(pending ? { borderColor: '#e2b34a', background: '#fffaf0' } : null) }}>
      <div style={heading}>Service Plan</div>
      <p style={intro} role="status">
        {pending
          ? "Read this client's Service Plan before giving care. Open it, read it, then mark it as read. You only do this once, and again when the plan is revised. This note cannot be submitted until you have."
          : plan.isAuthor
            ? 'You wrote and signed the current Service Plan.'
            : `You confirmed reading the current Service Plan on ${spReviewDateUS(plan.reviewedAt)}. Open it to read it again.`}
      </p>
      <div id="spReviewRow" style={row}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div style={planTitle}>Service Plan dated {formatDateUS(plan.signedDate)}</div>
          <div style={planMeta}>
            {plan.supervisorName ? `Signed by ${plan.supervisorName} · ` : ''}
            {!pending ? (
              <span style={{ color: '#0e7c4a', fontWeight: 600 }}>{plan.isAuthor ? 'Your plan' : `Reviewed ${spReviewDateUS(plan.reviewedAt)}`}</span>
            ) : plan.previousReviewedAt ? (
              <span style={{ color: '#9a5b00', fontWeight: 600 }}>Revised since your review on {spReviewDateUS(plan.previousReviewedAt)}</span>
            ) : (
              <span style={{ color: '#9a5b00', fontWeight: 600 }}>Not reviewed yet</span>
            )}
          </div>
          {error && <div role="alert" style={{ color: '#b3261e', fontSize: 13, marginTop: 4 }}>{error}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className={`${btn} ${btnSm}`} onClick={() => void open()}>Open Plan</button>
          {pending && (
            <button
              type="button"
              className={`${btnPrimary} ${btnSm}`}
              disabled={!plan.openedAt || busy}
              title={plan.openedAt ? undefined : 'Open the plan first'}
              onClick={() => void acknowledge()}
            >
              {busy ? 'Saving…' : 'I Have Read This Plan'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const box: React.CSSProperties = { border: '1px solid #cbd5e1', borderRadius: 10, padding: '12px 14px', margin: '0 0 12px', background: '#f8fafc' };
const heading: React.CSSProperties = { fontWeight: 700, fontSize: '0.95rem', color: '#1f2937', marginBottom: 4 };
const intro: React.CSSProperties = { margin: '0 0 8px', fontSize: '0.88rem', lineHeight: 1.5, color: '#475569' };
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff' };
const planTitle: React.CSSProperties = { fontWeight: 600, fontSize: '0.9rem', color: '#1f2937', overflowWrap: 'anywhere' };
const planMeta: React.CSSProperties = { fontSize: '0.8rem', color: '#64748b', marginTop: 2 };
