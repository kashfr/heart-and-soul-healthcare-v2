'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { backdropDismiss } from '@/lib/backdropDismiss';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useViewAsGuard } from '@/components/ImpersonationProvider';
import { btn, btnDanger, btnIcon, btnPrimary, btnSm } from '@/components/buttons';
import { Plus, ShieldCheck, Pencil, Ban, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider';
import {
  getCareTasks,
  addCareTask,
  normalizeTimesPerDay,
  updateCareTask,
  discontinueCareTask,
  approveCareTasks,
  removePendingCareTask,
  compareCareTasks,
  type CareTask,
  type CareTaskActor,
} from '@/lib/careTasks';
import {
  CARE_TASK_CATALOG,
  CARE_TASK_FREQUENCIES,
  findCatalogTask,
  type CareTaskLevel,
} from '@/lib/careTaskCatalog';
import { looksLikeUnknownPhysician } from '@/lib/marShared';
import { withSelectChevron } from '@/lib/selectChevron';
import { escortToField, FieldError, FIELD_ERROR_STYLE, FIELD_ERROR_WRAP_STYLE } from '@/lib/formEscort';

/**
 * Per-client care task editor (Option C), rendered as the staff-only
 * "Care plan" tab of the client dashboard — it used to live at
 * /admin/care-plan/[patientId] behind its own sidebar tab. Staff assign
 * tasks from the catalog (plus custom entries); the RN supervisor approves
 * the list, and each approval is stamped per task. The ACTIVE + APPROVED
 * tasks render on the client's progress notes for per-shift charting, and
 * each task's TAR metadata (boxes per day, ordering physician, Appendix T
 * signed date) drives the monthly TAR grid.
 *
 * The Service Plan form embeds the same editor as its Tasks step. There a
 * nurse drafting the plan gets `canApprove={false}` and `canManage={false}`:
 * she can propose tasks (created pending) and take back her own pending
 * ones, while approving, editing and discontinuing stay with supervisors.
 * `onTasksChange` hands every fresh load to the form, which signs the plan
 * with the approved tasks.
 */
export default function CarePlanSection({
  patientId,
  canApprove = true,
  canManage = true,
  onTasksChange,
}: {
  patientId: string;
  canApprove?: boolean;
  canManage?: boolean;
  onTasksChange?: (tasks: CareTask[]) => void;
}) {
  const { user, profile, role } = useAuth();
  // "View as" is read-only: a supervisor preview shows the task list exactly
  // as the supervisor sees it, but approving/editing/discontinuing are live
  // clinical writes (approved tasks render on progress notes and the TAR),
  // so the action buttons are withheld and withBusy refuses to run.
  const { blockWrite } = useViewAsGuard();

  const [tasks, setTasks] = useState<CareTask[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Add modal
  const [addOpen, setAddOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState(CARE_TASK_CATALOG[0].key);
  const [customLevel, setCustomLevel] = useState<CareTaskLevel>('any');
  const [customFrequency, setCustomFrequency] = useState<string>('Every shift');
  const [customInstructions, setCustomInstructions] = useState('');
  const [pickError, setPickError] = useState('');

  // Edit modal
  const [editTarget, setEditTarget] = useState<CareTask | null>(null);
  const [editName, setEditName] = useState('');
  const [editFrequency, setEditFrequency] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  // TAR fields: how many boxes a day this treatment gets on the grid, and the
  // physician order authorising it (Appendix T for GAPP members).
  const [editTimesPerDay, setEditTimesPerDay] = useState(1);
  const [editPhysician, setEditPhysician] = useState('');
  const [editPhysicianUnknown, setEditPhysicianUnknown] = useState(false);
  const [editSignedDate, setEditSignedDate] = useState('');

  // Discontinue modal
  const [dcTarget, setDcTarget] = useState<CareTask | null>(null);
  const [dcReason, setDcReason] = useState('');
  const [dcReasonError, setDcReasonError] = useState('');

  const actor: CareTaskActor | null = user
    ? { uid: user.uid, displayName: profile?.displayName || user.email || '', role: role || '' }
    : null;

  const onTasksChangeRef = useRef(onTasksChange);
  useEffect(() => {
    onTasksChangeRef.current = onTasksChange;
  }, [onTasksChange]);

  const reload = useCallback(async () => {
    if (!patientId) return;
    const t = await getCareTasks(patientId);
    setTasks(t);
    onTasksChangeRef.current?.(t);
  }, [patientId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const active = useMemo(
    () => (tasks || []).filter((t) => t.status === 'active').sort(compareCareTasks),
    [tasks],
  );
  const discontinued = useMemo(
    () => (tasks || []).filter((t) => t.status === 'discontinued').sort(compareCareTasks),
    [tasks],
  );
  const activeCatalogKeys = useMemo(
    () => new Set(active.map((t) => t.catalogKey).filter(Boolean)),
    [active],
  );
  const pending = active.filter((t) => !t.approvedAt);

  // Group active tasks in catalog order, custom tasks last.
  const grouped = useMemo(() => {
    const byLabel = new Map<string, CareTask[]>();
    for (const t of active) {
      const list = byLabel.get(t.categoryLabel) || [];
      list.push(t);
      byLabel.set(t.categoryLabel, list);
    }
    const ordered: { label: string; tasks: CareTask[] }[] = [];
    for (const cat of CARE_TASK_CATALOG) {
      const list = byLabel.get(cat.label);
      if (list) {
        ordered.push({ label: cat.label, tasks: list });
        byLabel.delete(cat.label);
      }
    }
    for (const [label, list] of byLabel) ordered.push({ label, tasks: list });
    return ordered;
  }, [active]);

  const withBusy = async (fn: () => Promise<void>) => {
    if (!actor || blockWrite()) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      await reload();
    } catch (err) {
      console.error(err);
      setError('Something went wrong saving. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = () => {
    if (pickedCount === 0) {
      setPickError('Check at least one task, or type a custom task name.');
      escortToField('care-task-picker');
      return;
    }
    setPickError('');
    return withBusy(async () => {
      if (!actor) return;
      const keys = Object.keys(picked).filter((k) => picked[k]);
      for (const key of keys) {
        const cat = findCatalogTask(key);
        if (!cat) continue;
        await addCareTask(
          patientId,
          {
            catalogKey: cat.key,
            name: cat.name,
            category: cat.category,
            categoryLabel: cat.categoryLabel,
            level: cat.level,
            frequency: cat.defaultFrequency,
          },
          actor,
        );
      }
      if (customName.trim()) {
        const catDef = CARE_TASK_CATALOG.find((c) => c.key === customCategory);
        await addCareTask(
          patientId,
          {
            name: customName.trim(),
            category: 'custom',
            categoryLabel: catDef ? catDef.label : 'Other',
            level: customLevel,
            frequency: customFrequency,
            instructions: customInstructions,
          },
          actor,
        );
      }
      setPicked({});
      setCustomName('');
      setCustomInstructions('');
      setAddOpen(false);
    });
  };

  const openEdit = (t: CareTask) => {
    setEditTarget(t);
    setEditName(t.name);
    setEditFrequency(t.frequency);
    setEditInstructions(t.instructions || '');
    setEditTimesPerDay(normalizeTimesPerDay(t.timesPerDay));
    setEditPhysician(t.orderingPhysician || '');
    setEditPhysicianUnknown(t.physicianPending === true);
    setEditSignedDate(t.orderSignedDate || '');
  };

  const handleEdit = () =>
    withBusy(async () => {
      if (!actor || !editTarget?.id) return;
      await updateCareTask(
        editTarget.id,
        {
          name: editName.trim() || editTarget.name,
          frequency: editFrequency,
          instructions: editInstructions,
          timesPerDay: editTimesPerDay,
          orderingPhysician: editPhysician,
          // Honest escape hatch, mirroring the MAR: flag the prescriber as
          // unknown rather than typing a placeholder into the field.
          physicianPending: editPhysicianUnknown && looksLikeUnknownPhysician(editPhysician),
          orderSignedDate: editSignedDate,
        },
        actor,
      );
      setEditTarget(null);
    });

  const handleDiscontinue = () => {
    if (!dcReason.trim()) {
      setDcReasonError('Enter the reason this task is being discontinued.');
      escortToField('care-task-dc-reason');
      return;
    }
    setDcReasonError('');
    return withBusy(async () => {
      if (!actor || !dcTarget?.id || !dcReason.trim()) return;
      await discontinueCareTask(dcTarget.id, dcReason.trim(), actor);
      setDcTarget(null);
      setDcReason('');
    });
  };

  const handleRemovePending = (t: CareTask) => {
    if (!t.id || !window.confirm(`Remove "${t.name}"? It was never approved, so nothing was charted against it.`)) return;
    return withBusy(async () => {
      await removePendingCareTask(t.id!);
    });
  };

  const handleApprove = () =>
    withBusy(async () => {
      if (!actor || !canApprove) return;
      await approveCareTasks(pending.map((t) => t.id!).filter(Boolean), actor);
    });

  // Per-task approval: the RN can accept the tasks she agrees with and leave
  // the one she wants reworded as pending — approval granularity matches her
  // judgment, never all-or-nothing.
  const handleApproveOne = (t: CareTask) =>
    withBusy(async () => {
      if (!actor || !t.id || !canApprove) return;
      await approveCareTasks([t.id], actor);
    });

  const pickedCount = Object.values(picked).filter(Boolean).length + (customName.trim() ? 1 : 0);

  return (
    <div>
      <div style={sectionHeaderStyle}>
        <p style={subStyle}>
          {canApprove
            ? <>Tasks on this list render on the client&apos;s progress notes once the RN supervisor approves them.</>
            : <>Tasks you add are pending until the supervisor approves them. Pending tasks do not appear on progress notes.</>}
          {pending.length > 0 && (
            <span style={pendingBannerStyle}> {pending.length} task{pending.length === 1 ? '' : 's'} pending RN approval.</span>
          )}
        </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {canApprove && pending.length > 0 && (
              <button type="button" className={btn} onClick={handleApprove} disabled={busy} title="Stamps your name, role, and the time on each pending task. Intended for the RN supervisor.">
                <ShieldCheck size={15} /> Approve All Pending ({pending.length})
              </button>
            )}
            <button type="button" className={btnPrimary} onClick={() => setAddOpen(true)} disabled={busy}>
              <Plus size={15} /> Add Tasks
            </button>
          </div>
      </div>

      {error && <div style={errorStyle}>{error}</div>}

      {tasks === null ? (
        <PortalLoadingPanel label="Loading care tasks…" compact />
      ) : active.length === 0 ? (
        <div style={emptyStyle}>
          No care tasks assigned yet. Use &ldquo;Add Tasks&rdquo; to build this client&apos;s list from the catalog.
        </div>
      ) : (
        grouped.map((group) => (
          <section key={group.label} style={{ marginBottom: 18 }}>
            <h2 style={groupTitleStyle}>{group.label}</h2>
            <ul style={listStyle}>
              {group.tasks.map((t) => (
                <li key={t.id} style={taskRowStyle}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={taskNameStyle}>
                      {t.name}
                      <span style={t.level === 'skilled' ? skilledChipStyle : anyChipStyle}>
                        {t.level === 'skilled' ? 'RN/LPN' : 'All Staff'}
                      </span>
                    </div>
                    <div style={taskMetaStyle}>
                      {t.frequency}
                      {t.instructions ? ` · ${t.instructions}` : ''}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      {t.approvedAt ? (
                        <span style={approvedChipStyle}>
                          <ShieldCheck size={12} /> Approved · {t.approvedByName || 'RN'}
                        </span>
                      ) : (
                        <span style={pendingChipStyle}>Pending RN Approval</span>
                      )}
                    </div>
                  </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      {!canManage && !t.approvedAt && t.createdBy === user?.uid && (
                        <button type="button" className={`${btnDanger} ${btnIcon} ${btnSm}`} onClick={() => void handleRemovePending(t)} disabled={busy} title="Remove this task (it is still pending)" aria-label={`Remove ${t.name}`}>
                          <Trash2 size={14} />
                        </button>
                      )}
                      {canApprove && !t.approvedAt && (
                        <button type="button" className={`${btn} ${btnSm}`} onClick={() => handleApproveOne(t)} disabled={busy} title="Approve this task (stamps your name, role, and the time)">
                          <ShieldCheck size={13} /> Approve
                        </button>
                      )}
                      {canManage && (
                        <>
                          <button type="button" className={`${btn} ${btnIcon} ${btnSm}`} onClick={() => openEdit(t)} disabled={busy} title="Edit frequency / instructions" aria-label={`Edit ${t.name}`}>
                            <Pencil size={14} />
                          </button>
                          <button type="button" className={`${btnDanger} ${btnIcon} ${btnSm}`} onClick={() => { setDcTarget(t); setDcReason(''); setDcReasonError(''); }} disabled={busy} title="Discontinue task" aria-label={`Discontinue ${t.name}`}>
                            <Ban size={14} />
                          </button>
                        </>
                      )}
                    </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {discontinued.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={dcSummaryStyle}>Discontinued Tasks ({discontinued.length})</summary>
          <ul style={listStyle}>
            {discontinued.map((t) => (
              <li key={t.id} style={{ ...taskRowStyle, opacity: 0.65 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={taskNameStyle}>{t.name}</div>
                  <div style={taskMetaStyle}>
                    Discontinued{t.discontinuedByName ? ` by ${t.discontinuedByName}` : ''}
                    {t.discontinueReason ? ` · ${t.discontinueReason}` : ''}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Add-tasks modal */}
      {addOpen && (
        <div style={backdropStyle} {...backdropDismiss(() => !busy && setAddOpen(false))}>
          <div style={modalStyle} onClick={(e) => e.stopPropagation()}>
            <h2 style={modalTitleStyle}>Add Care Tasks</h2>
            <p style={modalSubStyle}>
              Check the tasks that belong on this client&apos;s plan. Frequencies start at the
              catalog default; edit any task after adding. New tasks are marked pending until
              the RN supervisor approves them.
            </p>
            <div id="care-task-picker" style={{ ...catalogScrollStyle, ...(pickError ? FIELD_ERROR_WRAP_STYLE : null) }}>
              {CARE_TASK_CATALOG.map((cat) => {
                const available = cat.tasks.filter((t) => !activeCatalogKeys.has(t.key));
                if (available.length === 0) return null;
                return (
                  <div key={cat.key} style={{ marginBottom: 12 }}>
                    <div style={catalogCatStyle}>{cat.label}</div>
                    {available.map((t) => (
                      <label key={t.key} style={catalogTaskStyle}>
                        <input
                          type="checkbox"
                          checked={!!picked[t.key]}
                          onChange={(e) => {
                            setPicked((p) => ({ ...p, [t.key]: e.target.checked }));
                            if (pickError) setPickError('');
                          }}
                        />
                        <span style={{ flex: 1 }}>{t.name}</span>
                        <span style={t.level === 'skilled' ? skilledChipStyle : anyChipStyle}>
                          {t.level === 'skilled' ? 'RN/LPN' : 'All Staff'}
                        </span>
                      </label>
                    ))}
                  </div>
                );
              })}

              <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: 12, marginTop: 4 }}>
                <div style={catalogCatStyle}>Custom Task (Not in Catalog)</div>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => {
                    setCustomName(e.target.value);
                    if (pickError) setPickError('');
                  }}
                  placeholder="Task name as it should appear on the note…"
                  style={inputStyle}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <select value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} style={selectStyle}>
                    {CARE_TASK_CATALOG.map((c) => (
                      <option key={c.key} value={c.key}>{c.label}</option>
                    ))}
                  </select>
                  <select value={customLevel} onChange={(e) => setCustomLevel(e.target.value as CareTaskLevel)} style={selectStyle}>
                    <option value="any">All Staff</option>
                    <option value="skilled">RN/LPN Only</option>
                  </select>
                  <select value={customFrequency} onChange={(e) => setCustomFrequency(e.target.value)} style={selectStyle}>
                    {CARE_TASK_FREQUENCIES.map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Instructions (optional)…"
                  style={{ ...inputStyle, marginTop: 8 }}
                />
              </div>
            </div>
            <FieldError message={pickError} />
            <div style={modalActionsStyle}>
              <button type="button" className={btn} onClick={() => { setAddOpen(false); setPickError(''); }} disabled={busy}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} onClick={handleAdd} disabled={busy}>
                {busy ? 'Saving…' : `Add ${pickedCount || ''} Task${pickedCount === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit modal */}
      {editTarget && (
        <div style={backdropStyle} {...backdropDismiss(() => !busy && setEditTarget(null))}>
          <div style={{ ...modalStyle, maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h2 style={modalTitleStyle}>Edit Task</h2>
            {editTarget.catalogKey ? (
              <p style={modalSubStyle}>{editTarget.name}</p>
            ) : (
              <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} style={inputStyle} />
            )}
            <label style={fieldLabelStyle}>Frequency</label>
            <select value={editFrequency} onChange={(e) => setEditFrequency(e.target.value)} style={{ ...selectStyle, width: '100%' }}>
              {CARE_TASK_FREQUENCIES.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
              {!CARE_TASK_FREQUENCIES.includes(editFrequency as (typeof CARE_TASK_FREQUENCIES)[number]) && (
                <option value={editFrequency}>{editFrequency}</option>
              )}
            </select>
            <label style={fieldLabelStyle}>Instructions</label>
            <input type="text" value={editInstructions} onChange={(e) => setEditInstructions(e.target.value)} style={inputStyle} placeholder="Optional…" />

            {/* TAR fields. Boxes-per-day is the RN supervisor's "single box
                would do it, but make it editable if there's a specific order
                to do something more than once per day". */}
            <label style={fieldLabelStyle}>Boxes per day on the TAR</label>
            <input
              type="number"
              min={1}
              max={12}
              value={editTimesPerDay}
              onChange={(e) => setEditTimesPerDay(Number(e.target.value))}
              style={inputStyle}
            />
            <p style={{ fontSize: 11.5, color: '#7f8c8d', margin: '2px 0 10px', lineHeight: 1.45 }}>
              One box a day is usually right. Raise it only when an order calls for the treatment more
              than once daily and each occurrence has to be signed for separately.
            </p>

            <label style={fieldLabelStyle}>Ordering physician</label>
            <input
              type="text"
              value={editPhysician}
              onChange={(e) => setEditPhysician(e.target.value)}
              style={inputStyle}
              placeholder="Dr. …"
            />
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: '#2c3e50', margin: '6px 0 10px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={editPhysicianUnknown}
                onChange={(e) => setEditPhysicianUnknown(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>
                I don&apos;t know the ordering physician right now. Flag this treatment for follow-up so it
                can be updated with the physician&apos;s name.
              </span>
            </label>

            <label style={fieldLabelStyle}>Physician order signed on</label>
            <input
              type="date"
              value={editSignedDate}
              onChange={(e) => setEditSignedDate(e.target.value)}
              style={inputStyle}
            />
            <p style={{ fontSize: 11.5, color: '#7f8c8d', margin: '2px 0 10px', lineHeight: 1.45 }}>
              For GAPP members this is the date on the Appendix T Physician Plan of Treatment, which has to
              be re-signed at each recertification.
            </p>

            {editTarget.approvedAt != null && (
              <p style={editWarnStyle}>Editing clears this task&apos;s RN approval; it returns to pending review.</p>
            )}
            <div style={modalActionsStyle}>
              <button type="button" className={btn} onClick={() => setEditTarget(null)} disabled={busy}>Cancel</button>
              <button type="button" className={btnPrimary} onClick={handleEdit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Discontinue modal */}
      {dcTarget && (
        <div style={backdropStyle} {...backdropDismiss(() => !busy && setDcTarget(null))}>
          <div style={{ ...modalStyle, maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h2 style={modalTitleStyle}>Discontinue Task</h2>
            <p style={modalSubStyle}>{dcTarget.name}</p>
            <label style={fieldLabelStyle}>Reason *</label>
            <div id="care-task-dc-reason">
              <input
                type="text"
                value={dcReason}
                onChange={(e) => {
                  setDcReason(e.target.value);
                  if (dcReasonError) setDcReasonError('');
                }}
                style={{ ...inputStyle, ...(dcReasonError ? FIELD_ERROR_STYLE : null) }}
                aria-invalid={!!dcReasonError}
                placeholder="e.g. No longer ordered, condition resolved…"
              />
              <FieldError message={dcReasonError} />
            </div>
            <div style={modalActionsStyle}>
              <button type="button" className={btn} onClick={() => { setDcTarget(null); setDcReasonError(''); }} disabled={busy}>Cancel</button>
              <button type="button" className={btnDanger} onClick={handleDiscontinue} disabled={busy}>
                {busy ? 'Saving…' : 'Discontinue'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const NAVY = '#1a3a5c';
const GREEN = '#0e7c4a';
const sectionHeaderStyle: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 };
const subStyle: React.CSSProperties = { fontSize: 13, color: '#64748b', margin: 0, maxWidth: 520, lineHeight: 1.5 };
const pendingBannerStyle: React.CSSProperties = { color: '#b45309', fontWeight: 600 };
const errorStyle: React.CSSProperties = { padding: '10px 12px', background: '#fff5f5', border: '1px solid #f5c6c6', color: '#c62828', borderRadius: 8, fontSize: 13.5, marginBottom: 12 };
const emptyStyle: React.CSSProperties = { padding: '24px 16px', textAlign: 'center', color: '#7f8c8d', fontSize: 14, background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 10 };
const groupTitleStyle: React.CSSProperties = { fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.6, color: '#64748b', margin: '0 0 6px' };
const listStyle: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 };
const taskRowStyle: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '12px 14px', background: 'white', border: '1px solid #e5e7eb', borderRadius: 10 };
const taskNameStyle: React.CSSProperties = { fontWeight: 600, fontSize: 14.5, color: '#1f2937', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' };
const taskMetaStyle: React.CSSProperties = { fontSize: 12.5, color: '#7f8c8d', marginTop: 3 };
const skilledChipStyle: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: '#eef4fb', color: NAVY, border: '1px solid #c8def5', whiteSpace: 'nowrap' };
const anyChipStyle: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: '#f1f5f1', color: '#3d6b47', border: '1px solid #d5e5d8', whiteSpace: 'nowrap' };
const approvedChipStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600, color: GREEN };
const pendingChipStyle: React.CSSProperties = { display: 'inline-block', fontSize: 11.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: '#fdf3e7', color: '#b45309', border: '1px solid #f0d9b8' };
const dcSummaryStyle: React.CSSProperties = { cursor: 'pointer', fontSize: 13.5, color: '#64748b', marginBottom: 8 };
const backdropStyle: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 };
const modalStyle: React.CSSProperties = { background: 'white', borderRadius: 12, padding: 20, width: '100%', maxWidth: 620, maxHeight: '86vh', display: 'flex', flexDirection: 'column' };
const modalTitleStyle: React.CSSProperties = { fontSize: 18, color: NAVY, margin: '0 0 4px' };
const modalSubStyle: React.CSSProperties = { fontSize: 13, color: '#64748b', margin: '0 0 12px' };
const catalogScrollStyle: React.CSSProperties = { overflowY: 'auto', flex: 1, paddingRight: 4 };
const catalogCatStyle: React.CSSProperties = { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: '#64748b', fontWeight: 700, margin: '0 0 6px' };
const catalogTaskStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 2px', fontSize: 13.5, color: '#1f2937', cursor: 'pointer' };
const inputStyle: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid #d0d7de', borderRadius: 8, fontSize: 13.5, fontFamily: 'inherit', boxSizing: 'border-box' };
// Site-standard select: custom chevron via withSelectChevron (a plain input
// style on a <select> keeps the mismatched native chevron).
const selectStyle: React.CSSProperties = withSelectChevron({ padding: '8px 10px', border: '1px solid #d0d7de', borderRadius: 8, fontSize: 13, fontFamily: 'inherit' });
const fieldLabelStyle: React.CSSProperties = { display: 'block', fontSize: 12.5, fontWeight: 600, color: '#374151', margin: '12px 0 5px' };
const editWarnStyle: React.CSSProperties = { fontSize: 12.5, color: '#b45309', margin: '10px 0 0' };
const modalActionsStyle: React.CSSProperties = { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 };
