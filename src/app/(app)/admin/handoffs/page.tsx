'use client';

import { isAssistantRole } from '@/lib/roles';
import AdminLoading from '@/app/(app)/admin/loading';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { btn, btnSm } from '@/components/buttons';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, Clock } from 'lucide-react';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import HandoffInbox, { HandoffInboxTitle, fmtWhen } from '@/components/HandoffInbox';
import { getMyHandoffs, getRecentHandoffs, type Handoff } from '@/lib/handoffs';
import { isAcknowledgedBy, summarizeAcks } from '@/lib/handoffShared';
import layout from '../Worklist.module.css';
import styles from './Handoffs.module.css';
import { formatDateUS } from '@/lib/dateFormat';

/**
 * /admin/handoffs
 * Nurse: the inbox (live, unacknowledged) plus everything she has already
 * acknowledged, for reference. Staff: every recent handoff across clients
 * with who has and hasn't acknowledged — the supervisor's "did the message
 * land" view.
 */
export default function HandoffsPage() {
  return (
    <Suspense fallback={<AdminLoading />}>
      <HandoffsPageInner />
    </Suspense>
  );
}

function HandoffsPageInner() {
  const { user } = useAuth();
  const { uid: effectiveUid, role, isViewingAs } = useEffectiveUser();
  const searchParams = useSearchParams();
  const highlightId = searchParams.get('h');
  const isNurse = role === 'nurse';
  const uid = isNurse ? effectiveUid || '' : user?.uid || '';

  // Handoffs are clinical communication; the VA role has no business need
  // (rules deny the reads anyway).
  if (isAssistantRole(role)) return null;

  return (
    <div className={layout.page}>
      <div className="portal-page-width">
        <header className={layout.header}>
          <div>
            <h1>Handoffs</h1>
            <p>
              {isNurse
                ? 'Review messages from your care team and acknowledge each one after reading.'
                : 'Review shift messages and read receipts. Post a handoff from a client\'s dashboard.'}
            </p>
          </div>
        </header>

        {isNurse ? (
          <NurseView uid={uid} readOnly={isViewingAs} highlightId={highlightId} />
        ) : (
          <StaffView highlightId={highlightId} />
        )}
      </div>
    </div>
  );
}

function NurseView({ uid, readOnly, highlightId }: { uid: string; readOnly: boolean; highlightId: string | null }) {
  const [pendingCount, setPendingCount] = useState(0);
  const [history, setHistory] = useState<Handoff[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const loadHistory = useCallback(() => setReloadKey((k) => k + 1), []);

  // Reloads on demand (Retry) and whenever the pending count changes: an
  // acknowledgment moves a post from the inbox into this list.
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await getMyHandoffs(uid);
        if (cancelled) return;
        setHistory(list.filter((h) => isAcknowledgedBy(h, uid)));
        setHistoryError(false);
      } catch (err) {
        console.error('Handoff history load failed:', err);
        if (cancelled) return;
        setHistoryError(true);
        setHistory([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, reloadKey, pendingCount]);

  return (
    <>
      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <h2><HandoffInboxTitle count={pendingCount} /></h2>
        </div>
        <HandoffInbox uid={uid} readOnly={readOnly} highlightId={highlightId} onCountChange={setPendingCount} />
      </section>

      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <h2><Check size={16} /> Acknowledged</h2>
        </div>
        {history === null ? (
          <PortalLoadingPanel label="Loading handoff history…" compact />
        ) : historyError ? (
          <div style={errRowStyle}>
            <AlertTriangle size={14} /> Your acknowledged handoffs couldn&apos;t be loaded.
            <button type="button" className={`${btn} ${btnSm}`} style={{ marginLeft: 'auto' }} onClick={loadHistory}>Retry</button>
          </div>
        ) : history.length === 0 ? (
          <div style={mutedStyle}>Nothing acknowledged yet.</div>
        ) : (
          <ul className={styles.list}>
            {history.map((h) => (
              <li key={h.id} id={`handoff-${h.id}`} className={styles.history} data-highlight={h.id === highlightId}>
                <div style={rowHeadStyle}>
                  {h.urgent && <span style={urgentChipStyle}><AlertTriangle size={11} /> Urgent</span>}
                  <Link href={`/admin/clients/${h.patientId}`} style={clientLinkStyle}>{h.patientName || 'Client'}</Link>
                  <span style={metaStyle}>
                    from {h.authorName} · {fmtWhen(h.createdAt)}{h.shiftDate ? ` · shift ${formatDateUS(h.shiftDate)}` : ''}
                  </span>
                  <span style={ackedChipStyle}><Check size={11} /> Acknowledged {fmtWhen(h.acks[uid])}</span>
                </div>
                <div style={textStyle}>{h.text}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function StaffView({ highlightId }: { highlightId: string | null }) {
  const [items, setItems] = useState<Handoff[] | null>(null);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState<'all' | 'open'>('open');
  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await getRecentHandoffs(150);
        if (cancelled) return;
        setItems(list);
        setError(false);
      } catch (err) {
        console.error('Handoffs load failed:', err);
        if (cancelled) return;
        setError(true);
        setItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (!highlightId || !items) return;
    document.getElementById(`handoff-${highlightId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightId, items]);

  const visible = useMemo(() => {
    if (!items) return [];
    if (filter === 'all') return items;
    return items.filter((h) => h.pendingIds.length > 0 || h.id === highlightId);
  }, [items, filter, highlightId]);

  const openCount = items ? items.filter((h) => h.pendingIds.length > 0).length : 0;

  return (
    <section className={styles.panel}>
      <div className={styles.toolbar}>
        <h2>
          Recent handoffs
          {openCount > 0 && <span style={countChipStyle}>{openCount} open</span>}
        </h2>
        <div className={styles.filters} role="group" aria-label="Handoff filter">
          <button type="button" aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>Awaiting acknowledgment</button>
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
        </div>
      </div>

      {items === null ? (
        <PortalLoadingPanel label="Loading handoffs…" />
      ) : error ? (
        <div style={errRowStyle}>
          <AlertTriangle size={14} /> Handoffs couldn&apos;t be loaded.
          <button type="button" className={`${btn} ${btnSm}`} style={{ marginLeft: 'auto' }} onClick={load}>Retry</button>
        </div>
      ) : visible.length === 0 ? (
        <div style={mutedStyle}>
          {filter === 'open' ? 'Every handoff has been acknowledged.' : 'No handoffs have been posted yet.'}
        </div>
      ) : (
        <>
          <div aria-hidden="true" className={styles.labels}>
            <span>Client and sender</span><span>Shift message</span><span>Read receipts</span>
          </div>
          <ul className={styles.list}>
            {visible.map((h) => {
              const summary = summarizeAcks(h);
              return (
                <li key={h.id} id={`handoff-${h.id}`} className={styles.entry} data-highlight={h.id === highlightId}>
                  <div className={styles.identity}>
                    <Link href={`/admin/clients/${h.patientId}`}>{h.patientName || 'Client'}</Link>
                    <span className={styles.meta}>From {h.authorName}{h.authorCredential ? `, ${h.authorCredential}` : ''}</span>
                    <span className={styles.meta}>{fmtWhen(h.createdAt)}</span>
                  </div>
                  <div>
                    {h.urgent && <span style={urgentChipStyle}><AlertTriangle size={12} /> Urgent</span>}
                    {h.shiftDate && <div className={styles.meta}>Shift {formatDateUS(h.shiftDate)}</div>}
                    <div className={styles.message}>{h.text}</div>
                    {h.source === 'note' && h.sourceNoteId && (
                      <Link href={`/admin/submissions/${h.sourceNoteId}`} className={styles.note}>Open progress note</Link>
                    )}
                  </div>
                  <div className={styles.receipts}>
                    {summary.total === 0 ? (
                      <span className={styles.meta}>No other nurse was on the care team when this was posted.</span>
                    ) : (
                      <>
                        <strong>{summary.acknowledged} of {summary.total} acknowledged</strong>
                        {h.recipientIds.map((id) => {
                          const acked = isAcknowledgedBy(h, id);
                          const status = acked ? `Acknowledged ${fmtWhen(h.acks[id])}` : 'Awaiting acknowledgment';
                          return (
                            <span className={styles.recipient} key={id} title={status}>
                              {acked ? <Check size={13} aria-label="Acknowledged" role="img" /> : <Clock size={13} aria-label="Awaiting acknowledgment" role="img" />}
                              {h.recipientNames[id] || 'Nurse'}{acked && ` · ${fmtWhen(h.acks[id])}`}
                            </span>
                          );
                        })}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

const NAVY = '#1a3a5c';
const rowHeadStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 };
const clientLinkStyle: CSSProperties = { fontWeight: 700, color: NAVY, textDecoration: 'none', fontSize: 14 };
const metaStyle: CSSProperties = { fontSize: 12.5, color: '#5c6b7a' };
const textStyle: CSSProperties = { fontSize: 14, color: '#1f2937', lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
const urgentChipStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 3, padding: '1px 8px', borderRadius: 999, background: '#fdeaea', color: '#b3261e', fontSize: 10.5, fontWeight: 700 };
const ackedChipStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 9px', borderRadius: 999, background: '#e6f6ec', color: '#1e7a44', fontSize: 11.5, fontWeight: 700 };
const countChipStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', padding: '1px 8px', borderRadius: 999, background: '#fff4e0', color: '#9a5b00', fontSize: 11.5, fontWeight: 700 };
const mutedStyle: CSSProperties = { fontSize: 13, color: '#7f8c8d' };
const errRowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', background: '#fdeaea', color: '#b3261e', borderRadius: 8, fontSize: 13, fontWeight: 600 };
