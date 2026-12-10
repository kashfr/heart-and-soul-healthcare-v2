'use client';

import RosterIdentity from '@/components/RosterIdentity';
import { isAssistantRole } from '@/lib/roles';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { backdropDismiss } from '@/lib/backdropDismiss';
import React, { useEffect, useMemo, useState } from 'react';
import { epicTrainingEnabled } from '@/lib/epicChart';
import { useViewAsGuard } from '@/components/ImpersonationProvider';
import { btn, btnDanger, btnPrimary, btnSm } from '@/components/buttons';
import styles from './Clients.module.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  UserPlus,
  AlertTriangle,
  Pill,
  Stethoscope,
  ChevronDown,
} from 'lucide-react';
import { formatUSPhone, isValidUSPhone } from '@/lib/phone';
import { arrayUnion, arrayRemove, doc, updateDoc } from 'firebase/firestore';
import { AuthGuard } from '@/components/AuthGuard';
import { AssistantAccessGate, useAssistantGrant } from '@/components/AssistantAccessGate';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import {
  Patient,
  PatientClinical,
  addPatient,
  getPatients,
  getPatientsForNurse,
  getPatientsForProgram,
  getPatientClinical,
  removePatient,
  savePatientClinical,
  updatePatient,
} from '@/lib/patients';
import {
  PROGRAMS,
  SERVICE_LEVELS,
  programOffersLevel,
  serviceLevelsFor,
  getProgram,
  getServiceLevel,
  matchesClassification,
  programLabel,
} from '@/lib/programs';
import { reconcilePatient, worstSeverity, type Finding } from '@/lib/reconcile';
import { getAllHoursAuthorizations } from '@/lib/hoursAuthorizations';
import { getDayHoursByPatientSince } from '@/lib/submissions';
import { addDaysISO, capOversightDayHours, emptyBucketDayHours, hoursFindings, monthStartISO, type BucketDayHours, type HoursAuthorization } from '@/lib/shiftHours';
import { db } from '@/lib/firebase';
import { authedFetch } from '@/lib/authedFetch';
import { applyFieldErrors, FieldError, FIELD_ERROR_STYLE } from '@/lib/formEscort';
import { baselinesToDraft, parseBaselineDraft, hasAnyBaseline, BASELINE_LABELS, BASELINE_LIMITS, type BaselineDraft } from '@/lib/vitalsBaselines';
import { VITAL_KEYS } from '@/lib/vitalRanges';
import { resolveCareTeamMembers, type CareTeamStaff } from '@/lib/careTeam';

const checkLabels = {
  all: 'All clients',
  flagged: 'All flagged',
  error: 'Needs correction',
  warn: 'Worth a look',
  clear: 'No action needed',
} as const;
type CheckFilter = keyof typeof checkLabels;
const checkOptions: readonly CheckFilter[] = ['all', 'flagged', 'error', 'warn', 'clear'];

type ClientField = 'name' | 'dob' | 'primaryPhone' | 'secondaryPhone';
const CLIENT_FIELD_ORDER: readonly ClientField[] = ['name', 'dob', 'primaryPhone', 'secondaryPhone'];
const clientFieldId = (k: ClientField) => `client-form-${k}`;

const emptyPatient: Partial<Patient> = {
  name: '',
  dob: '',
  diagnosis: '',
  street: '',
  city: '',
  state: '',
  zip: '',
  primaryPhone: '',
  secondaryPhone: '',
  mrn: '',
  requiresMar: false,
  hasFeedingTube: false,
  hasSeizureDisorder: false,
  program: '',
  serviceLevel: '',
  serviceStartedOn: '',
};

const STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC',
];

function calculateAge(dob: string): string {
  if (!dob) return '';
  const birth = new Date(dob + 'T12:00:00');
  const today = new Date();
  let years = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) years--;
  if (years >= 1) return `${years} yr${years !== 1 ? 's' : ''}`;
  let months = (today.getFullYear() - birth.getFullYear()) * 12 + (today.getMonth() - birth.getMonth());
  if (today.getDate() < birth.getDate()) months--;
  if (months >= 1) return `${months} mo`;
  const days = Math.floor((today.getTime() - birth.getTime()) / (1000 * 60 * 60 * 24));
  return `${days} d`;
}

function formatDOB(dob: string): string {
  if (!dob) return '';
  const d = new Date(dob + 'T12:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * The single client roster for the whole care team — the one sidebar entry
 * for everything client-scoped. Staff see the full roster
 * (record checks, add/edit modal, delete); a nurse sees only her assigned
 * clients with none of the admin actions. Every row opens the client's
 * dashboard, and the MAR/TAR pills jump straight to the monthly grids so a
 * nurse charting a dose keeps the old two-click path the Medications /
 * Treatments tabs used to provide.
 */
function ClientsRosterInner() {
  const router = useRouter();
  const { uid, role, isViewingAs } = useEffectiveUser();
  const { blockWrite } = useViewAsGuard();
  const isNurse = role === 'nurse';
  // Staff = the tier that manages the roster (add/edit, record checks): admin,
  // supervisor, and a virtual assistant whose client-access grant includes
  // editing (Settings > Assistant Client Access). Removing a client stays
  // with admin and supervisor; an assistant never erases a record.
  const { isAssistant, grant: assistantGrant } = useAssistantGrant();
  // A string, so the roster reloads only when the groups really change.
  const assistantPrograms = assistantGrant?.programs.join(',') ?? '';
  const isStaff = role === 'admin' || role === 'supervisor' || (isAssistant && !!assistantGrant?.editInfo);
  // "View as" shows every control the person sees (so the owner can point
  // her to the right button); the saves themselves are stopped by blockWrite,
  // since they would otherwise commit as the real admin.
  const canManageRoster = isStaff;
  const canRemoveClient = canManageRoster && !isAssistant;
  // Hours caps + usage: the owner and a granted assistant (dollars live
  // elsewhere); hidden while previewing another user's view.
  const { profile } = useAuth();
  const showHours = (profile?.role === 'admin' && !isViewingAs) || (isAssistantRole(role) && !!assistantGrant);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [hoursAuths, setHoursAuths] = useState<Map<string, HoursAuthorization[]>>(new Map());
  const [dayHoursByPatient, setDayHoursByPatient] = useState<Map<string, BucketDayHours>>(new Map());
  const [loading, setLoading] = useState(true);
  const [returnDashboard, setReturnDashboard] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formData, setFormData] = useState<Partial<Patient>>(emptyPatient);
  // Sensitive clinical fields live in a separate care-team-gated sub-record,
  // so they're tracked apart from the directory formData and saved alongside it.
  const [clinical, setClinical] = useState<PatientClinical>({});
  // Vitals baselines as typed (text), parsed and validated on save.
  const [baselineDraft, setBaselineDraft] = useState<BaselineDraft>(() => baselinesToDraft());
  // True while that sub-record is being fetched for the edit modal; the
  // clinical inputs are disabled until it lands so nothing typed early gets
  // clobbered when the fetch resolves.
  const [clinicalLoading, setClinicalLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ClientField, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [programFilter, setProgramFilter] = useState('');
  const [checkFilter, setCheckFilter] = useState<CheckFilter>('all');
  const [levelFilter, setLevelFilter] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  // Care team state — populated when the edit modal opens for an
  // existing patient. Lives separately from formData because the chip
  // add/remove writes go to Firestore immediately (no Save-button
  // gating) so the UI feels snappy and the changes survive a
  // Cancel of the rest of the modal.
  const [staffList, setStaffList] = useState<CareTeamStaff[]>([]);
  const [careTeam, setCareTeam] = useState<string[]>([]);
  const [savingCareTeam, setSavingCareTeam] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');

  const todayISO = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  // Owner-only: every client's hours authorizations plus this month's hours
  // in both buckets (from two days before the 1st so an overnight shift dated
  // the last day of the prior month contributes its post-midnight hours).
  // Failures leave the badges off rather than blocking the roster.
  useEffect(() => {
    if (!showHours) return;
    let cancelled = false;
    (async () => {
      try {
        const [auths, hours] = await Promise.all([
          getAllHoursAuthorizations(),
          getDayHoursByPatientSince(addDaysISO(monthStartISO(todayISO.slice(0, 7)), -2)),
        ]);
        if (cancelled) return;
        setHoursAuths(auths);
        setDayHoursByPatient(hours);
      } catch (err) {
        console.error('Hours badges load failed:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [showHours, todayISO]);

  useEffect(() => {
    // Wait until we know who's asking, so a nurse never briefly loads ALL
    // clients before her uid resolves (she must only see her assigned roster).
    if (!uid) return;
    let cancelled = false;
    (async () => {
      try {
        // An assistant limited to client groups lists one program at a time:
        // each query must carry a program filter for the read rule to prove it.
        const data = isNurse ? await getPatientsForNurse(uid)
          : isAssistant && assistantGrant?.scope === 'programs'
            ? (await Promise.all(assistantPrograms.split(',').filter(Boolean).map((p) => getPatientsForProgram(p))))
              .flat().sort((a, b) => (a.name || '').localeCompare(b.name || ''))
          : await getPatients();
        if (cancelled) return;
        setPatients(data);
        const params = new URLSearchParams(window.location.search);
        const editId = params.get('edit');
        if (editId) {
          const target = canManageRoster && data.find((p) => p.id === editId);
          const fromDashboard = target && params.get('from') === 'dashboard';
          if (target) {
            if (fromDashboard) {
              const tab = params.get('tab');
              const path = `/admin/clients/${encodeURIComponent(editId)}`;
              setReturnDashboard(tab ? `${path}?tab=${encodeURIComponent(tab)}` : path);
            }
            handleEdit(target);
          }
          // Dashboard links retain the edit context across a refresh.
          // Existing roster bookmarks continue to open the editor once.
          if (!fromDashboard) window.history.replaceState(null, '', '/admin/clients');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, isNurse, isAssistant, assistantGrant?.scope, assistantPrograms, canManageRoster]);

  // Fetch the staff list lazily the first time the modal opens — it's
  // only needed by the care team picker, which only renders in the
  // edit flow. Cached for the rest of the page's lifetime.
  useEffect(() => {
    if (!formOpen || staffList.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authedFetch('/api/admin/users');
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setStaffList(data.users || []);
      } catch (err) {
        console.error('Failed to load staff list for care team:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [formOpen, staffList.length]);

  // Initialize the care-team chip list from the patient being edited.
  // Resets on close + on add-patient (new patient has no team yet).
  useEffect(() => {
    if (!formOpen || !editingId) {
      setCareTeam([]);
      setPickerOpen(false);
      setPickerQuery('');
      return;
    }
    const patient = patients.find((p) => p.id === editingId);
    setCareTeam(patient?.assignedNurseIds ?? []);
  }, [formOpen, editingId, patients]);

  // Load the sensitive clinical sub-record when editing; reset to blank for a
  // brand-new patient (it gets written after the patient doc is created).
  // The clinical fields stay disabled until the fetch lands: on a slow
  // connection an enabled-but-empty Allergies box invites typing over a record
  // the editor hasn't seen yet, and the resolving fetch would wipe their input.
  // They're also blanked first, because Cancel doesn't clear them — without
  // this, the previously opened client's record shows under this client's
  // name until the fetch resolves.
  useEffect(() => {
    if (!formOpen) return;
    setClinical({});
    setBaselineDraft(baselinesToDraft());
    if (!editingId) {
      setClinicalLoading(false);
      return;
    }
    let cancelled = false;
    setClinicalLoading(true);
    (async () => {
      const data = await getPatientClinical(editingId);
      if (cancelled) return;
      setClinical(data ?? {});
      setBaselineDraft(baselinesToDraft(data?.vitalsBaselines));
      setClinicalLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [formOpen, editingId]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const closeForm = () => {
    setFormOpen(false);
    if (returnDashboard) {
      router.replace(returnDashboard);
      setReturnDashboard(null);
    }
  };

  const resetForm = () => {
    setFormData(emptyPatient);
    setClinical({});
    setBaselineDraft(baselinesToDraft());
    setEditingId(null);
    setFieldErrors({});
    setSaveError(null);
  };

  const clearFieldError = (k: ClientField) => {
    if (fieldErrors[k]) setFieldErrors((e) => ({ ...e, [k]: undefined }));
  };

  const handleOpenAdd = () => {
    resetForm();
    setFormOpen(true);
  };

  const handleEdit = (patient: Patient) => {
    setFormData({
      name: patient.name,
      dob: patient.dob,
      diagnosis: patient.diagnosis,
      street: patient.street,
      city: patient.city,
      state: patient.state,
      zip: patient.zip,
      primaryPhone: patient.primaryPhone ?? '',
      secondaryPhone: patient.secondaryPhone ?? '',
      mrn: patient.mrn ?? '',
      requiresMar: patient.requiresMar ?? false,
      hasFeedingTube: patient.hasFeedingTube ?? false,
      hasSeizureDisorder: patient.hasSeizureDisorder ?? false,
      program: patient.program ?? '',
      serviceLevel: patient.serviceLevel ?? '',
      serviceStartedOn: patient.serviceStartedOn ?? '',
    });
    setEditingId(patient.id || null);
    setFieldErrors({});
    setSaveError(null);
    setFormOpen(true);
  };

  const handleRemove = async (patient: Patient) => {
    if (!canManageRoster || !patient.id || blockWrite()) return;
    if (!window.confirm(`Remove ${patient.name} from the roster?`)) return;
    try {
      await removePatient(patient.id);
      setPatients((prev) => prev.filter((p) => p.id !== patient.id));
      showToast(`${patient.name} removed`);
      if (editingId === patient.id) {
        resetForm();
        setFormOpen(false);
      }
    } catch {
      showToast('Failed to remove client.');
    }
  };

  // Care-team helpers — kept right next to the modal handlers since
  // they share editingId + patients state.
  // Anyone who can author a note is a valid care-team member: that's
  // staff with a credential set (RN/LPN/CNA/HHA) plus admins. Filters
  // out inactive accounts so demoted users don't surface as options —
  // this list gates ADDING only. The chip list below resolves against
  // the full staffList so already-assigned-but-deactivated members
  // stay visible and removable instead of lingering unseen in
  // assignedNurseIds.
  const eligibleStaff = useMemo(
    () => staffList.filter((s) => s.active && (!!s.credential || s.role === 'admin')),
    [staffList],
  );
  const careTeamMembers = useMemo(
    () => resolveCareTeamMembers(careTeam, staffList),
    [careTeam, staffList],
  );
  const addableStaff = useMemo(() => {
    const onTeam = new Set(careTeam);
    const q = pickerQuery.trim().toLowerCase();
    return eligibleStaff
      .filter((s) => !onTeam.has(s.uid))
      .filter((s) => {
        if (!q) return true;
        const hay = `${s.displayName || ''} ${s.email || ''} ${s.credential || ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [eligibleStaff, careTeam, pickerQuery]);

  const handleAddNurse = async (uid: string) => {
    if (!canManageRoster || !editingId || careTeam.includes(uid)) return;
    // A test login on a real client's care team grants PHI access to an
    // identity that isn't a real workforce member. Confirm rather than block:
    // test accounts legitimately belong on test clients.
    const candidate = eligibleStaff.find((s) => s.uid === uid);
    if (candidate?.isTestAccount) {
      const ok = window.confirm(
        `${candidate.displayName || 'This login'} is a TEST account, not a real staff member.\n\n` +
          `Adding it to ${formData.name || 'this client'}'s care team lets it read this client's chart. Only do this for a test client.\n\n` +
          'Add it anyway?',
      );
      if (!ok) return;
    }
    if (blockWrite()) return;
    setSavingCareTeam(true);
    try {
      await updateDoc(doc(db, 'patients', editingId), {
        assignedNurseIds: arrayUnion(uid),
      });
      setCareTeam((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
      // Keep the page's in-memory roster in sync so the chip count is
      // right after the modal closes without a refetch.
      setPatients((prev) =>
        prev.map((p) =>
          p.id === editingId
            ? { ...p, assignedNurseIds: [...(p.assignedNurseIds || []), uid] }
            : p,
        ),
      );
      setPickerOpen(false);
      setPickerQuery('');
    } catch (err) {
      console.error('Failed to add nurse to care team:', err);
      showToast('Failed to add nurse.');
    } finally {
      setSavingCareTeam(false);
    }
  };

  const handleRemoveNurse = async (uid: string) => {
    if (!canManageRoster || !editingId) return;
    if (blockWrite()) return;
    setSavingCareTeam(true);
    try {
      await updateDoc(doc(db, 'patients', editingId), {
        assignedNurseIds: arrayRemove(uid),
      });
      setCareTeam((prev) => prev.filter((u) => u !== uid));
      setPatients((prev) =>
        prev.map((p) =>
          p.id === editingId
            ? {
                ...p,
                assignedNurseIds: (p.assignedNurseIds || []).filter((u) => u !== uid),
              }
            : p,
        ),
      );
    } catch (err) {
      console.error('Failed to remove nurse from care team:', err);
      showToast('Failed to remove nurse.');
    } finally {
      setSavingCareTeam(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRoster || submitting || blockWrite()) return;
    const errs: Partial<Record<ClientField, string>> = {};
    if (!(formData.name || '').trim()) errs.name = 'Enter the client\'s full name.';
    const dob = formData.dob || '';
    if (!dob) errs.dob = 'Enter the client\'s date of birth.';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(new Date(dob + 'T12:00:00').getTime())) errs.dob = 'Enter a valid date of birth.';
    else if (dob > todayISO) errs.dob = 'The date of birth cannot be in the future.';
    for (const k of ['primaryPhone', 'secondaryPhone'] as const) {
      const v = (formData[k] || '').trim();
      if (v && !isValidUSPhone(v)) errs[k] = 'Enter a 10-digit phone number, or leave it blank.';
    }
    setSaveError(null);
    if (!applyFieldErrors(errs, CLIENT_FIELD_ORDER, setFieldErrors, clientFieldId)) return;
    // Vitals baselines: both bounds or neither, numbers, low <= high, inside
    // the physiologic limits. Stamp who set them when they change.
    const parsed = parseBaselineDraft(baselineDraft);
    if (parsed.errors.length > 0) {
      setSaveError(`Vitals baselines: ${parsed.errors.join(' ')}`);
      document.getElementById('vitalsBaselines')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
    const baselinesChanged = JSON.stringify(parsed.baselines) !== JSON.stringify(clinical.vitalsBaselines ?? {});
    const clinicalToSave: PatientClinical = {
      ...clinical,
      vitalsBaselines: parsed.baselines,
      vitalsBaselinesNote: hasAnyBaseline(parsed.baselines) ? (clinical.vitalsBaselinesNote || '') : '',
      ...(baselinesChanged
        ? { vitalsBaselinesSetBy: profile?.displayName || '', vitalsBaselinesSetAt: todayISO }
        : {}),
    };
    try {
      setSubmitting(true);
      let savedId = editingId;
      if (editingId) {
        await updatePatient(editingId, formData);
        setPatients((prev) =>
          prev.map((p) => (p.id === editingId ? { ...(p as Patient), ...formData } : p))
        );
      } else {
        savedId = await addPatient(formData as Patient);
        setPatients((prev) => [...prev, { ...(formData as Patient), id: savedId as string }]);
      }
      // Persist the sensitive clinical fields to the care-team-gated
      // sub-record — always the second write, after the patient doc. Skipped
      // while the clinical fetch is still in flight: the fields were disabled,
      // so there is nothing new to write, and clinicalToSave always carries
      // vitalsBaselines + vitalsBaselinesNote, so writing the blank
      // placeholder would wipe the stored baselines.
      if (savedId && !clinicalLoading) {
        await savePatientClinical(savedId, clinicalToSave);
      }
      showToast(`${formData.name} ${editingId ? 'updated' : 'added'}`);
      closeForm();
      resetForm();
    } catch (err) {
      setSaveError(err instanceof Error && err.message ? `Could not save the client: ${err.message}` : 'Could not save the client. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // Reconciliation findings, keyed by patient id. Staff-only: the record
  // checks are a data-quality surface for the people who can fix the record.
  // Recomputed only when the roster changes; todayISO is memoized so the
  // rules stay stable across re-renders rather than shifting under a
  // midnight boundary mid-session.
  const findings = useMemo(() => {
    const m = new Map<string, Finding[]>();
    if (!isStaff) return m;
    for (const p of patients) {
      if (!p.id) continue;
      const list = reconcilePatient(p, todayISO);
      if (showHours) {
        const auths = hoursAuths.get(p.id) ?? [];
        for (const f of hoursFindings(auths, cappedDayHours(auths, dayHoursByPatient.get(p.id)), todayISO)) {
          list.push({ rule: `hours-${f.message}`, severity: f.severity, message: f.message });
        }
      }
      m.set(p.id, list);
    }
    return m;
  }, [patients, todayISO, isStaff, showHours, hoursAuths, dayHoursByPatient]);

  // Apply the directory filters first so each button counts the clients it will show.
  const matchingRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return patients.filter(p =>
      matchesClassification(p, { program: programFilter, serviceLevel: levelFilter }) &&
      (!q || p.name.toLowerCase().includes(q) || p.diagnosis?.toLowerCase().includes(q) ||
        p.dob.includes(q) || p.mrn?.includes(q))
    ).map(patient => {
      const checks = (findings.get(patient.id || '') ?? []).filter(f => f.severity !== 'info');
      const severity = worstSeverity(checks);
      const status = severity === 'error' || severity === 'warn' ? severity : 'clear';
      return { patient, checks, status } as const;
    });
  }, [patients, findings, query, programFilter, levelFilter]);

  const counts = { all: matchingRows.length, flagged: 0, error: 0, warn: 0, clear: 0 };
  for (const { status } of matchingRows) counts[status]++;
  counts.flagged = counts.error + counts.warn;
  const activeCheck = isStaff ? checkFilter : 'all';
  const filtered = matchingRows.filter(({ status }) => activeCheck === 'all' ||
    (activeCheck === 'flagged' ? status !== 'clear' : status === activeCheck));
  const showReasons = activeCheck === 'error' || activeCheck === 'warn' || activeCheck === 'flagged';
  const hasFilters = !!(query.trim() || programFilter || levelFilter || activeCheck !== 'all');
  const clearFilters = () => {
    setQuery('');
    setProgramFilter('');
    setLevelFilter('');
    setCheckFilter('all');
  };

  return (
    <div className={styles.page}>
      <div className={`portal-page-width ${styles.wrap}`}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <h1>{isNurse ? 'Assigned clients' : 'Client roster'}</h1>
            {!loading && <span aria-label={`${filtered.length} clients shown`}>{filtered.length}</span>}
          </div>
          {canManageRoster && (
            <button onClick={handleOpenAdd} className={`${btnPrimary} ${styles.add}`}>
              <Plus size={16} /> Add Client
            </button>
          )}
        </header>

        {epicTrainingEnabled && role === 'admin' && !isViewingAs && (
          <p><Link href="/admin/epic-notes?destination=new" className={styles.back}>Import clinical notes from Epic</Link></p>
        )}
        {epicTrainingEnabled && (isNurse || role === 'admin' || role === 'supervisor') && !isViewingAs && (
          <p className={styles.results}>
            <Link href="/admin/clients/training" className={styles.back}>Open discharge summary training chart</Link>
          </p>
        )}

        <div className={styles.toolbar}>
          <div className={styles.search}>
            <Search size={16} color="#7f8c8d" />
            <input
              type="text"
              placeholder={isNurse ? 'Search your clients' : 'Search by name, diagnosis, DOB, or record #'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search clients"
            />
          </div>
          {isStaff && (
            <>
              <select
                value={programFilter}
                onChange={(e) => setProgramFilter(e.target.value)}
                style={filterSelectStyle}
                className={styles.filter}
                aria-label="Filter by program"
              >
                <option value="">All Programs</option>
                {PROGRAMS.map((pr) => (
                  <option key={pr.id} value={pr.id}>{pr.label}</option>
                ))}
              </select>
              <select
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value)}
                style={filterSelectStyle}
                className={styles.filter}
                aria-label="Filter by service level"
              >
                <option value="">All Service Levels</option>
                {SERVICE_LEVELS.map((sl) => (
                  <option key={sl.id} value={sl.id}>{sl.label}</option>
                ))}
              </select>
            </>
          )}
        </div>

        {isStaff && !loading && patients.length > 0 && (
          <div className={styles.checkFilters} role="group" aria-label="Filter clients by record checks">
            <strong>Record checks</strong>
            {checkOptions.map(option => (
              <button key={option} type="button" aria-pressed={activeCheck === option}
                onClick={() => setCheckFilter(option)}>
                {checkLabels[option]} <span>{counts[option]}</span>
              </button>
            ))}
          </div>
        )}

        {hasFilters && <div className={styles.results}>
          <span role="status">Showing {filtered.length} of {patients.length} clients{activeCheck !== 'all' && ` · ${checkLabels[activeCheck]}`}</span>
          <button type="button" onClick={clearFilters}>Clear filters</button>
        </div>}
        {loading ? (
          <PortalLoadingPanel label="Loading client roster…" />
        ) : filtered.length === 0 ? (
          <div style={emptyStyle}>
            {patients.length === 0
              ? isNurse
                ? 'You have no assigned clients yet. Ask your supervisor to add you to a care team.'
                : canManageRoster ? 'No clients yet. Click "Add Client" to create your first record.' : 'No clients in your roster yet.'
              : 'No clients match these filters.'}
          </div>
        ) : (
          <div className={styles.directory}>
            <div className={styles.columnHeads} aria-hidden="true">
              <span>Client</span><span>Program</span><span>Clinical summary</span><span>Quick access</span>
            </div>
            <ol className={styles.list} role="list" aria-label="Client roster">
              {filtered.map(({ patient: p, checks }, index) => (
                <ClientCard key={p.id} patient={p} position={index + 1}
                  findings={checks} showReasons={showReasons}
                  onEdit={canManageRoster ? () => handleEdit(p) : undefined}
                  onRemove={canRemoveClient ? () => handleRemove(p) : undefined}
                />
              ))}
            </ol>
          </div>
        )}
      </div>

      {formOpen && canManageRoster && (
        <div style={modalBackdropStyle} {...backdropDismiss(() => !submitting && closeForm())}>
          <div role="dialog" aria-modal="true" aria-labelledby="client-editor-heading" style={modalStyle} onClick={(e) => e.stopPropagation()}>
            <div style={modalHeaderStyle}>
              <h2 id="client-editor-heading" style={{ margin: 0, fontSize: 18, color: '#2c3e50' }}>
                {editingId ? 'Edit Client' : 'Add Client'}
              </h2>
              <button onClick={closeForm} disabled={submitting} style={closeBtnStyle} aria-label="Close">
                ✕
              </button>
            </div>

            <form onSubmit={handleSave} noValidate style={{ padding: 20 }}>
              <div style={gridTwoStyle} className={styles.grid2}>
                <Field label="Full name *" id={clientFieldId('name')} error={fieldErrors.name}>
                  <input
                    type="text"
                    value={formData.name || ''}
                    onChange={(e) => {
                      setFormData((f) => ({ ...f, name: e.target.value }));
                      clearFieldError('name');
                    }}
                    style={{ ...inputStyle, ...(fieldErrors.name ? FIELD_ERROR_STYLE : null) }}
                    aria-invalid={!!fieldErrors.name}
                    placeholder="Jane Doe"
                  />
                </Field>
                <Field label="Date of birth *" id={clientFieldId('dob')} error={fieldErrors.dob}>
                  <input
                    type="date"
                    max={todayISO}
                    value={formData.dob || ''}
                    onChange={(e) => {
                      setFormData((f) => ({ ...f, dob: e.target.value }));
                      clearFieldError('dob');
                    }}
                    style={{ ...inputStyle, ...(fieldErrors.dob ? FIELD_ERROR_STYLE : null) }}
                    aria-invalid={!!fieldErrors.dob}
                  />
                </Field>
              </div>

              <div style={gridTwoStyle} className={styles.grid2}>
                <Field label="Primary diagnosis">
                  <input
                    type="text"
                    value={formData.diagnosis || ''}
                    onChange={(e) => setFormData((f) => ({ ...f, diagnosis: e.target.value }))}
                    style={inputStyle}
                    placeholder="e.g., Seizure Disorder"
                  />
                </Field>
                <Field label="Age">
                  <div style={{ padding: '10px 0', fontWeight: 600, color: '#4a7cf7' }}>
                    {formData.dob ? calculateAge(formData.dob) : '—'}
                  </div>
                </Field>
              </div>

              <Field label="Street address">
                <input
                  type="text"
                  value={formData.street || ''}
                  onChange={(e) => setFormData((f) => ({ ...f, street: e.target.value }))}
                  style={inputStyle}
                  placeholder="123 Main St, Apt 4B"
                />
              </Field>

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
                <Field label="City">
                  <input
                    type="text"
                    value={formData.city || ''}
                    onChange={(e) => setFormData((f) => ({ ...f, city: e.target.value }))}
                    style={inputStyle}
                  />
                </Field>
                <Field label="State">
                  <select
                    value={formData.state || ''}
                    onChange={(e) => setFormData((f) => ({ ...f, state: e.target.value }))}
                    style={selectStyle}
                  >
                    <option value="">—</option>
                    {STATES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Zip">
                  <input
                    type="text"
                    maxLength={10}
                    value={formData.zip || ''}
                    onChange={(e) => setFormData((f) => ({ ...f, zip: e.target.value }))}
                    style={inputStyle}
                  />
                </Field>
              </div>

              {/* The client's own numbers; shown tap-to-call in the dashboard header. */}
              <div style={gridTwoStyle} className={styles.grid2}>
                <Field label="Primary phone" id={clientFieldId('primaryPhone')} error={fieldErrors.primaryPhone}>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={formData.primaryPhone || ''}
                    onChange={(e) => {
                      setFormData((f) => ({ ...f, primaryPhone: formatUSPhone(e.target.value) }));
                      clearFieldError('primaryPhone');
                    }}
                    style={{ ...inputStyle, ...(fieldErrors.primaryPhone ? FIELD_ERROR_STYLE : null) }}
                    aria-invalid={!!fieldErrors.primaryPhone}
                    placeholder="(555) 555-5555"
                  />
                </Field>
                <Field label="Secondary phone" id={clientFieldId('secondaryPhone')} error={fieldErrors.secondaryPhone}>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={formData.secondaryPhone || ''}
                    onChange={(e) => {
                      setFormData((f) => ({ ...f, secondaryPhone: formatUSPhone(e.target.value) }));
                      clearFieldError('secondaryPhone');
                    }}
                    style={{ ...inputStyle, ...(fieldErrors.secondaryPhone ? FIELD_ERROR_STYLE : null) }}
                    aria-invalid={!!fieldErrors.secondaryPhone}
                    placeholder="(555) 555-5555"
                  />
                </Field>
              </div>

              {/* MAR & clinical details. The Requires-MAR flag and record #
                  are directory fields (formData); the rest are sensitive
                  clinical PHI written to the care-team-gated sub-record. */}
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #f1f3f5' }}>
                <div style={careTeamHeaderStyle}>MAR &amp; Clinical Details</div>
                <div style={careTeamHelpStyle}>
                  The clinical fields below feed this client&apos;s Medication Administration Record and are visible only to staff and the client&apos;s assigned care team.
                </div>
                {clinicalLoading && (
                  <PortalLoadingPanel label="Loading this client’s clinical record… The fields below unlock once it arrives." compact />
                )}

                {/* Program gets its own full-width line (its option labels are
                    long); Service level + start date share the next row. */}
                <Field label="Program">
                  <select
                    value={formData.program || ''}
                    onChange={(e) => {
                      const program = e.target.value;
                      // A level the new program does not cover is cleared so it is chosen again.
                      setFormData((f) => ({ ...f, program, serviceLevel: programOffersLevel(program, f.serviceLevel) ? f.serviceLevel : '' }));
                    }}
                    style={selectStyle}
                  >
                    <option value="">—</option>
                    {PROGRAMS.map((pr) => (
                      <option key={pr.id} value={pr.id}>{pr.label} — {pr.full}</option>
                    ))}
                  </select>
                </Field>

                <div style={gridTwoStyle} className={styles.grid2}>
                  <Field label="Service level">
                    <select
                      value={formData.serviceLevel || ''}
                      onChange={(e) => setFormData((f) => ({ ...f, serviceLevel: e.target.value }))}
                      style={selectStyle}
                    >
                      <option value="">{formData.program ? '—' : 'Choose a program first, or pick from all'}</option>
                      {serviceLevelsFor(formData.program, formData.serviceLevel).map((sl) => (
                        <option key={sl.id} value={sl.id}>
                          {sl.label}{programOffersLevel(formData.program, sl.id) ? '' : ` (not offered under ${programLabel(formData.program)})`}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Service start date (official start of care)">
                    <input
                      type="date"
                      value={formData.serviceStartedOn || ''}
                      onChange={(e) => setFormData((f) => ({ ...f, serviceStartedOn: e.target.value }))}
                      style={inputStyle}
                    />
                  </Field>
                </div>
                <div style={{ ...fieldHintStyle, marginTop: -6, marginBottom: 12 }}>
                  The start date set by support coordination — the one on the ISP and
                  authorizations — even if scheduling delays the first visit. Leave blank until a
                  start date exists; record checks for daily-care clients begin from this date.
                </div>

                <label style={requiresMarRowStyle}>
                  <input
                    type="checkbox"
                    checked={!!formData.requiresMar}
                    onChange={(e) => setFormData((f) => ({ ...f, requiresMar: e.target.checked }))}
                  />
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#2c3e50' }}>
                    This client requires a MAR
                  </span>
                </label>

                <label style={requiresMarRowStyle}>
                  <input
                    type="checkbox"
                    checked={!!formData.hasFeedingTube}
                    onChange={(e) => setFormData((f) => ({ ...f, hasFeedingTube: e.target.checked }))}
                  />
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#2c3e50' }}>
                    This client has a feeding tube (G-tube / GJ / J / NG) — prompts tube-care charting on progress notes
                  </span>
                </label>

                <label style={requiresMarRowStyle}>
                  <input
                    type="checkbox"
                    checked={!!formData.hasSeizureDisorder}
                    onChange={(e) => setFormData((f) => ({ ...f, hasSeizureDisorder: e.target.checked }))}
                  />
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#2c3e50' }}>
                    This client has a seizure disorder — enables the seizure log and requires a seizure attestation on every progress note
                  </span>
                </label>

                <div style={gridTwoStyle} className={styles.grid2}>
                  <Field label="Record # (auto-assigned)">
                    <div style={{ padding: '10px 0', fontWeight: 600, color: '#4a7cf7' }}>
                      {formData.mrn || (editingId ? '-' : 'Assigned on save')}
                    </div>
                  </Field>
                  <Field label="Sex">
                    <select
                      value={clinical.sex || ''}
                      onChange={(e) => setClinical((c) => ({ ...c, sex: e.target.value }))}
                      disabled={clinicalLoading}
                      style={{ ...selectStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                    >
                      <option value="">—</option>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </Field>
                </div>

                <Field label="Allergies / adverse reactions">
                  <textarea
                    value={clinical.allergies || ''}
                    onChange={(e) => setClinical((c) => ({ ...c, allergies: e.target.value }))}
                    disabled={clinicalLoading}
                    style={{ ...textareaStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                    placeholder={clinicalLoading ? 'Loading…' : 'e.g., Penicillin (rash). Write NKDA if no known drug allergies.'}
                  />
                </Field>

                <div style={gridTwoStyle} className={styles.grid2}>
                  <Field label="Attending physician">
                    <input
                      type="text"
                      value={clinical.physicianName || ''}
                      onChange={(e) => setClinical((c) => ({ ...c, physicianName: e.target.value }))}
                      disabled={clinicalLoading}
                      style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                      placeholder={clinicalLoading ? 'Loading…' : 'Dr. Jane Smith'}
                    />
                  </Field>
                  <Field label="Physician phone">
                    <input
                      type="tel"
                      value={clinical.physicianPhone || ''}
                      onChange={(e) => setClinical((c) => ({ ...c, physicianPhone: formatUSPhone(e.target.value) }))}
                      disabled={clinicalLoading}
                      style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                      placeholder={clinicalLoading ? 'Loading…' : '(555) 123-4567'}
                    />
                  </Field>
                </div>

                <div style={gridTwoStyle} className={styles.grid2}>
                  <Field label="Physician fax">
                    <input
                      type="tel"
                      value={clinical.physicianFax ? formatUSPhone(clinical.physicianFax) : ''}
                      onChange={(e) => setClinical((c) => ({ ...c, physicianFax: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                      disabled={clinicalLoading}
                      style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                      placeholder={clinicalLoading ? 'Loading…' : '(555) 123-4568'}
                    />
                  </Field>
                  <Field label="Medicaid ID">
                    <input
                      type="text"
                      value={clinical.medicaidId || ''}
                      onChange={(e) => setClinical((c) => ({ ...c, medicaidId: e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 20) }))}
                      disabled={clinicalLoading}
                      style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                      placeholder={clinicalLoading ? 'Loading…' : 'Member ID from the Medicaid card'}
                    />
                  </Field>
                </div>

                <Field label="Diet / special instructions">
                  <textarea
                    value={clinical.diet || ''}
                    onChange={(e) => setClinical((c) => ({ ...c, diet: e.target.value }))}
                    disabled={clinicalLoading}
                    style={{ ...textareaStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                    placeholder={clinicalLoading ? 'Loading…' : 'e.g., Mechanical soft, thickened liquids, upright positioning'}
                  />
                </Field>

                {/* Per-client vitals baselines. Optional: a vital left blank
                    keeps the age-based screening range. A baseline replaces
                    that range for this client only, so a reading inside it is
                    not flagged and needs no recheck on the progress note. */}
                <div id="vitalsBaselines" style={{ marginTop: 6, paddingTop: 12, borderTop: '1px solid #f1f3f5' }}>
                  <div style={careTeamHeaderStyle}>Vitals Baselines</div>
                  <div style={careTeamHelpStyle}>
                    Optional. Set a vital&apos;s normal range for this client when the care plan or a physician documents one
                    (for example a resting pulse of 100 to 110). That range replaces the age-based screening range for that
                    vital on this client&apos;s notes: a reading inside it is not flagged and needs no recheck. Leave a vital
                    blank to keep the age-based range.
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr)', gap: 8, alignItems: 'center' }}>
                    <span style={baselineHeadStyle}>Vital</span>
                    <span style={baselineHeadStyle}>Low</span>
                    <span style={baselineHeadStyle}>High</span>
                    {VITAL_KEYS.map((k) => (
                      <React.Fragment key={k}>
                        <span style={{ fontSize: 13, color: '#2c3e50' }}>
                          {BASELINE_LABELS[k]} <span style={{ color: '#7f8c8d' }}>({BASELINE_LIMITS[k].unit})</span>
                        </span>
                        <input
                          type="number"
                          step={k === 'temperature' ? '0.1' : '1'}
                          inputMode="decimal"
                          aria-label={`${BASELINE_LABELS[k]} baseline low`}
                          value={baselineDraft[k]?.low ?? ''}
                          onChange={(e) => setBaselineDraft((d) => ({ ...d, [k]: { low: e.target.value, high: d[k]?.high ?? '' } }))}
                          disabled={clinicalLoading}
                          style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                          placeholder="age range"
                        />
                        <input
                          type="number"
                          step={k === 'temperature' ? '0.1' : '1'}
                          inputMode="decimal"
                          aria-label={`${BASELINE_LABELS[k]} baseline high`}
                          value={baselineDraft[k]?.high ?? ''}
                          onChange={(e) => setBaselineDraft((d) => ({ ...d, [k]: { low: d[k]?.low ?? '', high: e.target.value } }))}
                          disabled={clinicalLoading}
                          style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                          placeholder="age range"
                        />
                      </React.Fragment>
                    ))}
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <Field label="Where the baselines are documented">
                      <input
                        value={clinical.vitalsBaselinesNote || ''}
                        onChange={(e) => setClinical((c) => ({ ...c, vitalsBaselinesNote: e.target.value }))}
                        disabled={clinicalLoading}
                        style={{ ...inputStyle, ...(clinicalLoading ? clinicalBusyStyle : null) }}
                        placeholder={clinicalLoading ? 'Loading…' : 'e.g., care plan dated 03/2026; Dr. Patel order 08/12/2026'}
                      />
                    </Field>
                  </div>
                  {clinical.vitalsBaselinesSetBy && (
                    <div style={{ fontSize: 12, color: '#7f8c8d' }}>
                      Last set by {clinical.vitalsBaselinesSetBy}{clinical.vitalsBaselinesSetAt ? ` on ${clinical.vitalsBaselinesSetAt}` : ''}.
                    </div>
                  )}
                </div>
              </div>

              {/* Care team — visible only when editing an existing
                  patient (a brand-new patient has no id yet to attach
                  arrayUnion writes to). Chip add / remove writes go
                  to Firestore immediately; no Save-button gating.
                  Phase 3 of the care-team feature. */}
              {editingId && (
                <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #f1f3f5' }}>
                  <div style={careTeamHeaderStyle}>Care Team</div>
                  <div style={careTeamHelpStyle}>
                    Nurses on this list can read every progress note for this client (regardless of who wrote it). They can&apos;t edit each other&apos;s notes.
                  </div>
                  <div style={chipsRowStyle}>
                    {careTeamMembers.length === 0 ? (
                      <span style={emptyCareTeamStyle}>No nurses assigned yet.</span>
                    ) : (
                      careTeamMembers.map((s) => (
                        <span
                          key={s.uid}
                          style={s.active ? chipStyle : chipInactiveStyle}
                          title={
                            s.active
                              ? undefined
                              : 'This account is deactivated. It keeps no chart access while inactive, but the assignment persists — remove it unless they are expected back on this team.'
                          }
                        >
                          {s.displayName || s.email || '(no name)'}
                          {!s.active && <span style={chipInactiveBadgeStyle}>Inactive</span>}
                          {s.isTestAccount && <span style={chipTestStyle}>Test</span>}
                          {s.credential && (
                            <span style={chipCredStyle}>{s.credential}</span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveNurse(s.uid)}
                            disabled={savingCareTeam}
                            style={chipRemoveBtnStyle}
                            aria-label={`Remove ${s.displayName || 'nurse'}`}
                            title="Remove from care team"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  {pickerOpen ? (
                    <div style={{ marginTop: 10 }}>
                      <input
                        type="text"
                        placeholder="Type to search staff..."
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                        style={inputStyle}
                        autoFocus
                      />
                      <div style={pickerListStyle}>
                        {addableStaff.length === 0 ? (
                          <div style={pickerEmptyStyle}>
                            {eligibleStaff.length === 0
                              ? 'Loading staff…'
                              : 'No matches. Everyone eligible is already on the team.'}
                          </div>
                        ) : (
                          addableStaff.map((s) => (
                            <button
                              key={s.uid}
                              type="button"
                              onClick={() => handleAddNurse(s.uid)}
                              disabled={savingCareTeam}
                              style={pickerItemStyle}
                            >
                              <span style={{ fontWeight: 600, color: '#2c3e50' }}>
                                {s.displayName || s.email || '(no name)'}
                              </span>
                              {s.isTestAccount && <span style={chipTestStyle}>Test</span>}
                              {s.credential && (
                                <span style={pickerCredStyle}>{s.credential}</span>
                              )}
                              {s.role === 'admin' && !s.credential && (
                                <span style={pickerCredStyle}>ADMIN</span>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPickerOpen(false);
                          setPickerQuery('');
                        }}
                        className={`${btn} ${btnSm}`}
                        style={{ marginTop: 8 }}
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPickerOpen(true)}
                      className={`${btn} ${btnSm}`}
                      disabled={savingCareTeam}
                    >
                      <UserPlus size={14} /> Add Nurse
                    </button>
                  )}
                </div>
              )}

              {saveError && (
                <div role="alert" style={saveErrorStyle}>{saveError}</div>
              )}

              <div style={{ display: 'flex', gap: 10, marginTop: 20, justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={closeForm}
                  disabled={submitting}
                  className={btn}
                >
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className={btnPrimary}>
                  {submitting ? 'Saving…' : editingId ? 'Update Client' : 'Save Client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && <div style={toastStyle}>{toast}</div>}
    </div>
  );
}

/** RN oversight counts toward the month only up to its authorization
 *  (shiftHours.capOversightDayHours); shift hours are untouched. */
function cappedDayHours(auths: HoursAuthorization[], days: BucketDayHours | undefined): BucketDayHours {
  const d = days ?? emptyBucketDayHours();
  return { shift: d.shift, oversight: capOversightDayHours(auths, d.oversight) };
}

export default function ClientsRosterPage() {
  return (
    <AuthGuard allow={['admin', 'supervisor', 'nurse', 'va', 'assistant']}>
      <AssistantAccessGate><ClientsRosterInner /></AssistantAccessGate>
    </AuthGuard>
  );
}

function Field({ label, children, id, error }: { label: string; children: React.ReactNode; id?: string; error?: string }) {
  return (
    <label id={id} style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: '#5c6b7a' }}>{label}</span>
      {children}
      <FieldError message={error} />
    </label>
  );
}

function ClientCard({ patient: p, position, findings, showReasons, onEdit, onRemove }: {
  patient: Patient;
  position: number;
  findings: Finding[];
  showReasons: boolean;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const program = getProgram(p.program);
  const level = getServiceLevel(p.serviceLevel);
  const location = [p.city, p.state].filter(Boolean).join(', ');
  const flags = [p.requiresMar && 'MAR required', p.hasFeedingTube && 'Feeding tube', p.hasSeizureDisorder && 'Seizure disorder'].filter(Boolean).join(' · ');
  const dob = formatDOB(p.dob);
  const age = calculateAge(p.dob);
  const identity = [dob && `DOB ${dob}`, p.mrn && `#${p.mrn}`].filter(Boolean).join(' · ');
  const detailsId = `roster-details-${p.id}`;
  const showCheckButton = findings.length > 0 && !showReasons;
  const reasons = (showReasons || expanded) && findings.length > 0 && (
    <ul className={styles.findings} aria-label="Record checks">
      {findings.map(f => (
        <li key={f.rule} data-severity={f.severity}>
          <strong>{f.severity === 'error' ? checkLabels.error : checkLabels.warn}</strong>
          <span>{f.message}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <li className={styles.entry}>
      <div className={styles.row}>
        <Link href={`/admin/clients/${p.id}`} className={styles.identity} title={`Open ${p.name}'s dashboard`}>
          <RosterIdentity position={position} initialsName={p.name}>
            <strong>{p.name}</strong>
            <small>{identity || 'Client dashboard'}</small>
          </RosterIdentity>
        </Link>
        <div className={styles.program}>
          <span className={styles.programName}>{program?.label || '—'}</span>
          <small>{level?.label || location || '—'}</small>
        </div>
        <div className={styles.clinical}>
          <span>{p.diagnosis || 'No diagnosis on file'}</span>
          <small>{flags || location || '—'}</small>
        </div>
        <div className={styles.actions}>
          <Link href={`/admin/mar/${p.id}`} title={`Open ${p.name}'s MAR`}><Pill size={14} /> MAR</Link>
          <Link href={`/admin/treatments/${p.id}`} title={`Open ${p.name}'s TAR`}><Stethoscope size={14} /> TAR</Link>
          {onEdit && <button type="button" onClick={onEdit} aria-label={`Edit ${p.name}`} title="Edit client"><Pencil size={14} /></button>}
          <button type="button" aria-expanded={expanded} aria-controls={detailsId}
            aria-label={`${expanded ? 'Hide' : 'Show'} details for ${p.name}${showCheckButton ? `, ${findings.length} record checks` : ''}`}
            className={showCheckButton ? styles.checkButton : undefined}
            onClick={() => setExpanded(!expanded)}>
            {showCheckButton && <><AlertTriangle size={13} />{findings.length} {findings.length === 1 ? 'check' : 'checks'}</>}
            {!showCheckButton && 'Details'}<ChevronDown size={14} />
          </button>
        </div>
      </div>
      {showReasons && reasons}
      <div className={styles.detail} id={detailsId} hidden={!expanded}>
        {expanded && <>
          <strong>{p.name}</strong>
          <dl>
            <div><dt>Client record</dt><dd>{[identity, age].filter(Boolean).join(' · ') || '—'}</dd></div>
            <div><dt>Program &amp; service</dt><dd>{[program?.label, level?.label].filter(Boolean).join(' · ') || '—'}</dd></div>
            <div><dt>Location</dt><dd>{location || '—'}</dd></div>
            <div><dt>Diagnosis</dt><dd>{p.diagnosis || 'No diagnosis on file'}</dd></div>
            {flags && <div><dt>Care flags</dt><dd>{flags}</dd></div>}
          </dl>
          {!showReasons && reasons}
          {onRemove && <button type="button" onClick={onRemove} className={`${btnDanger} ${btnSm}`} aria-label={`Remove ${p.name}`}>
            <Trash2 size={14} /> Remove client
          </button>}
        </>}
      </div>
    </li>
  );
}

const saveErrorStyle: React.CSSProperties = { marginTop: 16, padding: '10px 12px', borderRadius: 8, background: '#fdecea', border: '1px solid #f3b6b0', color: '#b3261e', fontSize: 13, fontWeight: 600 };

const emptyStyle: React.CSSProperties = { textAlign: 'center', padding: '48px 20px', background: 'white', borderRadius: 10, color: '#7f8c8d', fontSize: 14, border: '1px solid #e5e7eb' };
const modalBackdropStyle: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 };
const modalStyle: React.CSSProperties = { background: 'white', borderRadius: 10, width: '100%', maxWidth: 640, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,0.25)' };
const modalHeaderStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid #f1f3f5' };
const closeBtnStyle: React.CSSProperties = { background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#7f8c8d' };
// minWidth 0: a text input's default size would otherwise hold its grid column open past a phone's width.
const inputStyle: React.CSSProperties = { padding: '10px 12px', border: '1px solid #d0d7de', borderRadius: 6, fontSize: 14, fontFamily: 'inherit', minWidth: 0 };
const textareaStyle: React.CSSProperties = { ...inputStyle, minHeight: 60, resize: 'vertical', lineHeight: 1.4 };
// Clinical inputs while the sub-record fetch is in flight — visibly dimmed so
// "disabled" reads as "still loading", not "not applicable". The flat
// background also drops selectStyle's chevron, which is fine while disabled.
const clinicalBusyStyle: React.CSSProperties = { background: '#f5f7fa', color: '#9aa4ae', cursor: 'wait' };
const requiresMarRowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, cursor: 'pointer' };
// Same as inputStyle but with the custom chevron-down used everywhere else on
// the site. Suppresses the macOS native double-arrow ⇅ for visual consistency.
const selectStyle: React.CSSProperties = {
  ...inputStyle,
  // Let the select shrink to its column instead of forcing the column to fit
  // its longest option (min-width defaults to the content's width).
  minWidth: 0,
  width: '100%',
  boxSizing: 'border-box',
  appearance: 'none',
  WebkitAppearance: 'none',
  MozAppearance: 'none',
  paddingRight: 36,
  background:
    "white url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23555' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\") no-repeat right 12px center",
  backgroundSize: '14px',
  cursor: 'pointer',
};
const filterSelectStyle: React.CSSProperties = {
  ...selectStyle,
  width: '100%',
};
const fieldHintStyle: React.CSSProperties = {
  fontSize: 11.5,
  color: '#8a8f98',
  lineHeight: 1.4,
  marginTop: 4,
};
// minmax(0, 1fr): plain 1fr lets a child's intrinsic width (e.g. the Program
// select's long option text) blow the column past the modal edge.
const gridTwoStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 };
const toastStyle: React.CSSProperties = { position: 'fixed', bottom: 20, right: 20, background: '#2c3e50', color: 'white', padding: '10px 16px', borderRadius: 8, fontSize: 13, boxShadow: '0 8px 20px rgba(0,0,0,0.2)', zIndex: 1100 };

// Care team styles. Used in the edit-patient modal's "Care team"
// section to render assigned nurses as chips + the add-nurse picker.
const careTeamHeaderStyle: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: '#2c3e50', marginBottom: 4 };
const careTeamHelpStyle: React.CSSProperties = { fontSize: 12, color: '#7f8c8d', marginBottom: 10, lineHeight: 1.5 };
const baselineHeadStyle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#5c6b7a', textTransform: 'uppercase', letterSpacing: '0.04em' };
const chipsRowStyle: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 };
const emptyCareTeamStyle: React.CSSProperties = { fontSize: 13, color: '#7f8c8d', fontStyle: 'italic' };
const chipStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, background: '#eef4fb', color: '#1a3a5c', padding: '6px 6px 6px 12px', borderRadius: 999, fontSize: 13, border: '1px solid #c8def5' };
const chipInactiveStyle: React.CSSProperties = { ...chipStyle, background: '#f4f5f6', color: '#5c6b7a', border: '1px dashed #b8c2cc' };
const chipInactiveBadgeStyle: React.CSSProperties = { fontSize: 10, fontWeight: 700, background: '#5c6b7a', color: 'white', padding: '2px 6px', borderRadius: 999, letterSpacing: 0.4, textTransform: 'uppercase' };
const chipCredStyle: React.CSSProperties = { fontSize: 10, fontWeight: 700, background: '#1a3a5c', color: 'white', padding: '2px 6px', borderRadius: 999, letterSpacing: 0.4 };
const chipTestStyle: React.CSSProperties = { fontSize: 10, fontWeight: 700, background: '#fdecea', color: '#a3261c', padding: '2px 6px', borderRadius: 999, letterSpacing: 0.4, textTransform: 'uppercase' };
const chipRemoveBtnStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', color: '#1a3a5c', border: 'none', padding: 2, borderRadius: 999, cursor: 'pointer' };
const pickerListStyle: React.CSSProperties = { marginTop: 8, maxHeight: 200, overflowY: 'auto', border: '1px solid #e5eaf0', borderRadius: 6, background: 'white' };
const pickerEmptyStyle: React.CSSProperties = { padding: '10px 12px', color: '#7f8c8d', fontSize: 13, fontStyle: 'italic' };
const pickerItemStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', background: 'transparent', border: 'none', borderBottom: '1px solid #f1f3f5', padding: '10px 12px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' };
const pickerCredStyle: React.CSSProperties = { fontSize: 10, fontWeight: 700, background: '#1a3a5c', color: 'white', padding: '2px 6px', borderRadius: 999, letterSpacing: 0.4, marginLeft: 'auto' };
