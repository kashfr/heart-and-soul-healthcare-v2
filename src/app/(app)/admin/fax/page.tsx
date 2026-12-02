'use client';

import { backdropDismiss } from '@/lib/backdropDismiss';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { btn, btnPrimary, btnSm } from '@/components/buttons';
import { AlertTriangle, Archive, ArchiveRestore, BellOff, CalendarClock, CheckCircle2, Clock, Eye, FilePen, FileSignature, FileUp, RotateCw, Save, Search, Send, ShieldCheck, Trash2, X } from 'lucide-react';
import PpotRequestModal, { type PpotSubjectRow } from './PpotRequestModal';
import PpotInbox from './PpotInbox';
import RoiSection from './RoiSection';
import PdfPreviewModal from '@/components/PdfPreviewModal';
import { formatDateUS } from '@/lib/dateFormat';
import { PPOT_REQUEST_LABEL } from '@/lib/ppotShared';
import { authedFetch } from '@/lib/authedFetch';
import { formatUSPhone } from '@/lib/phone';
import { useEffectiveUser } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { applyFieldErrors, FieldError, FIELD_ERROR_STYLE } from '@/lib/formEscort';
import { formatUSFaxNumber, normalizeUSFaxNumber } from '@/lib/verbalOrderShared';
import {
  canUseFax,
  FAX_MAX_PDF_BYTES,
  FAX_TEXT_MAX,
  faxDeliveryState,
  FAX_DRAFT_KEEP_DAYS,
  faxDraftDaysLeft,
  faxDraftLabel,
  validateFaxDraftInput,
  validateFaxSendInput,
  type FaxDraft,
  type FaxSendField,
  type OutboundFax,
} from '@/lib/faxShared';
import { confirmAsync } from '@/lib/confirmDialog';

// Fax Center: send a PDF to a fax number through SRFax (with a cover sheet)
// and watch it go out. Stage 1 of physician paperwork by fax; PPOT requests
// build on this. The outbox is shared: everyone with access sees every fax,
// so the office can pick up a failed send whoever started it.

const SEND_FIELD_ORDER: readonly FaxSendField[] = ['recipientName', 'toNumber', 'confirmNumber', 'regarding', 'note', 'file'];
const sendFieldId = (k: FaxSendField) => `fax-send-${k}`;

function fmtDateTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function FaxCenterPage() {
  const { uid, role } = useEffectiveUser();
  const { settings, ready } = useSettings();
  const allowed = canUseFax(settings.fax, uid, role);

  const [faxes, setFaxes] = useState<OutboundFax[]>([]);
  const [configured, setConfigured] = useState(true);
  const [returnFax, setReturnFax] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  // null = closed; { draft: null } = a new fax; { draft } = a saved draft.
  const [composing, setComposing] = useState<{ draft: FaxDraft | null } | null>(null);
  const [drafts, setDrafts] = useState<FaxDraft[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ppotSubjects, setPpotSubjects] = useState<PpotSubjectRow[]>([]);
  const [recertLeadDays, setRecertLeadDays] = useState(45);
  const [ppotOpen, setPpotOpen] = useState<{ initial: PpotSubjectRow | null } | null>(null);
  const deepLinkDone = useRef(false);
  // Reload the inbox after a PPOT request.
  const [inboxKey, setInboxKey] = useState(0);
  const [roiOpen, setRoiOpen] = useState(0);

  const loadPpot = useCallback(async () => {
    try {
      const res = await authedFetch('/api/fax/ppot');
      if (!res.ok) return;
      const data = await res.json();
      setPpotSubjects(data.subjects ?? []);
      if (typeof data.recertLeadDays === 'number') setRecertLeadDays(data.recertLeadDays);
    } catch {
      // The outbox still works; the PPOT picker just has nothing to offer.
    }
  }, []);

  const loadDrafts = useCallback(async () => {
    try {
      const res = await authedFetch('/api/fax/drafts');
      if (!res.ok) return;
      const data = await res.json();
      setDrafts(data.drafts ?? []);
    } catch {
      // The outbox still works; drafts just don't show until the next refresh.
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authedFetch('/api/fax');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      setFaxes(data.faxes ?? []);
      setConfigured(data.configured !== false);
      setReturnFax(String(data.returnFax || ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the outbox.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (ready && allowed) {
      void load();
      void loadPpot();
      void loadDrafts();
    }
  }, [ready, allowed, load, loadPpot, loadDrafts]);

  // /admin/fax?ppot=client:<id> (the recertification bell) or
  // ?ppot=referral:<id> (the referral card) opens the request for that member.
  useEffect(() => {
    if (deepLinkDone.current || ppotSubjects.length === 0) return;
    const want = new URLSearchParams(window.location.search).get('ppot') || '';
    deepLinkDone.current = true;
    if (!want) return;
    const [kind, id] = want.split(':');
    // A referral that has since become a client opens as the client.
    const hit =
      ppotSubjects.find((x) => x.kind === kind && x.id === id) ??
      (kind === 'referral' ? ppotSubjects.find((x) => x.kind === 'client' && x.fromReferralId === id) : undefined);
    if (hit) setPpotOpen({ initial: hit });
    window.history.replaceState(null, '', window.location.pathname);
  }, [ppotSubjects]);

  const recertDue = useMemo(
    () =>
      ppotSubjects
        .filter((x) => x.recert?.due)
        .sort((a, b) => (a.recert?.daysLeft ?? 0) - (b.recert?.daysLeft ?? 0)),
    [ppotSubjects],
  );

  // While anything is still going out, check back every 30 seconds.
  const anySending = faxes.some((f) => f.faxDetailsId && faxDeliveryState(f.sentStatus) === 'sending');
  useEffect(() => {
    if (!anySending) return;
    const t = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(t);
  }, [anySending, load]);

  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = faxes.filter((f) => f.archived).length;
  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      faxes.filter(
        (f) =>
          (showArchived || !f.archived) &&
          (!needle ||
          `${f.recipientName} ${f.recipientOrg} ${f.regarding} ${f.toNumber} ${formatUSFaxNumber(f.toNumber)} ${f.sentByName} ${f.fileName}`
            .toLowerCase()
            .includes(needle)),
      ),
    [faxes, needle, showArchived],
  );

  // Archive hides a sent fax from the outbox; it is never deleted (it is the
  // record of what went to which number). "Show archived" brings it back.
  const setArchived = async (f: OutboundFax, archived: boolean) => {
    if (archived && !await confirmAsync(`Archive the fax to ${f.recipientName}? It leaves this list but stays on record; turn on "Show archived" to see it again.`)) return;
    setBusyId(f.id);
    try {
      const res = await authedFetch(`/api/fax/${f.id}/archive`, { method: 'POST', body: JSON.stringify({ archived }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      setFaxes((prev) => prev.map((x) => (x.id === f.id ? { ...x, archived } : x)));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not update the fax.');
    } finally {
      setBusyId(null);
    }
  };

  // "Not needed this cycle" for a recertification reminder.
  const dismissRecert = async (c: PpotSubjectRow) => {
    if (!await confirmAsync(`Dismiss the recertification reminder for ${c.name}? It won't come back for this authorization (ending ${formatDateUS(c.authEnd)}); the next one reminds as usual.`)) return;
    try {
      const res = await authedFetch(`/api/fax/ppot/recert/${c.id}`, { method: 'POST', body: JSON.stringify({ authEnd: c.authEnd }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      void loadPpot();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not dismiss the reminder.');
    }
  };

  const [preview, setPreview] = useState<OutboundFax | null>(null);
  const [draftPreview, setDraftPreview] = useState<{ title: string; url: string } | null>(null);

  const deleteDraft = async (d: FaxDraft) => {
    if (!await confirmAsync(`Delete the draft to ${faxDraftLabel(d)}? Its saved PDFs are deleted too. This cannot be undone.`)) return;
    setBusyId(d.id);
    try {
      const res = await authedFetch(`/api/fax/drafts/${d.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 404) throw new Error(data.error || `Request failed (${res.status}).`);
      setDrafts((prev) => prev.filter((x) => x.id !== d.id));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not delete the draft.');
    } finally {
      setBusyId(null);
    }
  };

  const retry = async (f: OutboundFax) => {
    if (!await confirmAsync(`Resend this fax to ${formatUSFaxNumber(f.toNumber)} (${f.recipientName})?`)) return;
    setBusyId(f.id);
    try {
      const res = await authedFetch(`/api/fax/${f.id}/retry`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.fax) setFaxes((prev) => prev.map((x) => (x.id === f.id ? data.fax : x)));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not resend the fax.');
    } finally {
      setBusyId(null);
    }
  };

  if (!ready) return <div style={containerStyle}><div className="portal-page-width"><div style={emptyStyle}>Loading…</div></div></div>;

  if (!allowed) {
    return (
      <div style={containerStyle}>
        <div className="portal-page-width">
          <div style={emptyStyle}>
            <strong>{settings.fax.enabled ? 'You do not have Fax Center access.' : 'The Fax Center is turned off.'}</strong>
            <div style={{ marginTop: 6 }}>
              {role === 'admin'
                ? 'Turn it on under Settings, Fax Center.'
                : 'Ask an admin to give you access under Settings, Fax Center.'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <div className="portal-page-width">
        <header style={headerStyle}>
          <div>
            <p style={kickerStyle}>Office</p>
            <h1 style={titleStyle}>Fax Center</h1>
            <p style={subtitleStyle}>
              Fax a PDF to a physician&apos;s office or anyone else, with a cover sheet, and see when it goes
              through. Replies come back to {returnFax ? formatUSFaxNumber(returnFax) : 'the portal fax line'}.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button onClick={() => setComposing({ draft: null })} className={btn} disabled={!configured}>
              <Send size={15} /> Send a Fax
            </button>
            <button onClick={() => setRoiOpen((n) => n + 1)} className={btn}>
              <ShieldCheck size={15} /> Release of Information
            </button>
            <button onClick={() => setPpotOpen({ initial: null })} className={btnPrimary} disabled={!configured}>
              <FileSignature size={15} /> Request a PPOT
            </button>
          </div>
        </header>

        {!configured && !loading && (
          <div role="alert" style={warnBannerStyle}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            The portal&apos;s fax service is not set up yet, so faxes can&apos;t be sent from here. Ask the admin to
            finish the SRFax setup.
          </div>
        )}

        {recertDue.length > 0 && (
          <section style={{ marginBottom: 22 }}>
            <h2 style={sectionTitleStyle}>
              <CalendarClock size={16} style={{ verticalAlign: -2, marginRight: 6 }} />
              Recertifications Due ({recertDue.length})
            </h2>
            <p style={{ ...metaStyle, margin: '0 0 10px' }}>
              GAPP clients whose authorization ends within {recertLeadDays} days and who have no Appendix T request yet this cycle.
            </p>
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <tbody>
                  {recertDue.map((c) => (
                    <tr key={c.id}>
                      <td style={tdStyle}>
                        <div style={{ fontWeight: 600 }}>{c.name}</div>
                        <div style={metaStyle}>{c.physicianName ? `Physician: ${c.physicianName}` : 'No physician on file'}{c.physicianFax ? ` · fax ${formatUSFaxNumber(c.physicianFax)}` : ''}</div>
                      </td>
                      <td style={tdStyle}>
                        Authorization ends {formatDateUS(c.authEnd)}
                        <div style={{ ...metaStyle, color: (c.recert?.daysLeft ?? 0) <= 14 ? '#b3261e' : '#7f8c8d', fontWeight: (c.recert?.daysLeft ?? 0) <= 14 ? 700 : 400 }}>
                          {(c.recert?.daysLeft ?? 0) >= 0 ? `${c.recert?.daysLeft} day${c.recert?.daysLeft === 1 ? '' : 's'} left` : `ended ${-(c.recert?.daysLeft ?? 0)} days ago`}
                        </div>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right' }}>
                        <button onClick={() => setPpotOpen({ initial: c })} className={`${btn} ${btnSm}`} disabled={!configured}>
                          <FileSignature size={14} /> Request PPOT
                        </button>
                        <button onClick={() => dismissRecert(c)} className={`${btn} ${btnSm}`} style={{ marginLeft: 6 }} title="Not needed this cycle (discharged, transferred, handled another way)">
                          <BellOff size={14} /> Dismiss
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <PpotInbox refreshKey={inboxKey} />

        <RoiSection
          refreshKey={inboxKey}
          openRequest={roiOpen}
          faxConfigured={configured}
          onFaxSent={(fax) => setFaxes((prev) => [fax, ...prev.filter((x) => x.id !== fax.id)])}
        />

        {drafts.length > 0 && (
          <section style={{ marginBottom: 22 }}>
            <h2 style={sectionTitleStyle}>
              <FilePen size={16} style={{ verticalAlign: -2, marginRight: 6 }} />
              Drafts ({drafts.length})
            </h2>
            <p style={{ ...metaStyle, margin: '0 0 10px' }}>
              Faxes staged to send later. Open one to finish it and send it; you type the fax number again before it goes.
              A draft not saved for {FAX_DRAFT_KEEP_DAYS} days is deleted with its PDFs.
            </p>
            <div style={tableWrapStyle}>
              <table style={tableStyle}>
                <tbody>
                  {drafts.map((d) => (
                    <tr key={d.id}>
                      <td style={tdStyle}>
                        <div style={{ fontWeight: 600 }}>{d.recipientName || <span style={{ color: '#94a3b8' }}>No recipient yet</span>}</div>
                        <div style={metaStyle}>{[d.recipientOrg, d.toNumber ? formatUSFaxNumber(d.toNumber) || d.toNumber : 'No fax number yet'].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td style={tdStyle}>
                        {d.regarding || <span style={{ color: '#94a3b8' }}>None</span>}
                        <div style={metaStyle}>
                          {d.attachments.length === 0 ? 'No documents yet' : `${d.attachments.length} PDF${d.attachments.length === 1 ? '' : 's'}`}{d.includeCover ? ' with cover' : ''}
                        </div>
                      </td>
                      <td style={tdStyle}>
                        Saved by {d.updatedByName || d.createdByName || 'Staff'}
                        <div style={metaStyle}>{fmtDateTime(d.updatedAt || d.createdAt)}</div>
                        {(() => {
                          const left = faxDraftDaysLeft(d.updatedAt);
                          if (left === null || left > 7) return null;
                          return (
                            <div style={{ ...metaStyle, color: '#b3261e', fontWeight: 700 }}>
                              {left <= 1 ? 'Deleted within a day unless saved again' : `Deleted in ${left} days unless saved again`}
                            </div>
                          );
                        })()}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button onClick={() => setComposing({ draft: d })} className={`${btn} ${btnSm}`} disabled={busyId === d.id || !configured}>
                          <Send size={14} /> Open to Send
                        </button>
                        <button onClick={() => deleteDraft(d)} className={`${btn} ${btnSm}`} style={{ marginLeft: 6 }} disabled={busyId === d.id} title="Delete this draft and its saved PDFs">
                          <Trash2 size={14} /> Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={sectionTitleStyle}>Sent Faxes</h2>
          {archivedCount > 0 && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#5c6b7a', cursor: 'pointer' }}>
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
              Show archived ({archivedCount})
            </label>
          )}
        </div>
        <div style={{ marginBottom: 14 }}>
          <div style={searchWrapStyle}>
            <Search size={15} style={{ color: '#94a3b8', flexShrink: 0 }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search recipient, number, regarding, sender…" style={searchInputStyle} />
            {q && (
              <button onClick={() => setQ('')} style={searchClearStyle} aria-label="Clear search">
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {loading && faxes.length === 0 ? (
          <div style={emptyStyle}>Loading…</div>
        ) : error ? (
          <div style={{ ...emptyStyle, color: '#b3261e' }}>
            {error}
            <div style={{ marginTop: 12 }}>
              <button onClick={load} className={btn}>Try Again</button>
            </div>
          </div>
        ) : shown.length === 0 ? (
          <div style={emptyStyle}>{q ? 'No faxes match your search.' : archivedCount > 0 ? 'Nothing on the list. Archived faxes are hidden.' : 'Nothing sent yet. Use Send a Fax to get started.'}</div>
        ) : (
          <div style={tableWrapStyle}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>To</th>
                  <th style={thStyle}>Regarding</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Sent By</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}> </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((f) => {
                  const state = faxDeliveryState(f.sentStatus);
                  return (
                    <tr key={f.id} style={f.archived ? { opacity: 0.6 } : undefined}>
                      <td style={tdStyle}>
                        <div style={{ fontWeight: 600 }}>{f.recipientName}{f.archived ? ' (archived)' : ''}</div>
                        <div style={metaStyle}>{[f.recipientOrg, formatUSFaxNumber(f.toNumber)].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td style={tdStyle}>
                        {f.kind === 'ppot' && f.ppot && (
                          <div style={ppotTagStyle}>PPOT Request · {PPOT_REQUEST_LABEL[f.ppot.requestType]}</div>
                        )}
                        {f.regarding || <span style={{ color: '#94a3b8' }}>None</span>}
                        <div style={metaStyle}>
                          {f.fileName} · {f.pages} page{f.pages === 1 ? '' : 's'}{f.includeCover ? ' with cover' : ''}
                        </div>
                      </td>
                      <td style={tdStyle}>
                        <StatusPill state={state} />
                        <div style={metaStyle}>
                          {state === 'sent' ? fmtDateTime(f.sentAt) : state === 'failed' ? f.error : fmtDateTime(f.queuedAt || f.createdAt)}
                        </div>
                        {f.attempts > 1 && <div style={metaStyle}>{f.attempts} attempts</div>}
                      </td>
                      <td style={tdStyle}>
                        {f.sentByName || 'Staff'}
                        <div style={metaStyle}>{fmtDateTime(f.createdAt)}</div>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button onClick={() => setPreview(f)} className={`${btn} ${btnSm}`} title="See exactly what was faxed, cover sheet included">
                          <Eye size={14} /> View
                        </button>
                        {state === 'failed' && (
                          <button onClick={() => retry(f)} className={`${btn} ${btnSm}`} style={{ marginLeft: 6 }} disabled={busyId === f.id || !configured}>
                            <RotateCw size={14} /> Resend
                          </button>
                        )}
                        {state !== 'sending' && (
                          <button
                            onClick={() => setArchived(f, !f.archived)}
                            className={`${btn} ${btnSm}`} style={{ marginLeft: 6 }}
                            disabled={busyId === f.id}
                            title={f.archived ? 'Put it back on the list' : 'Hide it from this list (kept on record)'}
                          >
                            {f.archived ? <><ArchiveRestore size={14} /> Restore</> : <><Archive size={14} /> Archive</>}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {ppotOpen && (
        <PpotRequestModal
          subjects={ppotSubjects}
          initial={ppotOpen.initial}
          onClose={() => setPpotOpen(null)}
          onSent={(fax) => {
            setFaxes((prev) => [fax, ...prev.filter((x) => x.id !== fax.id)]);
            void loadPpot();
            setInboxKey((k) => k + 1);
          }}
        />
      )}

      {preview && (
        <PdfPreviewModal
          title={`Fax to ${preview.recipientName}${preview.recipientOrg ? `, ${preview.recipientOrg}` : ''}`}
          url={`/api/fax/${preview.id}/pdf`}
          onClose={() => setPreview(null)}
        />
      )}

      {composing && (
        <SendModal
          draft={composing.draft}
          onClose={() => setComposing(null)}
          onSent={(fax) => {
            setFaxes((prev) => [fax, ...prev.filter((x) => x.id !== fax.id)]);
          }}
          onDraftSaved={(d) => setDrafts((prev) => [d, ...prev.filter((x) => x.id !== d.id)])}
          onDraftGone={(id) => setDrafts((prev) => prev.filter((x) => x.id !== id))}
          onViewSaved={(title, url) => setDraftPreview({ title, url })}
          onDone={() => setComposing(null)}
        />
      )}

      {draftPreview && (
        <PdfPreviewModal title={draftPreview.title} url={draftPreview.url} onClose={() => setDraftPreview(null)} />
      )}
    </div>
  );
}

function StatusPill({ state }: { state: 'sending' | 'sent' | 'failed' }) {
  const map = {
    sending: { bg: '#fef7e0', fg: '#8a5a00', icon: <Clock size={13} />, label: 'Sending' },
    sent: { bg: '#e6f4ea', fg: '#1e7e34', icon: <CheckCircle2 size={13} />, label: 'Delivered' },
    failed: { bg: '#fdecea', fg: '#b3261e', icon: <AlertTriangle size={13} />, label: 'Failed' },
  }[state];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: map.bg, color: map.fg, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700 }}>
      {map.icon} {map.label}
    </span>
  );
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || '').replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('Could not read that file.'));
    r.readAsDataURL(file);
  });
}

/** A PDF in the Send a Fax list: one already saved on the draft, or one just picked. */
type FaxItem = { kind: 'saved'; id: string; fileName: string; size: number } | { kind: 'new'; file: File };
const itemName = (it: FaxItem) => (it.kind === 'saved' ? it.fileName : it.file.name);
const itemSize = (it: FaxItem) => (it.kind === 'saved' ? it.size : it.file.size);

function SendModal({
  draft,
  onClose,
  onSent,
  onDraftSaved,
  onDraftGone,
  onViewSaved,
  onDone,
}: {
  draft: FaxDraft | null;
  onClose: () => void;
  onSent: (fax: OutboundFax) => void;
  onDraftSaved: (draft: FaxDraft) => void;
  onDraftGone: (id: string) => void;
  onViewSaved: (title: string, url: string) => void;
  onDone: () => void;
}) {
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const [recipientName, setRecipientName] = useState(draft?.recipientName ?? '');
  const [recipientOrg, setRecipientOrg] = useState(draft?.recipientOrg ?? '');
  const [toNumber, setToNumber] = useState(draft?.toNumber ? formatUSPhone(draft.toNumber) : '');
  const [confirmNumber, setConfirmNumber] = useState('');
  const [regarding, setRegarding] = useState(draft?.regarding ?? '');
  const [note, setNote] = useState(draft?.note ?? '');
  const [includeCover, setIncludeCover] = useState(draft?.includeCover ?? true);
  const [items, setItems] = useState<FaxItem[]>(() => (draft?.attachments ?? []).map((a) => ({ kind: 'saved' as const, ...a })));
  const [busy, setBusy] = useState<null | 'save' | 'send' | 'preview'>(null);
  // A PDF shown over this window: one picked file, or the whole fax as it would go out.
  const [viewing, setViewing] = useState<{ title: string; blob: Blob } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FaxSendField, string>>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const clearFieldError = (k: FaxSendField) => {
    if (fieldErrors[k]) setFieldErrors((prev) => ({ ...prev, [k]: undefined }));
  };
  const edited = () => setSavedNote(null);

  const pickFiles = (added: File[]) => {
    clearFieldError('file');
    edited();
    const next: FaxItem[] = [...items, ...added.map((file) => ({ kind: 'new' as const, file }))];
    let error = '';
    if (next.length > 10) error = 'Attach at most 10 PDFs per fax.';
    else if (added.some((f) => !f.size || (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)))) error = 'Choose PDF files. Print other documents to PDF first.';
    else if (next.reduce((sum, it) => sum + itemSize(it), 0) > FAX_MAX_PDF_BYTES) error = 'Keep all attachments together under 10 MB.';
    if (error) { setFieldErrors((prev) => ({ ...prev, file: error })); return; }
    setItems(next);
  };
  const moveItem = (index: number, direction: number) => {
    edited();
    setItems((current) => {
      const next = [...current];
      [next[index], next[index + direction]] = [next[index + direction], next[index]];
      return next;
    });
  };

  const to = normalizeUSFaxNumber(toNumber);
  const draftInput = () => ({ recipientName, recipientOrg, toNumber, regarding, note, includeCover });

  /** Save the form as a draft (create or replace). Returns the saved draft, or null after showing why not. */
  const saveDraft = async (): Promise<FaxDraft | null> => {
    const attachments = await Promise.all(
      items.map(async (it) => (it.kind === 'saved' ? { keep: it.id } : { fileName: it.file.name, pdfBase64: await readAsBase64(it.file) })),
    );
    const res = await authedFetch(draftId ? `/api/fax/drafts/${draftId}` : '/api/fax/drafts', {
      method: draftId ? 'PUT' : 'POST',
      body: JSON.stringify({ ...draftInput(), attachments }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 404 && draftId) {
        onDraftGone(draftId);
        setDraftId(null);
        setItems((current) => current.filter((it) => it.kind === 'new'));
        setErr('Someone else sent or deleted this draft. Its saved PDFs are gone; add them again to save a new draft.');
      } else if (data.fields && Object.keys(data.fields).length > 0) {
        applyFieldErrors(data.fields, SEND_FIELD_ORDER, setFieldErrors, sendFieldId);
      } else {
        setErr(data.error || `Request failed (${res.status}).`);
      }
      return null;
    }
    const saved = data.draft as FaxDraft;
    setDraftId(saved.id);
    setItems(saved.attachments.map((a) => ({ kind: 'saved' as const, ...a })));
    onDraftSaved(saved);
    return saved;
  };

  const onSaveDraft = async () => {
    if (busy) return;
    setErr(null);
    setSavedNote(null);
    if (!applyFieldErrors(validateFaxDraftInput(draftInput(), items.length), SEND_FIELD_ORDER, setFieldErrors, sendFieldId)) return;
    setBusy('save');
    try {
      const saved = await saveDraft();
      if (saved) setSavedNote(`Draft saved ${fmtDateTime(saved.updatedAt) || 'just now'}. Find it under Drafts on the Fax Center page.`);
    } catch (e2) {
      setErr(e2 instanceof Error && e2.message ? e2.message : 'Could not save the draft. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  /** Show the fax as it would go out right now: cover sheet, then every PDF in order. */
  const onPreview = async () => {
    if (busy) return;
    setErr(null);
    if (items.length === 0) {
      applyFieldErrors({ file: 'Add at least one PDF to preview the fax.' }, SEND_FIELD_ORDER, setFieldErrors, sendFieldId);
      return;
    }
    setBusy('preview');
    try {
      const attachments = await Promise.all(
        items.map(async (it) => (it.kind === 'saved' ? { keep: it.id } : { fileName: it.file.name, pdfBase64: await readAsBase64(it.file) })),
      );
      const res = await authedFetch('/api/fax/preview', { method: 'POST', body: JSON.stringify({ ...draftInput(), draftId, attachments }) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.fields && Object.keys(data.fields).length > 0) applyFieldErrors(data.fields, SEND_FIELD_ORDER, setFieldErrors, sendFieldId);
        else setErr(data.error || `Request failed (${res.status}).`);
        return;
      }
      setViewing({ title: `Preview: Fax to ${recipientName.trim() || 'Recipient'}${recipientOrg.trim() ? `, ${recipientOrg.trim()}` : ''}`, blob: await res.blob() });
    } catch (e2) {
      setErr(e2 instanceof Error && e2.message ? e2.message : 'Could not build the preview. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr(null);
    const input = { ...draftInput(), confirmNumber };
    if (!applyFieldErrors(validateFaxSendInput(input, items.length > 0), SEND_FIELD_ORDER, setFieldErrors, sendFieldId)) return;
    if (!await confirmAsync(`Send ${items.length} PDF attachment(s) to ${recipientName.trim()} at ${formatUSFaxNumber(to)} in this order?\n${items.map((it, i) => `${i + 1}. ${itemName(it)}`).join('\n')}`)) return;
    setBusy('send');
    try {
      let res: Response;
      if (draftId) {
        // A draft sends what is saved, so save the latest edits first.
        const saved = await saveDraft();
        if (!saved) return;
        res = await authedFetch(`/api/fax/drafts/${saved.id}/send`, { method: 'POST', body: JSON.stringify({ confirmNumber }) });
      } else {
        const attachments = await Promise.all(items.map(async (it) => ({ fileName: itemName(it), pdfBase64: it.kind === 'new' ? await readAsBase64(it.file) : '' })));
        res = await authedFetch('/api/fax', { method: 'POST', body: JSON.stringify({ ...input, attachments }) });
      }
      const data = await res.json().catch(() => ({}));
      // A failed attempt is still recorded (with a Resend button), so show it.
      if (data.fax) {
        onSent(data.fax);
        if (draftId) onDraftGone(draftId);
      }
      if (!res.ok) {
        if (res.status === 404 && draftId) {
          onDraftGone(draftId);
          setErr('Someone else sent or deleted this draft. Check Sent Faxes before sending it again.');
        } else if (data.fields && Object.keys(data.fields).length > 0) {
          applyFieldErrors(data.fields, SEND_FIELD_ORDER, setFieldErrors, sendFieldId);
        } else {
          setErr(data.error || `Request failed (${res.status}).`);
        }
        if (data.fax) onDone();
        return;
      }
      onDone();
    } catch (e2) {
      setErr(e2 instanceof Error && e2.message ? e2.message : 'Could not send the fax. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const totalMb = (items.reduce((sum, it) => sum + itemSize(it), 0) / 1024 / 1024).toFixed(1);

  return (
    <div style={backdropStyle} {...backdropDismiss(busy ? undefined : onClose)}>
      <div style={modalStyle} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="fax-send-title">
        <div style={modalHeaderStyle}>
          <strong id="fax-send-title" style={{ fontSize: 16, color: '#1a3a5c' }}>{draftId ? 'Send a Fax (Draft)' : 'Send a Fax'}</strong>
          <button onClick={onClose} style={closeBtnStyle} aria-label="Close" disabled={!!busy}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} onChange={edited} noValidate style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: 20, display: 'grid', gap: 14, overflowY: 'auto' }}>
            <div style={twoColStyle}>
              <label style={fieldStyle} id={sendFieldId('recipientName')}>
                <span style={fieldLabelStyle}>To</span>
                <input value={recipientName} maxLength={FAX_TEXT_MAX.recipientName} onChange={(e) => { setRecipientName(e.target.value); clearFieldError('recipientName'); }} style={{ ...inp, ...(fieldErrors.recipientName ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.recipientName} placeholder="e.g. Dr. Anita Patel" autoFocus />
                <FieldError message={fieldErrors.recipientName} />
              </label>
              <label style={fieldStyle}>
                <span style={fieldLabelStyle}>Office <span style={{ fontWeight: 400 }}>(optional)</span></span>
                <input value={recipientOrg} maxLength={FAX_TEXT_MAX.recipientOrg} onChange={(e) => setRecipientOrg(e.target.value)} style={inp} placeholder="e.g. Peachtree Pediatrics" />
              </label>
            </div>
            <div style={twoColStyle}>
              <label style={fieldStyle} id={sendFieldId('toNumber')}>
                <span style={fieldLabelStyle}>Fax number</span>
                <input type="tel" inputMode="tel" autoComplete="off" value={toNumber} onChange={(e) => { setToNumber(formatUSPhone(e.target.value)); clearFieldError('toNumber'); clearFieldError('confirmNumber'); }} style={{ ...inp, ...(fieldErrors.toNumber ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.toNumber} placeholder="(404) 555-0100" />
                <FieldError message={fieldErrors.toNumber} />
              </label>
              <label style={fieldStyle} id={sendFieldId('confirmNumber')}>
                <span style={fieldLabelStyle}>Type it again</span>
                <input type="tel" inputMode="tel" autoComplete="off" value={confirmNumber} onChange={(e) => { setConfirmNumber(formatUSPhone(e.target.value)); clearFieldError('confirmNumber'); }} onPaste={(e) => e.preventDefault()} style={{ ...inp, ...(fieldErrors.confirmNumber ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.confirmNumber} placeholder="Retype, don't paste" />
                <FieldError message={fieldErrors.confirmNumber} />
              </label>
            </div>
            <p style={hintStyle}>
              A fax to the wrong number can expose a client&apos;s records, so the number has to be typed twice. A draft
              saves the number once; you type it again when you send.
            </p>
            <label style={fieldStyle} id={sendFieldId('regarding')}>
              <span style={fieldLabelStyle}>Regarding <span style={{ fontWeight: 400 }}>(printed on the cover sheet)</span></span>
              <input value={regarding} maxLength={FAX_TEXT_MAX.regarding} onChange={(e) => { setRegarding(e.target.value); clearFieldError('regarding'); }} style={{ ...inp, ...(fieldErrors.regarding ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.regarding} placeholder="e.g. Jane Doe, DOB 01/02/2015, Medicaid 123456789012" />
              <FieldError message={fieldErrors.regarding} />
            </label>
            <label style={fieldStyle} id={sendFieldId('note')}>
              <span style={fieldLabelStyle}>Message <span style={{ fontWeight: 400 }}>(optional)</span></span>
              <textarea value={note} maxLength={FAX_TEXT_MAX.note} onChange={(e) => { setNote(e.target.value); clearFieldError('note'); }} style={{ ...inp, minHeight: 80, resize: 'vertical', ...(fieldErrors.note ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.note} placeholder="e.g. Please complete and sign the attached Appendix T and fax it back with any supporting office notes." />
              <FieldError message={fieldErrors.note} />
            </label>
            <div style={fieldStyle} id={sendFieldId('file')}>
              <span style={fieldLabelStyle}>Documents (up to 10 PDFs, 10 MB combined)</span>
              <input aria-label="Add PDF attachments" ref={fileRef} type="file" multiple accept="application/pdf,.pdf" disabled={!!busy} style={{ display: 'none' }} onChange={(e) => { pickFiles(Array.from(e.target.files || [])); e.target.value = ''; }} />
              <button type="button" disabled={!!busy} onClick={() => fileRef.current?.click()} style={{ ...dropStyle, ...(fieldErrors.file ? FIELD_ERROR_STYLE : null) }}>
                <FileUp size={16} /> {items.length ? 'Add more PDFs' : 'Choose PDFs'}
              </button>
              {items.length > 0 && <>
                <div style={{ fontSize: 12, color: '#5c6b7a' }}>Sends in the order below after the optional cover sheet. Up to 50 pages including the cover. {totalMb} MB total.</div>
                <ol style={{ margin: '8px 0', paddingLeft: 22 }}>{items.map((it, i) => <li key={it.kind === 'saved' ? it.id : `${i}-${it.file.name}`} style={{ marginBottom: 8 }}>
                  <div style={{ overflowWrap: 'anywhere' }}>
                    {itemName(it)}
                    {it.kind === 'saved' && <span style={{ fontSize: 12, color: '#7f8c8d' }}> (saved on the draft)</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                    {it.kind === 'saved' && draftId && (
                      <button type="button" className={`${btn} ${btnSm}`} disabled={!!busy} aria-label={`View ${it.fileName}`} onClick={() => onViewSaved(it.fileName, `/api/fax/drafts/${draftId}/file/${it.id}`)}>View</button>
                    )}
                    {it.kind === 'new' && (
                      <button type="button" className={`${btn} ${btnSm}`} disabled={!!busy} aria-label={`View ${it.file.name}`} onClick={() => setViewing({ title: it.file.name, blob: it.file })}>View</button>
                    )}
                    <button type="button" className={`${btn} ${btnSm}`} disabled={!!busy || i === 0} aria-label={`Move ${itemName(it)} up`} onClick={() => moveItem(i, -1)}>Up</button>
                    <button type="button" className={`${btn} ${btnSm}`} disabled={!!busy || i === items.length - 1} aria-label={`Move ${itemName(it)} down`} onClick={() => moveItem(i, 1)}>Down</button>
                    <button type="button" className={`${btn} ${btnSm}`} disabled={!!busy} aria-label={`Remove ${itemName(it)}`} onClick={() => { edited(); setItems((current) => current.filter((_, n) => n !== i)); clearFieldError('file'); }}>Remove</button>
                  </div>
                </li>)}</ol>
              </>}
              <FieldError message={fieldErrors.file} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: '#374151', cursor: 'pointer' }}>
              <input type="checkbox" checked={includeCover} onChange={(e) => setIncludeCover(e.target.checked)} />
              Add a cover sheet with the confidentiality notice (recommended)
            </label>
            {err && <div role="alert" style={{ color: '#b3261e', fontSize: 13, fontWeight: 600 }}>{err}</div>}
            {savedNote && <div role="status" style={{ color: '#1e7e34', fontSize: 13, fontWeight: 600 }}>{savedNote}</div>}
          </div>
          <div style={modalFooterStyle}>
            <button type="button" onClick={onClose} className={btn} disabled={!!busy}>{draftId ? 'Close' : 'Cancel'}</button>
            <button type="button" onClick={onPreview} className={btn} disabled={!!busy} title="See the whole fax as it will go out, cover sheet included">
              <Eye size={14} /> {busy === 'preview' ? 'Building…' : 'Preview Fax'}
            </button>
            <button type="button" onClick={onSaveDraft} className={btn} disabled={!!busy} title="Keep this fax under Drafts and send it later">
              <Save size={14} /> {busy === 'save' ? 'Saving…' : 'Save Draft'}
            </button>
            <button type="submit" className={btnPrimary} disabled={!!busy}>
              <Send size={14} /> {busy === 'send' ? 'Sending…' : 'Send Fax'}
            </button>
          </div>
        </form>
      </div>
      {viewing && <PdfPreviewModal title={viewing.title} blob={viewing.blob} onClose={() => setViewing(null)} />}
    </div>
  );
}

// Visual language shared with the other admin list pages (see admin/edwp-consents).
const containerStyle: React.CSSProperties = { minHeight: '70vh', background: '#f5f7fa', paddingBlock: 32 };
const headerStyle: React.CSSProperties = { marginBottom: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' };
const kickerStyle: React.CSSProperties = { fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#27ae60', margin: 0 };
const titleStyle: React.CSSProperties = { fontSize: 32, color: '#2c3e50', margin: '4px 0 0' };
const subtitleStyle: React.CSSProperties = { color: '#7f8c8d', fontSize: 15, marginTop: 6, maxWidth: 620 };
const warnBannerStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, background: '#fef7e0', border: '1px solid #f3d27a', color: '#6b4a00', borderRadius: 8, padding: '10px 14px', fontSize: 13.5, marginBottom: 14 };
const searchWrapStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, background: 'white', border: '1px solid #d1d5db', borderRadius: 8, padding: '7px 12px', maxWidth: 360 };
const searchInputStyle: React.CSSProperties = { border: 'none', outline: 'none', fontSize: 14, flex: 1, fontFamily: 'inherit', color: '#111827' };
const searchClearStyle: React.CSSProperties = { background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'inline-flex' };
const emptyStyle: React.CSSProperties = { textAlign: 'center', padding: '60px 24px', background: 'white', border: '1px solid #e5e7eb', borderRadius: 10, color: '#5c6b7a', fontSize: 14 };
const tableWrapStyle: React.CSSProperties = { background: 'white', border: '1px solid #e5e7eb', borderRadius: 10, overflow: 'auto' };
const tableStyle: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 14 };
const thStyle: React.CSSProperties = { textAlign: 'left', padding: '12px 16px', fontSize: 12, fontWeight: 700, color: '#5c6b7a', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid #e5e7eb', background: '#f9fafb', whiteSpace: 'nowrap' };
const tdStyle: React.CSSProperties = { padding: '12px 16px', borderBottom: '1px solid #f1f5f9', color: '#374151', verticalAlign: 'top' };
const sectionTitleStyle: React.CSSProperties = { fontSize: 15, fontWeight: 700, color: '#2c3e50', margin: '0 0 4px' };
const ppotTagStyle: React.CSSProperties = { display: 'inline-block', fontSize: 11.5, fontWeight: 700, color: '#1a3a5c', background: '#eef4fb', border: '1px solid #cfe0f1', borderRadius: 999, padding: '1px 8px', marginBottom: 4 };
const metaStyle: React.CSSProperties = { fontSize: 12.5, color: '#7f8c8d', marginTop: 3 };
const backdropStyle: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 };
const modalStyle: React.CSSProperties = { background: 'white', borderRadius: 12, width: '100%', maxWidth: 620, maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' };
const modalHeaderStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid #e5e7eb' };
const modalFooterStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', padding: '14px 20px', borderTop: '1px solid #e5e7eb' };
const closeBtnStyle: React.CSSProperties = { background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'inline-flex' };
const twoColStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 };
const fieldStyle: React.CSSProperties = { display: 'grid', gap: 5 };
const fieldLabelStyle: React.CSSProperties = { fontSize: 12, color: '#5c6b7a', fontWeight: 600 };
const hintStyle: React.CSSProperties = { margin: '-6px 0 0', fontSize: 12.5, color: '#7f8c8d' };
const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #d1d5db', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'inherit', color: '#111827' };
const dropStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', boxSizing: 'border-box', border: '1px dashed #9ca3af', borderRadius: 8, padding: '12px 14px', fontSize: 14, fontFamily: 'inherit', color: '#374151', background: '#f9fafb', cursor: 'pointer', textAlign: 'left' };
