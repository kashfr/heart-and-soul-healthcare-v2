'use client';

import AdminLoading from '@/app/(app)/admin/loading';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import FromVisitBanner from '@/components/FromVisitBanner';
import { btn, btnPrimary } from '@/components/buttons';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ClipboardList, Lock, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { AuthGuard } from '@/components/AuthGuard';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import SignatureCanvas, { type SignatureCanvasHandle } from '@/components/SignatureCanvas';
import { getPatient, getPatientClinical, type Patient } from '@/lib/patients';
import { getMarOrders } from '@/lib/mar';
import { describeFrequency } from '@/lib/marShared';
import { getCareTasks, compareCareTasks, type CareTask } from '@/lib/careTasks';
import CarePlanSection from '../../CarePlanSection';
import { discardServicePlanDraft, fetchServicePlanDraft, getServicePlans, postServicePlan, saveServicePlanDraft } from '@/lib/servicePlans';
import { formatDateUS } from '@/lib/dateFormat';
import { escortToField, firstErrorKey, FieldError, FIELD_ERROR_STYLE, FIELD_ERROR_WRAP_STYLE } from '@/lib/formEscort';
import {
  dayHours,
  DEVELOPED_WITH,
  draftFromPlan,
  EMPTY_SERVICE_PLAN_INPUT,
  hoursLabel,
  medicationsText,
  PLAN_DAYS,
  PLAN_METHODS,
  CAREGIVER_SIGNERS,
  isGappPlan,
  planTaskLine,
  planTypeLabel,
  suggestedVisitLength,
  weeklyHours,
  SERVICE_PLAN_ERROR_ORDER,
  SERVICE_PLAN_FIELD_LABEL,
  SERVICE_PLAN_MAX_GOALS,
  SERVICE_TYPES,
  SPECIAL_DIETS,
  validateServicePlan,
  validateDraftForSigning,
  pendingTasksMessage,
  type ServicePlanDraft,
  type PlanDayKey,
  type PlanTask,
  type ServicePlanErrorKey,
  type ServicePlanFieldErrors,
  type ServicePlanInput,
  type YesNo,
} from '@/lib/servicePlanShared';

const fieldId = (k: string) => `sp-field-${k}`;

function todayAgencyISO(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/**
 * Write and sign a Service Plan for one client. Supervisors and admins. A new
 * plan starts from the client's newest plan when there is one (a revision),
 * otherwise from the client record and the MAR. Either way the plan is signed
 * with the client's approved task list as it stands today: the tasks stay one
 * list (the one staff chart on every progress note), and the plan keeps a
 * dated copy. Signing files the PDF under the client's Documents.
 */
export default function NewServicePlanPage() {
  return (
    <AuthGuard allow={['admin', 'supervisor', 'nurse']}>
      <Suspense fallback={<AdminLoading />}>
        <Inner />
      </Suspense>
    </AuthGuard>
  );
}

function Inner() {
  const params = useParams<{ patientId: string }>();
  const patientId = String(params.patientId || '');
  const fromPlanId = useSearchParams().get('from') || '';
  const { user, profile } = useAuth();
  const { isViewingAs } = useEffectiveUser();

  const [patient, setPatient] = useState<Patient | null | undefined>(undefined);
  const [marText, setMarText] = useState('');
  // Active tasks still waiting for approval. They are not on the plan until
  // approved, so signing waits for them (the server checks the same).
  const [pendingTasks, setPendingTasks] = useState(0);
  const [hadTasksAtStart, setHadTasksAtStart] = useState(true);
  const [startedFrom, setStartedFrom] = useState<{ id: string; signedDate: string; by: string } | null>(null);
  const [form, setForm] = useState<ServicePlanInput | null>(null);
  const [errors, setErrors] = useState<ServicePlanFieldErrors>({});
  const [showErrors, setShowErrors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [done, setDone] = useState<{ id: string; filed: boolean } | null>(null);
  // Nurses prepare the draft; a supervisor or admin signs it.
  const canSign = profile?.role === 'admin' || profile?.role === 'supervisor';
  const [draft, setDraft] = useState<ServicePlanDraft | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftNote, setDraftNote] = useState('');
  const [sent, setSent] = useState(false);
  const sigRef = useRef<SignatureCanvasHandle>(null);
  const cgSigRef = useRef<SignatureCanvasHandle>(null);

  const signer = useMemo(
    () => ({ name: profile?.displayName || user?.email || '', credentials: profile?.credential || '' }),
    [profile?.displayName, profile?.credential, user?.email],
  );

  useEffect(() => {
    if (!patientId || !user?.uid) return;
    let cancelled = false;
    (async () => {
      const [p, c, orders, tasks, plans, saved] = await Promise.all([
        getPatient(patientId),
        getPatientClinical(patientId),
        getMarOrders(patientId),
        getCareTasks(patientId).catch(() => []),
        getServicePlans(patientId).catch(() => []),
        // An explicit "revise from this plan" starts over; otherwise pick up the working draft.
        fromPlanId ? Promise.resolve(null) : fetchServicePlanDraft(patientId).catch(() => null),
      ]);
      if (cancelled) return;
      setPatient(p);
      const meds = medicationsText(
        orders
          .filter((o) => o.status === 'active')
          .map((o) => ({ medName: o.medName, dose: o.dose, units: o.units, route: o.route, frequency: describeFrequency(o) })),
      );
      const approved = approvedTasks(tasks);
      setMarText(meds);
      setPendingTasks(pendingCount(tasks));
      setHadTasksAtStart(tasks.some((t) => t.status === 'active'));
      if (saved) {
        const revised = saved.input.revisesPlanId ? plans.find((x) => x.id === saved.input.revisesPlanId) || null : null;
        if (revised) setStartedFrom({ id: revised.id, signedDate: revised.signedDate, by: revised.createdByName });
        setDraft(saved);
        setForm({
          ...saved.input,
          // Signed with today's approved task list and the client's program as it stands.
          tasks: approved,
          program: p?.program || '',
          supervisorName: canSign ? signer.name : '',
          supervisorCredentials: canSign ? signer.credentials : '',
        });
        return;
      }
      const base = fromPlanId ? plans.find((x) => x.id === fromPlanId) || null : plans[0] || null;
      if (base) {
        setStartedFrom({ id: base.id, signedDate: base.signedDate, by: base.createdByName });
        // A revision is signed with today's approved task list, not the list
        // the earlier plan was signed with.
        const draft = draftFromPlan(base, signer);
        setForm({
          ...draft,
          tasks: approved,
          // The earlier form listed the tasks inside the description. They
          // now print from the task list, so drop those lines and keep the rest.
          descriptionOfServices: base.formRev >= 2 ? draft.descriptionOfServices : withoutTaskLines(draft.descriptionOfServices, approved),
          physicianName: draft.physicianName || c?.physicianName || '',
          program: p?.program || '',
        });
      } else {
        setForm({
          ...EMPTY_SERVICE_PLAN_INPUT,
          patientId,
          address: [p?.street, p?.city, p?.state, p?.zip].filter(Boolean).join(', '),
          diagnosis: p?.diagnosis || '',
          allergies: c?.allergies || '',
          nutritionalNeeds: c?.diet || '',
          medications: meds,
          tasks: approved,
          physicianName: c?.physicianName || '',
          program: p?.program || '',
          supervisorName: signer.name,
          supervisorCredentials: signer.credentials,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
    // The signer is stable once the profile loads; re-running on it would wipe typed text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, user?.uid, fromPlanId]);

  const set = <K extends keyof ServicePlanInput>(k: K, v: ServicePlanInput[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    if (errors[k as ServicePlanErrorKey]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const toggle = (k: 'serviceTypes' | 'specialDiets' | 'developedWith', v: string) => {
    if (!form) return;
    const cur = form[k] as string[];
    set(k, (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]) as never);
  };
  const setDay = (day: PlanDayKey, k: 'in' | 'out', v: string) => {
    if (!form) return;
    set('schedule', { ...form.schedule, [day]: { ...form.schedule[day], [k]: v } });
    if (errors.schedule) setErrors((e) => ({ ...e, schedule: undefined }));
  };
  const copyDayToWeekdays = () => {
    if (!form) return;
    const src = PLAN_DAYS.map((d) => form.schedule[d.key]).find((d) => d.in && d.out);
    if (!src) return;
    const next = { ...form.schedule };
    for (const k of ['mon', 'tue', 'wed', 'thu', 'fri'] as const) next[k] = { ...src };
    set('schedule', next);
  };
  // The Tasks step edits the client's one task list in place. Every change
  // flows straight into the plan: it is signed with the approved tasks.
  const onTasksChange = useCallback((all: CareTask[]) => {
    const approved = approvedTasks(all);
    setForm((f) => (f ? { ...f, tasks: approved } : f));
    setPendingTasks(pendingCount(all));
    setErrors((e) => (e.descriptionOfServices ? { ...e, descriptionOfServices: undefined } : e));
  }, []);
  const setGoal = (i: number, k: 'goal' | 'objective' | 'targetDate', v: string) => {
    if (!form) return;
    const goals = form.goals.map((g, j) => (j === i ? { ...g, [k]: v } : g));
    set('goals', goals);
  };

  const submit = async () => {
    if (!form) return;
    if (pendingTasks > 0) {
      setSubmitError(pendingTasksMessage(pendingTasks));
      escortToField('plan-tasks');
      return;
    }
    const e = validateServicePlan(form);
    setErrors(e);
    setShowErrors(true);
    if (Object.keys(e).length) {
      const first = firstErrorKey(SERVICE_PLAN_ERROR_ORDER, e);
      if (first) escortToField(fieldId(first));
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      setDone(await postServicePlan(form));
    } catch (err) {
      const withFields = err as Error & { fields?: ServicePlanFieldErrors };
      if (withFields.fields) {
        setErrors(withFields.fields);
        const first = firstErrorKey(SERVICE_PLAN_ERROR_ORDER, withFields.fields);
        if (first) escortToField(fieldId(first));
      }
      setSubmitError(withFields.message || 'The service plan could not be saved.');
      setSubmitting(false);
    }
  };

  const saveDraft = async (ready: boolean) => {
    if (!form) return;
    if (ready) {
      const e = validateDraftForSigning(form, { pendingTasks });
      setErrors(e);
      setShowErrors(true);
      if (Object.keys(e).length) {
        const first = firstErrorKey(SERVICE_PLAN_ERROR_ORDER, e);
        if (first) escortToField(fieldId(first));
        return;
      }
    }
    setSavingDraft(true);
    setSubmitError('');
    setDraftNote('');
    try {
      const d = await saveServicePlanDraft(form, ready);
      setDraft(d);
      if (ready && !canSign) setSent(true);
      else setDraftNote(`Draft saved ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. It is not a Service Plan until a supervisor signs it.`);
    } catch (err) {
      const withFields = err as Error & { fields?: ServicePlanFieldErrors };
      if (withFields.fields) {
        setErrors(withFields.fields);
        setShowErrors(true);
        const first = firstErrorKey(SERVICE_PLAN_ERROR_ORDER, withFields.fields);
        if (first) escortToField(fieldId(first));
      }
      setSubmitError(withFields.message || 'The draft could not be saved.');
    } finally {
      setSavingDraft(false);
    }
  };
  const discardDraft = async () => {
    if (!draft || !window.confirm('Discard this draft? What was typed in it is removed. The signed plans on file are not affected.')) return;
    try {
      await discardServicePlanDraft(patientId);
      window.location.assign(`/admin/clients/${patientId}?tab=serviceplan`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'The draft could not be discarded.');
    }
  };

  if (!user || !profile) return null;
  if (sent) {
    return (
      <div style={containerStyle}>
        <div className="portal-page-width">
          <div style={{ ...cardStyle, textAlign: 'center', padding: '32px 24px' }}>
            <CheckCircle2 size={40} color="#27ae60" />
            <h1 style={{ ...titleStyle, fontSize: 24, marginTop: 10 }}>Draft Sent to the Supervisor</h1>
            <p style={{ color: '#5c6b7a', lineHeight: 1.55, maxWidth: 560, margin: '8px auto 0' }}>
              The supervisors have been notified. The draft becomes the Service Plan for {patient?.name || 'this client'} when a supervisor reviews and signs it. Until then the plan on file stays in effect.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
              <Link href={`/admin/clients/${patientId}?tab=serviceplan`} className={btnPrimary}>Back to the Service Plan</Link>
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (isViewingAs) {
    return (
      <div style={containerStyle}><div className="portal-page-width"><div style={noticeStyle}><AlertTriangle size={16} /> View-as sessions are read-only. Exit View-As to write a service plan.</div></div></div>
    );
  }
  if (patient === null) {
    return (
      <div style={containerStyle}><div className="portal-page-width"><div style={noticeStyle}><AlertTriangle size={16} /> That client was not found.</div></div></div>
    );
  }
  if (done) {
    return (
      <div style={containerStyle}>
        <div className="portal-page-width">
          <div style={{ ...cardStyle, textAlign: 'center', padding: '32px 24px' }}>
            <CheckCircle2 size={40} color="#27ae60" />
            <h1 style={{ ...titleStyle, fontSize: 24, marginTop: 10 }}>Service Plan Signed</h1>
            <p style={{ color: '#5c6b7a', lineHeight: 1.55, maxWidth: 560, margin: '8px auto 0' }}>
              {done.filed
                ? `The signed plan is now the current service plan for ${patient?.name || 'this client'} and the PDF is filed under Documents as "Service Plan".`
                : `The signed plan is saved as the current service plan for ${patient?.name || 'this client'}, but the PDF could not be filed under Documents. Open the plan and download the PDF to file it by hand.`}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
              <Link href={`/admin/clients/${patientId}?tab=serviceplan`} className={btnPrimary}>View Service Plan</Link>
              <Link href={`/admin/clients/${patientId}`} className={btn}>Back to {patient?.name || 'Client'}</Link>
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (!form || patient === undefined) {
    return <div style={containerStyle}><div className="portal-page-width"><PortalLoadingPanel label="Loading service plan…" /></div></div>;
  }

  const fe = (k: ServicePlanErrorKey) => (showErrors ? errors[k] : undefined);
  const hi = (k: ServicePlanErrorKey): CSSProperties => (fe(k) ? FIELD_ERROR_STYLE : {});
  const gapp = isGappPlan(form);
  const signerWord = form.caregiverSignerType === 'dfcs' ? 'DFCS representative' : 'Caregiver';
  const errorList = showErrors ? SERVICE_PLAN_ERROR_ORDER.filter((k) => errors[k]) : [];
  const usedGoalRows = form.goals.length;
  const nursing = form.serviceTypes.includes('nursing');
  const totalHours = weeklyHours(form.schedule);
  const visitSuggestion = suggestedVisitLength(form.schedule);
  const firstTaskStep = !startedFrom && !hadTasksAtStart;

  return (
    <div style={containerStyle}>
      <div className="portal-page-width">
        <header style={{ marginBottom: 18 }}>
          <p style={kickerStyle}>Care Planning</p>
          <h1 style={titleStyle}><ClipboardList size={22} style={{ verticalAlign: -3, marginRight: 8 }} />{canSign ? '' : 'Draft: '}{startedFrom ? 'Revise the Service Plan' : 'Write the Service Plan'}</h1>
          <p style={subtitleStyle}>
            {startedFrom
              ? `Started from the plan signed ${formatDateUS(startedFrom.signedDate)}${startedFrom.by ? ` by ${startedFrom.by}` : ''}. Change what has changed; signing files a new plan and keeps the earlier one on record.`
              : 'The plan is prefilled from the client record, the MAR and the approved task list. Complete every line; signing files the PDF under Documents.'}
          </p>
          <p style={{ ...subtitleStyle, marginTop: 2 }}>Plan type: <strong>{planTypeLabel({ revisesPlanId: startedFrom?.id || '' })}</strong>. Plan date: <strong>{formatDateUS(todayAgencyISO())}</strong> (the day it is signed).</p>
        </header>

        <FromVisitBanner what="write or revise the service plan with the family" />
        {errorList.length > 0 && (
          <div style={{ ...noticeStyle, flexDirection: 'column', alignItems: 'flex-start' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><AlertTriangle size={16} /> {errorList.length === 1 ? 'One field needs attention:' : `${errorList.length} fields need attention:`}</div>
            <ul style={{ margin: '4px 0 0 24px', padding: 0, fontWeight: 500 }}>
              {errorList.map((k) => (
                <li key={k}><button type="button" style={errorLinkStyle} onClick={() => escortToField(fieldId(k))}>{SERVICE_PLAN_FIELD_LABEL[k]}</button>: {errors[k]}</li>
              ))}
            </ul>
          </div>
        )}
        {draft && (
          <div style={draftBoxStyle} role="status">
            <div style={{ flex: '1 1 300px' }}>
              <strong>{draft.status === 'ready' ? 'Draft ready for supervisor signature.' : 'Working draft.'}</strong>{' '}
              Started by {draft.startedByName || 'staff'}; last saved by {draft.updatedByName || 'staff'}{draft.updatedAt ? ` on ${new Date(draft.updatedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}.
              {canSign ? ' Review every line, make any changes, then sign. Your signature makes it the plan.' : ' A supervisor signs it.'}
            </div>
            {(canSign || draft.startedByUid === user.uid) && <button type="button" style={linkBtnStyle} onClick={() => void discardDraft()}>Discard Draft</button>}
          </div>
        )}
        {!canSign && !draft && (
          <div style={draftBoxStyle} role="status">
            <div>You are preparing a draft. Save it as you go, then send it to the supervisor, who reviews and signs it. Nothing is filed until then.</div>
          </div>
        )}
        {submitError && <div style={noticeStyle}><AlertTriangle size={16} /> {submitError}</div>}

        <section id="plan-tasks" style={cardStyle}>
          <h2 style={sectionTitleStyle}>{firstTaskStep ? "Step 1: Add This Client's Tasks" : 'Tasks Staff Perform'}</h2>
          <p style={{ ...hintStyle, margin: '-6px 0 12px' }}>
            {firstTaskStep
              ? 'Start here. Pick the tasks staff perform for this client from the catalog (or type one that is not listed). Approved tasks print on the plan and appear on every progress note.'
              : 'This is the client\u2019s task list, the same one staff chart on every progress note. Changes here are saved right away, and the plan is signed with the approved tasks.'}
            {canSign ? '' : ' Tasks you add stay pending until the supervisor approves them when signing.'}
          </p>
          <CarePlanSection patientId={patientId} canApprove={canSign} canManage={canSign} onTasksChange={onTasksChange} />
          {canSign && pendingTasks > 0 && (
            <div style={{ ...noticeStyle, marginTop: 12, marginBottom: 0 }} role="status">
              <AlertTriangle size={16} /> {pendingTasks === 1 ? 'One task is' : `${pendingTasks} tasks are`} waiting for your approval. Approve or remove {pendingTasks === 1 ? 'it' : 'them'} before signing; pending tasks are not on the plan.
            </div>
          )}
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Client</h2>
          <div style={lockedBoxStyle}>
            <Lock size={14} style={{ flexShrink: 0, marginTop: 2, color: '#5c6b7a' }} />
            <div>
              <strong>{patient?.name}</strong>{patient?.dob ? `, DOB ${formatDateUS(patient.dob)}` : ''}
              <div style={hintStyle}>Name and date of birth come from the client record.</div>
            </div>
          </div>
          <Field id={fieldId('address')} label="Address *" error={fe('address')}>
            <input style={{ ...inputStyle, ...hi('address') }} value={form.address} onChange={(e) => set('address', e.target.value)} placeholder="Street, city, state ZIP" />
          </Field>
          <div style={rowStyle}>
            <Field label="Responsible party or legal guardian" hint="Leave blank when the client is their own responsible party.">
              <input style={inputStyle} value={form.responsiblePartyName} onChange={(e) => set('responsiblePartyName', e.target.value)} />
            </Field>
            <Field label="Relationship to client">
              <input style={inputStyle} value={form.responsiblePartyRelationship} onChange={(e) => set('responsiblePartyRelationship', e.target.value)} placeholder="e.g. Mother, legal guardian" />
            </Field>
          </div>
          <Field id={fieldId('diagnosis')} label="Diagnosis *" error={fe('diagnosis')}>
            <input style={{ ...inputStyle, ...hi('diagnosis') }} value={form.diagnosis} onChange={(e) => set('diagnosis', e.target.value)} />
          </Field>
          <Field id={fieldId('functionalLimitations')} label="Client functional limitations *" error={fe('functionalLimitations')} hint="What the client cannot do alone: mobility, transfers, feeding, toileting, communication, and so on.">
            <textarea style={{ ...textareaStyle, ...hi('functionalLimitations') }} value={form.functionalLimitations} onChange={(e) => set('functionalLimitations', e.target.value)} />
          </Field>
          <Field id={fieldId('cognitiveStatus')} label="Cognitive and emotional status *" error={fe('cognitiveStatus')} hint="Orientation, memory, ability to make needs known, mood, anxiety, and so on.">
            <textarea style={{ ...textareaStyle, minHeight: 70, ...hi('cognitiveStatus') }} value={form.cognitiveStatus} onChange={(e) => set('cognitiveStatus', e.target.value)} />
          </Field>
          <Field label="Behaviors that may interfere with delivering services">
            <textarea style={{ ...textareaStyle, minHeight: 70 }} value={form.behaviors} onChange={(e) => set('behaviors', e.target.value)} />
          </Field>
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Services</h2>
          <div id={fieldId('serviceTypes')} style={fieldStyle}>
            <span style={labelStyle}>Types of services required *</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...(fe('serviceTypes') ? FIELD_ERROR_WRAP_STYLE : null) }}>
              {SERVICE_TYPES.map((t) => (
                <button key={t.key} type="button" aria-pressed={form.serviceTypes.includes(t.key)} style={form.serviceTypes.includes(t.key) ? chipActiveStyle : chipStyle} onClick={() => toggle('serviceTypes', t.key)}>
                  {t.label}
                </button>
              ))}
            </div>
            <FieldError message={fe('serviceTypes')} />
          </div>
          <div style={rowStyle}>
            <Field id={fieldId('nutritionalNeeds')} label="Nutritional needs *" error={fe('nutritionalNeeds')}>
              <input style={{ ...inputStyle, ...hi('nutritionalNeeds') }} value={form.nutritionalNeeds} onChange={(e) => set('nutritionalNeeds', e.target.value)} placeholder='e.g. Regular diet, encourage fluids, or "None"' />
            </Field>
            <Field id={fieldId('allergies')} label="Allergies *" error={fe('allergies')}>
              <input style={{ ...inputStyle, ...hi('allergies') }} value={form.allergies} onChange={(e) => set('allergies', e.target.value)} placeholder='e.g. Penicillin, or "No known allergies"' />
            </Field>
          </div>
          <div style={rowStyle}>
            <Field id={fieldId('startOfServiceDate')} label="Start of service date *" error={fe('startOfServiceDate')}>
              <input type="date" style={{ ...inputStyle, ...hi('startOfServiceDate') }} value={form.startOfServiceDate} onChange={(e) => set('startOfServiceDate', e.target.value)} />
            </Field>
            <Field id={fieldId('expectedDuration')} label="Expected duration of services *" error={fe('expectedDuration')}>
              <input style={{ ...inputStyle, ...hi('expectedDuration') }} value={form.expectedDuration} onChange={(e) => set('expectedDuration', e.target.value)} placeholder="e.g. Ongoing, reviewed every 62 days" />
            </Field>
          </div>

          <div id={fieldId('schedule')} style={fieldStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <span style={labelStyle}>Expected times and frequency of service delivery *</span>
              <button type="button" style={linkBtnStyle} onClick={copyDayToWeekdays}>Copy the First Day to Monday Through Friday</button>
            </div>
            <div style={{ ...schedGridStyle, ...(fe('schedule') ? FIELD_ERROR_WRAP_STYLE : null) }}>
              <span style={schedHeadStyle}>Day</span>
              <span style={schedHeadStyle}>Time in</span>
              <span style={schedHeadStyle}>Time out</span>
              <span style={schedHeadStyle}>Hours</span>
              {PLAN_DAYS.map((d) => {
                const hrs = dayHours(form.schedule[d.key]);
                return (
                  <div key={d.key} style={{ display: 'contents' }}>
                    <span style={schedDayStyle} title={d.name}>{d.label}</span>
                    <input type="time" aria-label={`${d.name} time in`} style={timeInputStyle} value={form.schedule[d.key].in} onChange={(e) => setDay(d.key, 'in', e.target.value)} />
                    <input type="time" aria-label={`${d.name} time out`} style={timeInputStyle} value={form.schedule[d.key].out} onChange={(e) => setDay(d.key, 'out', e.target.value)} />
                    <span style={schedHoursStyle}>{hrs ? hoursLabel(hrs) : ''}</span>
                  </div>
                );
              })}
              <span style={{ ...schedDayStyle, fontWeight: 700, gridColumn: '1 / 4' }}>Total hours per week</span>
              <span style={{ ...schedHoursStyle, fontWeight: 700 }}>{hoursLabel(totalHours)}</span>
            </div>
            {!fe('schedule') && <span style={hintStyle}>Leave a day blank when no service is scheduled. A time out earlier than the time in means the shift ends the next day.</span>}
            <FieldError message={fe('schedule')} />
          </div>
          <div style={rowStyle}>
            <Field
              id={fieldId('visitLength')}
              label="Time staff remain in the home per visit *"
              error={fe('visitLength')}
            >
              <input style={{ ...inputStyle, ...hi('visitLength') }} value={form.visitLength} onChange={(e) => set('visitLength', e.target.value)} placeholder="e.g. 8 hours per visit" />
              {visitSuggestion && visitSuggestion !== form.visitLength ? <button type="button" style={{ ...linkBtnStyle, alignSelf: 'flex-start' }} onClick={() => set('visitLength', visitSuggestion)}>Use &quot;{visitSuggestion}&quot; from the schedule</button> : null}
            </Field>
            <Field label="Schedule notes (optional)">
              <input style={inputStyle} value={form.scheduleNotes} onChange={(e) => set('scheduleNotes', e.target.value)} placeholder="e.g. School days only; split shift on Wednesdays" />
            </Field>
          </div>

          <div style={fieldStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <span style={labelStyle}>Specific tasks staff perform ({form.tasks.length})</span>
              <button type="button" style={linkBtnStyle} onClick={() => escortToField('plan-tasks')}>Change the Tasks</button>
            </div>
            <div style={taskBoxStyle}>
              {form.tasks.length === 0 ? (
                <span style={hintStyle}>{pendingTasks > 0 ? 'No approved tasks yet. Tasks waiting for approval are listed here once approved.' : 'No tasks yet. Add them in the Tasks step at the top, or describe the services below.'}</span>
              ) : (
                <ol style={{ margin: 0, paddingLeft: 20 }}>
                  {form.tasks.map((t, i) => (
                    <li key={i} style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                      <strong>{t.name}</strong>{t.frequency ? ` (${t.frequency})` : ''}{t.instructions ? `: ${t.instructions}` : ''}
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <span style={hintStyle}>
              This is how the tasks print on the plan: the approved tasks from the Tasks step at the top.
            </span>
          </div>
          <Field
            id={fieldId('descriptionOfServices')}
            label={form.tasks.length > 0 ? 'Description of services (anything the task list does not say)' : 'Description of services to be provided *'}
            error={fe('descriptionOfServices')}
          >
            <textarea style={{ ...textareaStyle, minHeight: 90, ...hi('descriptionOfServices') }} value={form.descriptionOfServices} onChange={(e) => set('descriptionOfServices', e.target.value)} />
          </Field>
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Diet and Personal Care</h2>
          <YesNoField id={fieldId('regularDiet')} label="Regular diet *" value={form.regularDiet} error={fe('regularDiet')} onChange={(v) => set('regularDiet', v)} />
          <div style={fieldStyle}>
            <span style={labelStyle}>Special diet</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {SPECIAL_DIETS.map((t) => (
                <button key={t.key} type="button" aria-pressed={form.specialDiets.includes(t.key)} style={form.specialDiets.includes(t.key) ? chipActiveStyle : chipStyle} onClick={() => toggle('specialDiets', t.key)}>
                  {t.label}
                </button>
              ))}
              <input style={{ ...inputStyle, width: 'auto', flex: '1 1 200px' }} value={form.specialDietOther} onChange={(e) => set('specialDietOther', e.target.value)} placeholder="Other special diet" aria-label="Other special diet" />
            </div>
          </div>
          <div style={rowStyle}>
            <Field label="Special treatments">
              <input style={inputStyle} value={form.specialTreatments} onChange={(e) => set('specialTreatments', e.target.value)} placeholder="e.g. Wound care, tube feeding" />
            </Field>
            <Field label="Special equipment">
              <input style={inputStyle} value={form.specialEquipment} onChange={(e) => set('specialEquipment', e.target.value)} placeholder="e.g. Hoyer lift, wheelchair, oxygen" />
            </Field>
          </div>
          <div style={rowStyle}>
            <YesNoField id={fieldId('tubBath')} label="Tub bath *" value={form.tubBath} error={fe('tubBath')} onChange={(v) => set('tubBath', v)} />
            <YesNoField id={fieldId('shower')} label="Shower *" value={form.shower} error={fe('shower')} onChange={(v) => set('shower', v)} />
            <YesNoField id={fieldId('bedBath')} label="Bed bath *" value={form.bedBath} error={fe('bedBath')} onChange={(v) => set('bedBath', v)} />
            <YesNoField id={fieldId('lotionToBack')} label="Applying lotion to back *" value={form.lotionToBack} error={fe('lotionToBack')} onChange={(v) => set('lotionToBack', v)} />
          </div>
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Goals and Objectives *</h2>
          <div id={fieldId('goals')} style={fe('goals') ? FIELD_ERROR_WRAP_STYLE : undefined}>
            {form.goals.map((g, i) => (
              <div key={i} style={goalRowStyle}>
                <label style={goalCellStyle}>
                  <span style={labelStyle}>Goal {i + 1}</span>
                  <textarea style={{ ...textareaStyle, minHeight: 56 }} value={g.goal} onChange={(e) => setGoal(i, 'goal', e.target.value)} aria-label={`Goal ${i + 1}`} placeholder="e.g. Client will remain free of skin breakdown" />
                </label>
                <label style={goalCellStyle}>
                  <span style={labelStyle}>Measurable objective</span>
                  <textarea style={{ ...textareaStyle, minHeight: 56 }} value={g.objective} onChange={(e) => setGoal(i, 'objective', e.target.value)} aria-label={`Objective ${i + 1}`} placeholder="e.g. Reposition every 2 hours; inspect skin each visit" />
                </label>
                <label style={{ ...goalCellStyle, flex: '0 1 160px' }}>
                  <span style={labelStyle}>Target date{nursing ? ' *' : ''}</span>
                  <input type="date" style={inputStyle} value={g.targetDate || ''} onChange={(e) => setGoal(i, 'targetDate', e.target.value)} aria-label={`Target date ${i + 1}`} />
                </label>
                <button
                  type="button"
                  style={{ ...linkBtnStyle, alignSelf: 'center', padding: 8, visibility: usedGoalRows > 1 ? 'visible' : 'hidden' }}
                  aria-label={`Remove goal ${i + 1}`}
                  onClick={() => set('goals', form.goals.filter((_, j) => j !== i))}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {form.goals.length < SERVICE_PLAN_MAX_GOALS && (
              <button type="button" style={linkBtnStyle} onClick={() => set('goals', [...form.goals, { goal: '', objective: '', targetDate: '' }])}><Plus size={14} /> Add a Goal</button>
            )}
          </div>
          <FieldError message={fe('goals')} />
          {nursing && !fe('goals') && <span style={hintStyle}>Goals for nursing services must be specific, measurable and time referenced.</span>}
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Medications and Discharge</h2>
          <Field
            id={fieldId('medications')}
            label="Medications *"
            error={fe('medications')}
            hint='One per line, as on the MAR. Write "None" if the client takes none.'
            action={marText ? <button type="button" style={linkBtnStyle} onClick={() => set('medications', marText)}><RefreshCw size={12} /> Refresh from the MAR</button> : null}
          >
            <textarea style={{ ...textareaStyle, minHeight: 110, ...hi('medications') }} value={form.medications} onChange={(e) => set('medications', e.target.value)} />
          </Field>
          {nursing && (
            <div style={rowStyle}>
              <Field id={fieldId('physicianName')} label="Physician whose orders are on file *" error={fe('physicianName')}>
                <input style={{ ...inputStyle, ...hi('physicianName') }} value={form.physicianName} onChange={(e) => set('physicianName', e.target.value)} />
              </Field>
              <Field id={fieldId('physicianOrdersDate')} label="Physician orders dated *" error={fe('physicianOrdersDate')}>
                <input type="date" style={{ ...inputStyle, ...hi('physicianOrdersDate') }} value={form.physicianOrdersDate} onChange={(e) => set('physicianOrdersDate', e.target.value)} />
              </Field>
            </div>
          )}
          <Field id={fieldId('dischargePlans')} label="Discharge plans *" error={fe('dischargePlans')} hint="What ends services and what happens then: goals met, move to a facility, family assumes care, and so on.">
            <textarea style={{ ...textareaStyle, minHeight: 80, ...hi('dischargePlans') }} value={form.dischargePlans} onChange={(e) => set('dischargePlans', e.target.value)} />
          </Field>
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Plan Development</h2>
          <p style={{ ...hintStyle, margin: '-6px 0 10px' }}>
            State rules call for the plan to be written with the client and the responsible party, and for nursing services the client&apos;s personal physician. The client or guardian does not sign the Service Plan; this section is the record that they took part.
          </p>
          <label style={checkRowStyle}>
            <input type="checkbox" checked={form.participationDeclined} onChange={(e) => set('participationDeclined', e.target.checked)} />
            <span>The client or responsible party declined to take part in planning</span>
          </label>
          {form.participationDeclined ? (
            <Field id={fieldId('declinedReason')} label="Who declined, and why *" error={fe('declinedReason')}>
              <textarea style={{ ...textareaStyle, minHeight: 70, ...hi('declinedReason') }} value={form.declinedReason} onChange={(e) => set('declinedReason', e.target.value)} />
            </Field>
          ) : (
            <>
              <div id={fieldId('developedWith')} style={fieldStyle}>
                <span style={labelStyle}>Who took part *</span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...(fe('developedWith') ? FIELD_ERROR_WRAP_STYLE : null) }}>
                  {DEVELOPED_WITH.map((t) => (
                    <button key={t.key} type="button" aria-pressed={form.developedWith.includes(t.key)} style={form.developedWith.includes(t.key) ? chipActiveStyle : chipStyle} onClick={() => toggle('developedWith', t.key)}>
                      {t.label}
                    </button>
                  ))}
                </div>
                <FieldError message={fe('developedWith')} />
              </div>
              <Field id={fieldId('developedWithNotes')} label="Name and relationship of each participant *" error={fe('developedWithNotes')}>
                <input style={{ ...inputStyle, ...hi('developedWithNotes') }} value={form.developedWithNotes} onChange={(e) => set('developedWithNotes', e.target.value)} placeholder="e.g. Jane Doe, mother; Dr. Patel, physician" />
              </Field>
              <div style={rowStyle}>
                <Field id={fieldId('developedDate')} label="Date developed with them *" error={fe('developedDate')}>
                  <input type="date" style={{ ...inputStyle, ...hi('developedDate') }} value={form.developedDate} onChange={(e) => set('developedDate', e.target.value)} />
                </Field>
                <div id={fieldId('developedMethod')} style={fieldStyle}>
                  <span style={labelStyle}>How *</span>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...(fe('developedMethod') ? FIELD_ERROR_WRAP_STYLE : null) }}>
                    {PLAN_METHODS.map((m) => (
                      <button key={m.key} type="button" aria-pressed={form.developedMethod === m.key} style={form.developedMethod === m.key ? chipActiveStyle : chipStyle} onClick={() => set('developedMethod', m.key)}>
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <FieldError message={fe('developedMethod')} />
                </div>
              </div>
              <div id={fieldId('rightsExplained')} style={fieldStyle}>
                <label style={{ ...checkRowStyle, ...(fe('rightsExplained') ? FIELD_ERROR_WRAP_STYLE : null) }}>
                  <input type="checkbox" checked={form.rightsExplained} onChange={(e) => set('rightsExplained', e.target.checked)} />
                  <span>They were told of their right to take part in planning their care and to accept or refuse services *</span>
                </label>
                <FieldError message={fe('rightsExplained')} />
              </div>
            </>
          )}
          <Field label="Client or responsible party preferences (optional)">
            <textarea style={{ ...textareaStyle, minHeight: 60 }} value={form.clientPreferences} onChange={(e) => set('clientPreferences', e.target.value)} />
          </Field>
        </section>

        {gapp && (
          <section style={cardStyle}>
            <h2 style={sectionTitleStyle}>GAPP Nursing Care Plan</h2>
            <p style={{ ...hintStyle, margin: '-6px 0 10px' }}>
              This client is in GAPP. Signing files a Nursing Care Plan alongside the Service Plan (GAPP manual section 916): it names the teaching plan, reports progress on the goals, and is signed by the RN and the caregiver.
            </p>
            <div style={rowStyle}>
              <Field label="GAPP approval period starts (leave blank until approved)">
                <input type="date" style={inputStyle} value={form.gappPeriodStart} onChange={(e) => set('gappPeriodStart', e.target.value)} />
              </Field>
              <Field id={fieldId('gappPeriodEnd')} label="Approval period ends" error={fe('gappPeriodEnd')}>
                <input type="date" style={{ ...inputStyle, ...hi('gappPeriodEnd') }} value={form.gappPeriodEnd} onChange={(e) => set('gappPeriodEnd', e.target.value)} />
              </Field>
            </div>
            <Field id={fieldId('teachingPlan')} label="Teaching plan (Caregiver Skills Checklist in use, and what is being taught) *" error={fe('teachingPlan')}>
              <textarea style={{ ...textareaStyle, minHeight: 70, ...hi('teachingPlan') }} value={form.teachingPlan} onChange={(e) => set('teachingPlan', e.target.value)} placeholder="e.g. Caregiver Skills Checklist dated 12/01/2026, kept in the home. Teaching mother G-tube feeding and site care; return demonstration due by 01/15/2027." />
            </Field>
            <Field id={fieldId('goalProgress')} label={form.revisesPlanId ? 'Progress on the goals since the last plan *' : 'Progress on the goals (optional on a first plan)'} error={fe('goalProgress')}>
              <textarea style={{ ...textareaStyle, minHeight: 70, ...hi('goalProgress') }} value={form.goalProgress} onChange={(e) => set('goalProgress', e.target.value)} placeholder="For each goal: met, partly met, or not met, and what changes." />
            </Field>
          </section>
        )}

        {canSign ? (
        <>
        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>Supervisor Signature</h2>
          <div style={rowStyle}>
            <Field id={fieldId('supervisorName')} label="Supervisor printed name *" error={fe('supervisorName')}>
              <input style={{ ...inputStyle, ...hi('supervisorName') }} value={form.supervisorName} onChange={(e) => set('supervisorName', e.target.value)} />
            </Field>
            <Field id={fieldId('supervisorCredentials')} label="Credentials *" error={fe('supervisorCredentials')}>
              <input style={{ ...inputStyle, ...hi('supervisorCredentials') }} value={form.supervisorCredentials} onChange={(e) => set('supervisorCredentials', e.target.value)} placeholder="e.g. RN" />
            </Field>
          </div>
          <div id={fieldId('signature')} style={fieldStyle}>
            <span style={labelStyle}>Signature *</span>
            <div style={{ ...sigWrapStyle, ...(fe('signature') ? FIELD_ERROR_STYLE : null) }}>
              <SignatureCanvas
                ref={sigRef}
                className="service-plan-sig"
                onChange={(dataUrl) => set('signature', dataUrl)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span style={hintStyle}>Signed and dated {formatDateUS(todayAgencyISO())}. Sign with your finger or mouse.</span>
              <button type="button" style={linkBtnStyle} onClick={() => { sigRef.current?.clear(); set('signature', ''); }}>Clear Signature</button>
            </div>
            <FieldError message={fe('signature')} />
          </div>
        </section>

        <section style={cardStyle}>
          <h2 style={sectionTitleStyle}>{gapp ? 'Caregiver or DFCS Signature *' : 'Caregiver Signature (Optional)'}</h2>
          <p style={{ ...hintStyle, margin: '-6px 0 10px' }}>
            {gapp
              ? 'GAPP requires the caregiver to sign the nursing care plan with the RN (GAPP manual section 916). For a child in foster care, the DFCS county supervisor or designee signs.'
              : 'Only GAPP requires a caregiver signature. For other programs, leave this blank.'}
          </p>
          {gapp && (
            <div id={fieldId('caregiverSignerType')} style={fieldStyle}>
              <span style={labelStyle}>Who is signing *</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...(fe('caregiverSignerType') ? FIELD_ERROR_WRAP_STYLE : null) }}>
                {CAREGIVER_SIGNERS.map((c) => (
                  <button key={c.key} type="button" aria-pressed={form.caregiverSignerType === c.key} style={form.caregiverSignerType === c.key ? chipActiveStyle : chipStyle} onClick={() => set('caregiverSignerType', c.key)}>
                    {c.label}
                  </button>
                ))}
              </div>
              <FieldError message={fe('caregiverSignerType')} />
            </div>
          )}
          <div style={rowStyle}>
            <Field id={fieldId('caregiverName')} label={`${signerWord} printed name${gapp ? ' *' : ''}`} error={fe('caregiverName')}>
              <input style={{ ...inputStyle, ...hi('caregiverName') }} value={form.caregiverName} onChange={(e) => set('caregiverName', e.target.value)} />
            </Field>
            <Field id={fieldId('caregiverRelationship')} label={`${form.caregiverSignerType === 'dfcs' ? 'Title and county office' : 'Relationship to client'}${gapp ? ' *' : ''}`} error={fe('caregiverRelationship')}>
              <input style={{ ...inputStyle, ...hi('caregiverRelationship') }} value={form.caregiverRelationship} onChange={(e) => set('caregiverRelationship', e.target.value)} placeholder={form.caregiverSignerType === 'dfcs' ? 'e.g. Case Manager, Fulton County DFCS' : 'e.g. Mother'} />
            </Field>
          </div>
          <div id={fieldId('caregiverSignature')} style={fieldStyle}>
            <span style={labelStyle}>{signerWord} signature{gapp ? ' *' : ''}</span>
            <div style={{ ...sigWrapStyle, ...(fe('caregiverSignature') ? FIELD_ERROR_STYLE : null) }}>
              <SignatureCanvas ref={cgSigRef} className="service-plan-sig" onChange={(dataUrl) => set('caregiverSignature', dataUrl)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" style={linkBtnStyle} onClick={() => { cgSigRef.current?.clear(); set('caregiverSignature', ''); }}>Clear {signerWord} Signature</button>
            </div>
            <FieldError message={fe('caregiverSignature')} />
          </div>
        </section>

        </>
        ) : (
          <section style={cardStyle}>
            <h2 style={sectionTitleStyle}>Signatures</h2>
            <p style={{ ...hintStyle, margin: '-6px 0 0' }}>
              The supervisor signs this plan{gapp ? ', and the caregiver or DFCS representative signs with them,' : ''} after reviewing your draft. A draft carries no signature.
            </p>
          </section>
        )}
        {draftNote && <div style={{ ...draftBoxStyle, justifyContent: 'flex-end' }} role="status">{draftNote}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <Link href={`/admin/clients/${patientId}?tab=serviceplan`} className={btn}>Cancel</Link>
          <button type="button" className={btn} disabled={savingDraft || submitting} onClick={() => void saveDraft(false)}>{savingDraft ? 'Saving...' : 'Save Draft'}</button>
          {canSign ? (
            <button type="button" className={btnPrimary} disabled={submitting || savingDraft} onClick={() => void submit()}>{submitting ? 'Signing...' : 'Sign and File the Plan'}</button>
          ) : (
            <button type="button" className={btnPrimary} disabled={savingDraft} onClick={() => void saveDraft(true)}>Send to Supervisor</button>
          )}
        </div>
      </div>
      <style jsx global>{`.service-plan-sig { width: 100%; height: auto; display: block; touch-action: none; }`}</style>
    </div>
  );
}

function Field({ id, label, error, hint, action, children }: { id?: string; label: string; error?: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div id={id} style={fieldStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span style={labelStyle}>{label}</span>
        {action}
      </div>
      {children}
      {hint && !error ? <span style={hintStyle}>{hint}</span> : null}
      <FieldError message={error} />
    </div>
  );
}

function YesNoField({ id, label, value, error, onChange }: { id: string; label: string; value: YesNo | ''; error?: string; onChange: (v: YesNo) => void }) {
  return (
    <div id={id} style={fieldStyle}>
      <span style={labelStyle}>{label}</span>
      <div style={{ display: 'flex', gap: 8, ...(error ? FIELD_ERROR_WRAP_STYLE : null) }}>
        {(['yes', 'no'] as const).map((v) => (
          <button key={v} type="button" aria-pressed={value === v} style={value === v ? chipActiveStyle : chipStyle} onClick={() => onChange(v)}>
            {v === 'yes' ? 'Yes' : 'No'}
          </button>
        ))}
      </div>
      <FieldError message={error} />
    </div>
  );
}

const NAVY = '#1a3a5c';
const containerStyle: CSSProperties = { minHeight: '70vh', background: '#f5f7fa', paddingBlock: 32 };
const kickerStyle: CSSProperties = { fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#27ae60', margin: 0 };
const titleStyle: CSSProperties = { fontSize: 28, color: '#2c3e50', margin: '4px 0 0' };
const subtitleStyle: CSSProperties = { color: '#7f8c8d', fontSize: 14.5, marginTop: 6, lineHeight: 1.5 };
const cardStyle: CSSProperties = { background: 'white', border: '1px solid #e5e7eb', borderRadius: 12, padding: '16px 18px', marginBottom: 14 };
const sectionTitleStyle: CSSProperties = { fontSize: 15, fontWeight: 700, color: NAVY, margin: '0 0 12px' };
const rowStyle: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 };
const fieldStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12, minWidth: 0 };
const labelStyle: CSSProperties = { fontSize: 12.5, fontWeight: 600, color: '#5c6b7a' };
const hintStyle: CSSProperties = { fontSize: 12, color: '#8a949e', lineHeight: 1.4 };
const inputStyle: CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid #d0d7de', borderRadius: 6, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box', height: 40 };
const textareaStyle: CSSProperties = { ...inputStyle, height: 'auto', minHeight: 90, resize: 'vertical', lineHeight: 1.5 };
const noticeStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, background: '#fdeaea', color: '#b3261e', border: '1px solid #f0c8c4', borderRadius: 8, padding: '10px 14px', fontSize: 13.5, fontWeight: 600, marginBottom: 14 };
const errorLinkStyle: CSSProperties = { background: 'transparent', border: 'none', padding: 0, color: '#b3261e', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' };
const lockedBoxStyle: CSSProperties = { display: 'flex', gap: 8, alignItems: 'flex-start', background: '#f6f9fc', border: '1px solid #dbe3ec', borderRadius: 8, padding: '10px 12px', fontSize: 13.5, marginBottom: 12 };
const chipStyle: CSSProperties = { background: '#f1f5f9', color: '#475569', borderWidth: 1, borderStyle: 'solid', borderColor: '#e2e8f0', padding: '8px 14px', borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' };
const chipActiveStyle: CSSProperties = { ...chipStyle, background: '#e8eef4', color: NAVY, borderColor: NAVY };
const goalRowStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10, paddingBottom: 10, borderBottom: '1px solid #f1f3f5', alignItems: 'flex-start' };
const draftBoxStyle: CSSProperties = { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', background: '#f0f6ff', border: '1px solid #b9d2f0', borderRadius: 8, padding: '10px 12px', fontSize: 13.5, color: '#1a3a5c', lineHeight: 1.5, marginBottom: 14 };
const goalCellStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 220px', minWidth: 0 };
const schedGridStyle: CSSProperties = { display: 'grid', gridTemplateColumns: '44px minmax(0, 150px) minmax(0, 150px) 44px', gap: 6, alignItems: 'center', maxWidth: 440 };
const timeInputStyle: CSSProperties = { ...inputStyle, padding: '9px 6px', minWidth: 0 };
const schedHeadStyle: CSSProperties = { fontSize: 12, fontWeight: 600, color: '#8a949e' };
const schedDayStyle: CSSProperties = { fontSize: 13.5, color: '#2c3e50' };
const schedHoursStyle: CSSProperties = { fontSize: 13.5, color: '#2c3e50', textAlign: 'right' };
const taskBoxStyle: CSSProperties = { background: '#f6f9fc', border: '1px solid #dbe3ec', borderRadius: 8, padding: '10px 12px' };
const checkRowStyle: CSSProperties = { display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, color: '#2c3e50', marginBottom: 12, lineHeight: 1.45 };
const sigWrapStyle: CSSProperties = { border: '1px solid #d0d7de', borderRadius: 8, overflow: 'hidden', background: 'white' };
const linkBtnStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, background: 'transparent', border: 'none', color: NAVY, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0 };

/** Active tasks still waiting for approval. */
function pendingCount(tasks: CareTask[]): number {
  return tasks.filter((t) => t.status === 'active' && !t.approvedAt).length;
}

/** The approved, active tasks in display order, as the plan records them. */
function approvedTasks(tasks: Awaited<ReturnType<typeof getCareTasks>>): PlanTask[] {
  return tasks
    .filter((t) => t.status === 'active' && !!t.approvedAt)
    .sort(compareCareTasks)
    .map((t) => ({ name: t.name, frequency: t.frequency || '', instructions: t.instructions || '' }));
}

/** A description with any line that is just one of the tasks removed. */
function withoutTaskLines(text: string, tasks: PlanTask[]): string {
  const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const names = tasks.map((t) => key(t.name)).filter(Boolean);
  const lines = new Set(tasks.map((t) => key(planTaskLine(t))));
  return text
    .split(/\r?\n/)
    .filter((l) => !lines.has(key(l)) && !names.some((n) => key(l) === n || key(l).startsWith(n + ' ')))
    .join('\n')
    .trim();
}
