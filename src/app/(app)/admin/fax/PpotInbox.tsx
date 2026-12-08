'use client';
import styles from './FaxCenter.module.css';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { backdropDismiss } from '@/lib/backdropDismiss';
import FaxSupportingSendModal from '@/components/FaxSupportingSendModal';

import { useCallback, useEffect, useState } from 'react';
import { Ban, ChevronDown, Send, CheckCircle2, EyeOff, Eye, FileCheck2, FileUp, FolderInput, X } from 'lucide-react';
import FileToClientModal from './FileToClientModal';
import UploadFaxModal from './UploadFaxModal';
import { withSelectChevron } from '@/lib/selectChevron';
import { authedFetch } from '@/lib/authedFetch';
import PdfPreviewModal from '@/components/PdfPreviewModal';
import { formatDateUS, formatDateTimeUS } from '@/lib/dateFormat';
import { formatUSFaxNumber, inboundFaxSender } from '@/lib/verbalOrderShared';
import { daysBetween, PPOT_REQUEST_LABEL, shouldAdvanceOrderDate, validatePpotFiling, type PpotOpenRequest, type PpotOrderLine, type PpotRequestType } from '@/lib/ppotShared';
import { btn, btnDanger, btnPrimary, btnSm } from '@/components/buttons';
import { confirmAsync } from '@/lib/confirmDialog';

// The return half of PPOT requests: faxes that arrived on the portal line,
// the requests still waiting on a physician, and the signed copies filed.
// Nothing files itself: a person opens the fax and says which request it
// answers (the same office also sends labs, records, and verbal orders).

const filingGuide = 'File records to a client or referral. Match a signed Appendix T to its PPOT request, or a signed verbal order in Verbal Orders.';

interface IncomingFax {
  id: string;
  callerId: string;
  remoteId: string;
  pages: number;
  receivedAt: string;
  ppotCandidateKeys: string[];
  verbalOrderCandidates: number;
  /** 'line' for the portal fax line; 'upload' for one someone added by hand. */
  source?: 'line' | 'upload';
  note?: string;
}

interface ReceivedPpot {
  key: string;
  subjectKind: 'referral' | 'client';
  memberName: string;
  requestType: PpotRequestType;
  recipientName: string;
  signedDate: string;
  byName: string;
}

function todayET(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export default function PpotInbox({ refreshKey, view, onCounts, onFollowupSent }: {
  refreshKey: number;
  view: 'incoming' | 'waiting' | 'signed' | null;
  onCounts: (counts: { incoming: number; waiting: number; signed: number } | null) => void;
  onFollowupSent: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [faxConfigured, setFaxConfigured] = useState(false);
  const [incoming, setIncoming] = useState<IncomingFax[]>([]);
  const [openRequests, setOpenRequests] = useState<PpotOpenRequest[]>([]);
  const [received, setReceived] = useState<ReceivedPpot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filing, setFiling] = useState<IncomingFax | null>(null);
  const [filingToClient, setFilingToClient] = useState<IncomingFax | null>(null);
  const [expandedFax, setExpandedFax] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [canDismiss, setCanDismiss] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authedFetch('/api/fax/inbound');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      setFaxConfigured(data.faxConfigured === true);
      setIncoming(data.incoming ?? []);
      setOpenRequests(data.openRequests ?? []);
      setReceived(data.received ?? []);
      setCanDismiss(data.canDismissIncoming === true);
      onCounts({ incoming: data.incoming?.length ?? 0, waiting: data.openRequests?.length ?? 0, signed: data.received?.length ?? 0 });
      setLoaded(true);
      setError(null);
    } catch (err) {
      onCounts(null);
      setError(err instanceof Error ? err.message : 'Could not load incoming faxes.');
    }
  }, [onCounts]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const [followup, setFollowup] = useState<{ key: string; description: string } | null>(null);
  const [preview, setPreview] = useState<{ title: string; url: string } | null>(null);
  const viewPdf = (title: string, url: string) => setPreview({ title, url });

  // One helper for the three "clear it off the list" actions.
  const act = async (key: string, url: string, body: object, question: string) => {
    if (!await confirmAsync(question)) return;
    setBusy(key);
    try {
      const res = await authedFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      await load();
      if ('action' in body && body.action === 'followup') setNotice('Follow-up fax submitted. Check Sent Faxes for delivery.');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not update the list.');
    } finally {
      setBusy(null);
    }
  };

  const byKey = new Map(openRequests.map((r) => [r.key, r]));
  const today = todayET();

  if (!view) return null;
  if (error) return <div role="alert">{error} <button className={btn} onClick={load}>Try Again</button></div>;
  if (!loaded) return <PortalLoadingPanel label="Loading fax queue…" />;

  return (
    <>
      {followup && <FaxSupportingSendModal title="Send PPOT follow-up" description={followup.description} onClose={() => setFollowup(null)} send={async (attachments) => {
        const res = await authedFetch(`/api/fax/ppot/requests/${followup.key}`, { method: 'POST', body: JSON.stringify({ action: 'followup', attachments }) });
        const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Could not send follow-up.');
        await load(); onFollowupSent(); setNotice('Follow-up submitted. Check Sent Faxes for delivery.');
      }} />}

      {notice && (
        <div role="status" style={noticeStyle}>
          <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ flex: 1 }}>{notice}</span>
          <button onClick={() => setNotice(null)} style={closeBtnStyle} aria-label="Dismiss message"><X size={15} /></button>
        </div>
      )}

      {view === 'incoming' && <section>
        <div className={styles.sectionHead}>
          <h2>Incoming Faxes{incoming.length > 0 ? ` (${incoming.length})` : ''}</h2>
          <button aria-label="Add a Received Fax" onClick={() => setUploading(true)} className={btn} title="A fax that came to another fax number, or on paper">
            <FileUp size={14} /><span className={styles.wideLabel}>Add a Received Fax</span><span className={styles.phoneLabel}>Add fax</span>
          </button>
        </div>
        <p className={`${styles.note} ${styles.wideLabel}`}>{filingGuide}</p>
        <details className={styles.filingGuide}>
          <summary>Filing guide</summary>
          <p>{filingGuide}</p>
        </details>
        {incoming.length === 0 ? (
          <div className={styles.empty}>No faxes waiting to be filed.</div>
        ) : (
            <ul className={styles.records}>
              {incoming.map((f) => {
                const suggested = f.ppotCandidateKeys.map((k) => byKey.get(k)).filter((r): r is PpotOpenRequest => !!r);
                const sender = inboundFaxSender(f.callerId, f.remoteId);
                const fileToClient = (
                  <button onClick={() => setFilingToClient(f)} className={`${btn} ${btnSm}`}>
                    <FolderInput size={14} /> File to Client
                  </button>
                );
                const fileSignedPpot = (
                  <button onClick={() => setFiling(f)} className={`${btn} ${btnSm}`} aria-label="File as Signed PPOT"
                    disabled={openRequests.length === 0} title={openRequests.length === 0 ? 'No PPOT request is waiting on a signed copy' : undefined}>
                    <FileCheck2 size={14} /><span className={styles.wideLabel}>File as Signed PPOT</span><span className={styles.phoneLabel}>File signed PPOT</span>
                  </button>
                );
                return (
                  <li key={f.id} className={styles.record}>
                    <div>
                      <div className={styles.identity}>{sender.from || 'Unknown sender'}</div>
                      {sender.line && (
                        <div className={styles.meta} title="The phone line that dialed in. Online fax services send from shared lines, so this is often not the sender's own number.">
                          Dialed from {sender.line}
                        </div>
                      )}
                      <div className={styles.meta}>{formatDateTimeUS(f.receivedAt)} · {f.pages} page{f.pages === 1 ? '' : 's'}{f.source === 'upload' ? ' · added by hand' : ''}</div>
                      {f.note && <div className={styles.meta}>{f.note}</div>}
                    </div>
                    <div>
                      {suggested.length > 0 ? (
                        <span style={suggestStyle}>
                          Looks like the signed Appendix T for {suggested.map((r) => r.memberName).join(' or ')}
                        </span>
                      ) : f.verbalOrderCandidates > 0 ? (
                        <span className={styles.meta}>May be a signed verbal order (see Verbal Orders)</span>
                      ) : (
                        <span className={styles.meta}>No match suggested</span>
                      )}
                    </div>
                    <div className={styles.actions}>
                      <button onClick={() => viewPdf(`Fax from ${sender.from || 'unknown sender'}, ${formatDateTimeUS(f.receivedAt)}`, `/api/fax/inbound/${f.id}/pdf`)} className={`${btn} ${btnSm}`}>
                        <Eye size={14} /> View
                      </button>
                      {suggested.length ? fileSignedPpot : fileToClient}
                      <button type="button" className={`${btn} ${btnSm} ${styles.moreActions}`}
                        aria-expanded={expandedFax === f.id} aria-controls={`fax-actions-${f.id}`}
                        onClick={() => setExpandedFax(expandedFax === f.id ? null : f.id)}>
                        More <ChevronDown size={13} />
                      </button>
                      <div id={`fax-actions-${f.id}`} className={styles.extraActions} data-open={expandedFax === f.id}>
                        {suggested.length ? fileToClient : fileSignedPpot}
                        {canDismiss && (
                          <button
                            onClick={() => act(f.id, `/api/fax/inbound/${f.id}/dismiss`, {}, 'Dismiss this fax without filing it? It also leaves the Verbal Orders queue, so only do this if it is not a signed verbal order.')}
                            className={`${btnDanger} ${btnSm}`}
                            disabled={busy === f.id}
                            title="Not anything to file (junk, duplicate, test)"
                          >
                            <X size={14} /> Dismiss
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
        )}
      </section>}

      {view === 'waiting' && (
        <section>
          <h2>Waiting on Physicians ({openRequests.length})</h2>
          <p className={styles.note}>
            File the signed reply from the Inbox to close a request. Follow-ups can be sent once a day.
          </p>
          <details className={styles.help}>
            <summary>How follow-ups work</summary>
            Settings → Fax Center controls the automatic reminder and escalation schedule. A manual follow-up covers milestones through that day. Later reminders stay scheduled.
          </details>
          {openRequests.length === 0 ? <div className={styles.empty}>No requests waiting on a physician.</div> : (
            <ul className={styles.records}>
              {openRequests.map((r) => {
                const waited = r.date ? daysBetween(r.date, today) : 0;
                return (
                  <li key={r.key} className={`${styles.record} ${styles.fourColumns}`}>
                    <div>
                      <div className={styles.identity}>{r.memberName}</div>
                      <div className={styles.meta}>{PPOT_REQUEST_LABEL[r.requestType]} · {r.subjectKind === 'client' ? 'Client' : 'Referral'}</div>
                    </div>
                    <div>
                      {r.recipientName}
                      <div className={styles.meta}>{r.toNumber ? `fax ${formatUSFaxNumber(r.toNumber)}` : ''}</div>
                    </div>
                    <div>
                      Sent {formatDateUS(r.date)}
                      <div className={styles.meta}>
                        {waited <= 0 ? 'today' : `${waited} day${waited === 1 ? '' : 's'} waiting`}
                      </div>
                      {(r.followupDate || r.remindedDate) && <div className={styles.meta}>Last follow-up submitted {formatDateUS(r.followupDate || r.remindedDate)}</div>}
                      {r.followupPending && <div className={styles.meta}>Follow-up processing or awaiting confirmation; check Sent Faxes.</div>}
                      {r.followupError && <div className={styles.meta}>Last follow-up failed. Check Sent Faxes to retry.</div>}
                    </div>
                    <div className={styles.actions}>
                      <button type="button" className={`${btnPrimary} ${btnSm}`}
                        disabled={busy === r.key || !faxConfigured || r.followupPending || r.followupAttemptDate === today || r.remindedDate === today}
                        title={!faxConfigured ? 'Fax sending is unavailable on this server' : 'Send another Appendix T request to this physician'}
                        onClick={() => setFollowup({ key: r.key, description: `Send a follow-up Appendix T fax for ${r.memberName} to ${r.recipientName} at ${formatUSFaxNumber(r.toNumber)}.` })}>
                        <Send size={14} /> Send Follow-up Fax
                      </button>{' '}
                      <button
                        onClick={() => act(r.key, `/api/fax/ppot/requests/${r.key}`, { action: 'cancel' }, `Cancel the Appendix T request for ${r.memberName}? It leaves this list and no longer counts as this cycle's request. The fax itself stays in Sent Faxes.`)}
                        className={`${btnDanger} ${btnSm}`}
                        disabled={busy === r.key}
                        title="Withdraw it (wrong office, no longer needed, or a test)"
                      >
                        <Ban size={14} /> Cancel Request
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {view === 'signed' && (
        <section>
          <h2>Signed PPOTs</h2>
          <p className={styles.note}>Clients&apos; copies are also under Documents on the client&apos;s record.</p>
          {received.length === 0 ? <div className={styles.empty}>No signed PPOTs on this list.</div> : (
            <ul className={styles.records}>
              {received.map((r) => (
                <li key={r.key} className={styles.record}>
                  <div>
                    <div className={styles.identity}>{r.memberName}</div>
                    <div className={styles.meta}>{PPOT_REQUEST_LABEL[r.requestType]} · {r.subjectKind === 'client' ? 'Client' : 'Referral'}</div>
                  </div>
                  <div>
                    Signed {formatDateUS(r.signedDate)}
                    <div className={styles.meta}>{[r.recipientName, r.byName ? `filed by ${r.byName}` : ''].filter(Boolean).join(' · ')}</div>
                  </div>
                  <div className={styles.actions}>
                    <button onClick={() => viewPdf(`Signed Appendix T: ${r.memberName}`, `/api/fax/ppot/signed/${r.key}`)} className={`${btn} ${btnSm}`}>
                      <Eye size={14} /> View
                    </button>
                    <button
                      onClick={() => act(r.key, `/api/fax/ppot/requests/${r.key}`, { action: 'hide' }, `Remove ${r.memberName}'s signed PPOT from this list? The signed copy stays filed${r.subjectKind === 'client' ? " under the client's Documents" : ''}.`)}
                      className={`${btn} ${btnSm}`}
                      disabled={busy === r.key}
                    >
                      <EyeOff size={14} /> Remove from List
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {filing && (
        <FileModal
          fax={filing}
          openRequests={openRequests}
          today={today}
          onView={() => viewPdf(`Fax from ${inboundFaxSender(filing.callerId, filing.remoteId).from || 'unknown sender'}, ${formatDateTimeUS(filing.receivedAt)}`, `/api/fax/inbound/${filing.id}/pdf`)}
          onClose={() => setFiling(null)}
          onFiled={(msg) => {
            setFiling(null);
            setNotice(msg);
            void load();
          }}
        />
      )}
      {filingToClient && (
        <FileToClientModal
          fax={filingToClient}
          today={today}
          onView={() => viewPdf(`Fax from ${inboundFaxSender(filingToClient.callerId, filingToClient.remoteId).from || 'unknown sender'}, ${filingToClient.receivedAt}`, `/api/fax/inbound/${filingToClient.id}/pdf`)}
          onClose={() => setFilingToClient(null)}
          onFiled={(msg) => {
            setFilingToClient(null);
            setNotice(msg);
            void load();
          }}
        />
      )}
      {uploading && (
        <UploadFaxModal
          today={today}
          onClose={() => setUploading(false)}
          onAdded={(msg) => {
            setUploading(false);
            setNotice(msg);
            void load();
          }}
        />
      )}
      {preview && <PdfPreviewModal title={preview.title} url={preview.url} onClose={() => setPreview(null)} />}
    </>
  );
}

function FileModal({
  fax,
  openRequests,
  today,
  onView,
  onClose,
  onFiled,
}: {
  fax: IncomingFax;
  openRequests: PpotOpenRequest[];
  today: string;
  onView: () => void;
  onClose: () => void;
  onFiled: (message: string) => void;
}) {
  const suggestedKey = fax.ppotCandidateKeys.find((k) => openRequests.some((r) => r.key === k)) || '';
  const [requestKey, setRequestKey] = useState(suggestedKey);
  const [signedDate, setSignedDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The client's active care-plan tasks and meds: a signed Appendix T is the
  // physician order behind them, so filing it can renew their order date.
  const [lines, setLines] = useState<PpotOrderLine[] | null>(null);
  const [linesErr, setLinesErr] = useState<string | null>(null);
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const isClient = requestKey.startsWith('client_');

  useEffect(() => {
    setLines(null);
    setLinesErr(null);
    setUnticked(new Set());
    if (!requestKey.startsWith('client_')) return;
    let live = true;
    (async () => {
      try {
        const res = await authedFetch(`/api/fax/ppot/requests/${requestKey}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
        if (live) setLines(data.lines ?? []);
      } catch (e2) {
        if (live) setLinesErr(e2 instanceof Error ? e2.message : 'Could not load the care plan.');
      }
    })();
    return () => {
      live = false;
    };
  }, [requestKey]);

  const lineKey = (l: PpotOrderLine) => `${l.kind}:${l.id}`;
  const toggle = (k: string) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const chosen = (lines ?? []).filter((l) => !unticked.has(lineKey(l)) && shouldAdvanceOrderDate(l.orderSignedDate, signedDate));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const invalid = validatePpotFiling({ requestKey, signedDate }, today);
    if (invalid) return setErr(invalid);
    const req = openRequests.find((r) => r.key === requestKey);
    if (!await confirmAsync(`File this fax as the signed Appendix T for ${req?.memberName || 'this member'}?`)) return;
    setBusy(true);
    setErr(null);
    try {
      const orderLineIds = isClient ? chosen.map(lineKey) : [];
      const res = await authedFetch(`/api/fax/inbound/${fax.id}/ppot`, { method: 'POST', body: JSON.stringify({ requestKey, signedDate, orderLineIds }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      const n = Number(data.ordersUpdated || 0);
      const who = req?.memberName || 'the member';
      onFiled(
        n > 0
          ? `Filed the signed Appendix T for ${who}, and dated ${n} care plan and medication order${n === 1 ? '' : 's'} ${formatDateUS(signedDate)}.`
          : `Filed the signed Appendix T for ${who}.`,
      );
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not file the fax.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={backdropStyle} {...backdropDismiss(busy ? undefined : onClose)}>
      <div style={modalStyle} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ppot-file-title">
        <div style={modalHeaderStyle}>
          <strong id="ppot-file-title" style={{ fontSize: 16, color: '#1a3a5c' }}>File as Signed Appendix T</strong>
          <button onClick={onClose} style={closeBtnStyle} aria-label="Close" disabled={busy}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} noValidate style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: 20, display: 'grid', gap: 14, overflowY: 'auto' }}>
            <p style={{ margin: 0, fontSize: 13, color: '#5c6b7a', lineHeight: 1.5 }}>
              Fax from {inboundFaxSender(fax.callerId, fax.remoteId).from || 'an unknown sender'}, {fax.pages} page
              {fax.pages === 1 ? '' : 's'}.{' '}
              <button type="button" onClick={onView} style={linkBtnStyle}>Open it</button> and check that it is the completed,
              signed form before filing. A client&apos;s copy goes under Documents (ISP / Plan of Treatment).
            </p>
            <label style={fieldStyle}>
              <span style={fieldLabelStyle}>Which request does it answer?</span>
              <select value={requestKey} onChange={(e) => { setRequestKey(e.target.value); setErr(null); }} style={withSelectChevron(inp)}>
                <option value="">Choose a Request…</option>
                {openRequests.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.memberName}: {PPOT_REQUEST_LABEL[r.requestType].toLowerCase()}, sent to {r.recipientName || 'physician'} {formatDateUS(r.date)}
                    {r.key === suggestedKey ? ' (suggested)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label style={fieldStyle}>
              <span style={fieldLabelStyle}>Date the physician signed</span>
              <input type="date" value={signedDate} max={today} onChange={(e) => { setSignedDate(e.target.value); setErr(null); }} style={{ ...inp, maxWidth: 200 }} />
            </label>
            {isClient && (
              <div style={fieldStyle}>
                <span style={fieldLabelStyle}>Update the Appendix T date on</span>
                {linesErr ? (
                  <span style={{ fontSize: 12.5, color: '#b3261e' }}>{linesErr} You can still file the fax and set the dates on the care plan and MAR.</span>
                ) : lines === null ? (
                  <PortalLoadingPanel label="Loading the care plan…" compact />
                ) : lines.length === 0 ? (
                  <span style={metaStyle}>This client has no active care plan tasks or medications to date.</span>
                ) : (
                  <>
                    <span style={{ fontSize: 12, color: '#7f8c8d', lineHeight: 1.45 }}>
                      Untick anything the signed form doesn&apos;t cover. Ticked items get the signed date as their physician order
                      date. RN approvals are kept.
                    </span>
                    <div style={checklistStyle}>
                      {lines.map((l) => {
                        const k = lineKey(l);
                        const current = !shouldAdvanceOrderDate(l.orderSignedDate, signedDate);
                        return (
                          <label key={k} style={{ ...checkRowStyle, opacity: current ? 0.6 : 1 }}>
                            <input type="checkbox" checked={!current && !unticked.has(k)} disabled={current || busy} onChange={() => toggle(k)} />
                            <span style={{ flex: 1 }}>
                              {l.name}
                              <span style={{ color: '#7f8c8d' }}> · {l.kind === 'task' ? 'Care plan' : 'Medication'}</span>
                            </span>
                            <span style={{ fontSize: 12, color: '#7f8c8d', whiteSpace: 'nowrap' }}>
                              {current ? `already ${formatDateUS(l.orderSignedDate)}` : l.orderSignedDate ? `now ${formatDateUS(l.orderSignedDate)}` : 'no date'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
            {err && <div role="alert" style={{ color: '#b3261e', fontSize: 13, fontWeight: 600 }}>{err}</div>}
          </div>
          <div style={modalFooterStyle}>
            <button type="button" onClick={onClose} className={btn} disabled={busy}>Cancel</button>
            <button type="submit" className={btnPrimary} disabled={busy}>
              <FileCheck2 size={14} /> {busy ? 'Filing…' : 'File Signed PPOT'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const noticeStyle: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, color: '#1e7e34', background: '#e6f4ea', border: '1px solid #b7dfc1', borderRadius: 8, padding: '10px 12px', marginBottom: 14 };
const checklistStyle: React.CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 8, maxHeight: 220, overflowY: 'auto' };
const checkRowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderBottom: '1px solid #f1f5f9', fontSize: 13, color: '#374151', cursor: 'pointer' };
const metaStyle: React.CSSProperties = { fontSize: 12.5, color: '#7f8c8d', marginTop: 3 };
const suggestStyle: React.CSSProperties = { display: 'inline-block', fontSize: 12.5, fontWeight: 700, color: '#1e7e34', background: '#e6f4ea', borderRadius: 999, padding: '3px 10px' };
const linkBtnStyle: React.CSSProperties = { background: 'transparent', border: 'none', padding: 0, color: '#1a3a5c', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'underline' };
const backdropStyle: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 };
const modalStyle: React.CSSProperties = { background: 'white', borderRadius: 12, width: '100%', maxWidth: 560, maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' };
const modalHeaderStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid #e5e7eb' };
const modalFooterStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10, padding: '14px 20px', borderTop: '1px solid #e5e7eb' };
const closeBtnStyle: React.CSSProperties = { background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'inline-flex' };
const fieldStyle: React.CSSProperties = { display: 'grid', gap: 5 };
const fieldLabelStyle: React.CSSProperties = { fontSize: 12, color: '#5c6b7a', fontWeight: 600 };
const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #d1d5db', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'inherit', color: '#111827' };
