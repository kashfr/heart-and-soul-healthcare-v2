'use client';

import { backdropDismiss } from '@/lib/backdropDismiss';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  X, Phone, Mail, Printer, MessageSquare, ArrowRightLeft, UserCheck,
  Inbox, PhoneCall, Send, Share2, Copy, Check, Trash2, Plus, Stethoscope, FileSignature, UserPlus, ExternalLink,
  ChevronLeft, ChevronRight, Pencil, Maximize2, Minimize2, MoreHorizontal,
} from 'lucide-react';
import { btn, btnDanger, btnIcon, btnPrimary } from '@/components/buttons';
import RoiSection from '../fax/RoiSection';
import ReferralDocuments from './ReferralDocuments';
import ConvertReferralModal from './ConvertReferralModal';
import PhoneReferralModal from './PhoneReferralModal';
import EditReferralModal from './EditReferralModal';
import { isEditableSource } from '@/lib/referralEditShared';
import Link from 'next/link';
import { useEffectiveUser } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { canCreateClientFromReferral } from '@/lib/referralPermissions';
import { canUseFax } from '@/lib/faxShared';
import { authedFetch } from '@/lib/authedFetch';
import { formatDateUS } from '@/lib/dateFormat';
import { buildShareUrl } from '@/lib/shareLink';
import { GAPP_SERVICES, SERVICE_LABEL, serviceFromCareNeed, type GappServiceKey } from '@/lib/georgia';
import type { ServiceKey } from '@/lib/diagnosisCatalog';
import { matchAgencies, topSuggestions } from '@/lib/agencyMatch';
import MatchSuggestions from './MatchSuggestions';
import FitBadge from './FitBadge';
import PartnerMatchBadge from './PartnerMatchBadge';
import { usePartnerAgencies } from './PartnerAgenciesProvider';
import { applyFieldErrors, escortToField, FieldError, FIELD_ERROR_STYLE } from '@/lib/formEscort';
import {
  fieldRows, formatDateTime, formatRelative, serviceForReferral,
  REFERRAL_STAGES, STAGE_ACCENT, STAGE_LABEL, SOURCE_LABEL,
  type Referral, type ReferralActivity, type ReferralActivityType,
  type ReferralStage, type StaffOption, type ReferralShare, type ShareStatus,
} from './types';
import styles from './ReferralDetail.module.css';
import { attributionRows } from '@/lib/visitAttribution';

interface Props {
  referral: Referral;
  staff: StaffOption[];
  busy: boolean;
  onClose: () => void;
  onStageChange: (stage: ReferralStage) => void;
  onAssign: (assignee: { uid: string; name: string } | null) => void;
  onServiceChange: (service: ServiceKey | null) => void;
  onPrint: (referral: Referral) => void;
  onDelete: () => void;
  canDelete: boolean;
  /** Refetch the board after a share that may have moved this card's stage. */
  onChanged?: () => void;
  onContactLogged?: (id: string, entry: ReferralActivity) => void;
  nav?: { label?: string; index: number; total: number; prevId: string | null; nextId: string | null } | null;
  onNavigate?: (id: string) => void;
}

export default function ReferralDetail(props: Props) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  // Keep the presentation while navigating, but keep each referral's drafts private to it.
  return <ReferralContent key={props.referral.id} {...props} expanded={expanded} onToggle={() => setExpanded(!expanded)} />;
}

function ReferralContent({
  referral, staff, busy, onClose, onStageChange, onAssign, onServiceChange,
  onPrint, onDelete, canDelete, onChanged, onContactLogged, nav, onNavigate, expanded, onToggle,
}: Props & { expanded: boolean; onToggle: () => void }) {
  const { uid: viewerUid, role: viewerRole } = useEffectiveUser();
  const { settings } = useSettings();
  const canFax = canUseFax(settings.fax, viewerUid, viewerRole);
  const [activity, setActivity] = useState<ReferralActivity[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [noteText, setNoteText] = useState('');
  const [noteType, setNoteType] = useState<'note' | 'contact'>('note');
  const [followUpEdit, setFollowUpEdit] = useState<string>();
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [documentsRefresh, setDocumentsRefresh] = useState(0);
  const [showReleases, setShowReleases] = useState(false);
  const [converting, setConverting] = useState(false);
  const [editing, setEditing] = useState(false);
  // Staff can correct a referral until a client record has been built from
  // it: a phone referral fully (it is staff's own notes), a website referral
  // only in the fields the GAPP screening never reads (referralEditShared).
  const canEdit =
    (referral.source === 'phone' || isEditableSource(referral.source)) &&
    !referral.patientId &&
    (viewerRole === 'admin' || viewerRole === 'va');
  const [created, setCreated] = useState<{ patientId: string; mrn: string; documentsMoved: number } | null>(null);
  const canCreateClient = canCreateClientFromReferral(settings.referralConversion, viewerUid, viewerRole);
  const patientId = created?.patientId || referral.patientId || null;

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    setActivityError(null);
    try {
      const res = await authedFetch(`/api/admin/referrals/${referral.id}/activity`);
      if (!res.ok) throw new Error(`Request failed (${res.status}).`);
      const data = await res.json();
      setActivity(data.activity ?? []);
    } catch (err) {
      setActivityError(err instanceof Error ? err.message : 'Could not load activity.');
    } finally {
      setActivityLoading(false);
    }
  }, [referral.id]);

  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const readingPosition = useRef<{ element: Element; offset: number } | null>(null);

  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  function toggleLayout() {
    const scroller = body.current;
    if (scroller && scroller.scrollTop > 0) {
      const top = scroller.getBoundingClientRect().top;
      const element = Array.from(scroller.querySelectorAll('tr, h3, textarea, li, :scope > div'))
        .filter(el => el.getBoundingClientRect().bottom > top && el.getBoundingClientRect().top <= top)
        .pop();
      if (element) readingPosition.current = { element, offset: element.getBoundingClientRect().top - top };
    }
    onToggle();
  }

  useLayoutEffect(() => {
    const position = readingPosition.current;
    const scroller = body.current;
    if (position && scroller) {
      scroller.scrollTop += position.element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - position.offset;
    }
    readingPosition.current = null;
  }, [expanded]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialog = panel.current;
      // A print preview or nested workflow owns the keyboard until it closes.
      if (!dialog || document.querySelector('.referral-print-portal') ||
          Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).at(-1) !== dialog) return;
      if (e.key === 'Escape') {
        if (moreOpen) {
          setMoreOpen(false);
          moreButton.current?.focus();
        } else onClose();
        return;
      }
      if (e.key === 'Tab') {
        const stops = Array.from(dialog.querySelectorAll<HTMLElement>('button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, summary, [tabindex="0"]'))
          .filter(el => el.getClientRects().length > 0);
        const first = stops[0], last = stops.at(-1);
        if (!dialog.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        } else if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
        return;
      }
      if (!nav || !onNavigate || busy || moreOpen || e.defaultPrevented ||
          (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]'))) return;
      if (e.key === 'ArrowLeft' && nav.prevId) onNavigate(nav.prevId);
      if (e.key === 'ArrowRight' && nav.nextId) onNavigate(nav.nextId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, onNavigate, onClose, busy, moreOpen]);

  // Reload on open (id change) and whenever the referral is mutated elsewhere
  // (stage move / assignment bumps updatedAt), so server-logged entries appear.
  useEffect(() => {
    loadActivity();
  }, [loadActivity, referral.updatedAt]);

  const addNote = async () => {
    if (savingNote) return;
    const text = noteText.trim();
    setNoteError(null);
    if (!text) {
      setNoteError(noteType === 'note' ? 'Type the note before adding it.' : 'Describe the call or outreach attempt before logging it.');
      escortToField(NOTE_FIELD_ID);
      return;
    }
    setSavingNote(true);
    try {
      const res = await authedFetch(`/api/admin/referrals/${referral.id}/activity`, {
        method: 'POST',
        body: JSON.stringify({
          type: noteType, text,
          ...(noteType === 'contact' && followUpEdit !== undefined ? { nextFollowUp: followUpEdit || null } : {}),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${res.status}).`);
      }
      const data = await res.json();
      if (data.entry) setActivity((prev) => [data.entry, ...prev]);
      if (data.entry && noteType === 'contact') {
        onContactLogged?.(referral.id, data.entry);
        setFollowUpEdit(undefined);
      }
      setNoteText('');
    } catch (err) {
      setNoteError(err instanceof Error && err.message ? err.message : 'Could not add the note. Please try again.');
      escortToField(NOTE_FIELD_ID);
    } finally {
      setSavingNote(false);
    }
  };

  const rows = fieldRows(referral);
  // What the card falls back to with no staff override, so the placeholder
  // option can name it rather than saying a bare "From the form".
  const fallbackService = serviceFromCareNeed(
    referral.details.find((d) => d.label === 'Primary care need')?.value
  );

  return (
    <div className={styles.backdrop} data-expanded={expanded} {...backdropDismiss(onClose)}>
      <aside
        ref={panel}
        tabIndex={-1}
        className={styles.panel}
        onPointerDown={(event) => {
          if (moreOpen && event.target instanceof Element && !event.target.closest('footer')) setMoreOpen(false);
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Referral from ${referral.clientName || 'unknown'}`}
      >
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.name}>{referral.clientName || 'Referral'}</div>
          <div className={styles.headerActions}>
            <button type="button" onClick={toggleLayout} className={styles.expand}>
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {expanded ? 'Return to drawer' : 'Expand'}
            </button>
            <button type="button" onClick={onClose} className={styles.close} aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <div className={styles.metadata}>
            <span style={sourceBadge}>{SOURCE_LABEL[referral.source] ?? referral.source}</span>
            <FitBadge referral={referral} />
            <PartnerMatchBadge referral={referral} />
            <span>Received {formatDateTime(referral.submittedAt) || '—'}</span>
            {referral.statusUpdatedByName && <span>Updated by {referral.statusUpdatedByName}</span>}
          </div>
        </div>

        {nav && onNavigate && (
          <div style={navStripStyle}>
            <button
              type="button"
              className={`${btn} ${btnIcon}`}
              onClick={() => nav.prevId && onNavigate(nav.prevId)}
              disabled={!nav.prevId || busy}
              aria-label={`Previous referral in ${nav.label ?? STAGE_LABEL[referral.stage]}`}
              title="Previous referral (Left arrow)"
            >
              <ChevronLeft size={18} />
            </button>
            <span style={navTextStyle}>
              <span style={{ ...navDotStyle, background: STAGE_ACCENT[referral.stage] }} aria-hidden />
              {nav.index + 1} of {nav.total} in {nav.label ?? STAGE_LABEL[referral.stage]}
            </span>
            <button
              type="button"
              className={`${btn} ${btnIcon}`}
              onClick={() => nav.nextId && onNavigate(nav.nextId)}
              disabled={!nav.nextId || busy}
              aria-label={`Next referral in ${nav.label ?? STAGE_LABEL[referral.stage]}`}
              title="Next referral (Right arrow)"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}

        <div className={styles.body} ref={body}>
          {/* Contact */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
            {referral.clientPhone && (
              <a href={`tel:${referral.clientPhone}`} style={contactChipStyle}>
                <Phone size={14} /> {referral.clientPhone}
              </a>
            )}
            {referral.clientEmail && (
              <a href={`mailto:${referral.clientEmail}`} style={contactChipStyle}>
                <Mail size={14} /> {referral.clientEmail}
              </a>
            )}
          </div>

          {/* Stage + assignee controls */}
          <div style={controlsRowStyle}>
            <label style={controlBlockStyle}>
              <span style={controlLabelStyle}>Stage</span>
              <div style={{ position: 'relative' }}>
                <span
                  style={{ ...stageDot, background: STAGE_ACCENT[referral.stage] }}
                  aria-hidden
                />
                <select
                  value={referral.stage}
                  disabled={busy}
                  onChange={(e) => onStageChange(e.target.value as ReferralStage)}
                  style={{ ...selectStyle, paddingLeft: 28 }}
                >
                  {REFERRAL_STAGES.map((s) => (
                    <option key={s} value={s}>
                      {STAGE_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <label style={controlBlockStyle}>
              <span style={controlLabelStyle}>Assigned to</span>
              <select
                value={referral.assigneeUid ?? ''}
                disabled={busy}
                onChange={(e) => {
                  const uid = e.target.value;
                  if (!uid) return onAssign(null);
                  const member = staff.find((s) => s.uid === uid);
                  onAssign(member ? { uid: member.uid, name: member.displayName } : null);
                }}
                style={selectStyle}
              >
                <option value="">Unassigned</option>
                {staff.map((s) => (
                  <option key={s.uid} value={s.uid}>
                    {s.displayName}
                  </option>
                ))}
              </select>
            </label>

            {/* Care-need override. The intake inference only sees what the
                family answered, and sees nothing at all on referrals taken
                before the structured form — so this is how staff correct a card
                the board is routing on the wrong service line. "From the form"
                clears the override and falls back to what the family selected. */}
            <label style={controlBlockStyle}>
              <span style={controlLabelStyle}>Care need</span>
              <select
                value={referral.service ?? ''}
                disabled={busy}
                onChange={(e) => {
                  const v = e.target.value;
                  onServiceChange(v ? (v as ServiceKey) : null);
                }}
                style={selectStyle}
              >
                <option value="">
                  {fallbackService
                    ? `From the Form: ${SERVICE_LABEL[fallbackService]}`
                    : 'From the Form: Not Stated'}
                </option>
                {GAPP_SERVICES.map((svc) => (
                  <option key={svc.key} value={svc.key}>
                    {svc.label}
                  </option>
                ))}
              </select>
              <span style={controlHintStyle}>
                {referral.service
                  ? 'Set by staff. Drives fit and partner matching.'
                  : 'Taken from what the family selected. Change it if that is wrong.'}
              </span>
            </label>
          </div>

          {/* Fields */}
          <table style={detailTableStyle}>
            <tbody>
              {rows.map((d, i) => (
                <tr key={i}>
                  <td style={detailLabelStyle}>{d.label}</td>
                  <td style={detailValueStyle}>
                    {d.value ? formatDateUS(d.value) : <span style={{ color: '#9ca3af' }}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {referral.attribution && (
            <>
              <div style={sectionTitleStyle}>How They Found Us</div>
              <table style={detailTableStyle}>
                <tbody>
                  {attributionRows(referral.attribution, formatDateTime).map((row) => (
                    <tr key={row.label}>
                      <td style={detailLabelStyle}>{row.label}</td>
                      <td style={detailValueStyle}>{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {patientId && (
            <div style={clientNoteStyle}>
              <UserPlus size={14} style={{ flexShrink: 0 }} />
              <span style={{ flex: 1 }}>
                {created ? `Client record created${created.mrn ? ` (record #${created.mrn})` : ''}${created.documentsMoved ? `, with ${created.documentsMoved} document${created.documentsMoved === 1 ? '' : 's'} filed to it` : ''}.` : 'This referral has a client record.'}
              </span>
              <Link href={`/admin/clients/${patientId}`} style={clientLinkStyle}>
                Open Client Record <ExternalLink size={12} />
              </Link>
            </div>
          )}

          <ReferralDocuments referralId={referral.id} patientId={patientId} refreshKey={`${referral.updatedAt || ""}:${documentsRefresh}`} />

          {/* Share with a partner agency */}
          <div style={sectionTitleStyle}>Share with Agency</div>
          {referral.providerListSentAt && (
            <div style={providerListNoteStyle}>
              GAPP provider list{' '}
              {referral.providerListSentTo
                ? `emailed to ${referral.providerListSentTo}`
                : 'given to the family (no email on file)'}
              {' · '}
              {formatDateTime(referral.providerListSentAt)}
            </div>
          )}
          <SharePanel
            referralId={referral.id}
            stage={referral.stage}
            county={referral.county}
            service={serviceForReferral(referral)}
            onChanged={onChanged}
          />

          {/* Activity timeline */}
          <div style={sectionTitleStyle}>Activity</div>

          <div style={composerStyle}>
            <div style={composerTabsStyle}>
              <button
                type="button"
                disabled={savingNote}
                onClick={() => setNoteType('note')}
                style={noteType === 'note' ? { ...composerTab, ...composerTabActive } : composerTab}
              >
                <MessageSquare size={13} /> Note
              </button>
              <button
                type="button"
                disabled={savingNote}
                onClick={() => setNoteType('contact')}
                style={noteType === 'contact' ? { ...composerTab, ...composerTabActive } : composerTab}
              >
                <PhoneCall size={13} /> Log Contact
              </button>
            </div>
            {noteType === 'contact' && (
              <label className={styles.followUpDate}>
                Next follow-up (optional)
                <input type="date" value={followUpEdit ?? referral.nextFollowUp ?? ''}
                  disabled={savingNote} onInput={e => setFollowUpEdit(e.currentTarget.value)} />
              </label>
            )}
            <div id={NOTE_FIELD_ID}>
              <textarea
                disabled={savingNote}
                value={noteText}
                onChange={(e) => { setNoteText(e.target.value); setNoteError(null); }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') addNote();
                }}
                placeholder={
                  noteType === 'note'
                    ? 'Add a note about this referral…'
                    : 'Log a call or outreach attempt…'
                }
                rows={2}
                style={{ ...textareaStyle, ...(noteError ? FIELD_ERROR_STYLE : null) }}
                aria-invalid={!!noteError}
              />
              <FieldError message={noteError} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                onClick={addNote}
                disabled={savingNote}
                style={{
                  ...addNoteBtnStyle,
                  opacity: savingNote ? 0.55 : 1,
                  cursor: savingNote ? 'not-allowed' : 'pointer',
                }}
              >
                <Send size={14} /> {savingNote ? 'Adding…' : 'Add'}
              </button>
            </div>
          </div>

          {activityLoading ? (
            <div style={activityEmptyStyle}>Loading activity…</div>
          ) : activityError ? (
            <div style={{ ...activityEmptyStyle, color: '#b3261e' }}>{activityError}</div>
          ) : activity.length === 0 ? (
            <div style={activityEmptyStyle}>No activity yet.</div>
          ) : (
            <ul style={timelineStyle}>
              {activity.map((entry) => (
                <ActivityRow key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
        </div>

        <footer className={styles.footer} onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMoreOpen(false);
        }}>
          {canCreateClient && !patientId && referral.stage !== 'closed' && referral.stage !== 'referred_out' && (
            <button type="button" onClick={() => setConverting(true)} className={btnPrimary} disabled={busy}>
              <UserPlus size={15} /> Create Client Record
            </button>
          )}
          <button type="button" ref={moreButton} className={`${btn} ${styles.more}`} aria-expanded={moreOpen}
            aria-controls="referral-secondary-actions" onClick={() => setMoreOpen(!moreOpen)}>
            <MoreHorizontal size={16} /> More actions
          </button>
          <div className={styles.secondary} id="referral-secondary-actions" data-open={moreOpen}
            onClick={(e) => {
              if (moreOpen && e.target instanceof Element && e.target.closest('button, a')) {
                moreButton.current?.focus();
                setMoreOpen(false);
              }
            }}>
            {canFax && referral.stage !== 'closed' && referral.stage !== 'referred_out' && (
              <button type="button" onClick={() => setShowReleases(true)} className={btn}>
                <FileSignature size={15} /> Release of Information
              </button>
            )}
            <button type="button" onClick={() => onPrint(referral)} className={btn}>
              <Printer size={15} /> Print Call Sheet
            </button>
            {canEdit && (
              <button type="button" onClick={() => setEditing(true)} className={btn} disabled={busy}>
                <Pencil size={15} /> Edit Details
              </button>
            )}
            {canFax && /gapp/i.test(referral.program || '') && referral.stage !== 'closed' && referral.stage !== 'referred_out' && (
              // New GAPP case: ask the child's physician for the Appendix T.
              // Opens the Fax Center with this referral already picked.
              <Link href={`/admin/fax?ppot=referral:${referral.id}`} className={btn}>
                <FileSignature size={15} /> Request PPOT
              </Link>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => {
                  if (
                    confirm(
                      `Delete the referral for ${referral.clientName || 'this client'}? It will be removed from the board. An admin can recover it from the deleted-referrals audit.`
                    )
                  ) {
                    onDelete();
                  }
                }}
                className={btnDanger}
                aria-label="Delete referral"
                title="Delete referral"
              >
                <Trash2 size={16} /><span className={styles.deleteText}>Delete referral</span>
              </button>
            )}
          </div>
        </footer>
      </aside>
      {showReleases && canFax && <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={(e) => e.stopPropagation()}>
        <div role="dialog" aria-modal="true" aria-label="Referral releases of information" style={{ width: '100%', maxWidth: 1000, maxHeight: '90vh', overflowY: 'auto', background: 'white', borderRadius: 12, padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <strong>{referral.clientName}: Release of Information</strong>
            <button type="button" className={btn} onClick={() => { setShowReleases(false); setDocumentsRefresh((n) => n + 1); void loadActivity(); onChanged?.(); }} aria-label="Close releases"><X size={18} /></button>
          </div>
          <RoiSection key={referral.id} referralId={referral.id} refreshKey={0} openRequest={0} faxConfigured={false} onFaxSent={() => { void loadActivity(); }} />
        </div>
      </div>}
      {editing && referral.source === 'phone' && (
        <PhoneReferralModal
          staff={staff}
          editing={{ referralId: referral.id, intake: referral.phoneIntake ?? null }}
          onClose={() => setEditing(false)}
          onCreated={() => {
            setEditing(false);
            onChanged?.();
          }}
        />
      )}
      {editing && isEditableSource(referral.source) && (
        <EditReferralModal
          referral={{ ...referral, source: referral.source }}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged?.();
          }}
        />
      )}
      {converting && (
        <ConvertReferralModal
          referralId={referral.id}
          clientName={referral.clientName || 'this client'}
          onClose={() => setConverting(false)}
          onCreated={(r) => {
            setConverting(false);
            setCreated(r);
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

const clientNoteStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, marginTop: 16, background: '#e6f4ea', border: '1px solid #b7dfc1', color: '#1e7e34', borderRadius: 8, padding: '9px 12px', fontSize: 13 };
const clientLinkStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, color: '#1e7e34', fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' };

const ACTIVITY_ICON: Record<ReferralActivityType, React.ReactNode> = {
  created: <Inbox size={14} />,
  stage_change: <ArrowRightLeft size={14} />,
  assignment: <UserCheck size={14} />,
  service_change: <Stethoscope size={14} />,
  note: <MessageSquare size={14} />,
  contact: <PhoneCall size={14} />,
  share: <Share2 size={14} />,
};

function ActivityRow({ entry }: { entry: ReferralActivity }) {
  const isManual = entry.type === 'note' || entry.type === 'contact';
  return (
    <li style={timelineItemStyle}>
      <div style={timelineIconStyle}>{ACTIVITY_ICON[entry.type]}</div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{
            ...timelineTextStyle,
            ...(isManual ? { background: '#f8fafc', padding: '8px 10px', borderRadius: 8 } : {}),
          }}
        >
          {entry.text}
        </div>
        <div style={timelineMetaStyle}>
          {entry.nextFollowUp !== undefined && (
            <div>{entry.nextFollowUp ? `Next follow-up ${formatDateUS(entry.nextFollowUp)}` : 'Follow-up cleared'}</div>
          )}
          {entry.byName}
          {entry.at ? ` · ${formatRelative(entry.at)}` : ''}
        </div>
      </div>
    </li>
  );
}

const SHARE_STATUS_STYLE: Record<ShareStatus, React.CSSProperties> = {
  active: { background: '#e7f6ec', color: '#1e7a3d' },
  viewed: { background: '#eef5ff', color: '#1a3a5c' },
  expired: { background: '#fff4e0', color: '#9a6400' },
  revoked: { background: '#eef0f2', color: '#5c6b7a' },
};

const EXPIRY_OPTIONS = [
  { days: 7, label: '7 Days' },
  { days: 14, label: '14 Days' },
  { days: 30, label: '30 Days' },
  { days: 90, label: '90 Days' },
];

// Email check used when staging a multi-agency recipient before it's added.
const SHARE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOTE_FIELD_ID = 'referral-note-text';
type ShareField = 'agency' | 'email';
const SHARE_FIELD_ORDER: readonly ShareField[] = ['agency', 'email'];
const shareFieldId = (k: ShareField) => `referral-share-${k}`;

function SharePanel({
  referralId,
  stage,
  county,
  service,
  onChanged,
}: {
  referralId: string;
  stage: ReferralStage;
  county: string;
  service: GappServiceKey | null;
  onChanged?: () => void;
}) {
  // A share is a handoff, so default to moving the card to Referred Out — unless
  // it's already terminal, where the move is moot.
  const isTerminal = stage === 'referred_out' || stage === 'closed';
  const [shares, setShares] = useState<ReferralShare[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  // The agency/email inputs are a "staging" row; Add pushes them into
  // `recipients` as a chip. A filled staging row is also included on submit, so
  // a single-agency share still works without clicking Add.
  const [agency, setAgency] = useState('');
  const [email, setEmail] = useState('');
  const [recipients, setRecipients] = useState<{ name: string; email: string }[]>([]);
  const [expiry, setExpiry] = useState(14);
  const [move, setMove] = useState(true);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ShareField, string>>>({});
  const clearFieldError = (k: ShareField) => {
    if (fieldErrors[k]) setFieldErrors((prev) => ({ ...prev, [k]: undefined }));
  };
  const [created, setCreated] = useState<{ count: number; emailsSent: number; failed: number } | null>(null);
  const [copiedShareId, setCopiedShareId] = useState<string | null>(null);
  // Saved partner agencies (shared directory, fetched once for the screen)
  // power the name autocomplete, email auto-fill, and the smart-match
  // suggestions (county + service fit).
  const { agencies } = usePartnerAgencies();

  // Top smart-match suggestions for this referral, excluding agencies already
  // queued as recipients or already holding a share on this referral.
  const takenEmails = new Set([
    ...recipients.map((r) => r.email),
    ...shares.map((s) => s.partnerEmail),
  ]);
  const suggestions = topSuggestions(
    matchAgencies({ county, service }, agencies.filter((a) => !takenEmails.has(a.email)))
  );

  const onAgencyName = (value: string) => {
    setAgency(value);
    clearFieldError('agency');
    const match = agencies.find((a) => a.name.toLowerCase() === value.trim().toLowerCase());
    if (match) {
      setEmail(match.email);
      clearFieldError('email');
    }
  };

  /** Problems with the staging row (agency + email inputs). */
  const stagingErrors = (n: string, e: string): Partial<Record<ShareField, string>> => {
    const errs: Partial<Record<ShareField, string>> = {};
    if (!n) errs.agency = 'Enter the partner agency name.';
    if (!e) errs.email = 'Enter the partner agency email.';
    else if (!SHARE_EMAIL_RE.test(e)) errs.email = 'Enter a valid email address, like intake@agency.org.';
    else if (recipients.some((r) => r.email === e)) errs.email = 'That agency is already added to this share.';
    return errs;
  };

  const addRecipient = () => {
    const n = agency.trim();
    const e = email.trim().toLowerCase();
    setFormError(null);
    if (!applyFieldErrors(stagingErrors(n, e), SHARE_FIELD_ORDER, setFieldErrors, shareFieldId)) return;
    setRecipients((prev) => [...prev, { name: n, email: e }]);
    setAgency('');
    setEmail('');
  };
  const removeRecipient = (idx: number) =>
    setRecipients((prev) => prev.filter((_, i) => i !== idx));

  const loadShares = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authedFetch(`/api/admin/referrals/${referralId}/shares`);
      if (!res.ok) throw new Error(`Request failed (${res.status}).`);
      const data = await res.json();
      setShares(data.shares ?? []);
    } catch {
      // Non-fatal: show an empty panel rather than blocking the drawer.
      setShares([]);
    } finally {
      setLoading(false);
    }
  }, [referralId]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  const submit = async () => {
    if (creating) return;
    // Include a filled-but-not-yet-added staging row, so a single-agency share
    // works without clicking Add.
    let list = recipients;
    const n = agency.trim();
    const e = email.trim().toLowerCase();
    setFormError(null);
    const alreadyAdded = !!e && recipients.some((r) => r.email === e);
    if ((n || e) && !alreadyAdded) {
      // A partly filled staging row is a mistake waiting to be sent without
      // that agency: point at what is missing rather than silently dropping it.
      // (An agency typed again after being added is simply skipped.)
      if (!applyFieldErrors(stagingErrors(n, e), SHARE_FIELD_ORDER, setFieldErrors, shareFieldId)) return;
      list = [...recipients, { name: n, email: e }];
    }
    if (list.length === 0) {
      applyFieldErrors({ agency: 'Add at least one agency to share with.' }, SHARE_FIELD_ORDER, setFieldErrors, shareFieldId);
      return;
    }
    setCreating(true);
    setCreated(null);
    try {
      const res = await authedFetch(`/api/admin/referrals/${referralId}/shares`, {
        method: 'POST',
        body: JSON.stringify({
          recipients: list.map((r) => ({ partnerAgency: r.name, partnerEmail: r.email })),
          expiresInDays: expiry,
          moveToReferredOut: move && !isTerminal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      setCreated({
        count: data.createdCount ?? list.length,
        emailsSent: data.emailsSent ?? 0,
        failed: data.failedCount ?? 0,
      });
      setRecipients([]);
      setAgency('');
      setEmail('');
      setShowForm(false);
      loadShares();
      // Refresh the board so the new "Shared" badge and any stage move show up.
      onChanged?.();
    } catch (err) {
      setFormError(err instanceof Error && err.message ? err.message : 'Could not create the shares. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (shareId: string) => {
    if (!confirm('Revoke this link? The partner agency will no longer be able to open it.')) return;
    try {
      const res = await authedFetch(`/api/admin/referrals/${referralId}/shares/${shareId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${res.status}).`);
      }
      loadShares();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not revoke share.');
    }
  };

  // Re-copy an existing share's link anytime (Option 2). Built from the token +
  // current origin so it's correct in any environment.
  const copyShareLink = async (share: ReferralShare) => {
    if (!share.token) return;
    const link = buildShareUrl(share.token);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedShareId(share.id);
      setTimeout(() => setCopiedShareId((id) => (id === share.id ? null : id)), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  // Submit-button count: queued chips plus a valid, not-yet-added staging row.
  const stagedEmail = email.trim().toLowerCase();
  const stagingValid =
    agency.trim() !== '' && SHARE_EMAIL_RE.test(stagedEmail) && !recipients.some((r) => r.email === stagedEmail);
  const sendCount = recipients.length + (stagingValid ? 1 : 0);

  return (
    <div style={{ marginBottom: 8 }}>
      {created && (
        <div style={created.failed === 0 && created.emailsSent === created.count ? createdBox : createdBoxWarn}>
          <div style={{ fontWeight: 700, color: created.failed === 0 && created.emailsSent === created.count ? '#1e7a3d' : '#9a6400' }}>
            Shared with {created.count} agenc{created.count === 1 ? 'y' : 'ies'}
            {created.emailsSent === created.count
              ? ` · ${created.count === 1 ? 'email sent' : 'emails sent'}`
              : ` · ${created.emailsSent}/${created.count} emailed`}
          </div>
          {created.failed > 0 && (
            <div style={{ fontSize: 12, color: '#9a6400', marginTop: 4 }}>
              {created.failed} couldn&apos;t be shared — check the email{created.failed === 1 ? '' : 's'} and try again.
            </div>
          )}
          <div style={{ fontSize: 11.5, color: '#9ca3af', marginTop: 6 }}>
            Each agency&apos;s link is listed below — copy any anytime.
          </div>
        </div>
      )}

      {!showForm ? (
        <button onClick={() => { setShowForm(true); setCreated(null); }} style={shareCtaBtn}>
          <Plus size={15} /> Share with an Agency
        </button>
      ) : (
        <div style={shareFormBox}>
          <MatchSuggestions
            matches={suggestions}
            onPick={(a) => {
              clearFieldError('agency');
              setRecipients((prev) =>
                prev.some((r) => r.email === a.email.toLowerCase())
                  ? prev
                  : [...prev, { name: a.name, email: a.email.toLowerCase() }]
              );
            }}
          />
          {recipients.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {recipients.map((r, i) => (
                <span key={r.email} style={chipStyle} title={r.email}>
                  {r.name}
                  <button
                    type="button"
                    onClick={() => removeRecipient(i)}
                    style={chipRemoveBtn}
                    aria-label={`Remove ${r.name}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <div id={shareFieldId('agency')}>
                <input
                  value={agency}
                  onChange={(e) => onAgencyName(e.target.value)}
                  placeholder="Partner agency name"
                  style={{ ...shareInput, ...(fieldErrors.agency ? FIELD_ERROR_STYLE : null) }}
                  aria-invalid={!!fieldErrors.agency}
                  list="referral-agency-options"
                  autoComplete="off"
                />
                <FieldError message={fieldErrors.agency} />
              </div>
              <datalist id="referral-agency-options">
                {agencies.map((a) => (
                  <option key={a.id} value={a.name} />
                ))}
              </datalist>
              <div id={shareFieldId('email')}>
                <input
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRecipient(); } }}
                  placeholder="Partner email"
                  type="email"
                  style={{ ...shareInput, ...(fieldErrors.email ? FIELD_ERROR_STYLE : null) }}
                  aria-invalid={!!fieldErrors.email}
                />
                <FieldError message={fieldErrors.email} />
              </div>
            </div>
            <button type="button" onClick={addRecipient} style={addAgencyBtn} title="Add another agency to this share">
              <Plus size={14} /> Add
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: '#9ca3af' }}>
            Add as many agencies as you like — each gets its own link and email.
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12.5, color: '#5c6b7a' }}>Expires in</span>
            <select value={expiry} onChange={(e) => setExpiry(Number(e.target.value))} style={shareSelect}>
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.days} value={o.days}>{o.label}</option>
              ))}
            </select>
            <div style={{ flex: 1 }} />
            <button
              onClick={() => { setShowForm(false); setFormError(null); setFieldErrors({}); setRecipients([]); setAgency(''); setEmail(''); }}
              style={shareCancelBtn}
            >
              Cancel
            </button>
            <button onClick={submit} disabled={creating} style={shareSubmitBtn}>
              {creating ? 'Sending…' : sendCount <= 1 ? 'Create & Email Link' : `Create & Email ${sendCount} Links`}
            </button>
          </div>
          {!isTerminal && (
            <label style={moveCheckRow}>
              <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
              Move to Referred Out (mark as handed off)
            </label>
          )}
          {formError && <div role="alert" style={{ color: '#b3261e', fontSize: 12.5, fontWeight: 600 }}>{formError}</div>}
        </div>
      )}

      {!loading && shares.length > 0 && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {shares.map((s) => (
            <div key={s.id} style={shareRow}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#2c3e50', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.partnerAgency}
                </div>
                <div style={{ fontSize: 11.5, color: '#9ca3af' }}>
                  {s.manual ? (
                    <>Referred manually{s.partnerEmail ? ` · ${s.partnerEmail}` : ''}</>
                  ) : (
                    <>
                      {s.partnerEmail} · {s.viewCount} view{s.viewCount === 1 ? '' : 's'}
                      {s.lastViewedAt ? ` · last ${formatRelative(s.lastViewedAt)}` : ''}
                    </>
                  )}
                </div>
              </div>
              <span style={{ ...shareBadge, ...SHARE_STATUS_STYLE[s.status] }}>{s.status}</span>
              {s.token && s.status !== 'revoked' && s.status !== 'expired' && (
                <button
                  onClick={() => copyShareLink(s)}
                  style={copyRowBtn}
                  title="Copy link"
                  aria-label={`Copy link for ${s.partnerAgency}`}
                >
                  {copiedShareId === s.id ? <Check size={14} /> : <Copy size={14} />}
                </button>
              )}
              {s.status !== 'revoked' && s.status !== 'expired' && (
                <button onClick={() => revoke(s.id)} style={revokeBtn} title="Revoke link">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// The custom chevron-down used on selects everywhere else on the site (matches
// the patient form's "Sex" dropdown). Split so the right offset can vary per
// select while the SVG itself stays identical.
const CHEVRON_URL =
  "white url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23555' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\") no-repeat";
const SELECT_CHEVRON = `${CHEVRON_URL} right 12px center`;

const createdBox: React.CSSProperties = {
  border: '1px solid #cdebd6', background: '#f3fbf6', borderRadius: 10, padding: 12, marginBottom: 12,
};
const createdBoxWarn: React.CSSProperties = {
  border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 10, padding: 12, marginBottom: 12,
};
const shareCtaBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, background: 'white', color: '#1a3a5c',
  border: '1px solid #d1d5db', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 600,
  cursor: 'pointer', fontFamily: 'inherit',
};
const shareFormBox: React.CSSProperties = {
  border: '1px solid #e5e7eb', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8,
};
const shareInput: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', border: '1px solid #d1d5db', borderRadius: 8,
  padding: '8px 10px', fontSize: 13.5, fontFamily: 'inherit', color: '#111827',
};
const shareSelect: React.CSSProperties = {
  appearance: 'none', WebkitAppearance: 'none', MozAppearance: 'none',
  border: '1px solid #d1d5db', borderRadius: 8, padding: '6px 8px', paddingRight: 24,
  fontSize: 13, fontFamily: 'inherit', color: '#111827',
  background: `${CHEVRON_URL} right 8px center`, backgroundSize: '14px', cursor: 'pointer',
};
const shareSubmitBtn: React.CSSProperties = {
  background: '#1a3a5c', color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px',
  fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
};
const shareCancelBtn: React.CSSProperties = {
  background: 'transparent', color: '#5c6b7a', border: 'none', fontSize: 13, fontWeight: 600,
  cursor: 'pointer', fontFamily: 'inherit',
};
const moveCheckRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: '#5c6b7a', cursor: 'pointer',
};
const providerListNoteStyle: React.CSSProperties = {
  background: '#f5f3ff', border: '1px solid #e2dbf7', color: '#6d28d9', borderRadius: 8,
  padding: '8px 10px', fontSize: 12.5, marginBottom: 8,
};
const chipStyle: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, background: '#eef5ff', color: '#1a3a5c',
  border: '1px solid #d6e4f7', borderRadius: 999, padding: '4px 6px 4px 10px', fontSize: 12.5, fontWeight: 600,
};
const chipRemoveBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'transparent',
  border: 'none', color: '#5c7aa3', cursor: 'pointer', padding: 0,
};
const addAgencyBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, background: 'white', color: '#1a3a5c',
  border: '1px solid #d1d5db', borderRadius: 8, padding: '0 12px', fontSize: 13, fontWeight: 600,
  cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
};
const shareRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, border: '1px solid #eef0f2', borderRadius: 8, padding: '8px 10px',
};
const shareBadge: React.CSSProperties = {
  fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999, textTransform: 'capitalize', whiteSpace: 'nowrap',
};
const copyRowBtn: React.CSSProperties = {
  background: 'transparent', border: 'none', color: '#1a3a5c', cursor: 'pointer', display: 'inline-flex', padding: 4,
};
const revokeBtn: React.CSSProperties = {
  background: 'transparent', border: 'none', color: '#b3261e', cursor: 'pointer', display: 'inline-flex', padding: 4,
};

const sourceBadge: React.CSSProperties = {
  display: 'inline-block',
  background: '#eef5ff',
  color: '#1a3a5c',
  padding: '2px 8px',
  borderRadius: 4,
  fontSize: 11,
  fontWeight: 600,
};
const contactChipStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  background: '#f5f7fa',
  border: '1px solid #e5e7eb',
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: 13,
  color: '#1a3a5c',
  textDecoration: 'none',
  fontWeight: 600,
};
const controlsRowStyle: React.CSSProperties = {
  display: 'flex',
  gap: 12,
  marginBottom: 18,
  flexWrap: 'wrap',
};
const controlBlockStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 5,
  flex: 1,
  minWidth: 150,
};
const controlLabelStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
  color: '#7f8c8d',
};
const controlHintStyle: React.CSSProperties = {
  fontSize: 11,
  lineHeight: 1.4,
  color: '#9ca3af',
};
const selectStyle: React.CSSProperties = {
  width: '100%',
  appearance: 'none',
  WebkitAppearance: 'none',
  MozAppearance: 'none',
  border: '1px solid #d1d5db',
  borderRadius: 8,
  padding: '8px 12px',
  paddingRight: 36,
  fontSize: 14,
  fontFamily: 'inherit',
  color: '#111827',
  background: SELECT_CHEVRON,
  backgroundSize: '14px',
  cursor: 'pointer',
};
const stageDot: React.CSSProperties = {
  position: 'absolute',
  left: 11,
  top: '50%',
  transform: 'translateY(-50%)',
  width: 9,
  height: 9,
  borderRadius: 999,
  pointerEvents: 'none',
};
const detailTableStyle: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: 14,
};
const detailLabelStyle: React.CSSProperties = {
  padding: '8px 12px',
  border: '1px solid #eef0f2',
  background: '#f9fafb',
  fontWeight: 600,
  color: '#5c6b7a',
  width: 150,
  verticalAlign: 'top',
};
const detailValueStyle: React.CSSProperties = {
  padding: '8px 12px',
  border: '1px solid #eef0f2',
  color: '#111827',
  whiteSpace: 'pre-wrap',
};
const sectionTitleStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
  color: '#5c6b7a',
  margin: '22px 0 10px',
};
const composerStyle: React.CSSProperties = {
  border: '1px solid #e5e7eb',
  borderRadius: 10,
  padding: 10,
  marginBottom: 16,
  background: '#fff',
};
const composerTabsStyle: React.CSSProperties = { display: 'flex', gap: 4, marginBottom: 8 };
const composerTab: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  background: 'transparent',
  border: '1px solid transparent',
  borderRadius: 7,
  padding: '5px 10px',
  fontSize: 12.5,
  fontWeight: 600,
  color: '#5c6b7a',
  cursor: 'pointer',
  fontFamily: 'inherit',
};
const composerTabActive: React.CSSProperties = {
  background: '#eef5ff',
  border: '1px solid #d6e4f5',
  color: '#1a3a5c',
};
const textareaStyle: React.CSSProperties = {
  width: '100%',
  border: '1px solid #d1d5db',
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 14,
  fontFamily: 'inherit',
  color: '#111827',
  resize: 'vertical',
  marginBottom: 8,
  boxSizing: 'border-box',
};
const addNoteBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  background: '#1a3a5c',
  color: 'white',
  border: 'none',
  borderRadius: 8,
  padding: '7px 14px',
  fontSize: 13,
  fontWeight: 600,
  fontFamily: 'inherit',
};
const activityEmptyStyle: React.CSSProperties = {
  fontSize: 13,
  color: '#94a3b8',
  padding: '8px 0',
};
const timelineStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
};
const timelineItemStyle: React.CSSProperties = {
  display: 'flex',
  gap: 10,
  alignItems: 'flex-start',
};
const timelineIconStyle: React.CSSProperties = {
  width: 26,
  height: 26,
  borderRadius: 999,
  background: '#eef5ff',
  color: '#1a3a5c',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};
const timelineTextStyle: React.CSSProperties = {
  fontSize: 13.5,
  color: '#374151',
  whiteSpace: 'pre-wrap',
  lineHeight: 1.45,
};
const timelineMetaStyle: React.CSSProperties = {
  fontSize: 11.5,
  color: '#9ca3af',
  marginTop: 3,
};
const navStripStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
  padding: '8px 20px',
  borderBottom: '1px solid #e5e7eb',
  background: '#f8fafc',
};
const navTextStyle: React.CSSProperties = { fontSize: 12.5, fontWeight: 600, color: '#5c6b7a', display: 'inline-flex', alignItems: 'center', gap: 6 };
const navDotStyle: React.CSSProperties = { width: 9, height: 9, borderRadius: 999, display: 'inline-block' };
