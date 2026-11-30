'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useViewAsGuard } from '@/components/ImpersonationProvider';
import { btn, btnPrimary, btnSm } from '@/components/buttons';
import { AlertTriangle, ArrowLeftRight, Check, Clock, Plus, ChevronDown, ChevronUp } from 'lucide-react';
import { acknowledgeHandoff, subscribeClientHandoffs, postHandoff, type Handoff } from '@/lib/handoffs';
import { getUserProfile } from '@/lib/auth';
import { computeHandoffRecipients, HANDOFF_TEXT_MAX, isAcknowledgedBy, isPendingFor, summarizeAcks } from '@/lib/handoffShared';
import { fmtWhen } from '@/components/HandoffInbox';
import { formatDateUS } from '@/lib/dateFormat';
import { escortToField, FieldError, FIELD_ERROR_STYLE } from '@/lib/formEscort';

/**
 * The client's handoff board (dashboard Overview). Unlike quick notes, the
 * message text is shown right on the board: a handoff exists to be read at
 * a glance by the next nurse. Each post shows who has acknowledged it and
 * who still owes an acknowledgment; a recipient can acknowledge from here
 * as well as from her inbox. Posting goes through /api/handoffs so the
 * recipient list is computed server-side from the care team.
 */

const PREVIEW_COUNT = 5;

export default function HandoffBoardSection({
  patientId,
  actor,
  canPost,
  readerId,
  recipientPickerTeam,
  onToast,
}: {
  patientId: string;
  actor: { uid: string; name: string };
  canPost: boolean;
  readerId?: string;
  recipientPickerTeam?: string[];
  onToast: (msg: string) => void;
}) {
  const { blockWrite } = useViewAsGuard();
  const [items, setItems] = useState<Handoff[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [history, setHistory] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => subscribeClientHandoffs(patientId, data => {
    setItems(data);
    setLoaded(true);
    setLoadError(false);
  }, err => {
    console.error('Handoff board load failed:', err);
    setLoaded(true);
    setLoadError(true);
  }), [patientId, reloadKey]);

  const ack = async (h: Handoff) => {
    if (!h.id || !actor.uid || busyId || blockWrite()) return;
    setBusyId(h.id);
    try {
      await acknowledgeHandoff(h.id, actor.uid);
      onToast('Handoff acknowledged.');
    } catch (err) {
      console.error('Handoff acknowledge failed:', err);
      onToast("The acknowledgment couldn't be saved. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  const pending = items.filter(h => readerId === undefined ? h.pendingIds.length > 0 : isPendingFor(h, readerId));
  const list = history ? items : pending;
  const visible = showAll ? list : list.slice(0, PREVIEW_COUNT);

  return (
    <section style={cardStyle}>
      <div style={headerRowStyle}>
        <div style={titleStyle}>
          <ArrowLeftRight size={16} /> {history ? 'Handoff board' : readerId === undefined ? 'Unread team handoffs' : 'Your unread handoffs'}
          {loaded && !loadError && ` (${list.length})`}
        </div>
        {loaded && !loadError && items.length > 0 && <button type="button" className={`${btn} ${btnSm}`}
          aria-pressed={history} onClick={() => { setHistory(!history); setShowAll(false); }}>
          {history ? 'Show unread' : 'View all handoffs'}
        </button>}
        {canPost && (
          <button type="button" className={btnPrimary} onClick={() => setModalOpen(true)} disabled={!actor.uid}>
            <Plus size={14} /> Post Handoff
          </button>
        )}
      </div>

      {!loaded ? (
        <div style={emptyStyle}>Loading…</div>
      ) : loadError ? (
        <div style={errorRowStyle}>
          <AlertTriangle size={14} style={{ flexShrink: 0 }} /> Handoffs couldn&apos;t be loaded.
          <button type="button" className={`${btn} ${btnSm}`} style={{ marginLeft: 'auto' }} onClick={() => setReloadKey(k => k + 1)}>Retry</button>
        </div>
      ) : items.length === 0 ? (
        <div style={emptyStyle}>
          No handoffs yet. Post one before you leave so the next nurse knows what to watch for. The
          next-shift plan on every progress note is posted here automatically.
        </div>
      ) : list.length === 0 ? (
        <div style={emptyStyle}>{readerId === undefined ? 'All team handoffs have been acknowledged.' : 'You have no unread handoffs.'}</div>
      ) : (
        <>
          <ul style={listStyle}>
            {visible.map((h) => {
              const s = summarizeAcks(h);
              const mine = isPendingFor(h, actor.uid);
              return (
                <li key={h.id} style={{ ...rowStyle, ...(h.urgent ? urgentRowStyle : null), ...(mine ? mineRowStyle : null) }}>
                  <div style={rowHeadStyle}>
                    {h.urgent && <span style={urgentChipStyle}><AlertTriangle size={11} /> Urgent</span>}
                    <span style={authorStyle}>{h.authorName}{h.authorCredential ? `, ${h.authorCredential}` : ''}</span>
                    <span style={metaStyle}>
                      {fmtWhen(h.createdAt)}
                      {h.shiftDate ? ` · shift ${formatDateUS(h.shiftDate)}` : ''}
                      {h.source === 'note' ? ' · from progress note' : ''}
                    </span>
                  </div>
                  <div style={textStyle}>{h.text}</div>
                  <div style={ackRowStyle}>
                    {s.total === 0 ? (
                      <span style={mutedStyle}>No other nurse was on the care team when this was posted.</span>
                    ) : (
                      h.recipientIds.map((rid) => {
                        const acked = isAcknowledgedBy(h, rid);
                        return (
                          <span key={rid} style={acked ? personAckedStyle : personPendingStyle} title={acked ? `Acknowledged ${fmtWhen(h.acks[rid])}` : 'Not yet acknowledged'}>
                            {acked ? <Check size={10} /> : <Clock size={10} />} {h.recipientNames[rid] || 'Nurse'}
                          </span>
                        );
                      })
                    )}
                    {mine && (
                      <button type="button" className={`${btnPrimary} ${btnSm}`} style={{ marginLeft: 'auto' }} disabled={busyId === h.id} onClick={() => void ack(h)}>
                        <Check size={13} /> {busyId === h.id ? 'Saving…' : 'Acknowledge'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {list.length > PREVIEW_COUNT && (
            <button type="button" style={toggleStyle} onClick={() => setShowAll((s) => !s)}>
              {showAll ? <><ChevronUp size={14} /> Show Fewer</> : <><ChevronDown size={14} /> Show All ({list.length})</>}
            </button>
          )}
        </>
      )}

      {modalOpen && (
        <PostHandoffModal
          team={recipientPickerTeam}
          authorId={actor.uid}
          patientId={patientId}
          onClose={() => setModalOpen(false)}
          onSaved={(recipients, sms, urgent) => {
            setModalOpen(false);
            onToast(
              recipients === 0
                ? 'Handoff posted. No other nurse is on this care team yet, so no one was notified.'
                : urgent
                  ? `Urgent handoff posted. ${recipients} nurse${recipients === 1 ? '' : 's'} notified${sms > 0 ? `, ${sms} by text` : ''}.`
                  : `Handoff posted. ${recipients} nurse${recipients === 1 ? '' : 's'} notified.`,
            );
          }}
        />
      )}
    </section>
  );
}

function PostHandoffModal({
  team, authorId, patientId,
  onClose,
  onSaved,
}: {
  team?: string[];
  authorId: string;
  patientId: string;
  onClose: () => void;
  onSaved: (recipients: number, sms: number, urgent: boolean) => void;
}) {
  const { blockWrite } = useViewAsGuard();
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [textError, setTextError] = useState('');
  const [choices, setChoices] = useState<{ id: string; name: string }[]>([]);
  const [pickerUnavailable, setPickerUnavailable] = useState(false);
  // A null selection follows the whole team at the time of posting.
  const [selected, setSelected] = useState<string[] | null>(null);
  useEffect(() => {
    if (!team) return;
    let active = true;
    Promise.all(computeHandoffRecipients(team, authorId).map(async id => {
      const profile = await getUserProfile(id);
      if (!profile || profile.role !== 'nurse' || profile.active === false) return [];
      return [{ id, name: profile.displayName || profile.email || 'Nurse' }];
    })).then(rows => {
      if (active) { setChoices(rows.flat()); setPickerUnavailable(false); }
    }).catch(() => { if (active) setPickerUnavailable(true); });
    return () => { active = false; };
  }, [team, authorId]);

  function toggleNurse(id: string) {
    const all = choices.map(n => n.id);
    const current = selected ?? all;
    const next = current.includes(id) ? current.filter(n => n !== id) : [...current, id];
    setSelected(next.length === all.length ? null : next);
  }

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const save = async () => {
    if (busy || blockWrite()) return;
    if (!text.trim()) {
      setTextError('Write the handoff before posting.');
      escortToField('handoff-post-text');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await postHandoff({ patientId, text, urgent, source: 'board', recipientIds: selected ?? undefined });
      onSaved(r.recipients, r.sms, urgent);
    } catch (err) {
      console.error('Handoff post failed:', err);
      setError(err instanceof Error && err.message ? err.message : "The handoff couldn't be posted. Check your connection and try again.");
      setBusy(false);
    }
  };

  return (
    <div
      style={backdropStyle}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div style={sheetStyle}>
        <div style={sheetTitleStyle}>Post a Handoff</div>
        <div style={sheetHintStyle}>
          Each recipient acknowledges the handoff after reading. The message stays on the client’s handoff board.
        </div>

        {error && <div style={errBoxStyle}>{error}</div>}

        <div style={fieldStyle} id="handoff-post-text">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (textError) setTextError('');
            }}
            placeholder="What does the next nurse need to know?"
            rows={5}
            maxLength={HANDOFF_TEXT_MAX}
            style={{ ...textareaStyle, ...(textError ? FIELD_ERROR_STYLE : null) }}
            disabled={busy}
            aria-invalid={!!textError}
          />
          <FieldError message={textError} />
        </div>

        <fieldset disabled={busy} style={{ margin: '12px 0', border: '1px solid #d5e0ea', borderRadius: 8 }}>
          <legend>Recipients · {selected === null ? 'Whole care team' : `${selected.length} of ${choices.length} nurses`}</legend>
          {choices.map(n => <label key={n.id} style={{ display: 'inline-flex', gap: 6, padding: '4px 12px 4px 0' }}>
            <input type="checkbox" checked={selected === null || selected.includes(n.id)} onChange={() => toggleNurse(n.id)} />
            {n.name}
          </label>)}
          {pickerUnavailable && <small>Individual selection is unavailable. Reopen the composer to retry.</small>}
          {selected?.length === 0 && <small role="status">Select at least one nurse.</small>}
        </fieldset>

        <label style={urgentRowLabelStyle}>
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} disabled={busy} />
          <span>
            <strong>Urgent.</strong> Also sends each nurse a text message (no client details in the text) asking
            them to sign in.
          </span>
        </label>

        <div style={actionsStyle}>
          <button type="button" className={btn} onClick={onClose} disabled={busy}>Cancel</button>
          <button
            type="button"
            className={btnPrimary}
            onClick={() => void save()}
            disabled={busy || selected?.length === 0}
          >
            {busy ? 'Posting…' : 'Post Handoff'}
          </button>
        </div>
      </div>
    </div>
  );
}

const NAVY = '#1a3a5c';
const cardStyle: CSSProperties = { paddingTop: 12, borderTop: '1px solid #dce6ee' };
const headerRowStyle: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 };
const titleStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 15, color: NAVY };
const emptyStyle: CSSProperties = { padding: '16px 14px', color: '#7f8c8d', fontSize: 13, background: '#f8fafc', borderRadius: 8, lineHeight: 1.5 };
const listStyle: CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 };
const rowStyle: CSSProperties = { background: 'white', borderWidth: 1, borderStyle: 'solid', borderColor: '#e5e7eb', borderLeftWidth: 4, borderLeftColor: '#cbd5e1', borderRadius: 10, padding: '10px 12px' };
const urgentRowStyle: CSSProperties = { borderLeftColor: '#b3261e', background: '#fffafa' };
const mineRowStyle: CSSProperties = { borderLeftColor: NAVY, background: '#f6f9fc' };
const rowHeadStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 };
const authorStyle: CSSProperties = { fontWeight: 700, fontSize: 13, color: '#2c3e50' };
const metaStyle: CSSProperties = { fontSize: 12, color: '#5c6b7a' };
const textStyle: CSSProperties = { fontSize: 13.5, color: '#1f2937', lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
const ackRowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8 };
const urgentChipStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 3, padding: '1px 8px', borderRadius: 999, background: '#fdeaea', color: '#b3261e', fontSize: 10.5, fontWeight: 700 };
const personAckedStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999, background: '#e6f6ec', color: '#1e7a44', fontSize: 11.5, fontWeight: 600 };
const personPendingStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999, background: '#fff4e0', color: '#9a5b00', fontSize: 11.5, fontWeight: 600 };
const mutedStyle: CSSProperties = { fontSize: 12, color: '#7f8c8d' };
const toggleStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 5, background: 'transparent', border: 'none', color: '#5c6b7a', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0, marginTop: 10 };
const errorRowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', background: '#fdeaea', color: '#b3261e', borderRadius: 8, fontSize: 13, fontWeight: 600 };
const backdropStyle: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 3200, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '10vh 16px', overflowY: 'auto' };
const sheetStyle: CSSProperties = { width: '100%', maxWidth: 500, background: 'white', borderRadius: 12, padding: 18, boxShadow: '0 10px 40px rgba(0,0,0,0.25)' };
const sheetTitleStyle: CSSProperties = { fontWeight: 700, fontSize: 17, color: '#1f2937', marginBottom: 6 };
const sheetHintStyle: CSSProperties = { fontSize: 12.5, color: '#7f8c8d', lineHeight: 1.5, marginBottom: 12 };
const fieldStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12, minWidth: 0 };
const textareaStyle: CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid #d0d7de', borderRadius: 6, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical', minHeight: 110, lineHeight: 1.5 };
const urgentRowLabelStyle: CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: '#5c6b7a', lineHeight: 1.45, marginBottom: 14, cursor: 'pointer' };
const errBoxStyle: CSSProperties = { background: '#fdeaea', color: '#b3261e', borderRadius: 6, padding: '8px 11px', fontSize: 13, marginBottom: 10 };
const actionsStyle: CSSProperties = { display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 };
