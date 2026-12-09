'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { CheckCircle2, Users } from 'lucide-react';
import { btnPrimary, btnSm } from '@/components/buttons';
import { acknowledgeServicePlan, fetchServicePlanReview, type ServicePlanReviewListing } from '@/lib/servicePlans';
import { needsServicePlanReview, spReviewDateUS } from '@/lib/servicePlanStaffReview';

/**
 * Under the current plan on the Service plan tab: the viewer's own "I have
 * read this plan" (enabled once she has opened the PDF with View PDF, which
 * the server stamps), and for supervisors and admins the Staff Review Log:
 * who has confirmed reading the current plan and who on the care team has not.
 */
export default function ServicePlanStaffReview({ patientId, planId, pdfViewedAt }: { patientId: string; planId: string; /** Bumped when the viewer closes the PDF preview. */ pdfViewedAt: number }) {
  const [listing, setListing] = useState<ServicePlanReviewListing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchServicePlanReview(patientId)
      .then((l) => { if (!cancelled) setListing(l); })
      .catch((err) => { console.error('Service plan staff review load failed:', err); });
    return () => { cancelled = true; };
  }, [patientId, planId, pdfViewedAt, reloadKey]);

  const mine = listing?.plan && listing.plan.planId === planId ? listing.plan : null;
  if (!mine) return null;
  const pending = needsServicePlanReview(mine);
  const readers = listing?.readers || null;
  const waiting = readers ? readers.filter((r) => !r.reviewedAt) : [];

  const acknowledge = async () => {
    setBusy(true);
    setError('');
    try {
      await acknowledgeServicePlan(planId);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your review.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 14 }}>
      {pending && (
        <div style={ask} role="status">
          <div style={{ flex: '1 1 280px' }}>
            <strong>You have not confirmed reading this plan.</strong>{' '}
            {mine.previousReviewedAt ? `It was revised since your review on ${spReviewDateUS(mine.previousReviewedAt)}. ` : ''}
            {mine.openedAt ? 'Confirm once you have read it.' : 'Choose View PDF to read it, then confirm here.'}
            {error && <div role="alert" style={{ color: '#b3261e', marginTop: 4 }}>{error}</div>}
          </div>
          <button type="button" className={`${btnPrimary} ${btnSm}`} disabled={!mine.openedAt || busy} title={mine.openedAt ? undefined : 'View the PDF first'} onClick={() => void acknowledge()}>
            {busy ? 'Saving…' : 'I Have Read This Plan'}
          </button>
        </div>
      )}
      {readers && (
        <div style={logBox}>
          <div style={logTitle}><Users size={13} style={{ verticalAlign: -2, marginRight: 5 }} />Staff Review Log</div>
          <table style={table}>
            <thead>
              <tr><th style={th}>Staff</th><th style={th}>Reviewed</th></tr>
            </thead>
            <tbody>
              {readers.map((r) => (
                <tr key={r.uid}>
                  <td style={td}>{r.name || 'Unknown'}{r.credential ? `, ${r.credential}` : ''}{r.onCareTeam ? '' : r.isAuthor ? '' : ' (not on the care team)'}</td>
                  <td style={td}>
                    {r.reviewedAt ? (
                      <span style={{ color: '#1e5c1e' }}><CheckCircle2 size={13} style={{ verticalAlign: -2, marginRight: 4 }} />{r.isAuthor ? `Wrote and signed the plan, ${spReviewDateUS(r.reviewedAt)}` : spReviewDateUS(r.reviewedAt)}</span>
                    ) : (
                      <span style={{ color: '#9a5b00', fontWeight: 600 }}>Not yet</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={logNote}>
            {waiting.length === 0
              ? 'Everyone on the care team has confirmed reading this plan.'
              : `${waiting.length} on the care team ${waiting.length === 1 ? 'has' : 'have'} not confirmed reading this plan. Each is asked on their next progress note for this client.`}
          </p>
        </div>
      )}
    </div>
  );
}

const ask: CSSProperties = { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', background: '#fffaf0', border: '1px solid #e2b34a', borderRadius: 8, padding: '10px 12px', fontSize: 13, color: '#5a4200', lineHeight: 1.5, marginBottom: 10 };
const logBox: CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 8, padding: '10px 12px' };
const logTitle: CSSProperties = { fontSize: 11.5, fontWeight: 700, color: '#5c6b7a', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 };
const table: CSSProperties = { borderCollapse: 'collapse', width: '100%', fontSize: 13 };
const th: CSSProperties = { textAlign: 'left', borderBottom: '1px solid #e5e7eb', padding: '4px 8px 4px 0', fontSize: 12, color: '#8a949e', fontWeight: 600 };
const td: CSSProperties = { borderBottom: '1px solid #f1f3f5', padding: '5px 8px 5px 0', verticalAlign: 'top', color: '#2c3e50' };
const logNote: CSSProperties = { fontSize: 12.5, color: '#7f8c8d', margin: '8px 0 0' };
