'use client';

import { useCallback, useMemo, useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useViewAs, ViewAsWriteBlock } from '@/components/ImpersonationProvider';
import { useForm } from 'react-hook-form';
import { Check, AlertTriangle, Loader2 } from 'lucide-react';
import { getPatients, getPatientClinical, type Patient } from '@/lib/patients';
import { baselinesToNoteFields } from '@/lib/vitalsBaselines';
import {
  getNoteDocRequirements,
  stripInapplicableQeprFields,
  QEPR_NARRATIVE_FIELDS,
} from '@/lib/programDocRequirements';
import { findNameCandidates, type RosterPatientLite, type MatchCandidate } from '@/lib/levenshtein';
import { saveSubmission, getSubmission, updateSubmission, submissionExists, findDuplicateSubmission, computeSubmissionChanges, type ProgressNoteFormData, type DuplicateMatch } from '@/lib/submissions';
import { formatDateUS } from '@/lib/dateFormat';
import { SHIFT_CHANGE_KEYS } from '@/lib/shiftChange';
import { saveDraft, loadDraft, deleteDraft, clearDuplicateRequest, subscribeOwnDupRequest, type NoteDraft, type DuplicateRequest } from '@/lib/drafts';
import { getCriticalFindings, summarizeFindings, type CriticalFinding } from '@/lib/criticalVitals';
import { isBpRoutinelyRequired } from '@/lib/vitalRanges';
import { unansweredCareTasks } from '@/lib/careTaskCharting';
import { normalizeName } from '@/lib/levenshtein';
import { authedFetch } from '@/lib/authedFetch';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { setRadio, radioState, clearRadioStorage } from './components/DeselectableRadio';
import type { FormValues } from './types';
import styles from './page.module.css';
import NurseNotePreview from './NurseNotePreview';
import { rosterNoteFields } from './rosterNoteFields';
import FormPageOne from './components/FormPageOne';
import FormPageTwo from './components/FormPageTwo';
import FormPageThree from './components/FormPageThree';
import { unreviewedPlansOnNote } from '@/lib/healthcarePlanReview';
import FormPageFour from './components/FormPageFour';
import FormPageFive from './components/FormPageFive';
import {
  writeMarAdministrations,
  deleteStagedChangesForNote,
  getMarOrdersStrict,
  getAdministrationsForDayStrict,
  getStagedChangesForNote,
  orderAppliesOn,
} from '@/lib/mar';
import { classifyDoseAgainstShift, computeRequiredDoseGaps, resolveCurrentAdministrations } from '@/lib/marShared';
import { SLIDING_SCALE_UNITS, scaleMarkDoseGiven, scaleMarkProblems } from '@/lib/slidingScale';
import { seizureGaps } from '@/lib/seizureShared';
import { vitalsRecheckGaps } from '@/lib/vitalsRecheck';
import { vitalsFollowUpApplies, vitalsFollowUpGaps } from '@/lib/vitalsFollowUp';
import { noteVitalRanges } from '@/lib/vitalRanges';
import { writeSeizureEvents } from '@/lib/seizures';
import { postHandoff } from '@/lib/handoffs';
import { isSubstantiveHandoffText } from '@/lib/handoffShared';
import {
  getAllMarAdmin,
  clearMarAdmin,
  setMarAdmin,
  selectSubmittableMarks,
  marAdminSubscribe,
  type MarAdminRecord,
} from './components/marAdminStore';
import { isAdverseTolerance } from '@/lib/clientDashboardShared';
import FormPageSix from './components/FormPageSix';
import FormPageSeven from './components/FormPageSeven';

type CredentialTier = 'HHA' | 'CNA' | 'LPN' | 'RN' | '';

const PAGE_LABELS: Record<number, { full: string; short: string }> = {
  1: { full: 'Client & Shift', short: 'Client' },
  2: { full: 'Status & Vitals', short: 'Status' },
  3: { full: 'Observations & Systems', short: 'Systems' },
  4: { full: 'Personal Care & Nutrition', short: 'Care' },
  5: { full: 'Meds & Interventions', short: 'Meds' },
  6: { full: 'Education & Notifications', short: 'Alerts' },
  7: { full: 'Summary & Signature', short: 'Summary' },
};

function getActivePages(credential: CredentialTier): number[] {
  switch (credential) {
    case 'HHA':
      return [1, 2, 3, 4, 6, 7]; // Skip page 5 (skilled nursing)
    case 'CNA':
      return [1, 2, 3, 4, 6, 7]; // Skip page 5 (skilled nursing)
    case 'LPN':
    case 'RN':
      return [1, 2, 3, 4, 5, 6, 7]; // All pages
    default:
      return [1, 2, 3, 4, 5, 6, 7]; // Show all by default until credential selected
  }
}

/**
 * Whether `optionValue` is present in a comma-joined "a, b, c" string. We
 * deliberately do NOT split on ", " because some checkbox values contain ", "
 * themselves (e.g. "Grooming (nail care, shaving, etc.)") — a naive split
 * shatters them, so they fail to re-check and silently drop on the next save,
 * corrupting the note AND making the edit's audit trail look like the editor
 * removed clinical content. Match the full value bounded by the ", "
 * delimiters or the string ends instead.
 */
function joinedValueIncludes(joined: string, optionValue: string): boolean {
  if (!joined || !optionValue) return false;
  return (
    joined === optionValue ||
    joined.startsWith(optionValue + ', ') ||
    joined.endsWith(', ' + optionValue) ||
    joined.includes(', ' + optionValue + ', ')
  );
}

function ProgressNotePageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, profile, role } = useAuth();
  // Org-wide settings from /admin/settings. Read here so the submit
  // handler can enforce patient.allowFreeText and any future form-level
  // toggles without re-fetching per submit.
  const { settings: appSettings } = useSettings();
  const isNurse = role === 'nurse';
  const editId = searchParams.get('edit');
  // Derived synchronously from the URL so it's correct from the first render.
  // Previously this was a useState that only flipped to true ~300ms after the
  // submission finished loading — which created a race where RHF's reset()
  // triggered a watch → scheduleAutosave → 3s timer with the OLD closure
  // capturing isEditMode=false. The timer then wrote the submission's data
  // into a draft under the *current viewer's* uid (e.g. an admin opening a
  // nurse's note). Bailing on editId from render zero closes that window.
  const isEditMode = !!editId;
  const [editLoaded, setEditLoaded] = useState(false);
  // A new note starts BLANK. The form used to seed itself from localStorage
  // here (client name, credential, page, values below) — a silent prefill
  // that resurrected abandoned notes and, because the keys weren't scoped to
  // the signed-in user, could leak one nurse's PHI into another's session on
  // a shared browser. Cross-session resume now happens ONLY via the Firestore
  // draft and its explicit resume banner (hydrateFromDraft).
  const [initialClientName, setInitialClientName] = useState('');
  const [initialSignature, setInitialSignature] = useState('');
  const [initialTotalHours, setInitialTotalHours] = useState('');

  const [currentPage, setCurrentPageState] = useState(1);
  const setCurrentPage = (page: number) => {
    setCurrentPageState(page);
  };
  // "Go to medication changes" from the Page 2 MAR callout: jump to the
  // Medications page and scroll to the add/change/discontinue box.
  const goToMedChanges = () => {
    setCurrentPage(5);
    setTimeout(() => {
      document.getElementById('mar-changes-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };
  const [credential, setCredential] = useState<CredentialTier>('');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [firebaseLoaded, setFirebaseLoaded] = useState(false);
  const [formReady, setFormReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  // Pre-submit "did you mean?" confirmation state. Set when the nurse
  // hits Submit with a typed client name that fuzzy-matches a roster
  // patient but no patientId was ever captured (she never picked from
  // the dropdown or the Page-1 fuzzy banner). Holds the candidate +
  // the typed name so the modal can render both side-by-side.
  const [pendingPatientConfirm, setPendingPatientConfirm] = useState<
    { typedName: string; candidate: MatchCandidate } | null
  >(null);
  // Ref (not state) so the re-submit after the modal closes sees the
  // updated value synchronously — state updates wouldn't have flushed
  // by the time the form re-submits.
  const skipPatientConfirmRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  // Edit-reason capture. When an already-submitted note is edited and the
  // editor saves an actual change, we interrupt with a modal asking *why*
  // (compliance: corrections/addenda should record a reason). The original
  // loaded data is stashed so we can diff client-side and only prompt when
  // something genuinely changed. editReasonRef holds the captured reason
  // synchronously across the modal-close → requestSubmit() round-trip.
  const originalEditDataRef = useRef<Record<string, unknown> | null>(null);
  const editReasonRef = useRef('');
  const [showEditReasonModal, setShowEditReasonModal] = useState(false);
  const [editReasonText, setEditReasonText] = useState('');

  // Critical-vitals escalation gate. On submit, if a documented vital crosses a
  // provider-notification threshold and escalation isn't already documented, we
  // interrupt to capture the nurse's escalation or a "no escalation needed"
  // acknowledgment. skipCriticalRef lets the post-acknowledgment re-submit
  // pass through.
  const skipCriticalRef = useRef(false);
  const [showCriticalModal, setShowCriticalModal] = useState(false);
  const [criticalFindings, setCriticalFindings] = useState<CriticalFinding[]>([]);
  const [criticalAck, setCriticalAck] = useState<'notified' | 'no_escalation_needed' | ''>('');
  const [criticalNote, setCriticalNote] = useState('');
  // Who the nurse notified — drives the Tab-6 Physician/Supervisor "Notified?"
  // fields so there's one consistent record.
  const [criticalNotifiedSupervisor, setCriticalNotifiedSupervisor] = useState(false);
  const [criticalNotifiedPhysician, setCriticalNotifiedPhysician] = useState(false);

  // Backdated date-of-service confirm. A date of service more than 7 days in the
  // past is usually legitimate (a late entry) but is also where typos land, so
  // we ask once. skipDateConfirmRef passes the re-submit after she confirms.
  const skipDateConfirmRef = useRef(false);
  const [pendingDateConfirm, setPendingDateConfirm] = useState<{ date: string; daysAgo: number } | null>(null);

  // Stable id for the note this form will eventually submit. Generated
  // lazily (first autosave or submit), persisted on the draft, and reused
  // across retries so a flaky-network resubmit overwrites the same doc
  // instead of creating a duplicate. Reset to '' after a successful submit.
  const submissionIdRef = useRef<string>('');
  const ensureSubmissionId = useCallback(() => {
    if (!submissionIdRef.current) submissionIdRef.current = crypto.randomUUID();
    return submissionIdRef.current;
  }, []);

  // Duplicate-note hard stop. `dupBlock` holds the already-submitted match
  // when the nurse is blocked (leaving Page 1 or at submit) from documenting a
  // shift she already has a note for. `dupRequestState` mirrors her draft's
  // approval request (pending / approved / denied), kept live via an own-draft
  // subscription so the modal + banner react the moment an admin acts. The
  // hard stop only lifts when an APPROVED request matches the current client +
  // date; archived/deleted prior notes don't block (handled in the query).
  const [dupBlock, setDupBlock] = useState<DuplicateMatch | null>(null);
  const [dupRequestState, setDupRequestState] = useState<DuplicateRequest | undefined>(undefined);
  const [dupReason, setDupReason] = useState('');
  const [dupFiling, setDupFiling] = useState(false);

  // Success splash shown briefly before redirecting to the confirmation page.
  const [submittedInfo, setSubmittedInfo] = useState<
    { id: string; clientName: string; dateOfService: string } | null
  >(null);

  // --- Cross-device draft state (Firestore) ---
  // saveStatus drives the indicator in the sticky header.
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [pendingDraft, setPendingDraft] = useState<NoteDraft | null>(null);
  const [resumeDecided, setResumeDecided] = useState(false); // banner dismissed / acted on
  const [draftHydrated, setDraftHydrated] = useState(false); // autosave gate — don't save before we've loaded
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Deep-link prefill (?patient=) fires at most once, and never after a draft
  // has been hydrated — hydrateFromDraft latches this so a slow roster fetch
  // can't graft the deep-linked client's identity onto a resumed draft.
  const prefillDoneRef = useRef(false);
  // Flips on the first USER-driven form event (watch type 'change'). The
  // debounced autosave is gated on it so a prefill-only visit the user
  // immediately abandons never mints a junk Firestore draft (which would
  // then drive the resume banner on their next real note).
  const userTypedRef = useRef(false);
  const lastSaveAttemptRef = useRef<number>(0);
  // Latches true the moment a submit succeeds. After that, autosave must never
  // run again: the post-submit reset() fires the form's watch() subscription,
  // which would otherwise re-arm a debounced autosave and re-create the draft
  // we just deleted (an orphan draft with a fresh submissionId). This guard
  // makes scheduleAutosave + persistDraft hard no-ops once submitted.
  const hasSubmittedRef = useRef(false);
  const AUTOSAVE_DEBOUNCE_MS = 3000;
  const AUTOSAVE_MIN_INTERVAL_MS = 10000;

  // Legacy device-draft keys. The form no longer READS any of these — a new
  // note starts blank and resume flows through the Firestore draft banner —
  // but existing devices still hold PHI under them from before this fix, so
  // they're scrubbed on mount below (and on submit/discard, as before).
  const STORAGE_KEY = 'progress-note-draft';
  const CHECKBOX_STORAGE_KEY = 'progress-note-checkbox-draft';

  const defaultValues: Record<string, string> = {};
  {
    // Date of service defaults to today; everything else starts blank.
    const now = new Date();
    defaultValues.q6_dateofService = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  const { register, watch, setValue, getValues, reset, control, formState, trigger } = useForm<FormValues>({
    defaultValues,
    mode: 'onBlur', // Surface validation errors when the field loses focus, not only on submit
  });
  const { errors } = formState;

  // Roster-driven feeding-tube prompt: when the typed/selected client matches
  // a roster patient flagged hasFeedingTube, Page 3 pre-opens the GI section
  // and shows a tube-care charting reminder. Name-normalized match, same rule
  // the pre-submit patient confirm uses.
  // Bumped by the tube-doc submit gate so FormPageThree force-opens the GI
  // section before we scroll the nurse to the missing field.
  const [giExpandSignal, setGiExpandSignal] = useState(0);
  const watchedClientName = watch('q3_clientName');
  const clientHasFeedingTube = useMemo(() => {
    const typed = normalizeName(String(watchedClientName || ''));
    if (!typed) return false;
    const match = patients.find((p) => normalizeName(p.name) === typed);
    return !!match?.hasFeedingTube;
  }, [watchedClientName, patients]);
  // Same roster match for the seizure-disorder flag: gates the seizure log
  // section and the per-shift "no seizure noted" attestation (next PR).
  const clientHasSeizureDisorder = useMemo(() => {
    const typed = normalizeName(String(watchedClientName || ''));
    if (!typed) return false;
    const match = patients.find((p) => normalizeName(p.name) === typed);
    return !!match?.hasSeizureDisorder;
  }, [watchedClientName, patients]);
  // Bumped by the seizure submit gate so Page 3 force-opens Neurological.
  const [neuroExpandSignal, setNeuroExpandSignal] = useState(0);

  // Roster-driven MAR requirement: when the client is flagged requiresMar,
  // Page 5 escalates its "no meds on file" hint to a hard warning and submit is
  // gated (see the requires-MAR gate in handleSubmit): meds must be on file
  // (or staged on this note) and every scheduled dose due during the shift
  // must be marked given/held/refused.
  const clientRequiresMar = useMemo(() => {
    const typed = normalizeName(String(watchedClientName || ''));
    if (!typed) return false;
    const match = patients.find((p) => normalizeName(p.name) === typed);
    return !!match?.requiresMar;
  }, [watchedClientName, patients]);

  // The selected client's roster record (by linked patientId first, name
  // fallback like clientRequiresMar). Drives the program-conditional QEPR
  // sections: a GAPP note must not grow NOW/COMP fields and vice versa.
  const watchedPatientId = watch('patientId');
  const rosterClient = useMemo(() => {
    const pid = String(watchedPatientId || '').trim();
    if (pid) {
      const byId = patients.find((p) => p.id === pid);
      if (byId) return byId;
    }
    const typed = normalizeName(String(watchedClientName || ''));
    if (!typed) return null;
    return patients.find((p) => normalizeName(p.name) === typed) ?? null;
  }, [watchedPatientId, watchedClientName, patients]);
  // Which rulebook governs the QEPR sections. NEW notes follow the live
  // roster record of the selected client. EDITS follow the note's own stored
  // stamps: a note keeps the program it was written under even if the client
  // later moved programs on the roster (e.g. aging out of GAPP into NOW/COMP)
  // — otherwise reopening an old GAPP note would demand NOW/COMP answers for
  // a visit that happened under GAPP rules. This mirrors how the RULES layer
  // in noteValidation.ts gates on the stored q2_program.
  const storedProgram = watch('q2_program');
  const docReqs = useMemo(
    () => getNoteDocRequirements(isEditMode ? storedProgram : rosterClient?.program),
    [isEditMode, storedProgram, rosterClient],
  );

  // Stamp NEW notes with the form revision and the client's program/service
  // level so (a) noteValidation rules can gate on them, (b) drafts and the
  // admin views know which rulebook the note was written under. NEVER in
  // edit mode: an edit must not rewrite the note's history — a pre-QEPR note
  // (no stamp) stays unstamped so it is never retroactively flagged, and a
  // rev-2 note keeps the program it was written under (see docReqs above).
  useEffect(() => {
    if (!isEditMode) setValue('q1_formRev', '4');
  }, [isEditMode, setValue]);
  useEffect(() => {
    if (isEditMode) return;
    setValue('q2_program', rosterClient?.program || '');
    setValue('q2_serviceLevel', rosterClient?.serviceLevel || '');
  }, [rosterClient, isEditMode, setValue]);

  // When the nurse switches the note to a DIFFERENT client mid-note, clear
  // the QEPR narrative fields: they describe the previous client's choices
  // and oversight review, and RHF/the radio store would otherwise carry them
  // silently onto the new client's chart (worst case: a NOW/COMP client's
  // narrative submitted inside a GAPP note whose sections aren't even
  // rendered). First selection (prev = null) doesn't clear; edit mode never
  // clears (the client on an existing note doesn't change).
  const prevClientKeyRef = useRef<string | null>(null);
  // Set by hydrateFromDraft: the first roster resolution after a draft resume
  // is the draft's OWN client re-appearing, not a switch — it must not trip
  // the has-content clear below even though prev is null at that moment.
  const skipFirstSelectionClearRef = useRef(false);
  useEffect(() => {
    if (isEditMode) return;
    const key = rosterClient ? rosterClient.id || normalizeName(rosterClient.name) : null;
    // Transient null while a new name is being typed (patientId clears on the
    // first keystroke, and a partial name matches nobody). Keep the remembered
    // identity through the gap — nulling it here would make every real A->B
    // switch look like a first selection and the clear below would never run.
    if (!key) return;
    const prev = prevClientKeyRef.current;
    prevClientKeyRef.current = key;
    if (prev === key) return;
    if (!prev) {
      if (skipFirstSelectionClearRef.current) {
        skipFirstSelectionClearRef.current = false;
        return;
      }
      // First roster resolution with no remembered identity. On a brand-new
      // note nothing is filled in yet, so there is nothing to clear — but if
      // QEPR narrative/answers already exist they were written under a
      // free-text identity (or a resumed draft whose client is no longer on
      // the roster) and must not silently attach to this roster client.
      const vals = getValues();
      const hasQeprContent = QEPR_NARRATIVE_FIELDS.some(
        (f) => String(vals[f] || '').trim() !== '',
      );
      if (!hasQeprContent) return;
    }
    for (const f of QEPR_NARRATIVE_FIELDS) setValue(f, '');
  }, [rosterClient, isEditMode, setValue, getValues]);

  // Snapshot the selected client's vitals baselines onto the note (q16b_*),
  // so the form, the submit gate, the admin view, and the PDF all judge this
  // note by the ranges in effect when it was written. New notes only: an
  // edit keeps the snapshot it was submitted with. A nurse without clinical
  // read access (not on the care team) simply gets no baselines, which is
  // the age-range behaviour she had before.
  const baselineClientRef = useRef<string | null>(null);
  useEffect(() => {
    if (isEditMode) return;
    const pid = rosterClient?.id || null;
    if (baselineClientRef.current === pid) return;
    baselineClientRef.current = pid;
    let cancelled = false;
    const apply = (fields: Record<string, string>) => {
      for (const [k, v] of Object.entries(fields)) {
        if (String(getValues(k) || '') !== v) setValue(k, v);
      }
    };
    if (!pid) {
      apply(baselinesToNoteFields());
      return;
    }
    getPatientClinical(pid)
      .then((c) => {
        if (!cancelled) apply(baselinesToNoteFields(c?.vitalsBaselines, c?.vitalsBaselinesNote));
      })
      .catch(() => {
        if (!cancelled) apply(baselinesToNoteFields());
      });
    return () => {
      cancelled = true;
    };
  }, [rosterClient?.id, isEditMode, getValues, setValue]);

  // One-time scrub of the legacy localStorage draft layer. It used to silently
  // rehydrate a previous session's note (unscoped to the signed-in user — a
  // cross-account PHI hazard on shared browsers). Clearing here purges stale
  // PHI from every device on its next visit to the form.
  useEffect(() => {
    localStorage.removeItem('progress-note-draft');
    localStorage.removeItem('progress-note-checkbox-draft');
    localStorage.removeItem('progress-note-page');
    localStorage.removeItem('progress-note-radio-draft');
  }, []);

  // The form is ready as soon as auth resolves — there is no device-draft
  // restore step anymore (the Firestore resume path hydrates via
  // hydrateFromDraft after the nurse explicitly chooses to resume).
  useEffect(() => {
    if (!firebaseLoaded) return;
    setFormReady(true);
  }, [firebaseLoaded]);

  const activePages = getActivePages(credential);
  const totalActivePages = activePages.length;
  const activeIndex = activePages.indexOf(currentPage);
  const isLastPage = activeIndex === totalActivePages - 1;
  const isFirstPage = activeIndex === 0;

  // When a signed-in nurse (or any staff with a profile) loads the form in new-note
  // mode, prefill their name + credential from their profile so submissions are
  // tied to the right person and the credential-based page filter kicks in.
  const applyProfilePrefill = () => {
    if (isEditMode || !profile) return;
    if (profile.displayName) setValue('q11_nurseName', profile.displayName);
    if (profile.credential) {
      setValue('q12_credential', profile.credential);
      setCredential(profile.credential as CredentialTier);
    }
  };

  useEffect(() => {
    applyProfilePrefill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, isEditMode]);

  const handleCredentialChange = (value: string) => {
    const oldCredential = credential;
    const newCredential = value as CredentialTier;
    setCredential(newCredential);
    // If current page is not in the new active pages, go to page 1
    const newActivePages = getActivePages(newCredential);
    if (!newActivePages.includes(currentPage)) {
      setCurrentPage(1);
    }
    // Clear LPN/RN-only radio values when downgrading to HHA/CNA
    const wasLpnRn = oldCredential === 'LPN' || oldCredential === 'RN';
    const isNowLpnRn = newCredential === 'LPN' || newCredential === 'RN';
    if (wasLpnRn && !isNowLpnRn) {
      // Clear radio values for skilled nursing (page 5) and LPN/RN-only sections
      const lpnRnRadioKeys = Object.keys(radioState).filter(key =>
        key.startsWith('q43_') || key.startsWith('q41_goal') || key.startsWith('q52_physician') ||
        key.startsWith('q55_') || key.startsWith('q41_overallCarePlan')
      );
      lpnRnRadioKeys.forEach(key => setRadio(key, null));
      // The seizure attestation lives in the read-only (for HHA/CNA) System
      // Assessments block; a lingering "Yes" with a half-filled entry would
      // block the note with no way to fix it. Clearing the answer wipes the
      // entries too (SeizureLogSection's effect).
      setRadio('q30_seizureEvent', null);
    }
  };

  // --- Draft helpers ---

  // Collect the entire form state (react-hook-form values + radio store +
  // checkbox DOM state) into a single payload suitable for Firestore.
  const collectDraftPayload = useCallback(() => {
    const formValues = getValues() as Record<string, unknown>;

    const radioSnapshot: Record<string, string> = {};
    for (const [k, v] of Object.entries(radioState)) {
      if (v) radioSnapshot[k] = v;
    }

    const checkboxSnapshot: Record<string, string[]> = {};
    if (formRef.current) {
      formRef.current.querySelectorAll('input[type="checkbox"]').forEach((el) => {
        const cb = el as HTMLInputElement;
        if (!cb.name) return; // skip nameless UI toggles; Firestore rejects an empty map key
        if (!checkboxSnapshot[cb.name]) checkboxSnapshot[cb.name] = [];
        if (cb.checked) checkboxSnapshot[cb.name].push(cb.value);
      });
    }

    return {
      formValues,
      radioState: radioSnapshot,
      checkboxState: checkboxSnapshot,
      // MAR dose marks ride along so a reload mid-note doesn't lose them.
      // (Cast: the draft stores them as loose records since lib/drafts.ts
      // doesn't import the component-level MarAdminRecord type.)
      marAdminState: getAllMarAdmin() as unknown as Array<{ key: string } & Record<string, unknown>>,
    };
  }, [getValues]);

  // Write the current form state to Firestore (used by autosave + Save & exit).
  // Returns true if saved, false if skipped (not signed in / edit mode / empty).
  const persistDraft = useCallback(async (): Promise<boolean> => {
    if (!user || !profile || isEditMode || hasSubmittedRef.current) return false;
    const { formValues, radioState: r, checkboxState: c, marAdminState: m } = collectDraftPayload();
    // Skip autosave if the form is effectively empty (no client, no real content).
    const clientName = String(formValues.q3_clientName || '').trim();
    const hasAnyContent =
      clientName ||
      Object.keys(r).length > 0 ||
      Object.values(c).some((arr) => arr.length > 0);
    if (!hasAnyContent) return false;

    setSaveStatus('saving');
    try {
      await saveDraft({
        nurseId: user.uid,
        nurseName: profile.displayName || user.email || '',
        clientName,
        dateOfService: String(formValues.q6_dateofService || ''),
        submissionId: ensureSubmissionId(),
        currentPage,
        formValues,
        radioState: r,
        checkboxState: c,
        marAdminState: m,
      });
      setSaveStatus('saved');
      setLastSavedAt(new Date());
      lastSaveAttemptRef.current = Date.now();
      return true;
    } catch (err) {
      console.error('Draft save failed:', err);
      setSaveStatus('error');
      return false;
    }
  }, [user, profile, isEditMode, collectDraftPayload, currentPage, ensureSubmissionId]);

  // Schedule a debounced autosave. Respects a minimum interval to cap write cost.
  const scheduleAutosave = useCallback(() => {
    if (!draftHydrated || isEditMode || !user || hasSubmittedRef.current) return;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      const elapsed = Date.now() - lastSaveAttemptRef.current;
      if (elapsed < AUTOSAVE_MIN_INTERVAL_MS) {
        // Re-schedule once the floor has passed.
        autosaveTimerRef.current = setTimeout(() => {
          persistDraft();
        }, AUTOSAVE_MIN_INTERVAL_MS - elapsed);
        return;
      }
      persistDraft();
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [draftHydrated, isEditMode, user, persistDraft]);

  // MAR dose marks live in the module store, not react-hook-form, so the form
  // watch() never sees them — subscribe directly so marking a dose schedules
  // the same debounced autosave as typing in a field.
  useEffect(() => {
    if (isEditMode) return;
    const unsub = marAdminSubscribe(() => scheduleAutosave());
    return () => unsub();
  }, [isEditMode, scheduleAutosave]);

  // The MAR mark store is a module-level singleton shared across the SPA. Reset
  // it when a fresh note mounts and when this page unmounts, so dose marks from
  // one note can never leak into the next (a resumed draft re-populates it via
  // hydrateFromDraft, which also clears first). Without this, "Save & exit" /
  // navigating between notes left marks resident that got submitted under the
  // wrong note.
  useEffect(() => {
    if (isEditMode) return;
    clearMarAdmin();
    // The DeselectableRadio store is the same class of module-level singleton:
    // radios answered on a previously viewed note (including an abandoned
    // ?edit= session reached by client-side navigation) would otherwise show
    // up pre-checked on a fresh note and merge into its submission. A resumed
    // draft re-seeds after its own clear in hydrateFromDraft.
    clearRadioStorage();
    return () => clearMarAdmin();
  }, [isEditMode]);

  // Apply a loaded Firestore draft into the form (RHF + radios + checkboxes + page).
  const hydrateFromDraft = useCallback((draft: NoteDraft) => {
    prefillDoneRef.current = true; // resumed draft wins over any ?patient= deep link
    // A ?patient= deep link may have prefilled a DIFFERENT client while the
    // resume banner was pending. Forget that identity before restoring the
    // draft, or the restore would read as a client switch and the clear
    // effect would wipe the draft's own choice/oversight answers. The skip
    // latch covers the has-content first-selection clear for the same reason:
    // the draft's client re-resolving is not a switch.
    prevClientKeyRef.current = null;
    skipFirstSelectionClearRef.current = true;
    reset(draft.formValues as FormValues);
    // reset() replaces the whole RHF store, which erases the q1_formRev='4'
    // stamp the mount effect wrote (drafts saved before the QEPR update have
    // no stamp in formValues, and the mount effect never re-runs). A draft is
    // by definition a NEW note being finished on today's form, so re-stamp.
    setValue('q1_formRev', '4');
    // Carry the draft's reserved submission id so a resume-then-submit
    // (or a retry after reload) overwrites the same note rather than
    // duplicating. Drafts written before this field fall back to '' and
    // a fresh id is minted on the next save/submit.
    submissionIdRef.current = draft.submissionId || '';
    setInitialClientName(String(draft.formValues.q3_clientName || ''));
    if (draft.formValues.q12_credential) {
      const cred = String(draft.formValues.q12_credential) as CredentialTier;
      setCredential(cred);
    }
    if (draft.formValues.q61_signature) {
      setInitialSignature(String(draft.formValues.q61_signature));
    }
    // Restore radio state (persist to localStorage too so DeselectableRadio sees
    // it). Clear FIRST so resume REPLACES the radio singleton rather than
    // unioning onto selections left resident from another note in this SPA
    // session (the same cross-note leak class fixed for the MAR mark store).
    clearRadioStorage();
    for (const [k, v] of Object.entries(draft.radioState)) {
      setRadio(k, v);
    }
    // Restore MAR dose marks (Page 5 Given/Held/Refused cards) into the store.
    // Clear FIRST so resume REPLACES the singleton store instead of unioning
    // onto marks left resident from a previous note in this SPA session — those
    // would otherwise ride along and be written under this note (the cross-note
    // "phantom administration" leak).
    clearMarAdmin();
    for (const entry of draft.marAdminState || []) {
      const { key, ...rec } = entry;
      if (key) setMarAdmin(key, rec as unknown as MarAdminRecord);
    }
    // Restore checkbox state after DOM is ready
    setTimeout(() => {
      if (!formRef.current) return;
      for (const [name, values] of Object.entries(draft.checkboxState)) {
        const checkboxes = formRef.current.querySelectorAll(`input[type="checkbox"][name="${name}"]`);
        checkboxes.forEach((el) => {
          const cb = el as HTMLInputElement;
          cb.checked = values.includes(cb.value);
        });
      }
    }, 200);
    setCurrentPage(draft.currentPage || 1);
  }, [reset]);

  // On mount (once auth + firebase are ready), check for an existing Firestore
  // draft. If found, show the resume banner. Autosave is gated on draftHydrated
  // so we never clobber an existing draft with an empty form on first render.
  // If the URL carries ?resume=1 (the nurse clicked Resume on the dashboard
  // banner), the decision is already made — auto-hydrate and skip the banner.
  const autoResume = searchParams.get('resume') === '1';
  useEffect(() => {
    if (!firebaseLoaded || !user || isEditMode || draftHydrated) return;
    let cancelled = false;
    (async () => {
      try {
        const draft = await loadDraft(user.uid);
        if (cancelled) return;
        if (draft) {
          if (autoResume) {
            hydrateFromDraft(draft);
            setResumeDecided(true);
            // Same short delay we use in handleResumeDraft so autosave doesn't
            // fire before the form has finished applying the saved values.
            setTimeout(() => setDraftHydrated(true), 400);
            // Strip ?resume=1 so a later refresh doesn't silently re-hydrate.
            const params = new URLSearchParams(searchParams.toString());
            params.delete('resume');
            const qs = params.toString();
            router.replace(qs ? `/progress-note?${qs}` : '/progress-note');
          } else {
            setPendingDraft(draft);
            // Surface a banner; autosave stays disabled until the nurse decides.
          }
        } else {
          setDraftHydrated(true);
        }
      } catch (err) {
        console.error('Failed to load draft:', err);
        setDraftHydrated(true); // fail open — allow autosave
      }
    })();
    return () => { cancelled = true; };
  }, [firebaseLoaded, user, isEditMode, draftHydrated, autoResume, hydrateFromDraft, router, searchParams]);

  // Autosave on form value changes. Programmatic writes (deep-link prefill,
  // reset) arrive with type undefined; only real user input has type
  // 'change' — nothing autosaves until the user has actually touched the
  // form. (Page-change saves below are already user-driven by definition.)
  useEffect(() => {
    if (isEditMode) return;
    const sub = watch((_, info) => {
      if (info.type === 'change') userTypedRef.current = true;
      if (userTypedRef.current) scheduleAutosave();
    });
    return () => sub.unsubscribe();
  }, [watch, isEditMode, scheduleAutosave]);

  // A pending debounced autosave must not outlive the page — backing out
  // within the 3s debounce window otherwise still writes the draft.
  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  // Autosave on page change (hard save, bypasses debounce).
  useEffect(() => {
    if (!draftHydrated || isEditMode) return;
    persistDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage]);

  const handleResumeDraft = () => {
    if (!pendingDraft) return;
    hydrateFromDraft(pendingDraft);
    setPendingDraft(null);
    setResumeDecided(true);
    // Small delay so the hydrate effects land before autosave gate opens.
    setTimeout(() => setDraftHydrated(true), 400);
  };

  const handleStartFresh = async () => {
    if (!user) return;
    try {
      await deleteDraft(user.uid);
    } catch (err) {
      console.error('Failed to clear old draft:', err);
    }
    // Start fresh = a clean MAR store AND radio store too. No navigation/unmount
    // happens here, so the singletons would otherwise keep marks/selections
    // resident from the prior note (the cross-note leak class).
    clearMarAdmin();
    clearRadioStorage();
    setPendingDraft(null);
    setResumeDecided(true);
    setDraftHydrated(true);
  };

  const handleSaveAndExit = async () => {
    // Force a save even if the debounce hasn't fired.
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    const saved = await persistDraft();
    if (!saved && saveStatus !== 'error') {
      // Nothing to save — still leave gracefully.
      router.push('/admin/submissions');
      return;
    }
    if (saveStatus === 'error') {
      alert('We couldn\'t save your draft. Check your connection and try again.');
      return;
    }
    router.push('/admin/submissions?draftSaved=1');
  };

  const [showDiscardModal, setShowDiscardModal] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  // Discard the current draft entirely: cancel any pending autosave, delete
  // the Firestore draft (if one exists), wipe local form state, and leave
  // the form. Used when a nurse decides not to keep what she's been typing.
  const handleDiscard = async () => {
    if (!user || discarding) return;
    setDiscarding(true);
    try {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      await deleteDraft(user.uid);
      // Remove any medication changes staged on this note so a discarded note
      // leaves nothing behind. Best-effort.
      if (submissionIdRef.current) await deleteStagedChangesForNote(submissionIdRef.current);
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(CHECKBOX_STORAGE_KEY);
      localStorage.removeItem('progress-note-page');
      localStorage.removeItem('progress-note-radio-draft');
      clearRadioStorage();
      clearMarAdmin();
      // Hard-navigate so the form unmounts cleanly and any in-flight autosave
      // listeners are torn down.
      window.location.href = '/admin/submissions?discarded=1';
    } catch (err) {
      console.error('Discard failed:', err);
      alert('We couldn\'t discard the draft. Please try again.');
      setDiscarding(false);
    }
  };

  // Load patients from Firebase on mount
  useEffect(() => {
    const loadPatients = async () => {
      try {
        setFirebaseLoaded(true);
        const data = await getPatients();
        setPatients(data);
      } catch (error) {
        console.error('Failed to load patients:', error);
      } finally {
        setLoading(false);
      }
    };

    loadPatients();
  }, []);

  // Deep-link prefill: /progress-note?patient=<id> (the "New progress note"
  // button on a client's dashboard) starts the note pre-scoped to that
  // client, filled from CANONICAL roster values — the same fields the
  // "Use roster patient" confirm path sets, including the patientId link
  // that drives the MAR section and duplicate checks. Deliberately narrow:
  // never in edit mode, never during an auto-resumed draft, at most once
  // (hydrateFromDraft latches the ref, so a resumed draft always wins), and
  // only while the client name is still blank. The id is ONLY a lookup key
  // into the fetched roster — never written raw; an unknown id no-ops to a
  // blank form. (The roster itself is org-wide for signed-in staff — the
  // same list the Page-1 search exposes; nurse scoping to care-team clients
  // happens at the dashboard, which won't render the button otherwise.)
  // Unlike the old localStorage rehydration this is explicit and URL-driven.
  const prefillPatientId = searchParams.get('patient');
  useEffect(() => {
    if (prefillDoneRef.current) return;
    if (!prefillPatientId || isEditMode || autoResume) return;
    if (patients.length === 0) return;
    if (String(getValues('q3_clientName') || '').trim()) return;
    const target = patients.find((p) => p.id === prefillPatientId);
    if (!target) return;
    prefillDoneRef.current = true;
    const fields = rosterNoteFields(target, String(getValues('q6_dateofService') || '') || undefined);
    for (const [key, value] of Object.entries(fields)) setValue(key, value);
    setInitialClientName(target.name);
  }, [prefillPatientId, patients, isEditMode, autoResume, getValues, setValue]);

  // Load submission data when editing
  useEffect(() => {
    if (!editId || editLoaded) return;

    const loadEditData = async () => {
      try {
        // Scrub radios left resident from a previously viewed note in this
        // SPA session BEFORE the fetch, so the edit form never paints another
        // note's answers pre-checked while this note loads. The post-load
        // seeding below repopulates from this note's own stored values.
        clearRadioStorage();
        const data = await getSubmission(editId);
        // This editor is the SHIFT note form. An RN oversight visit note
        // loaded here would render mostly-empty and be unsaveable behind the
        // shift required-field gates — send the user back to the detail view.
        if (data && data.noteType === 'rn-oversight-visit') {
          alert('This is an RN oversight visit note; it cannot be edited in the progress note form.');
          router.push(`/admin/submissions/${editId}`);
          return;
        }
        if (data && data.noteType === 'home-supervisory-visit') {
          alert('This is a home supervisory visit; it cannot be edited in the progress note form.');
          router.push(`/admin/submissions/${editId}`);
          return;
        }
        if (!data) {
          alert('Submission not found.');
          router.push('/admin/submissions');
          return;
        }

        // Cast to Record for dynamic access
        const rawData = data as unknown as Record<string, string>;

        // Snapshot the as-loaded values so the submit handler can diff against
        // them and decide whether an edit actually changed anything (gates the
        // "reason for edit" prompt).
        originalEditDataRef.current = { ...(data as unknown as Record<string, unknown>) };

        // Set credential first to ensure correct pages are shown
        if (rawData.q12_credential) {
          handleCredentialChange(rawData.q12_credential);
        }

        // Reset the entire form with saved data (synchronous for RHF fields)
        reset(rawData);

        // Legacy submissions store BP as one "120/80" string; the form now
        // exposes systolic + diastolic as separate numeric inputs. Parse the
        // legacy value into the two new fields so editing an old note works
        // seamlessly.
        if (rawData.q17_bloodPressure) {
          const [sys, dia] = rawData.q17_bloodPressure.split('/').map((p) => p.trim());
          if (sys) setValue('q17_systolic', sys);
          if (dia) setValue('q17_diastolic', dia);
        }

        // Set React-controlled fields
        setInitialClientName(rawData.q3_clientName || '');
        if (rawData.q61_signature) setInitialSignature(rawData.q61_signature);

        // Wait for DOM to render all pages, then populate radio/checkbox fields
        setTimeout(() => {
          if (!formRef.current) return;

          // Replace the radio singleton, never union onto it: radios left
          // resident from a previously viewed note in this SPA session would
          // otherwise merge into THIS note's payload at save (the same
          // cross-note leak class fixed for drafts and the MAR store).
          clearRadioStorage();

          // Set radio buttons via global store
          for (const [key, value] of Object.entries(rawData)) {
            if (!value || key === 'submittedAt' || key === 'lastUpdatedAt' || key === 'status') continue;
            const radioEl = formRef.current?.querySelector(`input[type="radio"][name="${key}"]`);
            if (radioEl) setRadio(key, value);
          }

          // Set checkboxes from comma-separated values
          const checkboxNames = new Set<string>();
          formRef.current?.querySelectorAll('input[type="checkbox"]').forEach((el) => {
            checkboxNames.add((el as HTMLInputElement).name);
          });
          for (const [key, value] of Object.entries(rawData)) {
            if (!value || !checkboxNames.has(key)) continue;
            const checkboxes = formRef.current?.querySelectorAll(`input[type="checkbox"][name="${key}"]`);
            checkboxes?.forEach((cb) => {
              (cb as HTMLInputElement).checked = joinedValueIncludes(
                value as string,
                (cb as HTMLInputElement).value
              );
            });
          }

          setEditLoaded(true);

          // Calculate total hours from saved start/end times via React state
          if (rawData.q7_shiftStart && rawData.q62_shiftEndTime) {
            const [sH, sM] = rawData.q7_shiftStart.split(':').map(Number);
            const [eH, eM] = rawData.q62_shiftEndTime.split(':').map(Number);
            const startMin = sH * 60 + sM;
            let endMin = eH * 60 + eM;
            if (endMin < startMin) endMin += 24 * 60;
            setInitialTotalHours(((endMin - startMin) / 60).toFixed(2));
          }
        }, 300);
      } catch (error) {
        console.error('Failed to load submission for editing:', error);
        alert('Failed to load submission data.');
        router.push('/admin/submissions');
      }
    };

    loadEditData();
  }, [editId, editLoaded]);

  // Keep the nurse's own duplicate-request state live so the modal/banner
  // react the instant an admin approves or denies (no refresh).
  useEffect(() => {
    if (!user || isEditMode) return;
    const unsub = subscribeOwnDupRequest(user.uid, (req) => setDupRequestState(req));
    return () => unsub();
  }, [user, isEditMode]);

  // Does an approval request still apply to the client + date currently in the
  // form? An approval is only honored for the exact shift it was granted for.
  const reqMatchesCurrent = useCallback(
    (req: DuplicateRequest | undefined): boolean => {
      if (!req) return false;
      const dos = String(getValues('q6_dateofService') || '').trim();
      if (req.dateOfService !== dos) return false;
      const pid = String(getValues('patientId') || '').trim();
      if (pid && req.patientId) return req.patientId === pid;
      return normalizeName(req.clientName) === normalizeName(String(getValues('q3_clientName') || ''));
    },
    [getValues]
  );

  // The duplicate hard stop. Returns true if she may proceed. `forSubmit`
  // tightens it: at submit only an APPROVED matching request lets a duplicate
  // through; for navigation a PENDING request also lets her keep working.
  // Admins and edit-mode bypass entirely. Sets `dupBlock` (and surfaces the
  // modal) when blocked.
  const passesDuplicateGate = useCallback(
    async (forSubmit: boolean): Promise<boolean> => {
      if (!user || role === 'admin' || isEditMode) return true;
      const clientName = String(getValues('q3_clientName') || '').trim();
      const dateOfService = String(getValues('q6_dateofService') || '').trim();
      const patientId = String(getValues('patientId') || '').trim();
      if (!clientName || !dateOfService) return true; // not enough to check yet
      const match = await findDuplicateSubmission({
        nurseId: user.uid,
        dateOfService,
        patientId: patientId || undefined,
        clientName,
        excludeId: ensureSubmissionId(),
      });
      if (!match) {
        setDupBlock(null);
        return true;
      }
      const req = dupRequestState;
      const matches = reqMatchesCurrent(req);
      // A request left over from a different client/date no longer applies.
      if (req && !matches && user) {
        void clearDuplicateRequest(user.uid);
      }
      if (matches && req) {
        if (req.status === 'approved') return true;
        if (req.status === 'pending' && !forSubmit) return true;
      }
      setDupBlock(match);
      return false;
    },
    [user, role, isEditMode, getValues, ensureSubmissionId, dupRequestState, reqMatchesCurrent]
  );

  // File (or re-file) the approval request, then let her keep working while it's
  // pending. The own-draft subscription flips dupRequestState to 'pending'.
  const fileDuplicateRequest = useCallback(async () => {
    if (!user) return;
    const clientName = String(getValues('q3_clientName') || '').trim();
    const dateOfService = String(getValues('q6_dateofService') || '').trim();
    const patientId = String(getValues('patientId') || '').trim();
    setDupFiling(true);
    try {
      const res = await authedFetch('/api/duplicate-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientName, dateOfService, patientId: patientId || undefined, reason: dupReason.trim() }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Request failed (${res.status})`);
      }
      setDupBlock(null);
      setDupReason('');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not send the request. Please try again.');
    } finally {
      setDupFiling(false);
    }
  }, [user, getValues, dupReason]);

  const handlePreviousPage = () => {
    if (activeIndex > 0) {
      setCurrentPage(activePages[activeIndex - 1]);
      window.scrollTo(0, 0);
    }
  };

  const handleNextPage = async () => {
    if (activeIndex < totalActivePages - 1) {
      // Catch a duplicate at the start: block leaving Page 1 if she's already
      // documented this client on this date (unless approved / pending).
      if (currentPage === 1) {
        const ok = await passesDuplicateGate(false);
        if (!ok) return;
      }
      setCurrentPage(activePages[activeIndex + 1]);
      window.scrollTo(0, 0);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!formRef.current) return;

    // Helper: should this element be validated? We validate required fields on
    // EVERY tab the current credential uses — not just the tab on screen — and
    // jump to the first offender below. Submit lives on the last tab, so a
    // tab-scoped check would let a blank field on an earlier tab slip through.
    // We therefore IGNORE the page-level display:none that merely reflects the
    // active tab, but still skip fields hidden inside a collapsed section or
    // behind a credential overlay (pointerEvents:none), and skip whole tabs
    // this credential doesn't use.
    const isElementValidatable = (el: HTMLElement): boolean => {
      const form = formRef.current;
      if (!form) return false;
      let current: HTMLElement | null = el;
      while (current && current.parentElement && current.parentElement !== form) {
        if (current.style.display === 'none') return false;
        if (current.style.pointerEvents === 'none' && current.style.opacity !== '') return false;
        current = current.parentElement;
      }
      // `current` is now the page-level wrapper (a direct child of the form).
      if (!current || current.parentElement !== form) return false;
      const pageNum = Array.from(form.children).indexOf(current) + 1;
      return activePages.includes(pageNum);
    };

    // Run RHF's validation so the validate rules (numeric range guards,
    // conditional physician-notify rules) populate formState.errors and
    // render inline <span role="alert"> messages we can find in the DOM.
    await trigger();

    // Single needs-attention pass — walks the form in DOM order so the
    // form jumps to whichever issue appears FIRST across all 7 pages,
    // not whichever RHF rule fires first. Two sources:
    //   1. <span role="alert"> rendered by FieldError (RHF rule failures)
    //   2. <input/select/textarea required> that's visible and empty
    //
    // Using querySelectorAll preserves DOM order, so a missing Client Name
    // on page 1 wins over a missing physician detail on page 6. Selecting
    // both kinds in a single query keeps the ordering correct without
    // having to merge two sorted lists.
    const candidates = Array.from(
      formRef.current.querySelectorAll<HTMLElement>(
        '[role="alert"], input[required], select[required], textarea[required]'
      )
    ).filter((el) => {
      if (!isElementValidatable(el)) return false;
      if (el.getAttribute('role') === 'alert') return true;
      const input = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if ((input as HTMLInputElement).type === 'hidden') return false;
      if ((input as HTMLInputElement).type === 'checkbox') {
        return !(input as HTMLInputElement).checked;
      }
      return !input.value || input.value.trim() === '';
    });

    if (candidates.length > 0) {
      const target = candidates[0];

      // Human-readable name for a candidate so the alert can say *what* is
      // missing. The form is noValidate (native "please fill this in" bubbles
      // are suppressed) and `required` isn't an RHF rule, so empty required
      // fields render no inline message — without this the nurse just gets
      // silently scrolled to a blank box and thinks Submit is broken.
      const friendlyLabel = (el: HTMLElement): string => {
        if (el.getAttribute('role') === 'alert') {
          return (el.textContent || '').trim();
        }
        const id = el.id;
        if (id) {
          const lab = formRef.current?.querySelector<HTMLElement>(`label[for="${id}"]`);
          if (lab?.textContent) return lab.textContent.replace(/[*⚠]/g, '').trim();
        }
        const aria = el.getAttribute('aria-label');
        if (aria) return aria.trim();
        const ph = (el as HTMLInputElement).placeholder;
        if (ph) return ph.trim();
        return 'a required field';
      };
      const missingLabels = Array.from(
        new Set(candidates.map(friendlyLabel).filter(Boolean))
      );

      // Walk up to the page-level wrapper (direct child of the form) so we
      // can switch tabs before scrolling.
      let pageWrap: HTMLElement | null = target;
      while (pageWrap && pageWrap.parentElement !== formRef.current) {
        pageWrap = pageWrap.parentElement;
      }
      if (pageWrap) {
        const pageIndex = Array.from(formRef.current.children).indexOf(pageWrap);
        if (pageIndex >= 0) setCurrentPage(pageIndex + 1);
      }
      setTimeout(() => {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Focus the field itself when it's an input (not the alert message),
        // and flag it red so it's obvious which box needs attention. The
        // highlight clears itself once she starts typing.
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
          const inp = target as HTMLInputElement;
          inp.style.border = '2px solid #c62828';
          inp.style.background = '#fff5f5';
          inp.focus();
          const clearHighlight = () => {
            inp.style.border = '';
            inp.style.background = '';
            inp.removeEventListener('input', clearHighlight);
          };
          inp.addEventListener('input', clearHighlight);
        }
      }, 80);

      const list = missingLabels.slice(0, 6).map((l) => `• ${l}`).join('\n');
      const more =
        missingLabels.length > 6 ? `\n…and ${missingLabels.length - 6} more` : '';
      alert(
        `Please complete the following required field${missingLabels.length === 1 ? '' : 's'} before submitting:\n\n${list}${more}\n\nWe've taken you to the first one and highlighted it in red.`
      );
      return;
    }

    // Blood pressure: require either a full reading (both numbers) OR a
    // documented reason it couldn't be obtained. We check this explicitly
    // rather than with the HTML `required` attribute so (a) a nurse can
    // legitimately skip BP when it's genuinely unobtainable, and (b) the
    // check fires from any tab — the required-field scan above only sees the
    // tab the nurse is currently on.
    const bpSys = String(getValues('q17_systolic') || '').trim();
    const bpDia = String(getValues('q17_diastolic') || '').trim();
    const bpReason = String(getValues('q17_bpNotObtainedReason') || '').trim();
    // The section-level "unable to obtain vitals" reason also covers BP —
    // but never a HALF-entered reading: one number with the other blank is a
    // data error regardless of any documented reason.
    const vitalsReason = String(getValues('q16_vitalsNotObtainedReason') || '').trim();
    // BP is only routinely required from age 3 (AAP). Under 3 it's optional, so
    // a blank reading needs no reason — but a HALF-entered reading is a data
    // error at any age.
    const bpRequired = isBpRoutinelyRequired(
      String(getValues('q5_ageYears') || ''),
      String(getValues('q4_dateofBirth') || ''),
    );
    const bpHasReading = bpSys !== '' && bpDia !== '';
    const bpPartial = (bpSys !== '') !== (bpDia !== '');
    if (bpPartial || (bpRequired && !bpHasReading && bpReason === '' && vitalsReason === '')) {
      const partial = bpPartial;
      setCurrentPage(2);
      setTimeout(() => {
        const sysEl = formRef.current?.querySelector('#q17_systolic') as HTMLInputElement | null;
        if (sysEl) {
          sysEl.style.border = '2px solid #c62828';
          sysEl.style.background = '#fff5f5';
          sysEl.focus();
          sysEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
      alert(
        partial
          ? 'Please enter BOTH blood pressure numbers (top and bottom), or choose a reason it could not be obtained.'
          : 'Please enter a blood pressure, or — if it could not be obtained — choose a reason from the dropdown under the BP boxes on the Vitals tab.'
      );
      return;
    }

    // Vitals rechecks (later readings in the same shift): every added block
    // needs a time and at least one vital, both BP numbers or neither, and a
    // route / oxygen source once their value is present. The DOM scan above
    // catches the plain `required` inputs when the nurse is on Tab 2; this
    // owns the either/or rules and fires from any tab. Same escort as the
    // seizure gate: switch tab, scroll, red-outline, focus.
    {
      const recheckGaps = vitalsRecheckGaps(getValues() as Record<string, unknown>);
      if (recheckGaps.length > 0) {
        setCurrentPage(2);
        const firstTarget = recheckGaps[0].targetId;
        setTimeout(() => {
          const el = formRef.current?.querySelector(`#${firstTarget}`) as HTMLInputElement | null;
          if (!el) return;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.style.border = '2px solid #c62828';
          el.style.background = '#fff5f5';
          const clearHighlight = () => {
            el.style.border = '';
            el.style.background = '';
            el.removeEventListener('input', clearHighlight);
            el.removeEventListener('change', clearHighlight);
          };
          el.addEventListener('input', clearHighlight);
          el.addEventListener('change', clearHighlight);
          el.focus();
        }, 150);
        alert(
          `A vitals recheck on the Status & Vitals tab isn't complete:\n\n${recheckGaps.map((g) => `• ${g.label}`).join('\n')}\n\n` +
            `We've taken you to the first one and highlighted it in red. (Remove a recheck you didn't mean to add.)`
        );
        return;
      }
    }

    // Abnormal-vitals follow-up (rev 4+): a first-set vital outside the
    // age range must be retaken after a rest interval, and one that stays
    // out of range needs a documented action (src/lib/vitalsFollowUp.ts).
    // Same escort as the recheck gate. Critical values additionally get the
    // escalation modal below.
    {
      const all = getValues() as Record<string, unknown>;
      if (vitalsFollowUpApplies(all)) {
        const followUpGaps = vitalsFollowUpGaps(all, noteVitalRanges(all));
        if (followUpGaps.length > 0) {
          setCurrentPage(2);
          const firstTarget = followUpGaps[0].targetId;
          setTimeout(() => {
            const el = formRef.current?.querySelector(`#${firstTarget}`) as HTMLElement | null;
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.style.outline = '2px solid #c62828';
            el.style.outlineOffset = '2px';
            const clearHighlight = () => {
              el.style.outline = '';
              el.style.outlineOffset = '';
              el.removeEventListener('input', clearHighlight);
              el.removeEventListener('change', clearHighlight);
              el.removeEventListener('click', clearHighlight);
            };
            el.addEventListener('input', clearHighlight);
            el.addEventListener('change', clearHighlight);
            el.addEventListener('click', clearHighlight);
            if (el.tagName === 'INPUT' || el.tagName === 'SELECT') (el as HTMLInputElement).focus();
          }, 150);
          alert(
            `A vital sign was outside the expected range and needs a follow-up before this note can be submitted:\n\n${followUpGaps.map((g) => `• ${g.label}`).join('\n')}\n\n` +
              `We've taken you to the Vitals section and highlighted it in red.`
          );
          return;
        }
      }
    }

    // Date-of-service guardrails. The picker has max={today}, but a date can
    // still be typed; and a far-past date is where typos (wrong month/day) land.
    // (a) HARD block a future date. (b) SOFT confirm when more than 7 days back.
    const dosStr = String(getValues('q6_dateofService') || '').trim();
    if (dosStr) {
      // Compare at day granularity in local time (anchor at noon to dodge DST).
      const dos = new Date(dosStr + 'T12:00:00');
      const now = new Date();
      const todayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
      if (!Number.isNaN(dos.getTime())) {
        const daysDiff = Math.round((todayNoon.getTime() - dos.getTime()) / 86_400_000);
        if (daysDiff < 0) {
          // Future date: hard stop, no override.
          setCurrentPage(1);
          setTimeout(() => {
            const el = formRef.current?.querySelector('#q6_dateofService') as HTMLElement | null;
            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            (el as HTMLInputElement | null)?.focus();
          }, 100);
          alert('The date of service cannot be in the future. Please correct it before submitting.');
          return;
        }
        if (daysDiff > 7 && !skipDateConfirmRef.current) {
          // Backdated more than a week: confirm once (late entries are allowed).
          setPendingDateConfirm({ date: dosStr, daysAgo: daysDiff });
          return;
        }
      }
    }
    skipDateConfirmRef.current = false;

    // Shift End Date (which prints as "Date Signed") can never be BEFORE the
    // date of service: you can't sign off on a shift before it happened. Equal
    // or later is fine (same-day, overnight into the next day, or a late
    // signature). The picker floors at the service date, but a value can still
    // be typed, so enforce it here. Future-dating is already blocked by the
    // input's max={today}.
    const shiftEndStr = String(getValues('q62_shiftEndDate') || '').trim();
    if (dosStr && shiftEndStr) {
      const dos = new Date(dosStr + 'T12:00:00');
      const end = new Date(shiftEndStr + 'T12:00:00');
      if (!Number.isNaN(dos.getTime()) && !Number.isNaN(end.getTime()) && end.getTime() < dos.getTime()) {
        setCurrentPage(activePages[activePages.length - 1]);
        setTimeout(() => {
          const el = formRef.current?.querySelector('#q62_shiftEndDate') as HTMLElement | null;
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          (el as HTMLInputElement | null)?.focus();
        }, 100);
        alert(
          'The shift end date (date signed) cannot be before the date of service. ' +
          'A note cannot be signed before the shift it documents. Please correct the shift end date.'
        );
        return;
      }
    }

    // The shift WINDOW itself must be possible: end datetime strictly after
    // start datetime. Without this, an end-before-start entry submits with
    // 0.00 total hours (real incident, 08/15: 20:30 -> 14:30 same day), and
    // the requires-MAR gate silently reinterprets end<start as an overnight
    // shift — turning an AM/PM typo into a wall of "missing doses" with no
    // pointer at the actual error (real incident, 19:30 typed for 07:30).
    // Overnight shifts remain legal: set the Shift End Date to the next day.
    {
      const startStr = String(getValues('q7_shiftStart') || '').trim();
      const endTimeStr = String(getValues('q62_shiftEndTime') || '').trim();
      if (dosStr && shiftEndStr && startStr && endTimeStr) {
        const startDT = new Date(`${dosStr}T${startStr}`);
        const endDT = new Date(`${shiftEndStr}T${endTimeStr}`);
        if (
          !Number.isNaN(startDT.getTime()) &&
          !Number.isNaN(endDT.getTime()) &&
          endDT.getTime() <= startDT.getTime()
        ) {
          setCurrentPage(activePages[activePages.length - 1]);
          setTimeout(() => {
            const el = formRef.current?.querySelector('#q62_shiftEndTime') as HTMLElement | null;
            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            (el as HTMLInputElement | null)?.focus();
          }, 100);
          alert(
            `The shift end (${shiftEndStr} at ${endTimeStr}) is not after the shift start (${dosStr} at ${startStr}), ` +
            'so total hours cannot be calculated.\n\n' +
            'If this was an overnight shift, set the Shift End Date to the NEXT day.\n' +
            'Otherwise, correct the Shift Start Time (Page 1) or the Shift End Time.'
          );
          return;
        }
      }
    }

    // Client condition at shift end is a DeselectableRadio (stored in the
    // radio module store, not RHF) with no HTML `required` attribute, so the
    // required-field scan above can't see it. Enforce it explicitly like the
    // signature/BP checks so it actually blocks submission.
    const conditionAtEnd = String(radioState['q60_conditionAtEnd'] || '').trim();
    if (!conditionAtEnd) {
      setCurrentPage(activePages[activePages.length - 1]);
      setTimeout(() => {
        const radio = formRef.current?.querySelector(
          'input[name="q60_conditionAtEnd"]'
        ) as HTMLElement | null;
        radio?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
      alert("Please select the client's condition at shift end before submitting.");
      return;
    }

    // Feeding-tube documentation gate. The tube block lives in a collapsible
    // GI section, so the DOM required-field scan above skips it when collapsed,
    // and the Feeding Given / HOB answers are DeselectableRadios the scan can't
    // see — enforce here from any tab (BP-check pattern). Tube present → type,
    // site appearance, and a Yes/No feeding answer are required; feeding given
    // → method, volume/rate, and HOB positioning too. "No" answers are always
    // accepted — the gate demands an answer, never a feed. New notes only:
    // historical notes predate these fields and editing one must not force
    // data invention.
    if (!isEditMode && (credential === 'LPN' || credential === 'RN')) {
      const tubePresent = String(radioState['q33_gtubePresent'] || '').trim();
      const tubeFeedingGiven = String(radioState['q33_feedingGiven'] || '').trim();
      const tubeMissing: { label: string; targetId: string }[] = [];
      if (clientHasFeedingTube && !tubePresent) {
        tubeMissing.push({
          label: 'Feeding Tube Present? — this client is flagged as having a feeding tube',
          targetId: 'q33_gtubePresentRow',
        });
      }
      if (tubePresent === 'Yes') {
        if (!String(getValues('q33_tubeType') || '').trim()) {
          tubeMissing.push({ label: 'Tube Type', targetId: 'q33_tubeType' });
        }
        if (!String(getValues('q33_gtubeSiteAppearance') || '').trim()) {
          tubeMissing.push({ label: 'Insertion Site Appearance', targetId: 'q33_gtubeSiteAppearance' });
        }
        if (!tubeFeedingGiven) {
          tubeMissing.push({ label: 'Feeding Given? (answer "No" to document a no-feed shift)', targetId: 'q33_feedingGivenRow' });
        }
        if (tubeFeedingGiven === 'Yes') {
          if (!String(getValues('q33_feedingMethod') || '').trim()) {
            tubeMissing.push({ label: 'Feeding Method', targetId: 'q33_feedingMethod' });
          }
          if (!String(getValues('q33_feedVolume') || '').trim()) {
            tubeMissing.push({ label: 'Volume / Rate', targetId: 'q33_feedVolume' });
          }
          if (!String(radioState['q33_hobElevated'] || '').trim()) {
            tubeMissing.push({ label: 'HOB Elevated ≥30° During/After Feeding?', targetId: 'q33_hobElevatedRow' });
          }
        }
      }
      if (tubeMissing.length > 0) {
        setCurrentPage(3);
        setGiExpandSignal((n) => n + 1);
        const firstTubeTarget = tubeMissing[0].targetId;
        setTimeout(() => {
          const el = formRef.current?.querySelector(`#${firstTubeTarget}`) as HTMLElement | null;
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (el && (el.tagName === 'SELECT' || el.tagName === 'INPUT')) {
            (el as HTMLInputElement).focus();
          }
        }, 150);
        const tubeList = tubeMissing.map((m) => `• ${m.label}`).join('\n');
        alert(
          `The feeding tube documentation isn't complete:\n\n${tubeList}\n\n` +
          `We've opened the Feeding Tube section on the Observations tab and taken you to the first one — the fields that still need an answer are outlined in red.`
        );
        return;
      }
    }

    // Seizure gate, two layers, new notes only (historical notes predate the
    // log):
    //  1. Attestation: a client flagged hasSeizureDisorder must have "No
    //     seizure noted" or a logged seizure on every note. LPN/RN only, like
    //     the tube gate: the System Assessments block is read-only for
    //     HHA/CNA, so demanding the answer would lock their notes out.
    //  2. Completeness: whenever the answer is "Yes", every seizure entry
    //     needs its required fields, for ANY credential and ANY client. A
    //     half-filled seizure must never submit just because the roster flag
    //     is off.
    // The Yes/No is a DeselectableRadio (invisible to the DOM scan) and the
    // blocks live in the collapsible Neurological section (skipped by the
    // scan while collapsed), so enforce here from any tab. Escort mirrors the
    // required-field scan: open the section, scroll, red-outline, focus.
    if (!isEditMode) {
      const seizureAttestationRequired =
        clientHasSeizureDisorder && (credential === 'LPN' || credential === 'RN');
      const gateData: Record<string, unknown> = { ...(getValues() as Record<string, unknown>) };
      for (const [k, v] of Object.entries(radioState)) {
        if (v) gateData[k] = v;
      }
      const gaps = seizureGaps(gateData, { attestationRequired: seizureAttestationRequired });
      if (gaps.length > 0) {
        setCurrentPage(3);
        setNeuroExpandSignal((n) => n + 1);
        const firstTarget = gaps[0].targetId;
        setTimeout(() => {
          const el = formRef.current?.querySelector(`#${firstTarget}`) as HTMLElement | null;
          if (!el) return;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          // Same red outline the required-field scan paints, so the nurse
          // sees WHICH box, not just which section. Clears once she edits it
          // (a wrapper row clears on the click that answers its radio).
          const isInput = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA';
          const clearEvents: string[] = isInput ? ['input', 'change'] : ['click', 'change'];
          el.style.border = '2px solid #c62828';
          el.style.background = '#fff5f5';
          const clearHighlight = () => {
            el.style.border = '';
            el.style.background = '';
            for (const ev of clearEvents) el.removeEventListener(ev, clearHighlight);
          };
          for (const ev of clearEvents) el.addEventListener(ev, clearHighlight);
          if (isInput) (el as HTMLInputElement).focus();
        }, 150);
        const lead = clientHasSeizureDisorder
          ? `This client has a seizure disorder, and the seizure log isn't complete:`
          : `You answered "Yes" to a seizure event, and the seizure log isn't complete:`;
        alert(
          `${lead}\n\n${gaps.map((g) => `• ${g.label}`).join('\n')}\n\n` +
            `We've opened the Neurological section on the Observations tab and taken you there. ` +
            `Answer "No seizure noted" if none occurred, or add one entry per seizure.`,
        );
        return;
      }
    }

    // Care plan task gate. Every task presented from the client's approved
    // plan needs an answer — 'N/A' always satisfies, so this demands an
    // answer, never a claim of care. Statuses live in the radio store (the
    // DOM required-scan can't see DeselectableRadios), so merge store over
    // values before checking. New notes only, same as the tube gate.
    if (!isEditMode) {
      const gateData: Record<string, unknown> = { ...(getValues() as Record<string, unknown>) };
      for (const [k, v] of Object.entries(radioState)) {
        if (v) gateData[k] = v;
      }
      const unansweredTasks = unansweredCareTasks(gateData);
      if (unansweredTasks.length > 0) {
        setCurrentPage(4);
        const firstTaskId = unansweredTasks[0].id;
        setTimeout(() => {
          const el = formRef.current?.querySelector(`#careTaskRow_${firstTaskId}`) as HTMLElement | null;
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 150);
        const taskList = unansweredTasks.slice(0, 6).map((t) => `• ${t.name}`).join('\n');
        const more = unansweredTasks.length > 6 ? `\n…and ${unansweredTasks.length - 6} more` : '';
        alert(
          `${unansweredTasks.length === 1 ? 'A care plan task still needs' : 'Some care plan tasks still need'} an answer:\n\n${taskList}${more}\n\n` +
          `We've taken you to the Care Plan Tasks section — answer each task (“N/A” is fine when it doesn't apply today).`
        );
        return;
      }
    }

    // Healthcare plan review gate. When the client has healthcare plans on
    // file, the nurse must hold a read receipt for the current version of
    // each one (see HealthcarePlansPanel, which keeps the hcpReviewMeta
    // snapshot current). New notes only. If the list could not be loaded the
    // snapshot is empty and the note is not held up by it.
    if (!isEditMode && activePages.includes(3)) {
      const unreviewed = unreviewedPlansOnNote(getValues() as Record<string, unknown>);
      if (unreviewed.length > 0) {
        setCurrentPage(3);
        const firstId = unreviewed[0].documentId;
        setTimeout(() => {
          const el = formRef.current?.querySelector(`#hcpPlan_${firstId}`) as HTMLElement | null;
          if (!el) return;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.style.border = '2px solid #c62828';
          el.style.background = '#fff5f5';
          const clear = () => {
            el.style.border = '';
            el.style.background = '';
            el.removeEventListener('click', clear);
          };
          el.addEventListener('click', clear);
        }, 150);
        const planList = unreviewed.slice(0, 6).map((p) => `• ${p.title}`).join('\n');
        const more = unreviewed.length > 6 ? `\n…and ${unreviewed.length - 6} more` : '';
        alert(
          `${unreviewed.length === 1 ? "One of this client's healthcare plans still needs" : "Some of this client's healthcare plans still need"} your review:\n\n${planList}${more}\n\n` +
          `We've taken you to Healthcare Plans in the Safety Checklist. Open each plan, read it, then choose "I Have Read This Plan". You only do this once per plan.`
        );
        return;
      }
    }

    // Adverse drug reaction: when the nurse reports one via the Medication
    // Tolerance radio (page 5, LPN/RN only), the detail box becomes required.
    // We enforce it here rather than via the DOM `required` scan because the
    // box is collapsible (display:none when collapsed hides the inputs from the
    // scan), and the reaction-type checkbox group + Physician Notified radio
    // aren't native-required elements. Prefix-matched via isAdverseTolerance:
    // an exact match against one punctuation variant of the radio label went
    // dead when the label changed (em dash -> semicolon, 2026-06-10).
    if (
      activePages.includes(5) &&
      isAdverseTolerance(String(radioState['q43_medTolerance'] || ''))
    ) {
      const reactionMed = String(getValues('q43_reactionMed') || '').trim();
      const reactionDesc = String(getValues('q43_reactionDescription') || '').trim();
      const reactionPhys = String(radioState['q43_reactionPhysNotified'] || '').trim();
      const reactionTypeChecked =
        (formRef.current?.querySelectorAll(
          'input[type="checkbox"][name="q43_reactionType"]:checked'
        ).length ?? 0) > 0;

      const missing: string[] = [];
      if (!reactionMed) missing.push('Medication Involved');
      if (!reactionTypeChecked) missing.push('Reaction Type (select at least one)');
      if (!reactionDesc) missing.push('Description of Reaction');
      if (reactionPhys !== 'Yes' && reactionPhys !== 'No') missing.push('Physician Notified? (Yes or No)');

      if (missing.length > 0) {
        setCurrentPage(5);
        setTimeout(() => {
          const box = formRef.current?.querySelector('#adverse-reaction-detail') as HTMLElement | null;
          box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 100);
        alert(
          `You reported an adverse reaction, so please complete the Adverse Reaction / Intolerance Detail section before submitting:\n\n${missing
            .map((m) => `• ${m}`)
            .join('\n')}`
        );
        return;
      }
    }

    // MAR dose marks: enforced from the STORE, not the DOM, because a marked
    // card can be collapsed/unmounted (the completed-doses section) or resumed
    // from a draft without ever mounting — the required-input scan can't see
    // those. A held/refused dose must say why; a given PRN ("as needed") dose
    // must record why it was given and what happened (the effectiveness
    // follow-up). Same mark selection the submit write uses, so anything this
    // passes is exactly what gets written.
    if (activePages.includes(5)) {
      const marPid = String(getValues('patientId') || '').trim();
      const incomplete: string[] = [];
      if (marPid) {
        for (const m of selectSubmittableMarks(getAllMarAdmin(), {
          patientId: marPid,
          sessionId: submissionIdRef.current,
        })) {
          const med = m.medName || 'a medication';
          const isPrnMark = m.isPRN || m.scheduledTime === 'PRN';
          if ((m.status === 'held' || m.status === 'refused') && !(m.reason || '').trim()) {
            incomplete.push(`${med}: reason it was ${m.status}`);
          } else if (m.status === 'given' && isPrnMark) {
            if (!(m.reason || '').trim()) incomplete.push(`${med}: reason the PRN dose was given`);
            if (!(m.outcome || '').trim()) incomplete.push(`${med}: outcome / result of the PRN dose`);
          }
          // A given PRN / one-off mark has no scheduled slot to fall back on,
          // so a blank "Time given" would make the dose untimed on the legal
          // record AND slip past the shift-window gate below ('' classifies
          // as 'unknown'). Scheduled marks fall back to the slot, so only the
          // slotless kinds are required here.
          if (
            m.status === 'given' &&
            (isPrnMark || m.scheduledTime === 'unscheduled') &&
            !(m.actualTime || '').trim()
          ) {
            incomplete.push(`${med}: time the dose was given`);
          }
          // An order with hold / check-before-giving parameters: a given dose
          // must carry the nurse's acknowledgment that she checked them. The
          // criteria are snapshotted onto the mark when it is created, so the
          // gate reads the mark, not the live order (which may have changed).
          if (m.status === 'given' && (m.parameters || '').trim() && m.parametersChecked !== true) {
            incomplete.push(`${med}: confirm the parameters were checked before the dose was given`);
          }
          // ...and the reading the decision was based on (given OR held): a
          // "hold if BP above 120/80" order is only defensible with the BP.
          if (
            (m.status === 'given' || m.status === 'held') &&
            (m.parameters || '').trim() &&
            !(m.parametersReading || '').trim()
          ) {
            incomplete.push(`${med}: the reading you checked against the parameters (e.g., BP)`);
          }
          // Sliding-scale dose: the reading the dose was looked up from, and
          // (when the amount given differs from the scale) the amount and why.
          if (m.hasSlidingScale) {
            for (const problem of scaleMarkProblems(m)) incomplete.push(`${med}: ${problem}`);
          }
          // A family/proxy dose is legal (starred on the MAR) but must say WHO
          // gave it — an anonymous escape hatch would defeat the attestation.
          if (
            m.status === 'given' &&
            m.administeredByType &&
            m.administeredByType !== 'nurse' &&
            m.administeredByType !== 'self' &&
            !(m.administratorName || '').trim()
          ) {
            incomplete.push(`${med}: name of the person who administered it`);
          }
        }
      }
      if (incomplete.length > 0) {
        setCurrentPage(5);
        window.scrollTo(0, 0);
        alert(
          `Please complete the medication documentation before submitting:\n\n${incomplete
            .map((m) => `• ${m}`)
            .join('\n')}\n\n(Expand "scheduled doses documented today" on the Medications page if a dose is collapsed.)`
        );
        return;
      }
    }

    // Dose-vs-shift-window gate (owner request after a nurse repeatedly
    // charted 22:00 doses as NURSE-GIVEN on a shift that ended mid-afternoon:
    // an attestation of personally administering meds while not in the home).
    // A nurse-given dose must fall inside her own shift window (60-minute
    // grace; overnight shifts open-ended on the service day). Family/proxy
    // administration stays legal via the Administered-by picker and is
    // starred on the MAR. 'unknown' verdicts pass — missing/invalid times
    // are owned by the required-field and shift-sanity gates.
    if (!isEditMode) {
      const gatePid = String(getValues('patientId') || '').trim();
      const wShiftStart = String(getValues('q7_shiftStart') || '');
      const wShiftEnd = String(getValues('q62_shiftEndTime') || '');
      const wEndDate = String(getValues('q62_shiftEndDate') || '');
      const wDos = String(getValues('q6_dateofService') || '');
      const wNextDay = !!wEndDate && !!wDos && wEndDate > wDos;
      const outside: string[] = [];
      if (gatePid) {
        for (const m of selectSubmittableMarks(getAllMarAdmin(), {
          patientId: gatePid,
          sessionId: submissionIdRef.current,
        })) {
          if (m.status !== 'given') continue;
          if (m.administeredByType && m.administeredByType !== 'nurse') continue;
          const doseTime =
            (m.actualTime || '').trim() ||
            (m.scheduledTime && m.scheduledTime !== 'PRN' && m.scheduledTime !== 'unscheduled'
              ? m.scheduledTime
              : '');
          const verdict = classifyDoseAgainstShift({
            doseTime,
            shiftStart: wShiftStart,
            shiftEnd: wShiftEnd,
            shiftEndsNextDay: wNextDay,
          });
          if (verdict === 'outside') {
            outside.push(`${m.medName || 'a medication'} at ${doseTime}`);
          }
        }
      }
      if (outside.length > 0) {
        setCurrentPage(5);
        window.scrollTo(0, 0);
        alert(
          `These doses are marked as given BY YOU at times outside your shift (${wShiftStart || '?'} to ${wShiftEnd || '?'}${wNextDay ? ' the next day' : ''}):\n\n${outside
            .map((m) => `• ${m}`)
            .join('\n')}\n\nYou can only attest to doses you personally administered during your shift.\n\n• If a family member or caregiver gave the dose, change "Administered by" on that dose (it will be starred on the MAR).\n• If you gave it and your shift times are wrong, fix the Shift Start (Page 1) or Shift End (signature page).\n• Otherwise, remove the mark.`
        );
        return;
      }
    }

    // Requires-MAR hard stop. For roster clients flagged requiresMar, an
    // LPN/RN note can't be submitted unless (a) medication orders are on file
    // (or this note stages an add), and (b) every scheduled dose due during
    // the shift window is marked given/held/refused. Data is re-fetched here
    // rather than read from Page 5's component state so the gate is
    // authoritative even if the nurse never opened the Medications tab. A
    // FAILED fetch skips the gate — a network blip must not hold the note
    // hostage (the Page 5 warning banner still steers the nurse).
    if (!isEditMode && clientRequiresMar && activePages.includes(5)) {
      const marGatePid = String(getValues('patientId') || '').trim();
      const marGateClient = String(getValues('q3_clientName') || '').trim() || 'This client';
      if (marGatePid) {
        try {
          const orders = await getMarOrdersStrict(marGatePid);
          const activeOrders = orders.filter((o) => o.status === 'active');
          if (activeOrders.length === 0) {
            const staged = user
              ? await getStagedChangesForNote(submissionIdRef.current, user.uid)
              : [];
            if (!staged.some((c) => c.type === 'add')) {
              setCurrentPage(5);
              window.scrollTo(0, 0);
              alert(
                `${marGateClient} is flagged as requiring a Medication Administration Record (MAR), but no medications are on file.\n\nOn the Medications tab, use "Add, Change, or Discontinue a Medication" to enter their medications from the physician's orders. The note can be submitted once they're added.`
              );
              return;
            }
          } else {
            const serviceDate = String(getValues('q6_dateofService') || '');
            const rows: Array<{ orderId: string; medName: string; slot: string; isPRN: boolean }> = [];
            for (const o of orders) {
              if (o.isPRN || !orderAppliesOn(o, serviceDate)) continue;
              for (const t of o.scheduledTimes || []) {
                rows.push({ orderId: o.id || '', medName: o.medName, slot: t, isPRN: false });
              }
            }
            if (rows.length > 0) {
              const dayAdmins = resolveCurrentAdministrations(
                await getAdministrationsForDayStrict(marGatePid, serviceDate),
              );
              const marks = selectSubmittableMarks(getAllMarAdmin(), {
                patientId: marGatePid,
                sessionId: submissionIdRef.current,
              });
              const shiftEndDate = String(getValues('q62_shiftEndDate') || '');
              const gaps = computeRequiredDoseGaps({
                rows,
                markedSlots: marks.map((m) => ({ orderId: m.orderId, slot: m.scheduledTime })),
                priorSlots: dayAdmins.map((a) => ({ orderId: a.orderId, slot: a.scheduledTime })),
                shiftStart: String(getValues('q7_shiftStart') || ''),
                shiftEnd: String(getValues('q62_shiftEndTime') || ''),
                shiftEndsNextDay: !!shiftEndDate && !!serviceDate && shiftEndDate > serviceDate,
              });
              if (gaps.length > 0) {
                setCurrentPage(5);
                window.scrollTo(0, 0);
                // Say exactly which window the gate reasoned from, so a
                // typo'd time is discoverable (real incident: 19:30 typed for
                // 07:30 read as an overnight shift; the nurse had no pointer
                // to the actual error).
                const gateStart = String(getValues('q7_shiftStart') || '?');
                const gateEnd = String(getValues('q62_shiftEndTime') || '?');
                const endsNextDay = !!shiftEndDate && !!serviceDate && shiftEndDate > serviceDate;
                const windowLabel = endsNextDay
                  ? `${gateStart} to ${gateEnd} the next day`
                  : gateEnd < gateStart
                    ? `${gateStart} to ${gateEnd} (read as an OVERNIGHT shift because the end time is before the start time)`
                    : `${gateStart} to ${gateEnd}`;
                alert(
                  `${marGateClient} requires a MAR, and these scheduled doses due during your shift (${windowLabel}) haven't been documented yet:\n\n${gaps
                    .map((g) => `• ${g.medName} at ${g.slot}`)
                    .join('\n')}\n\nMark each one given, held, or refused on the Medications tab before submitting.\n\nIf that shift window looks wrong (for example an evening time typed instead of morning), fix the Shift Start Time on Page 1 or the Shift End on the signature page first \u2014 the required doses follow your shift window.`
                );
                return;
              }
            }
          }
        } catch (err) {
          console.warn('Requires-MAR gate skipped (fetch failed):', err);
        }
      }
    }

    // Validate signature first (stored via react-hook-form setValue)
    const signatureValue = getValues('q61_signature');
    if (!signatureValue || signatureValue.trim() === '') {
      const lastActivePage = activePages[activePages.length - 1];
      setCurrentPage(lastActivePage);
      setTimeout(() => {
        const canvas = formRef.current?.querySelector('canvas');
        if (canvas) {
          canvas.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
      alert('Please sign the form before submitting.');
      return;
    }

    // Validate client name (stored in hidden input, which HTML validation skips)
    const clientName = getValues('q3_clientName');
    if (!clientName || clientName.trim() === '') {
      setCurrentPage(1);
      setTimeout(() => {
        const nameInput = formRef.current?.querySelector('#q3_clientNameSearch') as HTMLInputElement;
        if (nameInput) {
          nameInput.style.border = '2px solid #c62828';
          nameInput.style.background = '#fff5f5';
          nameInput.focus();
          nameInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
      alert('Please enter the client name before submitting.');
      return;
    }

    // The required-field + RHF-rule validation now happens above in the
    // unified DOM-order pass, so the old per-field loop is gone.

    // Roster-only enforcement. When admin sets patient.allowFreeText
    // to false in /admin/settings, the nurse must pick a patient from
    // the roster — typed-only names are blocked. We check this BEFORE
    // the "did you mean?" modal because that modal has a "Submit as
    // typed" escape hatch we don't want available when free-text is
    // disabled. Admin-authored notes can bypass via the "did you mean"
    // flow because admins can submit notes for new patients ahead of
    // a roster entry.
    if (!appSettings.patient.allowFreeText && role !== 'admin') {
      const linkedPatientId = String(getValues('patientId') || '').trim();
      if (!linkedPatientId) {
        setCurrentPage(1);
        setTimeout(() => {
          const nameInput = formRef.current?.querySelector('#q3_clientNameSearch') as HTMLInputElement;
          if (nameInput) {
            nameInput.style.border = '2px solid #c62828';
            nameInput.style.background = '#fff5f5';
            nameInput.focus();
            nameInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }, 100);
        alert(
          'This form requires you to select a patient from the roster. Use the Client Name search field on page 1 to pick the patient. If the patient is new, ask an admin to add them to the roster first.',
        );
        return;
      }
    }

    // Checkpoint 2 of the "did you mean?" flow — last-mile safety net.
    // If the nurse typed a client name that fuzzy-matches a roster
    // patient but never actually picked one (no patientId captured by
    // FormPageOne), interrupt with a confirmation modal so she explicitly
    // chooses between using the roster patient (cleans the data) and
    // submitting as typed (preserves her intent for legitimate edge
    // cases like a new patient not yet in the roster).
    //
    // skipPatientConfirmRef is flipped to true by either modal button
    // before the form re-submits, so we don't loop forever.
    if (!skipPatientConfirmRef.current) {
      const typedName = String(getValues('q3_clientName') || '').trim();
      const linkedPatientId = String(getValues('patientId') || '').trim();
      if (!linkedPatientId && typedName) {
        // Name-only match here too. Whether her typed DOB happens to
        // match the roster patient's DOB or not is interesting context
        // for the modal, but it shouldn't gate whether we prompt — a
        // close name match is enough reason to confirm with the nurse.
        const rosterLite: RosterPatientLite[] = patients
          .filter((p): p is Patient & { id: string } => !!p.id)
          .map((p) => ({ id: p.id, name: p.name, dob: p.dob }));
        const candidates = findNameCandidates(typedName, rosterLite, 1);
        if (candidates.length > 0) {
          setPendingPatientConfirm({ typedName, candidate: candidates[0] });
          return;
        }
      }
    }
    // Consume the skip so a subsequent edit-then-resubmit re-arms the
    // check. One-shot pass, never sticky.
    skipPatientConfirmRef.current = false;

    try {
      setSubmitting(true);

      // Collect all react-hook-form values
      const values = getValues();

      // Merge radio values from global store
      for (const [name, value] of Object.entries(radioState)) {
        if (value) values[name] = value;
      }

      // Merge checkbox values from DOM
      const checkboxNames = new Set<string>();
      formRef.current.querySelectorAll('input[type="checkbox"]').forEach((el) => {
        const name = (el as HTMLInputElement).name;
        if (name) checkboxNames.add(name); // skip nameless UI toggles
      });
      for (const name of checkboxNames) {
        const checked = formRef.current.querySelectorAll(`input[type="checkbox"][name="${name}"]:checked`);
        const vals: string[] = [];
        checked?.forEach((cb) => vals.push((cb as HTMLInputElement).value));
        values[name] = vals.join(', ');
      }

      if (!isEditMode) {
        // Guarantee the rev stamp on every new note (a resumed pre-QEPR draft
        // can reach here without one), then drop any QEPR answers whose
        // sections don't apply to THIS note — RHF and the radio store retain
        // values after a mid-note client or credential switch unmounts their
        // sections, and without this a previous client's choice/oversight
        // narrative would ride along into the wrong chart.
        values.q1_formRev = '4';
        stripInapplicableQeprFields(values, docReqs);
      }

      const submission = values;

      if (isEditMode && editId) {
        if (!user || !role) {
          throw new Error('You must be signed in to update a note.');
        }

        // If this edit actually changes a field and we haven't captured a
        // reason yet, interrupt to ask why. The client-side diff uses the same
        // rules the server uses to write the audit entry, so the prompt fires
        // exactly when (and only when) an audit entry will be recorded.
        const editChanges = originalEditDataRef.current
          ? computeSubmissionChanges(
              originalEditDataRef.current,
              submission as unknown as Partial<ProgressNoteFormData>,
            )
          : {};
        if (Object.keys(editChanges).length > 0 && !editReasonRef.current.trim()) {
          setSubmitting(false);
          setShowEditReasonModal(true);
          return;
        }

        await updateSubmission(
          editId,
          submission as unknown as Partial<ProgressNoteFormData>,
          {
            uid: user.uid,
            displayName: profile?.displayName ?? user.displayName ?? user.email,
            role,
          },
          editReasonRef.current.trim() || undefined,
        );
        editReasonRef.current = '';
        // If this note has an OPEN flag (a correction, blocking or advisory, or
        // a clarification), tell the server an amendment landed: it verifies
        // the editHistory entry, appends the thread line, and notifies whoever
        // flagged it plus the corrections reviewer. A block does NOT lift here
        // — only a reviewer removes it (the gate tells the nurse to call after
        // saving). Errors are non-fatal; a note with no open flag answers 409
        // 'no-open-flag'.
        try {
          await authedFetch(`/api/admin/submissions/${editId}/amended`, { method: 'POST' });
        } catch (err) {
          console.warn('Correction-amended event failed (non-fatal):', err);
        }
        // An amendment can turn a "since your last shift" answer to Yes; the
        // server dedups against the note's stamp, so firing on every save is
        // safe and never rings twice.
        try {
          await authedFetch('/api/progress-note/shift-change-alert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ noteId: editId }),
          });
        } catch (err) {
          console.warn('Shift-change alert failed (non-fatal):', err);
        }
        alert('Progress note updated successfully!');
        window.location.href = `/admin/submissions/${editId}`;
        return;
      }

      // Critical-vitals escalation gate (new notes only). If a documented vital
      // crosses a provider-notification threshold and the nurse hasn't already
      // documented escalation on the Communication page, prompt her to record
      // the escalation she made — or to acknowledge why none was needed.
      if (appSettings.criticalVitals?.enabled !== false && !skipCriticalRef.current) {
        const findings = getCriticalFindings(submission as Record<string, unknown>);
        const alreadyEscalated =
          String(submission.q52_physicianNotify || '').toLowerCase() === 'yes' ||
          String(submission.q52_supervisorNotified || '').toLowerCase() === 'yes';
        if (findings.length > 0 && !alreadyEscalated) {
          setCriticalFindings(findings);
          setCriticalAck('');
          setCriticalNote('');
          setCriticalNotifiedSupervisor(false);
          setCriticalNotifiedPhysician(false);
          setShowCriticalModal(true);
          setSubmitting(false);
          return;
        }
      }
      skipCriticalRef.current = false;

      const submissionId = ensureSubmissionId();

      // "Since your last shift" MAR reminder (new LPN/RN notes): she reported a
      // medication change but staged no MAR change on this note. One confirm,
      // never a hard stop — the family may report a change she cannot verify
      // against a written order this shift, and the supervisor alert is the
      // safety net. Skipped if the staged-change check itself fails.
      if (
        user &&
        (credential === 'LPN' || credential === 'RN') &&
        String(submission[SHIFT_CHANGE_KEYS.medChange] || '') === 'Yes'
      ) {
        let staged: unknown[] | null = null;
        try {
          staged = await getStagedChangesForNote(submissionId, user.uid);
        } catch (err) {
          console.warn('Staged-change check skipped (fetch failed):', err);
        }
        if (staged && staged.length === 0) {
          const proceed = window.confirm(
            'You reported a medication started, changed, or stopped since the last shift, but no medication change is recorded on this note.\n\nPress OK to submit anyway (your supervisor will be alerted to verify the MAR), or Cancel to go to the Medications page and record it.',
          );
          if (!proceed) {
            setSubmitting(false);
            goToMedChanges();
            return;
          }
        }
      }
      const clientNameVal = String(submission.q3_clientName || '');
      const dateOfServiceVal = String(submission.q6_dateofService || '');

      // Idempotent retry: if this exact note id was already written (a prior
      // attempt succeeded server-side but the ack never reached the client,
      // e.g. on spotty internet), don't write again — treat it as done.
      const alreadyWritten = await submissionExists(submissionId);

      let docId = submissionId;
      if (!alreadyWritten) {
        // Corrections hard stop: a nurse with a blocking correction (or a
        // manual admin block) may not submit NEW notes — amending existing
        // ones is the fix path and goes through the edit branch above. The
        // Firestore create rule enforces the same check server-side; this
        // client check exists to give a clear message instead of a raw
        // permission error. Fails open on read error (the rule still holds).
        if (user) {
          try {
            const meSnap = await getDoc(doc(db, 'users', user.uid));
            const me = meSnap.data() || {};
            const blocked =
              (me.correctionsBlock as { active?: boolean } | undefined)?.active === true ||
              me.manualNotesBlock === true;
            if (blocked) {
              alert(
                'You have a note flagged for correction that must be fixed before new notes can be submitted. Close this form and follow the correction prompt, or contact the nursing supervisor.',
              );
              setSubmitting(false);
              return;
            }
          } catch (err) {
            console.warn('Corrections-block check skipped (fetch failed):', err);
          }
        }

        // Duplicate hard stop: block a second note for a shift she already
        // documented. Only an APPROVED matching request lets it through;
        // pending/denied/none surface the blocking modal. Admins + edit-mode
        // bypass inside passesDuplicateGate.
        const dupOk = await passesDuplicateGate(true);
        if (!dupOk) {
          setSubmitting(false);
          return;
        }

        docId = await saveSubmission(
          submission as unknown as ProgressNoteFormData,
          { ...(user ? { nurseId: user.uid } : {}), submissionId }
        );
        // "Since your last shift" alert: if any answer was Yes, the server
        // alerts the configured supervisor(s) — email + bell naming the client,
        // PHI-free text. It re-reads the SAVED note (never trusts the browser)
        // and dedups via a stamp on the note. Fire-and-forget: the note is
        // already saved.
        if (user) {
          void authedFetch('/api/progress-note/shift-change-alert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ noteId: docId }),
          }).catch((err) => console.error('Shift-change alert failed:', err));
        }
        // Self-healing care-team membership. Always fired post-save —
        // the endpoint handles BOTH the "patientId set by the form"
        // case AND the "nurse typed manually so patientId is empty but
        // name+DOB exact-match a roster patient" case. The latter
        // recovers notes that would otherwise pile up in the
        // /admin/maintenance/link-notes queue. Fire-and-forget — the
        // note is already saved either way.
        if (user) {
          void authedFetch('/api/care-team/auto-add-author', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ noteId: docId }),
          }).catch((err) => console.error('Auto-add to care team failed:', err));
        }

        // Append-only MAR administration entries for the doses the nurse marked
        // on Page 5. Batched (all-or-nothing); a failure is logged but never
        // blocks the already-saved note. Filtered to this note's patientId so a
        // stale mark from another client can't attach.
        if (user && profile) {
          const marPid = String(getValues('patientId') || '').trim();
          const marDate = String(submission.q6_dateofService || '');
          // Defense in depth (P4): write only marks belonging to THIS client AND
          // this note's session, so a dose mark left resident from another note
          // in the SPA singleton can't ride along (the cross-note leak class).
          const marRecords = selectSubmittableMarks(getAllMarAdmin(), {
            patientId: marPid,
            sessionId: submissionId,
          }).map((r) => ({
            patientId: r.patientId,
            orderId: r.orderId,
            medName: r.medName,
            // A given sliding-scale dose records the units actually given;
            // anything else keeps the order's own dose text.
            dose: r.hasSlidingScale && r.status === 'given' ? scaleMarkDoseGiven(r) : r.dose,
            units: r.hasSlidingScale && r.status === 'given' ? SLIDING_SCALE_UNITS : r.units,
            glucoseReading: r.hasSlidingScale ? r.glucoseReading || '' : '',
            scaleDose: r.hasSlidingScale ? r.scaleDose || '' : '',
            scaleRange: r.hasSlidingScale ? r.scaleRange || '' : '',
            scaleDeviationReason: r.hasSlidingScale && r.scaleCustomDose ? r.scaleDeviationReason || '' : '',
            route: r.route,
            scheduledTime: r.scheduledTime,
            status: r.status as 'given' | 'held' | 'refused',
            administeredByType: r.administeredByType,
            administratorName: r.administratorName,
            actualTime: r.actualTime,
            initials: r.initials,
            reason: r.reason,
            isPRN: r.isPRN,
            indication: r.indication || '',
            parameters: r.parameters || '',
            parametersChecked: r.parametersChecked === true,
            parametersReading: r.parametersReading || '',
            outcome: r.outcome || '',
            prescriberNotified: r.prescriberNotified === true,
          }));
          if (marPid && marRecords.length > 0) {
            try {
              await writeMarAdministrations(marRecords, {
                patientId: marPid,
                date: marDate,
                sourceNoteId: docId,
                documenter: {
                  uid: user.uid,
                  name: profile.displayName || user.email || '',
                  credential: profile.credential || '',
                },
              });
            } catch (err) {
              console.error('Failed to write MAR administrations:', err);
            }
          }
        }

        // Seizure log records: one append-only seizureEvents doc per seizure
        // block on the note (batched). Best-effort post-save like the MAR
        // marks — the note itself is the record; a failed log write is logged.
        if (user && profile) {
          const szPid = String(getValues('patientId') || '').trim();
          const szValues: Record<string, unknown> = { ...(getValues() as Record<string, unknown>) };
          for (const [k, v] of Object.entries(radioState)) {
            if (v) szValues[k] = v;
          }
          if (szPid) {
            try {
              await writeSeizureEvents(szValues, {
                patientId: szPid,
                date: String(submission.q6_dateofService || ''),
                sourceNoteId: docId,
                documenter: {
                  uid: user.uid,
                  name: profile.displayName || user.email || '',
                  credential: profile.credential || '',
                },
              });
            } catch (err) {
              console.error('Failed to write seizure events:', err);
            }
          }
        }

        // Handoff: the next-shift plan becomes a post on the client's handoff
        // board, addressed to every other nurse on the care team (computed
        // server-side, idempotent per note). New notes only — an amendment
        // must not re-ring every colleague. Best-effort like the writes above.
        if (!isEditMode) {
          const hoPid = String(getValues('patientId') || '').trim();
          const plan = String(getValues('q60_nextShiftPlan') || '');
          if (hoPid && isSubstantiveHandoffText(plan)) {
            try {
              await postHandoff({
                patientId: hoPid,
                text: plan,
                source: 'note',
                sourceNoteId: docId,
                shiftDate: String(submission.q6_dateofService || ''),
              });
            } catch (err) {
              console.error('Failed to post handoff from note:', err);
            }
          }
        }

        // Apply any medication changes (add/change/discontinue) the nurse staged
        // on this note. Best-effort post-save, like the care-team add above —
        // the note is already saved, so a failure here is logged, not fatal.
        // Only RN/LPN notes can carry staged changes (Page 5 is gated), so skip
        // the call otherwise to avoid a needless 403.
        if (user && (credential === 'RN' || credential === 'LPN')) {
          void authedFetch('/api/mar/apply-changes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceNoteId: docId, today: dateOfServiceVal }),
          }).catch((err) => console.error('Failed to apply staged MAR changes:', err));
        }
      }

      // Latch "submitted" and cancel any pending autosave BEFORE reset(). The
      // reset() below fires the form's watch() subscription, which re-arms a
      // debounced autosave; without this guard that timer fires after the
      // deleteDraft() below and re-creates an orphan draft (a duplicate note
      // with a fresh submissionId). The ref makes scheduleAutosave/persistDraft
      // no-ops, and clearing the timer kills anything already queued.
      hasSubmittedRef.current = true;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }

      // Clear the form + draft so "Start another note" yields a blank form
      // and nothing can be accidentally re-submitted. The success splash
      // (below) then hands off to the confirmation page.
      reset();
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(CHECKBOX_STORAGE_KEY);
      localStorage.removeItem('progress-note-page');
      clearRadioStorage();
      clearMarAdmin();
      if (user) {
        try { await deleteDraft(user.uid); } catch (err) { console.error('Failed to delete draft after submit:', err); }
      }
      // Mint a fresh id for the next note so it doesn't collide with this one.
      submissionIdRef.current = '';
      setSaveStatus('idle');
      setLastSavedAt(null);

      // Show the success splash, then redirect to the dedicated confirmation
      // page. Leaving the form entirely is what makes accidental re-submit
      // impossible — there's no Submit button on the confirmation screen.
      setSubmittedInfo({ id: docId, clientName: clientNameVal, dateOfService: dateOfServiceVal });
      setTimeout(() => {
        const qs = new URLSearchParams({ c: clientNameVal, d: dateOfServiceVal }).toString();
        router.push(`/progress-note/submitted/${docId}?${qs}`);
      }, 1800);
      return;
    } catch (error) {
      console.error('Submission error:', error);
      alert('Failed to submit progress note. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!firebaseLoaded) {
    return (
      <div className={`${styles.container} ${styles.wrap}`}>
        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
          <div style={{
            width: '40px',
            height: '40px',
            border: '4px solid #e0e0e0',
            borderTop: '4px solid #27ae60',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite',
            margin: '0 auto 16px',
          }} />
          <p style={{ color: '#666', fontSize: '15px', margin: 0 }}>Loading patient data...</p>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    );
  }

  const ref = formRef as React.RefObject<HTMLFormElement>;
  const pageStyle = (page: number) => ({
    display: currentPage === page ? 'block' : 'none',
  });

  return (
    <div className={`${styles.container} ${styles.wrap}`} style={!formReady ? { opacity: 0, pointerEvents: 'none', maxHeight: '100vh', overflow: 'hidden' } : undefined}>
      {isEditMode && editId && (
        <div style={{ background: '#fff3cd', border: '1px solid #ffc107', borderRadius: '4px', padding: '10px 16px', marginBottom: '16px', fontSize: '14px', color: '#856404', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>✏️ You are editing an existing progress note. Make your changes and click Update.</span>
          <button
            type="button"
            onClick={() => router.push(`/admin/submissions/${editId}`)}
            style={{
              background: '#856404',
              color: 'white',
              border: 'none',
              padding: '6px 16px',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            Cancel Editing
          </button>
          <button
            type="button"
            onClick={() => {
              if (formRef.current) {
                formRef.current.requestSubmit();
              }
            }}
            disabled={submitting}
            style={{
              background: '#27ae60',
              color: 'white',
              border: 'none',
              padding: '6px 16px',
              borderRadius: '4px',
              cursor: submitting ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              fontWeight: 600,
              opacity: submitting ? 0.6 : 1,
            }}
          >
            {submitting ? 'Updating...' : 'Update'}
          </button>
        </div>
      )}

      {/* Resume-draft banner — blocks the form until the nurse chooses. */}
      {pendingDraft && !resumeDecided && !isEditMode && (
        <div
          style={{
            background: '#e8f4fd',
            border: '1px solid #1a3a5c',
            borderRadius: '6px',
            padding: '16px 20px',
            marginBottom: '16px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ fontSize: '14px', color: '#1a3a5c', lineHeight: 1.5 }}>
            <strong>You have an unfinished progress note.</strong>
            {pendingDraft.clientName && <> Client: <strong>{pendingDraft.clientName}</strong>.</>}
            {pendingDraft.updatedAt && (
              <> Last saved{' '}
                {pendingDraft.updatedAt.toLocaleString('en-US', {
                  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                })}
                .
              </>
            )}
            <br />
            Resume where you left off, or start a new blank note (the old draft will be discarded).
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={handleResumeDraft}
              style={{
                background: '#1a3a5c',
                color: 'white',
                border: 'none',
                padding: '10px 18px',
                borderRadius: '4px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: 600,
              }}
            >
              Resume Draft
            </button>
            <button
              type="button"
              onClick={handleStartFresh}
              style={{
                background: 'white',
                color: '#1a3a5c',
                border: '1px solid #1a3a5c',
                padding: '10px 18px',
                borderRadius: '4px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: 600,
              }}
            >
              Start Fresh
            </button>
          </div>
        </div>
      )}

      {/* Sticky autosave header — visible on every page of the form. */}
      {!isEditMode && user && (
        <div
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 20,
            background: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(6px)',
            borderBottom: '1px solid #e5e7eb',
            margin: '0 -16px 12px',
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '12px',
            fontSize: '13px',
          }}
        >
          <span
            role="status"
            aria-live="polite"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              fontWeight: 500,
              padding: '4px 10px',
              borderRadius: 999,
              background:
                saveStatus === 'saved' ? '#ecfdf5' :
                saveStatus === 'saving' ? '#eff6ff' :
                saveStatus === 'error' ? '#fef2f2' :
                'transparent',
              color:
                saveStatus === 'saved' ? '#047857' :
                saveStatus === 'saving' ? '#1d4ed8' :
                saveStatus === 'error' ? '#b91c1c' :
                '#6b7280',
              border:
                saveStatus === 'saved' ? '1px solid #a7f3d0' :
                saveStatus === 'saving' ? '1px solid #bfdbfe' :
                saveStatus === 'error' ? '1px solid #fecaca' :
                '1px solid transparent',
            }}
          >
            {saveStatus === 'saving' && (
              <>
                <Loader2 size={13} style={{ animation: 'hs-spin 1s linear infinite' }} aria-hidden />
                Saving…
              </>
            )}
            {saveStatus === 'saved' && lastSavedAt && (
              <>
                <Check size={13} aria-hidden />
                Saved {lastSavedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
              </>
            )}
            {saveStatus === 'error' && (
              <>
                <AlertTriangle size={13} aria-hidden />
                Save failed — check connection
              </>
            )}
            {saveStatus === 'idle' && (
              draftHydrated
                ? 'Not Yet Saved'
                : pendingDraft && !resumeDecided
                  ? '' /* waiting on resume-banner decision */
                  : 'Loading…'
            )}
          </span>
          <button
            type="button"
            onClick={handleSaveAndExit}
            disabled={saveStatus === 'saving'}
            style={{
              background: '#1a3a5c',
              color: 'white',
              border: 'none',
              padding: '8px 16px',
              borderRadius: '4px',
              cursor: saveStatus === 'saving' ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              fontWeight: 600,
              opacity: saveStatus === 'saving' ? 0.6 : 1,
            }}
            title="Save this draft and return to the submissions dashboard"
          >
            Save &amp; Exit
          </button>
          <button
            type="button"
            onClick={() => setShowDiscardModal(true)}
            disabled={discarding}
            style={{
              background: '#fff',
              color: '#b91c1c',
              border: '1px solid #fecaca',
              padding: '8px 14px',
              borderRadius: '4px',
              cursor: discarding ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              fontWeight: 600,
              opacity: discarding ? 0.6 : 1,
            }}
            title="Discard this note without saving and return to the submissions dashboard"
          >
            Discard
          </button>
        </div>
      )}

      <div className={styles.header}>
        <h1>Heart and Soul Healthcare - Progress Note</h1>
        <p>Home Health Progress Note</p>
      </div>

      {/* Autosave help text — sets expectations once, permanently. Hidden in
          edit mode (staff editing a submitted note) because the save behavior
          is different there. */}
      {!isEditMode && user && (
        <p
          style={{
            textAlign: 'center',
            color: '#6b7280',
            fontSize: 13,
            margin: '0 0 12px',
            fontStyle: 'italic',
          }}
        >
          Your work saves automatically as you type. Use <strong>Save &amp; Exit</strong> to leave and come back later.
        </p>
      )}

      <div className={styles.headerControls}>
        <div style={{ flex: 1 }} />
        {!isEditMode && (
          <button
            type="button"
            onClick={() => setShowClearModal(true)}
            style={{
              background: '#e74c3c',
              color: 'white',
              border: 'none',
              padding: '10px 16px',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: 600,
              marginRight: '8px',
            }}
          >
            Clear Form
          </button>
        )}
      </div>

      <div className={styles.progressBar} id="progressBar">
        {activePages.map((page, index) => {
          const label = PAGE_LABELS[page] ?? { full: '', short: '' };
          return (
            <div
              key={page}
              className={`${styles.progressDot} ${
                page === currentPage ? styles.active : ''
              } ${index < activeIndex ? styles.completed : ''}`}
              onClick={async () => {
                // Same Page-1 duplicate guard as the Next button.
                if (currentPage === 1 && page > 1) {
                  const ok = await passesDuplicateGate(false);
                  if (!ok) return;
                }
                setCurrentPage(page);
                window.scrollTo(0, 0);
              }}
              title={`${index + 1}. ${label.full}`}
              aria-label={`Step ${index + 1}: ${label.full}`}
            >
              <span className={styles.progressDotNum}>{index + 1}</span>
              <span className={`${styles.progressDotLabel} ${styles.progressDotLabelFull}`}>{label.full}</span>
              <span className={`${styles.progressDotLabel} ${styles.progressDotLabelShort}`}>{label.short}</span>
            </div>
          );
        })}
      </div>

      {/* Ambient duplicate-request banner — visible even when the modal is
          closed so she always knows where the approval stands. */}
      {(() => {
        const req = reqMatchesCurrent(dupRequestState) ? dupRequestState : undefined;
        if (!req || req.status === undefined) return null;
        const base: React.CSSProperties = {
          maxWidth: 900,
          margin: '0 auto 12px',
          padding: '10px 14px',
          borderRadius: 8,
          fontSize: 13,
          lineHeight: 1.5,
          border: '1px solid',
        };
        if (req.status === 'pending') {
          return (
            <div style={{ ...base, background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }}>
              <strong>Approval requested.</strong> You can keep working on this note, but you can&apos;t
              submit it until an admin or supervisor approves a second note for {req.clientName} on {formatDateUS(req.dateOfService)}.
            </div>
          );
        }
        if (req.status === 'approved') {
          return (
            <div style={{ ...base, background: '#f0fdf4', borderColor: '#bbf7d0', color: '#166534' }}>
              <strong>Approved.</strong> {req.decidedByName ? `${req.decidedByName} approved` : 'A reviewer approved'} a
              second note for {req.clientName} on {formatDateUS(req.dateOfService)}. You can submit this note.
            </div>
          );
        }
        return (
          <div style={{ ...base, background: '#fdecea', borderColor: '#f5c6c0', color: '#7a1f17' }}>
            <strong>Second note not approved.</strong>{req.denyNote ? ` ${req.denyNote}` : ''} Edit the existing
            note instead, or request again from the duplicate prompt.
          </div>
        );
      })()}

      <form ref={formRef} onSubmit={handleSubmit} className={styles.form} noValidate>
        <div style={pageStyle(1)}><FormPageOne formRef={ref} register={register} watch={watch} setValue={setValue} control={control} onCredentialChange={handleCredentialChange} patients={patients} initialClientName={initialClientName} lockIdentity={isNurse && !isEditMode} /></div>
        <div style={pageStyle(2)}><FormPageTwo formRef={ref} register={register} watch={watch} setValue={setValue} control={control} credential={credential} ageStr={watch('q5_ageYears')} dob={watch('q4_dateofBirth')} errors={errors} isEditMode={isEditMode} onGoToMedChanges={goToMedChanges} /></div>
        <div style={pageStyle(3)}><FormPageThree formRef={ref} register={register} watch={watch} setValue={setValue} control={control} credential={credential} clientHasFeedingTube={clientHasFeedingTube} giExpandSignal={giExpandSignal} clientHasSeizureDisorder={clientHasSeizureDisorder} neuroExpandSignal={neuroExpandSignal} errors={errors} isEditMode={isEditMode} /></div>
        <div style={pageStyle(4)}><FormPageFour formRef={ref} register={register} watch={watch} setValue={setValue} control={control} credential={credential} editMode={isEditMode} errors={errors} /></div>
        <div style={pageStyle(5)}><FormPageFive formRef={ref} register={register} watch={watch} setValue={setValue} control={control} credential={credential} isEditMode={isEditMode} clientRequiresMar={clientRequiresMar} documenter={user && profile ? { uid: user.uid, name: profile.displayName || user.email || '', credential: profile.credential || '' } : undefined} getNoteId={ensureSubmissionId} /></div>
        <div style={pageStyle(6)}><FormPageSix formRef={ref} register={register} watch={watch} setValue={setValue} control={control} credential={credential} isEditMode={isEditMode} docReqs={docReqs} errors={errors} /></div>
        <div style={pageStyle(7)}><FormPageSeven formRef={ref} register={register} watch={watch} setValue={setValue} control={control} credential={credential} initialSignature={initialSignature} initialTotalHours={initialTotalHours} /></div>

        <div className={styles.navigationControls}>
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); handlePreviousPage(); }}
            disabled={isFirstPage}
            className={styles.navBtn}
          >
            ← Previous
          </button>

          {isLastPage ? (
            <button type="submit" className={styles.submitBtn} disabled={submitting}>
              {submitting
                ? (isEditMode ? 'Updating...' : 'Submitting...')
                : (isEditMode ? 'Update' : 'Submit')}
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); handleNextPage(); }}
              className={styles.navBtn}
            >
              Next →
            </button>
          )}
        </div>
      </form>

      {/* Pre-submit "did you mean?" confirmation — Checkpoint 2.
          Fires when the nurse's typed client name fuzzy-matches a roster
          patient but no patientId was captured (she never picked from
          the dropdown or accepted the Page-1 banner). She must either
          accept the roster patient (cleans the data) or explicitly
          choose to submit as typed (preserves intent for legit new
          patients not yet in the roster). */}
      {pendingPatientConfirm && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent}>
            <h2 style={{ color: '#7c3a00', marginTop: 0 }}>
              Did You Mean a Patient Already in the Roster?
            </h2>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: 8 }}>
              You&apos;re about to submit this note for:
            </p>
            <p
              style={{
                background: '#f8fafc',
                border: '1px solid #e5eaf0',
                padding: '8px 12px',
                borderRadius: 6,
                fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                fontSize: 14,
                color: '#1a3a5c',
                margin: '0 0 12px 0',
              }}
            >
              {pendingPatientConfirm.typedName}
            </p>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: 8 }}>
              That name closely matches an existing patient in your roster:
            </p>
            <p
              style={{
                background: '#e8f5e9',
                border: '1px solid #c8e6c9',
                padding: '8px 12px',
                borderRadius: 6,
                fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                fontSize: 14,
                color: '#1a3a5c',
                margin: '0 0 16px 0',
              }}
            >
              {pendingPatientConfirm.candidate.patientName}{' '}
              <span style={{ color: '#5c6b7a', fontSize: 12 }}>
                (DOB {formatDateUS(pendingPatientConfirm.candidate.patientDob)})
              </span>
            </p>
            <p style={{ color: '#666', fontSize: 13, lineHeight: 1.5, marginBottom: 20 }}>
              Using the roster patient auto-fills the canonical name + DOB so other nurses on
              the care team can see your note. Choose &quot;Submit as typed&quot; only if this
              really is a different patient.
            </p>
            <div className={styles.modalButtons}>
              <button
                type="button"
                onClick={() => {
                  // "Submit as typed" — proceed without linking to roster.
                  // The note keeps the typed values; no patientId is set.
                  skipPatientConfirmRef.current = true;
                  setPendingPatientConfirm(null);
                  // Re-fire the submit. requestSubmit() goes through the
                  // form's submit event so our handleSubmit runs again,
                  // but this time the skip ref short-circuits the check.
                  setTimeout(() => formRef.current?.requestSubmit(), 0);
                }}
                className={styles.cancelBtn}
              >
                Submit as Typed
              </button>
              <button
                type="button"
                onClick={() => {
                  // "Use roster patient" — overwrite the typed name/DOB
                  // with canonical roster values, fill in the other roster
                  // fields, capture patientId, then re-submit.
                  const target = patients.find(
                    (p) => p.id === pendingPatientConfirm.candidate.patientId,
                  );
                  if (target) {
                    setValue('q3_clientName', target.name);
                    setValue('q4_dateofBirth', target.dob);
                    setValue('q10_primaryDiagnosis', target.diagnosis || '');
                    setValue('q200_addr_line1', target.street || '');
                    setValue('q200_city', target.city || '');
                    setValue('q200_state', target.state || '');
                    setValue('q200_postal', target.zip || '');
                    setValue('patientId', target.id || '');
                  }
                  skipPatientConfirmRef.current = true;
                  setPendingPatientConfirm(null);
                  setTimeout(() => formRef.current?.requestSubmit(), 0);
                }}
                className={styles.confirmBtn}
              >
                Use {pendingPatientConfirm.candidate.patientName}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reason-for-edit capture. Fires when an already-submitted note is
          edited and the change is about to be saved. The editor's identity,
          role, and timestamp are recorded automatically in the audit trail;
          this captures the *why*. */}
      {showEditReasonModal && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent}>
            <h2 style={{ color: '#1a3a5c', marginTop: 0 }}>
              What Changed, and Why?
            </h2>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: 12 }}>
              You&apos;re amending a submitted note. Please note the reason for this
              amendment — it&apos;s saved to the note&apos;s amendment history. Your name,
              role, and the date and time are recorded automatically.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {[
                'Corrected a data-entry error',
                'Added information omitted at the time of charting',
                'Updated per supervisor',
                'Corrected the shift time',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setEditReasonText(preset)}
                  style={{
                    background: '#f1f5f9',
                    border: '1px solid #e2e8f0',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: 12,
                    color: '#334155',
                    cursor: 'pointer',
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              value={editReasonText}
              onChange={(e) => setEditReasonText(e.target.value)}
              placeholder="e.g. Corrected the respiratory rate — transposed digits at entry."
              rows={3}
              autoFocus
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '8px 10px',
                border: '1px solid #cbd5e1',
                borderRadius: 6,
                fontSize: 14,
                fontFamily: 'inherit',
                resize: 'vertical',
                marginBottom: 16,
              }}
            />
            <div className={styles.modalButtons}>
              <button
                type="button"
                onClick={() => {
                  setShowEditReasonModal(false);
                  setEditReasonText('');
                }}
                className={styles.cancelBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!editReasonText.trim()}
                onClick={() => {
                  const reason = editReasonText.trim();
                  if (!reason) return;
                  editReasonRef.current = reason;
                  setShowEditReasonModal(false);
                  setEditReasonText('');
                  setTimeout(() => formRef.current?.requestSubmit(), 0);
                }}
                className={styles.confirmBtn}
                style={!editReasonText.trim() ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              >
                Save Change
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Critical-vitals escalation gate. Fires at submit when a documented
          vital crosses a provider-notification threshold and escalation isn't
          already documented. Soft stop: the nurse documents her escalation or
          acknowledges why none was needed, then submits. */}
      {showCriticalModal && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent}>
            <h2 style={{ color: '#b3261e', marginTop: 0 }}>
              Provider Notification May Be Needed
            </h2>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: 10 }}>
              One or more vitals you documented are at a level that typically warrants
              notifying the provider per protocol:
            </p>
            <ul style={{ margin: '0 0 14px 0', paddingLeft: 18 }}>
              {criticalFindings.map((f) => (
                <li key={f.key} style={{ color: '#7a1f17', fontSize: 13.5, lineHeight: 1.5, marginBottom: 4 }}>
                  {f.message}
                </li>
              ))}
            </ul>
            <p style={{ color: '#333', fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>
              Before submitting, please record one of the following:
            </p>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8, cursor: 'pointer' }}>
              <input type="radio" name="criticalAck" checked={criticalAck === 'notified'} onChange={() => setCriticalAck('notified')} style={{ marginTop: 3 }} />
              <span style={{ fontSize: 13.5, color: '#333' }}>I notified per the chain of command — select who:</span>
            </label>
            {criticalAck === 'notified' && (
              <div style={{ display: 'flex', gap: 18, margin: '0 0 10px 26px' }}>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 13 }}>
                  <input type="checkbox" checked={criticalNotifiedSupervisor} onChange={(e) => setCriticalNotifiedSupervisor(e.target.checked)} />
                  Supervisor
                </label>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 13 }}>
                  <input type="checkbox" checked={criticalNotifiedPhysician} onChange={(e) => setCriticalNotifiedPhysician(e.target.checked)} />
                  Physician
                </label>
              </div>
            )}
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 10, cursor: 'pointer' }}>
              <input type="radio" name="criticalAck" checked={criticalAck === 'no_escalation_needed'} onChange={() => setCriticalAck('no_escalation_needed')} style={{ marginTop: 3 }} />
              <span style={{ fontSize: 13.5, color: '#333' }}>No escalation needed.</span>
            </label>
            {criticalAck && (
              <textarea
                value={criticalNote}
                onChange={(e) => setCriticalNote(e.target.value)}
                autoFocus
                rows={3}
                placeholder={criticalAck === 'notified'
                  ? 'Who did you notify, and when? (e.g., Called supervisor J. Smith 14:05; MD paged 14:10)'
                  : 'Why is no escalation needed? (e.g., known baseline for this patient; MD already aware)'}
                style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 14, fontFamily: 'inherit', resize: 'vertical', marginBottom: 14 }}
              />
            )}
            <div className={styles.modalButtons}>
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={() => { setShowCriticalModal(false); }}
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={!criticalAck || !criticalNote.trim() || (criticalAck === 'notified' && !criticalNotifiedSupervisor && !criticalNotifiedPhysician)}
                className={styles.confirmBtn}
                style={(!criticalAck || !criticalNote.trim() || (criticalAck === 'notified' && !criticalNotifiedSupervisor && !criticalNotifiedPhysician)) ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                onClick={() => {
                  const noteTrim = criticalNote.trim();
                  if (!criticalAck || !noteTrim) return;
                  if (criticalAck === 'notified' && !criticalNotifiedSupervisor && !criticalNotifiedPhysician) return;
                  setValue('q67_criticalFlags', summarizeFindings(criticalFindings));
                  setValue('q67_escalationAck', criticalAck);
                  setValue('q67_escalationNote', noteTrim);
                  // Keep Tab 6 the single source of truth: reflect the escalation
                  // in the Physician / Supervisor "Notified?" fields. Those are
                  // DeselectableRadio values, so set them in the radio store (the
                  // submit-time merge reads from there, not RHF).
                  if (criticalAck === 'notified') {
                    if (criticalNotifiedSupervisor) {
                      setRadio('q52_supervisorNotified', 'Yes');
                      if (!String(getValues('q52_supervisorResponse') || '').trim()) {
                        setValue('q52_supervisorResponse', noteTrim);
                      }
                    }
                    if (criticalNotifiedPhysician) {
                      setRadio('q52_physicianNotify', 'Yes');
                    }
                  }
                  // Pass through on the re-submit; we've already cleared the
                  // patient-confirm step this attempt, so don't re-prompt it.
                  skipCriticalRef.current = true;
                  skipPatientConfirmRef.current = true;
                  setShowCriticalModal(false);
                  setTimeout(() => formRef.current?.requestSubmit(), 0);
                }}
              >
                Confirm & Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Backdated date-of-service confirm. Soft stop when the date of service
          is more than 7 days in the past. Late entries are legitimate, so this
          is a confirm (not a block) to catch a typo'd month/day. */}
      {pendingDateConfirm && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent}>
            <h2 style={{ color: '#7c3a00', marginTop: 0 }}>Double-Check the Date of Service</h2>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: 8 }}>
              You&apos;ve set the date of service to:
            </p>
            <p style={{ background: '#fff8ec', border: '1px solid #f0d9a8', padding: '8px 12px', borderRadius: 6, fontSize: 15, color: '#1a3a5c', margin: '0 0 12px 0', fontWeight: 700 }}>
              {(() => { const p = pendingDateConfirm.date.split('-'); return p.length === 3 ? `${p[1]}/${p[2]}/${p[0]}` : pendingDateConfirm.date; })()}
              {' '}
              <span style={{ color: '#7c3a00', fontWeight: 600, fontSize: 13 }}>
                ({pendingDateConfirm.daysAgo} days ago)
              </span>
            </p>
            <p style={{ color: '#666', fontSize: 13, lineHeight: 1.5, marginBottom: 20 }}>
              That&apos;s more than a week in the past. Late entries are fine, we just want to make
              sure the date is right and not a typo. Is this the correct date of service?
            </p>
            <div className={styles.modalButtons}>
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={() => {
                  setPendingDateConfirm(null);
                  setCurrentPage(1);
                  setTimeout(() => {
                    const el = formRef.current?.querySelector('#q6_dateofService') as HTMLElement | null;
                    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    (el as HTMLInputElement | null)?.focus();
                  }, 100);
                }}
              >
                Let Me Fix the Date
              </button>
              <button
                type="button"
                className={styles.confirmBtn}
                onClick={() => {
                  skipDateConfirmRef.current = true;
                  setPendingDateConfirm(null);
                  setTimeout(() => formRef.current?.requestSubmit(), 0);
                }}
              >
                Yes, the Date Is Correct
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate-note HARD STOP. Fires when a note for this nurse + date of
          service + client already exists. No "submit anyway" — the only way
          through is an admin/supervisor approval, requested from here and
          granted on the In Progress screen. The modal adapts to the request
          state: fresh block, pending (waiting), or denied (with reason). */}
      {dupBlock && (() => {
        const matchedReq = reqMatchesCurrent(dupRequestState) ? dupRequestState : undefined;
        const isPending = matchedReq?.status === 'pending';
        const isDenied = matchedReq?.status === 'denied';
        return (
          <div className={`${styles.confirmModal} ${styles.active}`}>
            <div className={styles.modalContent}>
              <h2 style={{ color: isPending ? '#1a3a5c' : '#7c3a00', marginTop: 0 }}>
                {isPending
                  ? 'Waiting for Approval'
                  : isDenied
                  ? 'Second Note Not Approved'
                  : 'You Already Have a Note for This Client on This Date'}
              </h2>

              <div
                style={{
                  background: '#fff8ec',
                  border: '1px solid #f0d9a8',
                  padding: '10px 12px',
                  borderRadius: 6,
                  fontSize: 14,
                  color: '#1a3a5c',
                  margin: '0 0 16px 0',
                }}
              >
                <strong>{dupBlock.clientName || 'this client'}</strong> on{' '}
                <strong>{formatDateUS(dupBlock.dateOfService)}</strong>
                {dupBlock.submittedAt && (
                  <span style={{ color: '#5c6b7a', fontSize: 12, display: 'block', marginTop: 4 }}>
                    Submitted {dupBlock.submittedAt.toLocaleString('en-US')}
                  </span>
                )}
                {dupBlock.id && (
                  <a
                    href={`/admin/submissions/${dupBlock.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-block',
                      marginTop: 8,
                      color: '#1a73c4',
                      fontSize: 13,
                      fontWeight: 600,
                      textDecoration: 'none',
                    }}
                  >
                    View the existing note →
                  </a>
                )}
              </div>

              {isPending ? (
                <p style={{ color: '#555', fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>
                  Your request to submit a second note for this shift is awaiting approval from an
                  admin or supervisor. You can keep working on it, but you can&apos;t submit until
                  it&apos;s approved.
                </p>
              ) : isDenied ? (
                <>
                  <p style={{ color: '#555', fontSize: 14, lineHeight: 1.6, marginBottom: 8 }}>
                    An admin or supervisor did not approve a second note for this shift.
                  </p>
                  {matchedReq?.denyNote && (
                    <p
                      style={{
                        background: '#fdecea',
                        border: '1px solid #f5c6c0',
                        color: '#7a1f17',
                        padding: '8px 12px',
                        borderRadius: 6,
                        fontSize: 13,
                        margin: '0 0 16px 0',
                      }}
                    >
                      <strong>Reason:</strong> {matchedReq.denyNote}
                    </p>
                  )}
                  <p style={{ color: '#666', fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
                    If you meant to update the existing note, open it and edit that one instead. If
                    you still believe a second note is needed, you can request again with more
                    detail below.
                  </p>
                </>
              ) : (
                <p style={{ color: '#666', fontSize: 14, lineHeight: 1.6, marginBottom: 12 }}>
                  If you meant to update that note, open it and edit the existing one instead.
                  A second note for the same client and date needs an admin or supervisor to
                  approve it first — tell us why and we&apos;ll send them the request.
                </p>
              )}

              {!isPending && (
                <textarea
                  value={dupReason}
                  onChange={(e) => setDupReason(e.target.value)}
                  placeholder="Why do you need a second note for this shift? (e.g., separate AM and PM visit)"
                  rows={3}
                  disabled={dupFiling}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    border: '1px solid #ccc',
                    borderRadius: 6,
                    fontSize: 14,
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                    marginBottom: 16,
                  }}
                />
              )}

              <div className={styles.modalButtons}>
                <button type="button" onClick={() => setDupBlock(null)} className={styles.cancelBtn}>
                  {isPending ? 'Keep Working' : 'Go Back'}
                </button>
                {!isPending && (
                  <button
                    type="button"
                    onClick={fileDuplicateRequest}
                    disabled={dupFiling}
                    className={styles.confirmBtn}
                  >
                    {dupFiling ? 'Sending…' : isDenied ? 'Request Again' : 'Request Approval'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Success splash — shown briefly before the redirect to the
          confirmation page. Covers the form so the now-cleared fields
          aren't mistaken for an unsubmitted note. */}
      {submittedInfo && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent} style={{ textAlign: 'center' }}>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: '50%',
                background: '#e8f5e9',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 16px',
              }}
            >
              <Check size={36} color="#2e7d32" strokeWidth={3} />
            </div>
            <h2 style={{ color: '#2e7d32', marginTop: 0, marginBottom: 8 }}>
              Note Submitted
            </h2>
            <p style={{ color: '#555', lineHeight: 1.6, margin: 0 }}>
              {submittedInfo.clientName ? `${submittedInfo.clientName}'s ` : ''}progress note was
              saved successfully. Taking you to the confirmation…
            </p>
          </div>
        </div>
      )}

      {/* Clear Form Confirmation Modal */}
      {showClearModal && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent}>
            <h2 style={{ color: '#c62828', marginTop: 0 }}>Clear Form?</h2>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: '20px' }}>
              Are you sure you want to clear the entire form? All entered data will be permanently lost. This action cannot be undone.
            </p>
            <div className={styles.modalButtons}>
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className={styles.cancelBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  // Clear all localStorage
                  localStorage.removeItem(STORAGE_KEY);
                  localStorage.removeItem(CHECKBOX_STORAGE_KEY);
                  localStorage.removeItem('progress-note-page');
                  localStorage.removeItem('progress-note-radio-draft');
                  // Reload the page so everything resets cleanly
                  window.location.href = '/progress-note';
                }}
                style={{
                  background: '#c62828',
                  color: 'white',
                  padding: '10px 20px',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '14px',
                  fontWeight: 600,
                }}
              >
                Yes, Clear Everything
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discard confirmation modal — wipes the Firestore draft + localStorage
          AND navigates away. Distinct from "Clear Form" which only resets the
          current page in place. */}
      {showDiscardModal && (
        <div className={`${styles.confirmModal} ${styles.active}`}>
          <div className={styles.modalContent}>
            <h2 style={{ color: '#c62828', marginTop: 0 }}>Discard This Note?</h2>
            <p style={{ color: '#555', lineHeight: 1.6, marginBottom: '20px' }}>
              All entered data will be permanently deleted and you&apos;ll return to your submissions list. This cannot be undone.
            </p>
            <div className={styles.modalButtons}>
              <button
                type="button"
                onClick={() => setShowDiscardModal(false)}
                className={styles.cancelBtn}
                disabled={discarding}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDiscard}
                disabled={discarding}
                style={{
                  background: '#c62828',
                  color: 'white',
                  padding: '10px 20px',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: discarding ? 'not-allowed' : 'pointer',
                  fontSize: '14px',
                  fontWeight: 600,
                  opacity: discarding ? 0.6 : 1,
                }}
              >
                {discarding ? 'Discarding…' : 'Yes, Discard'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProgressNoteContent() {
  const { hydrated, viewingAs } = useViewAs();
  const { profile } = useAuth();
  const params = useSearchParams();
  const patientId = params.get('patient');
  if (!hydrated) return null;
  if (viewingAs?.role === 'nurse' && profile?.role === 'admin' && profile.active !== false &&
      patientId && Array.from(params.keys()).every(key => key === 'patient')) {
    return <NurseNotePreview key={JSON.stringify([patientId, viewingAs.uid])} patientId={patientId} nurse={viewingAs} />;
  }
  return <ViewAsWriteBlock><ProgressNotePageInner /></ViewAsWriteBlock>;
}

export default function ProgressNotePage() {
  return (
    <Suspense fallback={<div style={{ textAlign: 'center', padding: '40px 20px' }}><p>Loading...</p></div>}>
      <ProgressNoteContent />
    </Suspense>
  );
}
