'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { useCallback, useEffect, useState } from 'react';
import layout from '../Worklist.module.css';
import styles from './InProgress.module.css';
import { btn, btnDanger, btnPrimary, btnSm } from '@/components/buttons';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import { subscribeDrafts, type NoteDraft } from '@/lib/drafts';
import { findDuplicateSubmission } from '@/lib/submissions';
import { formatDateUS } from '@/lib/dateFormat';
import { authedFetch } from '@/lib/authedFetch';
import {
  flattenDraft,
  getIncompleteRequired,
  NOTE_TAB_NAMES,
  type NoteIssue,
} from '@/lib/noteValidation';
import { readVitalsRechecks, recheckBloodPressure } from '@/lib/vitalsRecheck';
import { draftDoseGaps } from '@/lib/marMarkGaps';

interface Row {
  draft: NoteDraft;
  flat: Record<string, string>;
  issues: NoteIssue[];
  /** The already-submitted note this draft would duplicate (resolved only for
      drafts with a pending approval request, for the "view existing" link). */
  conflictNoteId: string | null;
}

// Keys we never want to surface in the full-note view (internal/plumbing or
// rendered specially). Everything else entered is shown with a humanized label.
const HIDDEN_FULL_KEYS = new Set(['patientId', 'submissionId', 'q61_signature']);

// Nicer labels for keys whose auto-humanized form reads poorly.
const FULL_LABEL_OVERRIDES: Record<string, string> = {
  q3_clientName: 'Client name',
  q4_dateofBirth: 'Date of birth',
  q5_ageYears: 'Age',
  q6_dateofService: 'Date of service',
  q10_primaryDiagnosis: 'Primary diagnosis',
  q200_addr_line1: 'Street address',
  q200_city: 'City',
  q200_state: 'State',
  q200_postal: 'ZIP code',
  q11_nurseName: 'Nurse / caregiver',
  q12_credential: 'Credential',
  q16_vitalsNotObtainedReason: 'Vitals not obtained — reason',
  q16_vitalsNotObtainedNote: 'Vitals not obtained — note',
  q16_temperature: 'Temperature',
  q16_temperatureRoute: 'Temperature route',
  q17_systolic: 'Systolic BP',
  q17_diastolic: 'Diastolic BP',
  q17_bpMethod: 'BP method',
  q17_bpSite: 'BP site',
  q18_pulse: 'Pulse',
  q18_pulseSite: 'Pulse site',
  q19_respiration: 'Respiration',
  q20_oxygenSaturation: 'O₂ saturation',
  q21_oxygenSource: 'Oxygen source',
};

function humanizeKey(key: string): string {
  if (FULL_LABEL_OVERRIDES[key]) return FULL_LABEL_OVERRIDES[key];
  return key
    .replace(/^q\d+_/, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

function relativeTime(d: Date | null): string {
  if (!d) return '—';
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const day = Math.round(hr / 24);
  return `${day} day${day === 1 ? '' : 's'} ago`;
}

function bpDisplay(flat: Record<string, string>): string {
  const sys = (flat.q17_systolic || '').trim();
  const dia = (flat.q17_diastolic || '').trim();
  if (sys && dia) return `${sys}/${dia}`;
  // BP-specific reason first, then the section-level "unable to obtain
  // vitals" reason (which covers any vital left blank, BP included).
  const reason =
    (flat.q17_bpNotObtainedReason || '').trim() ||
    (flat.q16_vitalsNotObtainedReason || '').trim();
  if (reason) return `Not obtained — ${reason}`;
  return '';
}

export default function InProgressPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showFull, setShowFull] = useState<string | null>(null);
  // Approve/deny flow state, keyed by the draft's nurseId.
  const [busyId, setBusyId] = useState<string | null>(null);
  const [denyForId, setDenyForId] = useState<string | null>(null);
  const [denyNote, setDenyNote] = useState('');
  const [actionError, setActionError] = useState<{ nurseId: string; message: string } | null>(null);

  // Build display rows from raw drafts: flatten, compute missing-required
  // issues, and (for a pending duplicate request) resolve the conflicting note
  // so the approval panel can link to it.
  const buildRows = useCallback(async (drafts: NoteDraft[]): Promise<Row[]> => {
    return Promise.all(
      drafts.map(async (draft) => {
        const flat = flattenDraft(draft);
        let conflictNoteId: string | null = null;
        if (draft.dupRequest?.status === 'pending') {
          try {
            const match = await findDuplicateSubmission({
              nurseId: draft.nurseId,
              dateOfService: draft.dupRequest.dateOfService || draft.dateOfService,
              patientId: draft.dupRequest.patientId,
              clientName: draft.dupRequest.clientName || draft.clientName,
            });
            conflictNoteId = match?.id ?? null;
          } catch {
            conflictNoteId = null;
          }
        }
        // Medication dose problems live on the draft's dose marks, not in the
        // note's own fields, so they are judged separately and listed under
        // the Meds tab. Same rules the nurse's submit gate applies.
        const doseIssues: NoteIssue[] = draftDoseGaps(draft).map((label, i) => ({
          key: `dose-${i}`,
          label,
          tab: 5,
          tabName: NOTE_TAB_NAMES[5],
        }));
        return { draft, flat, issues: [...getIncompleteRequired(flat), ...doseIssues], conflictNoteId };
      })
    );
  }, []);

  const decide = useCallback(
    async (nurseId: string, decision: 'approve' | 'deny', note?: string) => {
      setBusyId(nurseId);
      setActionError(null);
      try {
        const res = await authedFetch('/api/admin/in-progress/dup-decision', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nurseId, decision, denyNote: note }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.error || `Failed (HTTP ${res.status})`);
        }
        setDenyForId(null);
        setDenyNote('');
        // No manual reload: the live subscription below reflects the updated
        // draft (dupRequest cleared/decided) automatically.
      } catch (e) {
        setActionError({ nurseId, message: e instanceof Error ? e.message : 'Action failed.' });
      } finally {
        setBusyId(null);
      }
    },
    []
  );

  // Live subscription: rebuild rows on every draft change so the inspector
  // stays current with each nurse's autosaves (no manual refresh). A token
  // guards against out-of-order async completions — snapshots can fire faster
  // than the per-draft conflict lookups resolve.
  useEffect(() => {
    let active = true;
    let token = 0;
    const unsub = subscribeDrafts(
      (drafts) => {
        const myToken = ++token;
        setError(null);
        buildRows(drafts).then((built) => {
          if (active && myToken === token) {
            setRows(built);
            setLoading(false);
          }
        });
      },
      (e) => {
        if (!active) return;
        setError(e.message || 'Failed to load in-progress notes.');
        setLoading(false);
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [buildRows]);

  return (
    <div className={layout.page}>
      <div className="portal-page-width">
        <header className={layout.header}>
          <div>
            <h1>In-Progress Notes</h1>
            <p>Review read-only drafts and see what each nurse needs to complete before submitting.</p>
          </div>
        </header>

        <section className={styles.panel} aria-label="Draft notes">
          <div className={styles.toolbar}>
            <h2>Draft notes {!loading && !error && <span>({rows.length})</span>}</h2>
            {!loading && !error && <span className={styles.live} title="Updates as nurses save their notes">Live updates</span>}
          </div>
          {loading && <PortalLoadingPanel label="Loading drafts…" />}
          {error && <p className={styles.notice} role="alert">{error}</p>}
          {!loading && !error && rows.length === 0 && <p className={styles.notice}>No notes in progress.</p>}
          {!loading && !error && rows.length > 0 && (
            <div className={styles.columns} aria-hidden="true">
              <span>Client / Nurse</span><span>Date of service</span><span>Current tab</span>
              <span>Last saved</span><span>Submission status</span>
            </div>
          )}
          {!loading && !error &&
            rows.map(({ draft, flat, issues, conflictNoteId }) => {
              const id = draft.nurseId;
              const isOpen = expanded === id;
              const ready = issues.length === 0;
              const dupReq = draft.dupRequest;
              const pendingApproval = dupReq?.status === 'pending';
              return (
                <div key={id} className={styles.entry}>
                  <button type="button" onClick={() => setExpanded(isOpen ? null : id)}
                    className={styles.rowHeader} aria-expanded={isOpen}>
                    <span className={styles.identity}>
                      <strong>{draft.clientName || 'Client name pending'}</strong>
                      <span>{draft.nurseName || 'Unknown nurse'}</span>
                    </span>
                    <span className={styles.serviceDate}>
                      <span className={styles.inlineLabel}>Date of service </span>{formatDateUS(draft.dateOfService) || '—'}
                    </span>
                    <span className={styles.tab}>Tab {draft.currentPage} · {NOTE_TAB_NAMES[draft.currentPage] ?? 'Unknown section'}</span>
                    <span className={styles.saved}><span className={styles.inlineLabel}>Last saved </span>{relativeTime(draft.updatedAt)}</span>
                    <span className={styles.status}>
                      {pendingApproval && <span className={styles.warning}><ShieldAlert size={14} /> Approval requested</span>}
                      {ready
                        ? <span className={styles.ready}><CheckCircle2 size={14} /> Ready</span>
                        : <span className={styles.warning}><AlertTriangle size={14} /> {issues.length} to fix</span>}
                    </span>
                    <span className={styles.chevron} aria-hidden="true">{isOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}</span>
                  </button>

                  {isOpen && (
                    <div className={styles.details}>
                      {pendingApproval && dupReq && (
                        <div className={styles.approval}>
                          <div className={styles.sectionTitle}>
                            <ShieldAlert size={16} /> Duplicate note approval
                          </div>
                          <p style={{ margin: '0 0 8px', fontSize: 13, lineHeight: 1.5 }}>
                            {draft.nurseName || 'This nurse'} is asking to submit a <strong>second</strong> note for{' '}
                            <strong>{dupReq.clientName}</strong> on <strong>{formatDateUS(dupReq.dateOfService)}</strong> — a client already
                            documented on that date.
                          </p>
                          <div style={{ fontSize: 13, marginBottom: 10 }}>
                            <span style={{ color: '#6b7280' }}>Reason given: </span>
                            {dupReq.reason ? dupReq.reason : <em style={{ color: '#9ca3af' }}>(none given)</em>}
                          </div>
                          {conflictNoteId && (
                            <a
                              href={`/admin/submissions/${conflictNoteId}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.link}
                            >
                              View existing note ↗
                            </a>
                          )}

                          {actionError?.nurseId === id && (
                            <p role="alert" className={styles.error}>{actionError.message}</p>
                          )}

                          {denyForId === id ? (
                            <div style={{ marginTop: 12 }}>
                              <textarea
                                value={denyNote}
                                onChange={(e) => setDenyNote(e.target.value)}
                                placeholder="Optional note back to the nurse (e.g., edit the existing note instead)."
                                rows={2}
                                disabled={busyId === id}
                                className={styles.reason}
                                aria-label="Optional note to the nurse"
                              />
                              <div className={styles.actions}>
                                <button
                                  type="button"
                                  onClick={() => decide(id, 'deny', denyNote.trim())}
                                  disabled={busyId === id}
                                  className={`${btnDanger} ${btnSm}`}
                                >
                                  {busyId === id ? 'Denying…' : 'Confirm Deny'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setDenyForId(null); setDenyNote(''); }}
                                  disabled={busyId === id}
                                  className={`${btn} ${btnSm}`}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className={styles.actions}>
                              <button
                                type="button"
                                onClick={() => decide(id, 'approve')}
                                disabled={busyId === id}
                                className={`${btnPrimary} ${btnSm}`}
                              >
                                {busyId === id ? 'Approving…' : 'Approve Second Note'}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setDenyForId(id); setDenyNote(''); setActionError(null); }}
                                disabled={busyId === id}
                                className={`${btnDanger} ${btnSm}`}
                              >
                                Deny
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {ready ? (
                        <div className={styles.readyDetail}>
                          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                          <span>
                            All required fields are complete. The nurse can open Summary &amp; Signature and select{' '}
                            <strong>Submit</strong>.
                          </span>
                        </div>
                      ) : (
                        <div>
                          <h3 className={styles.sectionTitle}>Fields to complete ({issues.length})</h3>
                          <div className={styles.issueGroups}>
                            {Object.entries(NOTE_TAB_NAMES).map(([tab, name]) => {
                              const fields = issues.filter(issue => issue.tab === Number(tab));
                              if (!fields.length) return null;
                              return (
                                <div key={tab}>
                                  <h4>Tab {tab} · {name}</h4>
                                  <ul>{fields.map(field => <li key={field.key}>{field.label}</li>)}</ul>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div style={{ marginTop: 14 }}>
                        <h3 className={styles.sectionTitle}>Vitals &amp; key details</h3>
                        <dl className={styles.fields}>
                          <Detail label="Client" value={flat.q3_clientName} />
                          <Detail label="Date of birth" value={formatDateUS(flat.q4_dateofBirth)} />
                          <Detail label="Credential" value={flat.q12_credential} />
                          <Detail label="Date of service" value={formatDateUS(flat.q6_dateofService)} />
                          {(flat.q16_vitalsNotObtainedReason || '').trim() !== '' && (
                            <Detail
                              label="Vitals not obtained"
                              value={`${flat.q16_vitalsNotObtainedReason}${
                                (flat.q16_vitalsNotObtainedNote || '').trim() ? ` — ${flat.q16_vitalsNotObtainedNote}` : ''
                              }`}
                            />
                          )}
                          <Detail
                            label="Temperature"
                            value={
                              flat.q16_temperature
                                ? `${flat.q16_temperature}${flat.q16_temperatureRoute ? ` (${flat.q16_temperatureRoute})` : ''}`
                                : ''
                            }
                          />
                          <Detail label="Blood pressure" value={bpDisplay(flat)} />
                          <Detail label="Pulse" value={flat.q18_pulse} />
                          <Detail label="Respiration" value={flat.q19_respiration} />
                          <Detail label="O₂ saturation" value={flat.q20_oxygenSaturation} />
                          {readVitalsRechecks(flat).map((r) => (
                            <Detail
                              key={r.index}
                              label={`Recheck ${r.index}${r.time ? ` at ${r.time}` : ''}`}
                              value={[
                                r.temperature ? `T ${r.temperature}` : '',
                                recheckBloodPressure(r) ? `BP ${recheckBloodPressure(r)}` : '',
                                r.pulse ? `P ${r.pulse}` : '',
                                r.respiration ? `R ${r.respiration}` : '',
                                r.oxygenSaturation ? `SpO₂ ${r.oxygenSaturation}%` : '',
                              ].filter(Boolean).join(' · ')}
                            />
                          ))}
                          <Detail label="Signature" value={flat.q61_signature ? 'Signed' : ''} />
                        </dl>
                      </div>

                      <div style={{ marginTop: 14 }}>
                        <button
                          type="button"
                          onClick={() => setShowFull(showFull === id ? null : id)}
                          className={styles.fullToggle}
                          aria-expanded={showFull === id}
                        >
                          {showFull === id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          {showFull === id ? 'Hide full note' : 'Show full note'}
                        </button>
                        {showFull === id && (() => {
                          const entries = Object.entries(flat)
                            .filter(([k, v]) => !HIDDEN_FULL_KEYS.has(k) && String(v).trim() !== '')
                            .sort(([a], [b]) => humanizeKey(a).localeCompare(humanizeKey(b)));
                          const signed = String(flat.q61_signature || '').trim() !== '';
                          return (
                            <div style={{ marginTop: 10 }}>
                              {entries.length === 0 && !signed ? (
                                <div style={{ fontSize: 13, color: '#9ca3af' }}>Nothing entered yet.</div>
                              ) : (
                                <dl className={styles.fields}>
                                  {entries.map(([k, v]) => (
                                    <Detail key={k} label={humanizeKey(k)} value={formatDateUS(String(v))} />
                                  ))}
                                  {signed && <Detail label="Signature" value="Signed" />}
                                </dl>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
        </section>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value?: string }) {
  return <div><dt>{label}</dt><dd>{value || '—'}</dd></div>;
}
