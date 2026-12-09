'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { useState, useEffect, useCallback, useRef, use, useMemo, createContext, useContext } from 'react';
import { btn, btnPrimary } from '@/components/buttons';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import {
  getSubmission,
  setSubmissionsArchive,
  getEditHistory,
  type ProgressNoteFormData,
  type EditHistoryEntry,
} from '@/lib/submissions';
import { credentialRequiresCosign } from '@/lib/cosignClient';
import { useSettings } from '@/components/SettingsProvider';
import { pdfFilenameFor, triggerDownload } from '@/lib/batchExport';
import { formatDateUS } from '@/lib/dateFormat';
import { formatDuration, readSeizureEntries, seizureDurationSeconds, sortSeizuresByStart } from '@/lib/seizureShared';
import { readVitalsRechecks, recheckAbnormalVitals, recheckBloodPressure, recheckWhen, vitalsRecheckAllKeys, MAX_VITALS_RECHECKS, collapseAddedRechecks, recheckAddedKey } from '@/lib/vitalsRecheck';
import { assessVitalsFollowUp, followUpSummary, FOLLOW_UP_ACTION_KEY, FOLLOW_UP_BASELINE, FOLLOW_UP_KEYS } from '@/lib/vitalsFollowUp';
import { authedFetch } from '@/lib/authedFetch';
import { getAgeGroupLabel, noteVitalRanges, readNoteBaselines } from '@/lib/vitalRanges';
import { baselineCoversGroup, describeBaselines } from '@/lib/vitalsBaselines';
import { parseCareTaskCharting } from '@/lib/careTaskCharting';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import RevisionHistory from '@/components/RevisionHistory';
import CoSignModal from '@/components/CoSignModal';
import ClarificationPanel from '@/components/ClarificationPanel';
import type { SubmissionSummary } from '@/lib/submissions';
import { clarificationTurn } from '@/lib/clarificationShared';
import { readShiftChange } from '@/lib/shiftChange';
import { buildFieldAmendments, type FieldVersion } from '@/lib/revisionFormat';
import { programLabel } from '@/lib/programs';
import { SUPERVISORY_NOTE_TYPE } from '@/lib/supervisoryVisit';
import { hcpReviewLines } from '@/lib/healthcarePlanReview';
import { spReviewLine } from '@/lib/servicePlanStaffReview';
import styles from './page.module.css';

// Field key -> its prior values (oldest-first) for inline "struck old -> current"
// rendering. Provided by the page; read by Field / TextBlock / VitalCard.
const AmendmentContext = createContext<Record<string, FieldVersion[]>>({});

interface PageProps {
  params: Promise<{ id: string }>;
}

/** Convert YYYY-MM-DD to MM/DD/YYYY */
function fmtDate(v: string | undefined): string {
  if (!v) return '';
  const parts = v.split('-');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}/${parts[0]}`;
  return v;
}

/** Return true if value is non-empty and not just dashes */
function hasValue(v: string | undefined): boolean {
  if (!v) return false;
  const trimmed = v.trim();
  return trimmed !== '' && trimmed !== '--' && trimmed !== '-';
}

export default function SubmissionDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const { user } = useAuth();
  const viewer = useEffectiveUser();
  return <SubmissionDetail key={JSON.stringify([id, user?.uid, viewer.uid, viewer.role])} id={id} />;
}

function SubmissionDetail({ id }: { id: string }) {
  const { user, profile, role, loading: authLoading } = useAuth();
  // Effective identity for view-as: when an admin is impersonating a nurse, the
  // page should display as her (her revision history / respond button), but all
  // writes stay disabled (isViewingAs). Real `user`/`role` drive write paths.
  const { uid: effectiveUid, role: effectiveRole, isViewingAs } = useEffectiveUser();
  const isNurse = effectiveRole === 'nurse';
  /** Whether the signed-in user can co-sign HHA/CNA/LPN notes (their staff
      profile credential is RN). */
  const isRn = profile?.credential === 'RN';
  // Org-wide settings (vital-range overrides). MUST be called here with the
  // other hooks — before any early return — or the hook order changes between
  // the loading render and the loaded render (Rules of Hooks violation).
  const { settings: appSettings } = useSettings();
  const searchParams = useSearchParams();
  /** True when the URL carries ?cosign=1, i.e. the RN came here via the
      Submissions row Co-sign button and we should encourage signing once
      they've read the note. */
  const cosignMode = searchParams.get('cosign') === '1';
  // Preserve the Submissions list's filters/sort when returning. The list
  // passes its current query string as `back` on the View / Co-sign links, so
  // "Back to Submissions" returns to that exact filtered view instead of the
  // bare list. Falls back to the bare list when opened directly (no `back`).
  const backParam = searchParams.get('back');
  const backHref = backParam ? `/admin/submissions?${backParam}` : '/admin/submissions';
  const [formData, setFormData] = useState<ProgressNoteFormData | null>(null);
  const [editHistory, setEditHistory] = useState<EditHistoryEntry[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const requestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  /** When set, opens the signature modal for this single note. */
  const [cosignModalOpen, setCosignModalOpen] = useState(false);
  const [cosignToastCount, setCosignToastCount] = useState(0);

  // The nurse arrived from the clarification queue (?clarify=1): scroll to and
  // briefly highlight the clarification section once the note has loaded.
  const clarifyMode = searchParams.get('clarify') === '1';
  const [clarifyHighlight, setClarifyHighlight] = useState(false);
  useEffect(() => {
    if (!clarifyMode || loading || !formData) return;
    document.getElementById('clarification-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setClarifyHighlight(true);
    const timer = setTimeout(() => setClarifyHighlight(false), 2600);
    return () => clearTimeout(timer);
  }, [clarifyMode, loading, formData]);

  const loadNote = useCallback(async () => {
    const request = ++requestId.current;
    try {
      const data = await getSubmission(id);
      if (request !== requestId.current) return;
      setFormData(data);
      setNotFound(!data);
      setLoading(false);
      if (!data || (isNurse && data.nurseId !== effectiveUid)) return;

      // Clarification messages arrive with the note. Only amendment annotations
      // need the history subcollection, so render the note while it loads.
      setEditHistory(null);
      setHistoryFailed(false);
      try {
        const entries = await getEditHistory(id);
        if (request === requestId.current) setEditHistory(entries);
      } catch (error) {
        if (request !== requestId.current) return;
        console.error('Failed to load amendment history:', error);
        setHistoryFailed(true);
      }
    } catch (error) {
      if (request !== requestId.current) return;
      console.error('Failed to load submission:', error);
      setNotFound(true);
      setLoading(false);
    }
  }, [id, effectiveUid, isNurse]);

  useEffect(() => {
    if (authLoading || !user) return;
    void loadNote();
    return () => { requestId.current++; };
  }, [authLoading, user, loadNote]);

  // Per-field prior values for the inline "struck old -> corrected" rendering.
  // Rechecks added while amending collapse to one "added" line per block.
  const fieldAmendments = useMemo(() => collapseAddedRechecks(buildFieldAmendments(editHistory ?? [])), [editHistory]);

  /** Download a clean PDF of the note using the same server-side renderer as
      the bulk export (/api/progress-note/pdf → @react-pdf/renderer). The old
      handler called window.print(), which screenshot the styled web view and
      came out with the page chrome / grey card border. This produces output
      identical to the bulk export. */
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const handleDownloadPdf = async () => {
    if (!formData || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const res = await authedFetch(`/api/progress-note/pdf?id=${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      if (!res.ok) {
        throw new Error(`PDF render failed (${res.status})`);
      }
      const blob = await res.blob();
      triggerDownload(blob, pdfFilenameFor(formData));
    } catch (err) {
      console.error('PDF download failed:', err);
      alert('Could not download the PDF. Please try again.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleArchiveToggle = async (action: 'archive' | 'restore') => {
    if (!user || !role) return;
    if (action === 'archive') {
      const msg = isNurse
        ? 'Archive this note from your view? Your supervisor will still see it. Nothing is deleted.'
        : 'Archive this note? It will be hidden from the default view but nothing is deleted.';
      if (!window.confirm(msg)) return;
    }
    try {
      await setSubmissionsArchive(
        [id],
        isNurse ? 'nurse' : 'staff',
        action,
        { uid: user.uid, displayName: user.displayName, role }
      );
      // Reload so the badge + button reflect new state
      const fresh = await getSubmission(id);
      if (fresh) setFormData(fresh);
    } catch (err) {
      console.error(`Failed to ${action}:`, err);
      alert(`Failed to ${action}. Please try again.`);
    }
  };

  if (loading) {
    return (
      <div className={`portal-page-width ${styles.container}`}>
        <div className={styles.wrap}>
          <PortalLoadingPanel label="Loading submission…" />
        </div>
      </div>
    );
  }

  if (notFound || !formData) {
    return (
      <div className={`portal-page-width ${styles.container}`}>
        <div className={styles.wrap}>
          <div style={{ textAlign: 'center', padding: '40px 20px' }}>
            <p style={{ fontSize: 18, fontWeight: 600, color: '#c62828' }}>
              Submission Not Found
            </p>
            <Link href={backHref} className={styles.backLink}>
              &larr; Back to Submissions
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Cast to dynamic record so we can access all fields including ones not in the interface
  const data = formData as unknown as Record<string, string>;
  const rawData = formData as unknown as Record<string, unknown>;
  const staffArchived = rawData.archivedAt != null;
  const nurseArchived = rawData.nurseArchivedAt != null;
  // The badge shown reflects the viewer's own scope:
  // - staff see the staff archive state
  // - nurses see their personal archive state
  const isArchivedForViewer = isNurse ? nurseArchived : staffArchived;

  // Care-team read access (Phase 3) means a nurse can land on this page
  // for a note she didn't author. She can read it, but Edit + personal-
  // archive are gated to the original author. Firestore rules already
  // deny non-author writes; these checks make the UI honest about it.
  const noteAuthorUid = formData.nurseId || '';
  // "Is the effective viewer the author?" drives what the nurse SEES (her own
  // revision history, respond button). In view-as this matches the impersonated
  // nurse. Writes are separately gated by !isViewingAs below.
  const isAuthor = !!effectiveUid && noteAuthorUid === effectiveUid;
  const canEdit = !isViewingAs && (!isNurse || isAuthor);
  const canPersonallyArchive = !isViewingAs && (!isNurse || isAuthor);

  const credential = data.q12_credential || '';
  const isLpnRn = /^(LPN|RN)$/i.test(credential);

  // Age-based vital signs range checking. Overrides from /admin/settings
  // bump any threshold off the hard-coded defaults — useful when the
  // clinical team wants e.g. a wider preschool resp range.
  const ageStr = data.q5_ageYears || '';
  const patientDob = data.q4_dateofBirth || '';
  // Plus the client-baseline snapshot the note carries (q16b_*), if any.
  const vitalRanges = noteVitalRanges(data as unknown as Record<string, unknown>, appSettings.vitals.rangesByAgeGroup);
  const noteBaselines = readNoteBaselines(data as unknown as Record<string, unknown>);
  const baselineText = describeBaselines(noteBaselines);
  const ageGroupLabel = getAgeGroupLabel(ageStr, patientDob) + (baselineText ? `; client baselines: ${baselineText}` : '');
  const followUp = assessVitalsFollowUp(data as unknown as Record<string, unknown>, vitalRanges);
  const baselineClaimedUnrecorded =
    data[FOLLOW_UP_ACTION_KEY] === FOLLOW_UP_BASELINE && !followUp.stillAbnormal.every((g) => baselineCoversGroup(noteBaselines, g));

  const abnormalVitals: string[] = [];
  const parseNum = (v: string) => parseFloat((v || '').replace(/[^0-9.]/g, ''));

  if (data.q16_temperature) {
    const v = parseNum(data.q16_temperature);
    if (!isNaN(v) && (v < vitalRanges.temperature.low || v > vitalRanges.temperature.high))
      abnormalVitals.push(`Temperature: ${data.q16_temperature}°F (${v < vitalRanges.temperature.low ? 'LOW' : 'HIGH'})`);
  }
  if (data.q17_bloodPressure) {
    const parts = data.q17_bloodPressure.split('/');
    if (parts.length === 2) {
      const sys = parseFloat(parts[0]), dia = parseFloat(parts[1]);
      if (!isNaN(sys) && (sys < vitalRanges.systolic.low || sys > vitalRanges.systolic.high))
        abnormalVitals.push(`Systolic BP: ${sys} mmHg (${sys < vitalRanges.systolic.low ? 'LOW' : 'HIGH'})`);
      if (!isNaN(dia) && (dia < vitalRanges.diastolic.low || dia > vitalRanges.diastolic.high))
        abnormalVitals.push(`Diastolic BP: ${dia} mmHg (${dia < vitalRanges.diastolic.low ? 'LOW' : 'HIGH'})`);
    }
  }
  if (data.q18_pulse) {
    const v = parseNum(data.q18_pulse);
    if (!isNaN(v) && (v < vitalRanges.pulse.low || v > vitalRanges.pulse.high))
      abnormalVitals.push(`Pulse: ${data.q18_pulse} bpm (${v < vitalRanges.pulse.low ? 'LOW' : 'HIGH'})`);
  }
  if (data.q19_respiration) {
    const v = parseNum(data.q19_respiration);
    if (!isNaN(v) && (v < vitalRanges.respiration.low || v > vitalRanges.respiration.high))
      abnormalVitals.push(`Respirations: ${data.q19_respiration}/min (${v < vitalRanges.respiration.low ? 'LOW' : 'HIGH'})`);
  }
  if (data.q20_oxygenSaturation) {
    const v = parseNum(data.q20_oxygenSaturation);
    if (!isNaN(v) && (v < vitalRanges.oxygenSaturation.low || v > vitalRanges.oxygenSaturation.high))
      abnormalVitals.push(`SpO2: ${data.q20_oxygenSaturation}% (LOW)`);
  }
  // Later readings in the same shift: each abnormal value names its reading
  // and time so a recheck that stayed high is as visible as the first set.
  const vitalRechecks = readVitalsRechecks(data as unknown as Record<string, unknown>);
  for (const r of vitalRechecks) {
    const ab = recheckAbnormalVitals(r, vitalRanges);
    const tag = `Recheck ${r.index}${recheckWhen(r) ? ` ${recheckWhen(r)}` : ''}`;
    if (ab.temperature) abnormalVitals.push(`${tag}: Temperature ${r.temperature}°F (${ab.temperature.toUpperCase()})`);
    if (ab.systolic) abnormalVitals.push(`${tag}: Systolic BP ${r.systolic} mmHg (${ab.systolic.toUpperCase()})`);
    if (ab.diastolic) abnormalVitals.push(`${tag}: Diastolic BP ${r.diastolic} mmHg (${ab.diastolic.toUpperCase()})`);
    if (ab.pulse) abnormalVitals.push(`${tag}: Pulse ${r.pulse} bpm (${ab.pulse.toUpperCase()})`);
    if (ab.respiration) abnormalVitals.push(`${tag}: Respirations ${r.respiration}/min (${ab.respiration.toUpperCase()})`);
    if (ab.oxygenSaturation) abnormalVitals.push(`${tag}: SpO2 ${r.oxygenSaturation}% (LOW)`);
  }
  // Build address string
  const addressParts = [
    data.q200_addr_line1,
    data.q200_city,
    data.q200_state,
    data.q200_postal,
  ].filter(Boolean);
  const address = addressParts.join(', ');

  const isSupervisory = data.noteType === SUPERVISORY_NOTE_TYPE;
  /** Shift progress note: the only type that renders the shift groups. */
  const isShift = data.noteType !== 'rn-oversight-visit' && !isSupervisory;

  // Helper: check if any field in a list has data
  const anyHasValue = (keys: string[]) => keys.some((k) => hasValue(data[k]));

  // System assessment configuration
  const systemAssessments = [
    {
      name: 'Neurological',
      statusKey: 'q30_neuroStatus',
      fields: [
        { label: 'Baseline', key: 'q30_neuroBaseline' },
        { label: 'Seizure Event', key: 'q30_seizureEvent' },
        { label: 'Seizure Onset', key: 'q30_seizureOnset' },
        { label: 'Seizure End', key: 'q30_seizureEnd' },
        { label: 'Seizure Duration', key: 'q30_seizureDuration' },
        { label: 'Seizure Description', key: 'q30_seizureDescription' },
        { label: 'Post-Ictal', key: 'q30_postIctal' },
        { label: 'Notes', key: 'q30_neuroNotes' },
      ],
    },
    {
      name: 'Cardiovascular',
      statusKey: 'q31_cardioStatus',
      fields: [
        { label: 'Heart Rhythm', key: 'q31_heartRhythm' },
        { label: 'Peripheral Pulses', key: 'q31_peripheralPulses' },
        { label: 'Edema', key: 'q31_edema' },
        { label: 'Capillary Refill', key: 'q31_capillaryRefill' },
        { label: 'Notes', key: 'q31_cardioNotes' },
      ],
    },
    {
      name: 'Respiratory',
      statusKey: 'q32_respStatus',
      fields: [
        { label: 'Breath Sounds', key: 'q32_breathSounds' },
        { label: 'Work of Breathing', key: 'q32_workOfBreathing' },
        { label: 'Cough', key: 'q32_cough' },
        { label: 'Supplemental O2', key: 'q32_supplementalO2' },
        { label: 'Notes', key: 'q32_respNotes' },
      ],
    },
    {
      name: 'Gastrointestinal',
      statusKey: 'q33_giStatus',
      fields: [
        { label: 'Abdomen', key: 'q33_abdomen' },
        { label: 'Bowel Sounds', key: 'q33_bowelSounds' },
        { label: 'BM This Shift', key: 'q33_bmThisShift' },
        { label: 'Stool Character', key: 'q33_stoolCharacter' },
        { label: 'Nausea/Vomiting', key: 'q33_nauseaVomiting' },
        { label: 'Feeding Tube Present', key: 'q33_gtubePresent' },
        { label: 'Tube Site Appearance', key: 'q33_gtubeSiteAppearance' },
        { label: 'Tube Site Notes', key: 'q33_gtubeSiteNotes' },
        { label: 'Tube Type', key: 'q33_tubeType' },
        { label: 'Tube Care Performed', key: 'q33_tubeCare' },
        { label: 'Feeding Given', key: 'q33_feedingGiven' },
        { label: 'Feeding Method', key: 'q33_feedingMethod' },
        { label: 'Formula / Feed', key: 'q33_formula' },
        { label: 'Volume / Rate', key: 'q33_feedVolume' },
        { label: 'Water Flush (mL)', key: 'q33_flushVolume' },
        { label: 'HOB Elevated ≥30°', key: 'q33_hobElevated' },
        { label: 'Gastric Residual (mL)', key: 'q33_residualVolume' },
        { label: 'Feeding Tolerance', key: 'q33_feedTolerance' },
        { label: 'Tube Care / Feeding Notes', key: 'q33_tubeFeedingNotes' },
        { label: 'Notes', key: 'q33_giNotes' },
      ],
    },
    {
      name: 'Genitourinary',
      statusKey: 'q34_guStatus',
      fields: [
        { label: 'Urinary Output', key: 'q34_urinaryOutput' },
        { label: 'Urine Character', key: 'q34_urineCharacter' },
        { label: 'Catheter Present', key: 'q34_catheterPresent' },
        { label: 'Urinary Complaints', key: 'q34_urinaryComplaints' },
        { label: 'Catheter Care Provided', key: 'q34_catheterCareProvided' },
        { label: 'Catheter Care', key: 'q34_catheterCare' },
        { label: 'Notes', key: 'q34_guNotes' },
      ],
    },
    {
      name: 'Reproductive',
      statusKey: 'q35_reproStatus',
      fields: [
        { label: 'Discharge', key: 'q35_discharge' },
        { label: 'Menstrual Cycle', key: 'q35_menstrualCycle' },
        { label: 'Notes', key: 'q35_reproNotes' },
      ],
    },
    {
      name: 'Skin/Integumentary',
      statusKey: 'q36_skinStatus',
      fields: [
        { label: 'Skin Color/Tone', key: 'q36_skinColorTone' },
        { label: 'Skin Temp', key: 'q36_skinTemp' },
        { label: 'Turgor', key: 'q36_turgor' },
        { label: 'Wound/Breakdown', key: 'q36_woundBreakdown' },
        { label: 'Notes', key: 'q36_skinNotes' },
      ],
    },
    {
      name: 'Behavioral',
      statusKey: 'q37_behaveStatus',
      fields: [
        { label: 'Mood/Affect', key: 'q37_moodAffect' },
        { label: 'Behavior Concerns', key: 'q37_behaviorConcerns' },
        { label: 'De-escalation', key: 'q37_deescalation' },
        { label: 'Notes', key: 'q37_behaveNotes' },
      ],
    },
    {
      name: 'Endocrine',
      statusKey: 'q38_endocrineStatus',
      fields: [
        { label: 'Pre-Meal BG', key: 'q38_preMealBG' },
        { label: 'Post-Meal BG', key: 'q38_postMealBG' },
        { label: 'BG Time', key: 'q38_bgTime' },
        { label: 'BG In Range', key: 'q38_bgInRange' },
        { label: 'Insulin Administered', key: 'q38_insulinAdmin' },
        { label: 'Insulin Type', key: 'q38_insulinType' },
        { label: 'Insulin Dose', key: 'q38_insulinDose' },
        { label: 'Insulin Route', key: 'q38_insulinRoute' },
        { label: 'Insulin Time', key: 'q38_insulinTime' },
        { label: 'Oral Diabetes Med', key: 'q38_oralDiabetesMed' },
        { label: 'Diabetes Symptoms', key: 'q38_diabetesSymptoms' },
        { label: 'Foot Inspection', key: 'q38_footInspection' },
        { label: 'Foot Findings', key: 'q38_footFindings' },
        { label: 'Notes', key: 'q38_endocrineNotes' },
      ],
    },
  ];

  return (
    <AmendmentContext.Provider value={fieldAmendments}>
    <div className={`portal-page-width ${styles.container}`}>
      <div className={styles.wrap}>
        {/* Actions bar - hidden on print */}
        <div className={`${styles.actionsBar} no-print`}>
          <Link href={backHref} className={styles.backLink}>
            &larr; Back to Submissions
          </Link>
          <div className={styles.actions}>
            {canEdit && (
              <Link
                href={
                  data.noteType === 'rn-oversight-visit'
                    ? `/oversight-note?edit=${id}`
                    : isSupervisory
                      ? `/supervisory-visit?edit=${id}`
                      : `/progress-note?edit=${id}`
                }
                className={btn}
              >
                Amend
              </Link>
            )}
            {hasValue(data.patientId) && isShift && (
              <Link
                href={`/admin/records/${data.patientId}/mar`}
                className={btn}
                title="Open this client's MAR to check the orders against what the note reports"
              >
                MAR
              </Link>
            )}
            <button
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className={btnPrimary}
            >
              {downloadingPdf ? 'Generating PDF…' : 'Download PDF'}
            </button>
            {canPersonallyArchive && (
              isArchivedForViewer ? (
                <button
                  onClick={() => handleArchiveToggle('restore')}
                  className={btn}
                >
                  Restore
                </button>
              ) : (
                <button
                  onClick={() => handleArchiveToggle('archive')}
                  className={btn}
                >
                  Archive
                </button>
              )
            )}
          </div>
        </div>

        {/* Header — org name + tagline from /admin/settings → Branding. */}
        <div style={headerStyle}>
          <h1 style={companyNameStyle}>{appSettings.branding.orgName}</h1>
          <p style={taglineStyle}>{appSettings.branding.tagline}</p>
          <h2 style={formTitleStyle}>
            {data.noteType === 'rn-oversight-visit'
              ? 'RN OVERSIGHT VISIT NOTE'
              : isSupervisory
                ? 'HOME SUPERVISORY VISIT'
                : 'HOME HEALTH PROGRESS NOTE'}
          </h2>
          <p style={formDateStyle}>Form Date: {fmtDate(data.q6_dateofService) || data.q6_dateofService}</p>
          {(isNurse ? nurseArchived : staffArchived) && (
            <div style={archivedBadgeStyle} className="no-print">
              Archived{isNurse ? ' from Your View' : ''}
            </div>
          )}
          {!isNurse && nurseArchived && (
            <div style={nurseArchivedNoteStyle} className="no-print">
              Nurse has archived this from their personal view
            </div>
          )}
        </div>

        {/* Abnormal Vital Signs Alert Banner */}
        {abnormalVitals.length > 0 && (
          <div className="print-section" style={{
            background: '#fff3f0',
            border: '1px solid #ef9a9a',
            borderLeft: '4px solid #c62828',
            borderRadius: '4px',
            padding: '12px 16px',
            marginBottom: '16px',
          }}>
            <div style={{ fontWeight: 700, fontSize: '14px', color: '#b71c1c', marginBottom: '6px' }}>
              ⚠ ABNORMAL VITAL SIGNS DETECTED
            </div>
            <div style={{ fontSize: '12px', color: '#888', marginBottom: '4px', fontStyle: 'italic' }}>
              Ranges based on age group: {ageGroupLabel}
            </div>
            {abnormalVitals.map((alert, i) => (
              <div key={i} style={{ fontSize: '13px', color: '#c62828', padding: '2px 0' }}>
                • {alert}
              </div>
            ))}
          </div>
        )}

        {/* === GROUP 1: Client & Shift === */}
        <GroupHeader title={isSupervisory ? 'Client' : 'Client & Shift'} />

        {/* 1. CLIENT INFORMATION */}
        <ConditionalSection
          title="Client Information"
          keys={['q3_clientName', 'q4_dateofBirth', 'q5_ageYears', 'q10_primaryDiagnosis', 'q200_addr_line1']}
          data={data}
        >
          <FieldRow>
            <Field fieldKey="q3_clientName" label="Client Name" value={data.q3_clientName} />
            <Field fieldKey="q4_dateofBirth" label="Date of Birth" value={fmtDate(data.q4_dateofBirth)} />
          </FieldRow>
          <FieldRow>
            <Field fieldKey="q5_ageYears" label="Age" value={data.q5_ageYears} />
            <Field fieldKey="q10_primaryDiagnosis" label="Primary Diagnosis" value={data.q10_primaryDiagnosis} />
          </FieldRow>
          {hasValue(address) && <Field label="Address" value={address} />}
          {hasValue(data.q2_program) && (
            <Field fieldKey="q2_program" label="Program" value={programLabel(data.q2_program)} />
          )}
        </ConditionalSection>

        {/* 2. SHIFT INFORMATION (shift notes only — oversight notes carry
            their date in the header and times in Visit Details) */}
        {isShift && (
        <ConditionalSection
          title="Shift Information"
          keys={['q6_dateofService', 'q7_shiftStart', 'q62_shiftEndTime', 'q9_totalHours']}
          data={data}
        >
          <FieldRow>
            <Field fieldKey="q6_dateofService" label="Date of Service" value={fmtDate(data.q6_dateofService)} />
            <Field fieldKey="q7_shiftStart" label="Start Time" value={data.q7_shiftStart} />
            <Field fieldKey="q62_shiftEndTime" label="End Time" value={data.q62_shiftEndTime} />
          </FieldRow>
          {hasValue(data.q9_totalHours) && <Field fieldKey="q9_totalHours" label="Total Hours" value={data.q9_totalHours} />}
        </ConditionalSection>
        )}

        {/* 3. NURSE / CAREGIVER (a supervisory visit names its supervisor in Visit Details) */}
        {!isSupervisory && (
        <ConditionalSection
          title="Nurse / Caregiver"
          keys={['q11_nurseName', 'q12_credential']}
          data={data}
        >
          <FieldRow>
            <Field fieldKey="q11_nurseName" label="Name" value={data.q11_nurseName} />
            <Field fieldKey="q12_credential" label="Credential" value={data.q12_credential} />
          </FieldRow>
        </ConditionalSection>
        )}

        {/* === GROUP 2: Status & Vitals === */}
        {/* === RN OVERSIGHT VISIT (noteType 'rn-oversight-visit' only) === */}
        {data.noteType === 'rn-oversight-visit' && (
          <>
            <GroupHeader title="RN Oversight Visit" />
            <ConditionalSection title="Visit Details" keys={['ov_visitType', 'ov_timeIn', 'ov_timeOut', 'ov_location']} data={data}>
              <FieldRow>
                {hasValue(data.ov_visitType) && <Field fieldKey="ov_visitType" label="Visit Type" value={data.ov_visitType} />}
                {hasValue(data.ov_timeIn) && <Field fieldKey="ov_timeIn" label="Start Time" value={data.ov_timeIn} />}
                {hasValue(data.ov_timeOut) && <Field fieldKey="ov_timeOut" label="End Time" value={data.ov_timeOut} />}
              </FieldRow>
              {hasValue(data.ov_location) && <Field fieldKey="ov_location" label="Location" value={data.ov_location} />}
            </ConditionalSection>

            <ConditionalSection title="Individual Status and Observations" keys={['ov_generalCondition', 'ov_interactions', 'ov_concerns']} data={data}>
              {hasValue(data.ov_generalCondition) && <TextBlock fieldKey="ov_generalCondition" label="General Condition / Changes" value={data.ov_generalCondition} />}
              {hasValue(data.ov_interactions) && <TextBlock fieldKey="ov_interactions" label="Conversations, Interactions, and Responses" value={data.ov_interactions} />}
              {hasValue(data.ov_concerns) && <TextBlock fieldKey="ov_concerns" label="Concerns Voiced" value={data.ov_concerns} />}
            </ConditionalSection>

            <ConditionalSection title="Healthcare Plan" keys={['ov_hcpStatus', 'ov_hcpStaffTrained', 'ov_proxyPlan', 'ov_hcpNotes']} data={data}>
              <FieldRow>
                {hasValue(data.ov_hcpStatus) && <Field fieldKey="ov_hcpStatus" label="HCP Review" value={data.ov_hcpStatus} />}
                {hasValue(data.ov_hcpStaffTrained) && <Field fieldKey="ov_hcpStaffTrained" label="Staff Trained on HCP" value={data.ov_hcpStaffTrained} />}
              </FieldRow>
              {hasValue(data.ov_proxyPlan) && <Field fieldKey="ov_proxyPlan" label="Proxy Caregiver Teaching Plan" value={data.ov_proxyPlan} />}
              {hasValue(data.ov_hcpNotes) && <TextBlock fieldKey="ov_hcpNotes" label="HCP Notes" value={data.ov_hcpNotes} />}
            </ConditionalSection>

            <ConditionalSection
              title="Physician Orders and Medications"
              keys={['ov_ordersVerified', 'ov_ordersRenewals', 'ov_marReviewed', 'ov_refillsTimely', 'ov_sideEffects', 'ov_equipOrders', 'ov_medsNotes']}
              data={data}
            >
              <FieldRow>
                {hasValue(data.ov_ordersVerified) && <Field fieldKey="ov_ordersVerified" label="Orders Verified (All Meds)" value={data.ov_ordersVerified} />}
                {hasValue(data.ov_ordersRenewals) && <Field fieldKey="ov_ordersRenewals" label="Renewals" value={data.ov_ordersRenewals} />}
              </FieldRow>
              <FieldRow>
                {hasValue(data.ov_marReviewed) && <Field fieldKey="ov_marReviewed" label="MAR Reviewed" value={data.ov_marReviewed} />}
                {hasValue(data.ov_refillsTimely) && <Field fieldKey="ov_refillsTimely" label="Refills Timely" value={data.ov_refillsTimely} />}
              </FieldRow>
              <FieldRow>
                {hasValue(data.ov_sideEffects) && <Field fieldKey="ov_sideEffects" label="Side Effects / Effectiveness" value={data.ov_sideEffects} />}
                {hasValue(data.ov_equipOrders) && <Field fieldKey="ov_equipOrders" label="Adaptive Equipment Orders" value={data.ov_equipOrders} />}
              </FieldRow>
              {hasValue(data.ov_medsNotes) && <TextBlock fieldKey="ov_medsNotes" label="Medication and Order Notes" value={data.ov_medsNotes} />}
            </ConditionalSection>

            <ConditionalSection
              title="Medical Appointments and Follow-Up"
              keys={[
                'ov_appt1_provider', 'ov_appt2_provider', 'ov_appt3_provider', 'ov_appt4_provider',
                'ov_preventiveReviewed', 'ov_aims', 'ov_hospitalization', 'ov_apptsNotes',
              ]}
              data={data}
            >
              {[1, 2, 3, 4].map((n) =>
                anyHasValue([`ov_appt${n}_provider`, `ov_appt${n}_date`, `ov_appt${n}_outcome`, `ov_appt${n}_followup`]) ? (
                  <FieldRow key={n}>
                    <Field fieldKey={`ov_appt${n}_provider`} label={`Appointment ${n}`} value={data[`ov_appt${n}_provider`] || '(provider not recorded)'} />
                    {hasValue(data[`ov_appt${n}_date`]) && <Field fieldKey={`ov_appt${n}_date`} label="Date" value={fmtDate(data[`ov_appt${n}_date`])} />}
                    {hasValue(data[`ov_appt${n}_outcome`]) && <Field fieldKey={`ov_appt${n}_outcome`} label="Outcome / Report" value={data[`ov_appt${n}_outcome`]} />}
                    {hasValue(data[`ov_appt${n}_followup`]) && <Field fieldKey={`ov_appt${n}_followup`} label="Follow-Up Needed" value={data[`ov_appt${n}_followup`]} />}
                  </FieldRow>
                ) : null,
              )}
              <FieldRow>
                {hasValue(data.ov_preventiveReviewed) && <Field fieldKey="ov_preventiveReviewed" label="Preventive Care" value={data.ov_preventiveReviewed} />}
                {hasValue(data.ov_aims) && <Field fieldKey="ov_aims" label="AIMS" value={data.ov_aims} />}
                {hasValue(data.ov_hospitalization) && <Field fieldKey="ov_hospitalization" label="Hospitalization / ER" value={data.ov_hospitalization} />}
              </FieldRow>
              {hasValue(data.ov_apptsNotes) && <TextBlock fieldKey="ov_apptsNotes" label="Appointment Notes" value={data.ov_apptsNotes} />}
            </ConditionalSection>

            <ConditionalSection title="Health Data and Tracking Logs" keys={['ov_logsReviewed', 'ov_hrst', 'ov_dataFindings']} data={data}>
              <FieldRow>
                {hasValue(data.ov_logsReviewed) && <Field fieldKey="ov_logsReviewed" label="Tracking Logs Reviewed" value={data.ov_logsReviewed} />}
                {hasValue(data.ov_hrst) && <Field fieldKey="ov_hrst" label="HRST" value={data.ov_hrst} />}
              </FieldRow>
              {hasValue(data.ov_dataFindings) && <TextBlock fieldKey="ov_dataFindings" label="Findings / Trends" value={data.ov_dataFindings} />}
            </ConditionalSection>

            <ConditionalSection
              title="Education Provided"
              keys={['ov_educationTopics', 'ov_educationRecipients', 'ov_educationOther', 'ov_educationResponse']}
              data={data}
            >
              {hasValue(data.ov_educationTopics) && <TextBlock fieldKey="ov_educationTopics" label="Topics" value={data.ov_educationTopics} />}
              {hasValue(data.ov_educationRecipients) && <Field fieldKey="ov_educationRecipients" label="Recipients" value={data.ov_educationRecipients} />}
              {hasValue(data.ov_educationOther) && <TextBlock fieldKey="ov_educationOther" label="Other Topics / Details" value={data.ov_educationOther} />}
              {hasValue(data.ov_educationResponse) && <TextBlock fieldKey="ov_educationResponse" label="Individual's Response / Understanding" value={data.ov_educationResponse} />}
            </ConditionalSection>

            <ConditionalSection title="Choice and Person-Centered Care" keys={['ov_choicesInfo', 'ov_choicesMade', 'ov_choicesCommunicated', 'ov_preferencesHonored', 'ov_goalsSupport']} data={data}>
              {hasValue(data.ov_choicesInfo) && <TextBlock fieldKey="ov_choicesInfo" label="Healthcare Information and Options Explained" value={data.ov_choicesInfo} />}
              {hasValue(data.ov_choicesMade) && (
                <TextBlock
                  fieldKey="ov_choicesMade"
                  label={Number(data.q1_formRev || 0) >= 4 ? 'Chose or Declined' : 'Choices Offered, Made, or Declined'}
                  value={data.ov_choicesMade}
                />
              )}
              {hasValue(data.ov_choicesCommunicated) && <TextBlock fieldKey="ov_choicesCommunicated" label="How the Choice Was Communicated" value={data.ov_choicesCommunicated} />}
              {hasValue(data.ov_preferencesHonored) && <TextBlock fieldKey="ov_preferencesHonored" label="Preferences Honored / Strengths" value={data.ov_preferencesHonored} />}
              {hasValue(data.ov_goalsSupport) && <TextBlock fieldKey="ov_goalsSupport" label="Support Toward Goals, Hopes, and Dreams" value={data.ov_goalsSupport} />}
            </ConditionalSection>

            <ConditionalSection title="Goal Progress" keys={['ov_goalProgress', 'ov_quarterly', 'ov_quarterlySummary']} data={data}>
              {hasValue(data.ov_goalProgress) && <TextBlock fieldKey="ov_goalProgress" label="Progress on HCP / Plan of Care Goals" value={data.ov_goalProgress} />}
              {hasValue(data.ov_quarterly) && <Field fieldKey="ov_quarterly" label="Quarterly Review" value={data.ov_quarterly} />}
              {hasValue(data.ov_quarterlySummary) && <TextBlock fieldKey="ov_quarterlySummary" label="Quarterly Data Summary" value={data.ov_quarterlySummary} />}
            </ConditionalSection>

            <ConditionalSection
              title="Recommendations, Follow-Up, and Communication"
              keys={['ov_actions', 'ov_communication', 'ov_nextVisit']}
              data={data}
            >
              {hasValue(data.ov_actions) && <TextBlock fieldKey="ov_actions" label="Actions / Requests / Referrals" value={data.ov_actions} />}
              {hasValue(data.ov_communication) && <Field fieldKey="ov_communication" label="Communication" value={data.ov_communication} />}
              {hasValue(data.ov_nextVisit) && <Field fieldKey="ov_nextVisit" label="Next Visit Plan" value={data.ov_nextVisit} />}
            </ConditionalSection>
          </>
        )}

        {/* === HOME SUPERVISORY VISIT (noteType 'home-supervisory-visit' only) === */}
        {isSupervisory && (
          <>
            <GroupHeader title="Home Supervisory Visit" />
            <ConditionalSection title="Visit Details" keys={['q6_dateofService', 'sv_timeIn', 'sv_timeOut', 'sv_address', 'sv_staffName', 'q11_nurseName']} data={data}>
              <FieldRow>
                <Field fieldKey="q6_dateofService" label="Date" value={fmtDate(data.q6_dateofService)} />
                <Field fieldKey="sv_timeIn" label="Time In" value={data.sv_timeIn} />
                <Field fieldKey="sv_timeOut" label="Time Out" value={data.sv_timeOut} />
              </FieldRow>
              {hasValue(data.sv_address) && <Field fieldKey="sv_address" label="Address" value={data.sv_address} />}
              <FieldRow>
                <Field fieldKey="sv_staffName" label="Staff Performing Duties" value={data.sv_staffName} />
                <Field fieldKey="q11_nurseName" label="Supervisor" value={data.q11_nurseName} />
                <Field fieldKey="q12_credential" label="Credential" value={data.q12_credential} />
              </FieldRow>
            </ConditionalSection>

            <ConditionalSection title="Client Questions" keys={['sv_complaint', 'sv_anythingElse']} data={data}>
              {hasValue(data.sv_complaint) && <TextBlock fieldKey="sv_complaint" label="What would you do if you had a complaint?" value={data.sv_complaint} />}
              {hasValue(data.sv_anythingElse) && <TextBlock fieldKey="sv_anythingElse" label="Is there anything else you would like to tell me?" value={data.sv_anythingElse} />}
            </ConditionalSection>

            <ConditionalSection
              title="Overall Assessment of Client"
              keys={['sv_generalConditions', 'sv_clientProgress', 'sv_problems', 'sv_rightsInformed', 'sv_clientSatisfied']}
              data={data}
            >
              {/* Vitals show once, in the full Vital Signs section below. */}
              {hasValue(data.sv_generalConditions) && <TextBlock fieldKey="sv_generalConditions" label="General Conditions" value={data.sv_generalConditions} />}
              {hasValue(data.sv_clientProgress) && <TextBlock fieldKey="sv_clientProgress" label="Client Progress" value={data.sv_clientProgress} />}
              <Field fieldKey="sv_problems" label="Problems Encountered by Client" value={data.sv_problems} />
              {hasValue(data.sv_problemsDetail) && <TextBlock fieldKey="sv_problemsDetail" label="Problems Encountered" value={data.sv_problemsDetail} />}
              <Field fieldKey="sv_rightsInformed" label="Client Informed of Rights" value={data.sv_rightsInformed} />
              <Field fieldKey="sv_clientSatisfied" label="Client Satisfied with the Services" value={data.sv_clientSatisfied} />
              {hasValue(data.sv_dissatisfaction) && <TextBlock fieldKey="sv_dissatisfaction" label="Client's Dissatisfaction" value={data.sv_dissatisfaction} />}
            </ConditionalSection>

            <ConditionalSection
              title="Interview with the Client"
              keys={['sv_interviewMethod', 'sv_interviewNotes', 'sv_levelOfCare', 'sv_satisfiedWithStaff']}
              data={data}
            >
              <Field fieldKey="sv_interviewMethod" label="Interview" value={data.sv_interviewMethod} />
              {hasValue(data.sv_interviewNotes) && <TextBlock fieldKey="sv_interviewNotes" label="Interview Notes" value={data.sv_interviewNotes} />}
              <Field fieldKey="sv_levelOfCare" label="Level of Care Appropriate for Client's Needs" value={data.sv_levelOfCare} />
              {hasValue(data.sv_levelOfCareRecs) && <TextBlock fieldKey="sv_levelOfCareRecs" label="Level of Care Recommendations" value={data.sv_levelOfCareRecs} />}
              <Field fieldKey="sv_satisfiedWithStaff" label="Client Satisfied with the Staff" value={data.sv_satisfiedWithStaff} />
              {hasValue(data.sv_staffFeedback) && <TextBlock fieldKey="sv_staffFeedback" label="Client's Feedback on Staff Performance" value={data.sv_staffFeedback} />}
            </ConditionalSection>

            <ConditionalSection title="Recommendations" keys={['sv_recommendations']} data={data}>
              <TextBlock fieldKey="sv_recommendations" label="Recommendations" value={data.sv_recommendations} />
            </ConditionalSection>
          </>
        )}

        {isShift && <GroupHeader title="Status & Vitals" />}

        {/* 3b. SINCE YOUR LAST SHIFT (rev 3+) */}
        <ConditionalSection
          title="Since Your Last Shift"
          keys={['q68_sinceHospitalAdmission', 'q68_sinceErUrgentCare', 'q68_sinceMedChange', 'q68_sinceDetails']}
          data={data}
        >
          <FieldRow>
            <Field fieldKey="q68_sinceHospitalAdmission" label="Hospital admission" value={data.q68_sinceHospitalAdmission} />
            <Field fieldKey="q68_sinceErUrgentCare" label="Urgent care / ER visit" value={data.q68_sinceErUrgentCare} />
            <Field fieldKey="q68_sinceMedChange" label="Medication started, changed, or stopped" value={data.q68_sinceMedChange} />
          </FieldRow>
          {hasValue(data.q68_sinceDetails) && (
            <TextBlock fieldKey="q68_sinceDetails" label="Details" value={data.q68_sinceDetails} />
          )}
        </ConditionalSection>

        {/* 4. CLIENT STATUS */}
        <ConditionalSection
          title="Client Status"
          keys={[
            'q13_alertnessLevel', 'q13_orientationLevel', 'q14_behavior',
            'q14_orientationBehaviorNotes', 'q15_generalAppearance', 'q15_appearance',
            'q15_skinColor', 'q15_skinIntegrity', 'q15_appearanceNotes',
          ]}
          data={data}
        >
          <FieldRow>
            {hasValue(data.q13_alertnessLevel) && <Field fieldKey="q13_alertnessLevel" label="Alertness Level" value={data.q13_alertnessLevel} />}
            {hasValue(data.q13_orientationLevel) && <Field fieldKey="q13_orientationLevel" label="Orientation" value={data.q13_orientationLevel} />}
          </FieldRow>
          {hasValue(data.q14_behavior) && <Field fieldKey="q14_behavior" label="Behavior" value={data.q14_behavior} />}
          {hasValue(data.q14_orientationBehaviorNotes) && (
            <TextBlock fieldKey="q14_orientationBehaviorNotes" label="Orientation & Behavior Notes" value={data.q14_orientationBehaviorNotes} />
          )}
          <FieldRow>
            {hasValue(data.q15_generalAppearance) && <Field fieldKey="q15_generalAppearance" label="General Appearance" value={data.q15_generalAppearance} />}
            {hasValue(data.q15_appearance) && <Field fieldKey="q15_appearance" label="Appearance" value={data.q15_appearance} />}
          </FieldRow>
          <FieldRow>
            {hasValue(data.q15_skinColor) && <Field fieldKey="q15_skinColor" label="Skin Color" value={data.q15_skinColor} />}
            {hasValue(data.q15_skinIntegrity) && <Field fieldKey="q15_skinIntegrity" label="Skin Integrity" value={data.q15_skinIntegrity} />}
          </FieldRow>
          {hasValue(data.q15_appearanceNotes) && (
            <TextBlock fieldKey="q15_appearanceNotes" label="Appearance Notes" value={data.q15_appearanceNotes} />
          )}
        </ConditionalSection>

        {/* 5. VITAL SIGNS (every note type: the supervisory visit records the same full block) */}
        <ConditionalSection
          title="Vital Signs"
          keys={[
            'q16_vitalsNotObtainedReason',
            'q16_temperature', 'q16_temperatureRoute', 'q17_bloodPressure',
            'q17_bpMethod', 'q17_bpSite', 'q18_pulse', 'q18_pulseSite', 'q19_respiration',
            'q20_oxygenSaturation', 'q21_oxygenSource', 'q22_additionalObservations',
            ...vitalsRecheckAllKeys(MAX_VITALS_RECHECKS),
            ...FOLLOW_UP_KEYS,
          ]}
          data={data}
        >
          <div style={vitalsGridStyle} className={styles.vitalsGrid}>
            <VitalCard fieldKey="q16_temperature"
              label="Temperature"
              value={
                data.q16_temperature
                  ? `${data.q16_temperature}${data.q16_temperatureRoute ? ` (${data.q16_temperatureRoute})` : ''}`
                  : ''
              }
            />
            <VitalCard fieldKey="q17_bloodPressure"
              label="Blood Pressure"
              value={
                (data.q17_bloodPressure
                  ? `${data.q17_bloodPressure}${
                      [data.q17_bpMethod, data.q17_bpSite].filter(Boolean).length
                        ? ` (${[data.q17_bpMethod, data.q17_bpSite].filter(Boolean).join(', ')})`
                        : ''
                    }`
                  : '') ||
                (data.q17_bpNotObtainedReason
                  ? `Not obtained — ${data.q17_bpNotObtainedReason}${
                      data.q17_bpNotObtainedNote ? ` (${data.q17_bpNotObtainedNote})` : ''
                    }`
                  : '')
              }
            />
            <VitalCard fieldKey="q18_pulse"
              label="Pulse"
              value={
                data.q18_pulse
                  ? `${data.q18_pulse}${data.q18_pulseSite ? ` (${data.q18_pulseSite})` : ''}`
                  : ''
              }
            />
            <VitalCard fieldKey="q19_respiration" label="Respirations" value={data.q19_respiration} />
            <VitalCard fieldKey="q20_oxygenSaturation" label="SpO2" value={data.q20_oxygenSaturation} />
            {hasValue(data.q21_oxygenSource) && <VitalCard fieldKey="q21_oxygenSource" label="Oxygen Source" value={data.q21_oxygenSource} />}
          </div>
          {/* Later readings in the same shift (vitals rechecks): only the
              vitals that were retaken, abnormal ones red, each with its own
              amendment history. */}
          {vitalRechecks.map((r) => {
            const ab = recheckAbnormalVitals(r, vitalRanges);
            const key = (f: string) => `q16r_reading${r.index}_${f}`;
            const bp = recheckBloodPressure(r);
            const ms = [r.bpMethod, r.bpSite].filter(Boolean).join(', ');
            const when = recheckWhen(r);
            return (
              <div key={r.index} style={{ borderTop: '1px solid #ddd' }}>
                <div style={recheckHeaderStyle}>
                  Recheck {r.index}{when ? ` ${when}` : ''}
                  <RecheckAddedLine index={r.index} />
                  <AmendedVersions fieldKey={key('time')} />
                </div>
                <div style={vitalsGridStyle} className={styles.vitalsGrid}>
                  {hasValue(r.temperature) && (
                    <VitalCard fieldKey={key('temperature')} label="Temperature" alert={!!ab.temperature}
                      value={`${r.temperature}${r.temperatureRoute ? ` (${r.temperatureRoute})` : ''}`} />
                  )}
                  {bp && (
                    <VitalCard fieldKey={key('systolic')} label="Blood Pressure" alert={!!(ab.systolic || ab.diastolic)}
                      value={`${bp}${ms ? ` (${ms})` : ''}`} />
                  )}
                  {hasValue(r.pulse) && (
                    <VitalCard fieldKey={key('pulse')} label="Pulse" alert={!!ab.pulse}
                      value={`${r.pulse}${r.pulseSite ? ` (${r.pulseSite})` : ''}`} />
                  )}
                  {hasValue(r.respiration) && <VitalCard fieldKey={key('respiration')} label="Respirations" alert={!!ab.respiration} value={r.respiration} />}
                  {hasValue(r.oxygenSaturation) && (
                    <VitalCard fieldKey={key('oxygenSaturation')} label="SpO2" alert={!!ab.oxygenSaturation}
                      value={`${r.oxygenSaturation}${r.oxygenSource ? ` (${r.oxygenSource})` : ''}`} />
                  )}
                </div>
                {hasValue(r.notes) && (
                  <div style={{ padding: '8px 0' }}>
                    <TextBlock fieldKey={key('notes')} label="Recheck notes" value={r.notes} />
                  </div>
                )}
              </div>
            );
          })}
          {hasValue(data[FOLLOW_UP_ACTION_KEY]) && (
            <div style={{ padding: '8px 0', borderTop: '1px solid #ddd' }}>
              {/* What was done about a vital still out of range after its recheck. */}
              <TextBlock fieldKey={FOLLOW_UP_ACTION_KEY} label="Abnormal vitals follow-up" value={followUpSummary(data as unknown as Record<string, unknown>)} />
              {baselineClaimedUnrecorded && (
                <div className="no-print" style={{ marginTop: 6, padding: '8px 12px', background: '#fff7ed', border: '1px solid #f59e0b', borderRadius: 6, fontSize: 13, color: '#7c2d12' }}>
                  The nurse cited a baseline that is not on this client&apos;s record. If it is correct, add it under the
                  client&apos;s clinical details on the Clients page so future notes use it
                  {hasValue(data.patientId) && <> (<Link href={`/admin/clients/${data.patientId}`}>open client</Link>)</>}.
                </div>
              )}
            </div>
          )}
          {hasValue(data.q16_vitalsNotObtainedReason) && (
            <div style={{ padding: '8px 0' }}>
              {/* Covers whichever vitals are blank in the grid above. */}
              <TextBlock fieldKey="q16_vitalsNotObtainedReason"
                label="Vitals Not Obtained"
                value={`${data.q16_vitalsNotObtainedReason}${
                  data.q16_vitalsNotObtainedNote ? ` — ${data.q16_vitalsNotObtainedNote}` : ''
                }`}
              />
            </div>
          )}
          {hasValue(data.q22_additionalObservations) && (
            <div style={{ padding: '8px 0' }}>
              <TextBlock fieldKey="q22_additionalObservations" label="Additional Observations" value={data.q22_additionalObservations} />
            </div>
          )}
        </ConditionalSection>

        {/* === GROUP 3: Observations & Systems === */}
        {isShift && <GroupHeader title="Observations & Systems" />}

        {/* 6. OBSERVATIONS */}
        <ConditionalSection
          title="Observations"
          keys={[
            'q23_activityLevel', 'q24_scaleUsed', 'q24_painScore', 'q24_verbalComplaints',
            'q24_nonverbalCues', 'q25_painLocation', 'q26_painDescription', 'q26_painNotes',
          ]}
          data={data}
        >
          {hasValue(data.q23_activityLevel) && <TextBlock fieldKey="q23_activityLevel" label="Activity Level" value={data.q23_activityLevel} />}
          <FieldRow>
            {hasValue(data.q24_scaleUsed) && <Field fieldKey="q24_scaleUsed" label="Pain Scale Used" value={data.q24_scaleUsed} />}
            {hasValue(data.q24_painScore) && <Field fieldKey="q24_painScore" label="Pain Score" value={data.q24_painScore} />}
          </FieldRow>
          {hasValue(data.q24_verbalComplaints) && <TextBlock fieldKey="q24_verbalComplaints" label="Verbal Complaints" value={data.q24_verbalComplaints} />}
          {hasValue(data.q24_nonverbalCues) && <TextBlock fieldKey="q24_nonverbalCues" label="Non-verbal Cues" value={data.q24_nonverbalCues} />}
          {hasValue(data.q25_painLocation) && <Field fieldKey="q25_painLocation" label="Pain Location" value={data.q25_painLocation} />}
          {hasValue(data.q26_painDescription) && <TextBlock fieldKey="q26_painDescription" label="Pain Description" value={data.q26_painDescription} />}
          {hasValue(data.q26_painNotes) && <TextBlock fieldKey="q26_painNotes" label="Pain Notes" value={data.q26_painNotes} />}
        </ConditionalSection>

        {/* 7. SAFETY CHECKLIST */}
        <ConditionalSection
          title="Safety Checklist"
          keys={['q27_safetyChecklist', 'hcpReviewMeta', 'spReviewMeta', 'q27_safetyOther', 'q27_fallsInjuries', 'q27_allSystemsWNL', 'q27_safetyNotes']}
          data={data}
        >
          {hasValue(data.q27_safetyChecklist) && <TextBlock fieldKey="q27_safetyChecklist" label="Checklist Items" value={data.q27_safetyChecklist} />}
          {spReviewLine(data) && (
            <div style={textBlockStyle}>
              <div style={textBlockLabelStyle}>Service Plan Reviewed by This Nurse:</div>
              <div>{spReviewLine(data)}</div>
            </div>
          )}
            {hcpReviewLines(data).length > 0 && (
            <div style={textBlockStyle}>
              <div style={textBlockLabelStyle}>Healthcare Plans Reviewed by This Nurse:</div>
              {hcpReviewLines(data).map((line) => <div key={line}>{line}</div>)}
            </div>
          )}
          {hasValue(data.q27_safetyOther) && <TextBlock fieldKey="q27_safetyOther" label="Other" value={data.q27_safetyOther} />}
          {hasValue(data.q27_fallsInjuries) && <TextBlock fieldKey="q27_fallsInjuries" label="Falls/Injuries" value={data.q27_fallsInjuries} />}
          {hasValue(data.q27_allSystemsWNL) && <Field fieldKey="q27_allSystemsWNL" label="All Systems WNL" value={data.q27_allSystemsWNL} />}
          {hasValue(data.q27_safetyNotes) && <TextBlock fieldKey="q27_safetyNotes" label="Safety Notes" value={data.q27_safetyNotes} />}
        </ConditionalSection>

        {/* 8. SYSTEM ASSESSMENTS (LPN/RN only) */}
        {isLpnRn && anyHasValue(systemAssessments.flatMap((s) => [s.statusKey, ...s.fields.map((f) => f.key)])) && (
          <Section title="System Assessments">
            {systemAssessments.map((sys) => {
              const allKeys = [sys.statusKey, ...sys.fields.map((f) => f.key)];
              if (!anyHasValue(allKeys)) return null;
              const status = data[sys.statusKey] || '';
              const isWnl = /wn?l/i.test(status) || status.toLowerCase() === 'wnl';
              const isAbnormal = hasValue(status) && !isWnl;
              return (
                <div key={sys.name} style={systemSubsectionStyle}>
                  <div style={systemSubsectionHeaderStyle}>
                    <strong style={{ color: '#444', textTransform: 'uppercase' as const, fontSize: 12 }}>
                      {sys.name}
                    </strong>
                    {hasValue(status) && (
                      <span
                        style={{
                          marginLeft: 12,
                          color: isAbnormal ? '#c62828' : '#2e7d32',
                          fontWeight: 700,
                          fontSize: 12,
                          ...(isAbnormal
                            ? { background: '#ffebee', padding: '2px 8px', borderRadius: 3 }
                            : { background: '#e8f5e9', padding: '2px 8px', borderRadius: 3 }),
                        }}
                      >
                        {status}
                      </span>
                    )}
                  </div>
                  <div style={{ padding: '4px 0 8px 12px' }}>
                    {sys.fields.map((f) =>
                      hasValue(data[f.key]) ? (
                        <div key={f.key} style={{ padding: '2px 0', fontSize: 14 }}>
                          <span style={fieldLabelStyle}>{f.label}:</span> {data[f.key]}
                        </div>
                      ) : null
                    )}
                    {sys.name === 'Neurological' &&
                      String(data.q30_seizureEvent || '') === 'Yes' &&
                      sortSeizuresByStart(readSeizureEntries(data as unknown as Record<string, unknown>)).map((e, i) => {
                        const dur = seizureDurationSeconds(e);
                        const rows: Array<[string, string]> = [
                          ['Time', `${e.startTime || '?'}${e.endTime ? ` to ${e.endTime}` : ''}${dur !== null ? ` (${formatDuration(dur)})` : ''}`],
                          ['Type', e.seizureType],
                          ['Witnessed by', e.witnessedBy],
                          ['Observed', e.observations],
                          ['Interventions', e.interventions],
                          ['Rescue medication', e.rescueMed ? `${e.rescueMed}${e.rescueMedTime ? ` at ${e.rescueMedTime}` : ''}` : ''],
                          ['Emergency response', e.response],
                          ['After the seizure', `${e.postState}${e.minutesToBaseline ? ` (${e.minutesToBaseline} min to baseline)` : ''}`.trim()],
                          ['Physician notified', e.physicianNotified ? `${e.physicianNotified}${e.physicianNotifiedTime ? ` at ${e.physicianNotifiedTime}` : ''}` : ''],
                          ['Family notified', e.familyNotified],
                          ['Notes', e.notes],
                        ];
                        return (
                          <div key={e.index} style={{ marginTop: 8, paddingLeft: 10, borderLeft: '3px solid #ddd6fe' }}>
                            <div style={{ fontWeight: 700, fontSize: 13, color: '#4c1d95' }}>Seizure {i + 1}</div>
                            {rows.map(([label, value]) =>
                              hasValue(value) ? (
                                <div key={label} style={{ padding: '2px 0', fontSize: 14 }}>
                                  <span style={fieldLabelStyle}>{label}:</span> {value}
                                </div>
                              ) : null,
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              );
            })}
          </Section>
        )}

        {/* === GROUP 4: Personal Care & Nutrition === */}
        {isShift && <GroupHeader title="Personal Care & Nutrition" />}

        {/* 8b. CARE PLAN TASKS — rendered from the note's stored snapshot */}
        {(() => {
          const careTaskEntries = parseCareTaskCharting(data as unknown as Record<string, unknown>);
          if (careTaskEntries.length === 0) return null;
          return (
            <Section title="Care Plan Tasks">
              {careTaskEntries.map((e) => (
                <Field
                  key={e.id}
                  fieldKey={`careTask_${e.id}`}
                  label={`${e.name} (${e.frequency})`}
                  value={`${e.status || 'Not answered'}${e.note ? ` (${e.note})` : ''}`}
                />
              ))}
            </Section>
          );
        })()}

        {/* 9. PERSONAL CARE / ADLs */}
        <ConditionalSection
          title="Personal Care / ADLs"
          keys={['q38_personalCare', 'q38_personalCareNotes']}
          data={data}
        >
          {hasValue(data.q38_personalCare) && <TextBlock fieldKey="q38_personalCare" label="Personal Care" value={data.q38_personalCare} />}
          {hasValue(data.q38_personalCareNotes) && <TextBlock fieldKey="q38_personalCareNotes" label="Notes" value={data.q38_personalCareNotes} />}
        </ConditionalSection>

        {/* 10. NUTRITION & HYDRATION */}
        <ConditionalSection
          title="Nutrition & Hydration"
          keys={[
            'q38_breakfastPct', 'q38_lunchPct', 'q38_dinnerPct',
            'q38_fluidsEncouraged', 'q38_aspirationConcerns', 'q38_nutritionNotes',
          ]}
          data={data}
        >
          <FieldRow>
            {hasValue(data.q38_breakfastPct) && <Field fieldKey="q38_breakfastPct" label="Breakfast %" value={data.q38_breakfastPct} />}
            {hasValue(data.q38_lunchPct) && <Field fieldKey="q38_lunchPct" label="Lunch %" value={data.q38_lunchPct} />}
            {hasValue(data.q38_dinnerPct) && <Field fieldKey="q38_dinnerPct" label="Dinner %" value={data.q38_dinnerPct} />}
          </FieldRow>
          {hasValue(data.q38_fluidsEncouraged) && <Field fieldKey="q38_fluidsEncouraged" label="Fluids Encouraged" value={data.q38_fluidsEncouraged} />}
          {hasValue(data.q38_aspirationConcerns) && <TextBlock fieldKey="q38_aspirationConcerns" label="Aspiration Concerns" value={data.q38_aspirationConcerns} />}
          {hasValue(data.q38_nutritionNotes) && <TextBlock fieldKey="q38_nutritionNotes" label="Notes" value={data.q38_nutritionNotes} />}
        </ConditionalSection>

        {/* 11. HOUSEKEEPING */}
        <ConditionalSection
          title="Housekeeping"
          keys={['q38_housekeeping']}
          data={data}
        >
          {hasValue(data.q38_housekeeping) && <TextBlock fieldKey="q38_housekeeping" label="Items" value={data.q38_housekeeping} />}
        </ConditionalSection>

        {/* 12. ABUSE/NEGLECT SCREENING */}
        <ConditionalSection
          title="Abuse/Neglect Screening"
          keys={['q38_abuseScreening', 'q38_abuseNotes']}
          data={data}
        >
          {hasValue(data.q38_abuseScreening) && <Field fieldKey="q38_abuseScreening" label="Screening Performed" value={data.q38_abuseScreening} />}
          {hasValue(data.q38_abuseNotes) && <TextBlock fieldKey="q38_abuseNotes" label="Notes" value={data.q38_abuseNotes} />}
        </ConditionalSection>

        {/* === GROUP 5: Meds & Interventions === */}
        {isShift && <GroupHeader title="Meds & Interventions" />}

        {/* 13. SKILLED NURSING INTERVENTIONS (LPN/RN only) */}
        {isLpnRn && anyHasValue(['q38_interventions', 'q39_interventionDetails', 'q39_individualResponse', 'q40_skillJustification']) && (
          <Section title="Skilled Nursing Interventions">
            {hasValue(data.q38_interventions) && <TextBlock fieldKey="q38_interventions" label="Interventions" value={data.q38_interventions} />}
            {hasValue(data.q39_interventionDetails) && <TextBlock fieldKey="q39_interventionDetails" label="Details" value={data.q39_interventionDetails} />}
            {hasValue(data.q39_individualResponse) && <TextBlock fieldKey="q39_individualResponse" label="Individual's Response" value={data.q39_individualResponse} />}
            {hasValue(data.q40_skillJustification) && <TextBlock fieldKey="q40_skillJustification" label="Justification" value={data.q40_skillJustification} />}
          </Section>
        )}

        {/* 14. MEDICATIONS (LPN/RN only) */}
        {isLpnRn && anyHasValue([
          'q43_scheduledMeds', 'q43_prnMeds', 'q43_medTolerance', 'q43_reactionMed',
          'q43_reactionTime', 'q43_reactionType', 'q43_reactionDescription',
          'q43_reactionPhysNotified', 'q43_reactionPhysTime', 'q43_safetyMeasures',
          'q43_interventionTime', 'q43_eventInterventionDetails', 'q43_postEventMonitoring',
        ]) && (
          <Section title="Medications">
            {/* Same caption as the PDF: free-typed med text is narrative, not
                the dose record — the MAR is. */}
            {anyHasValue(['q43_scheduledMeds', 'q43_prnMeds']) && (
              <p style={{ fontStyle: 'italic', color: '#6b7280', fontSize: 12.5, margin: '0 0 6px' }}>
                Nurse narrative only. The official record of each dose is the client&apos;s
                Medication Administration Record (MAR).
              </p>
            )}
            {hasValue(data.q43_scheduledMeds) && <TextBlock fieldKey="q43_scheduledMeds" label="Medication Notes" value={data.q43_scheduledMeds} />}
            {hasValue(data.q43_prnMeds) && <TextBlock fieldKey="q43_prnMeds" label="PRN Notes" value={data.q43_prnMeds} />}
            {hasValue(data.q43_medTolerance) && <TextBlock fieldKey="q43_medTolerance" label="Tolerance" value={data.q43_medTolerance} />}
            {anyHasValue(['q43_reactionMed', 'q43_reactionTime', 'q43_reactionType', 'q43_reactionDescription', 'q43_reactionPhysNotified', 'q43_reactionPhysTime']) && (
              <div style={{ marginTop: 8 }}>
                <div style={textBlockLabelStyle}>Adverse Reaction:</div>
                <FieldRow>
                  {hasValue(data.q43_reactionMed) && <Field fieldKey="q43_reactionMed" label="Medication" value={data.q43_reactionMed} />}
                  {hasValue(data.q43_reactionTime) && <Field fieldKey="q43_reactionTime" label="Time" value={data.q43_reactionTime} />}
                  {hasValue(data.q43_reactionType) && <Field fieldKey="q43_reactionType" label="Type" value={data.q43_reactionType} />}
                </FieldRow>
                {hasValue(data.q43_reactionDescription) && <TextBlock fieldKey="q43_reactionDescription" label="Description" value={data.q43_reactionDescription} />}
                <FieldRow>
                  {hasValue(data.q43_reactionPhysNotified) && <Field fieldKey="q43_reactionPhysNotified" label="Physician Notified" value={data.q43_reactionPhysNotified} />}
                  {hasValue(data.q43_reactionPhysTime) && <Field fieldKey="q43_reactionPhysTime" label="Notification Time" value={data.q43_reactionPhysTime} />}
                </FieldRow>
              </div>
            )}
            {hasValue(data.q43_safetyMeasures) && <TextBlock fieldKey="q43_safetyMeasures" label="Safety Measures" value={data.q43_safetyMeasures} />}
            {hasValue(data.q43_interventionTime) && <Field fieldKey="q43_interventionTime" label="Intervention Time" value={data.q43_interventionTime} />}
            {hasValue(data.q43_eventInterventionDetails) && <TextBlock fieldKey="q43_eventInterventionDetails" label="Event Details" value={data.q43_eventInterventionDetails} />}
            {hasValue(data.q43_postEventMonitoring) && <TextBlock fieldKey="q43_postEventMonitoring" label="Post-Event" value={data.q43_postEventMonitoring} />}
          </Section>
        )}

        {/* === GROUP 6: Education & Notifications === */}
        {isShift && <GroupHeader title="Education & Notifications" />}

        {/* 15. EDUCATION */}
        <ConditionalSection
          title="Education"
          keys={[
            'q41_educationProvided', 'q41_educationTopics', 'q41_educationRecipients',
            'q41_educationMethod', 'q41_teachback', 'q41_educationNotes',
          ]}
          data={data}
        >
          {hasValue(data.q41_educationProvided) && <Field fieldKey="q41_educationProvided" label="Education Provided" value={data.q41_educationProvided} />}
          {hasValue(data.q41_educationTopics) && <TextBlock fieldKey="q41_educationTopics" label="Topics" value={data.q41_educationTopics} />}
          {hasValue(data.q41_educationRecipients) && <Field fieldKey="q41_educationRecipients" label="Recipients" value={data.q41_educationRecipients} />}
          {hasValue(data.q41_educationMethod) && <Field fieldKey="q41_educationMethod" label="Method" value={data.q41_educationMethod} />}
          {hasValue(data.q41_teachback) && <Field fieldKey="q41_teachback" label="Teach-back" value={data.q41_teachback} />}
          {hasValue(data.q41_educationNotes) && <TextBlock fieldKey="q41_educationNotes" label="Notes" value={data.q41_educationNotes} />}
        </ConditionalSection>

        {/* 15b. INDIVIDUAL CHOICE & PREFERENCES (rev 2, QEPR Choice FOA) */}
        <ConditionalSection
          title="Individual Choice & Preferences"
          keys={['q42_choicesMade', 'q42_choicesOffered', 'q42_choicesInfoProvided', 'q42_preferencesHonored']}
          data={data}
        >
          {hasValue(data.q42_choicesMade) && <TextBlock fieldKey="q42_choicesMade" label="Choices Made or Declined" value={data.q42_choicesMade} />}
          {hasValue(data.q42_choicesOffered) && <TextBlock fieldKey="q42_choicesOffered" label="Choices Offered" value={data.q42_choicesOffered} />}
          {hasValue(data.q42_choicesInfoProvided) && <TextBlock fieldKey="q42_choicesInfoProvided" label="Healthcare Information Provided" value={data.q42_choicesInfoProvided} />}
          {hasValue(data.q42_preferencesHonored) && <TextBlock fieldKey="q42_preferencesHonored" label="Preferences Honored" value={data.q42_preferencesHonored} />}
        </ConditionalSection>

        {/* 15c. RN OVERSIGHT REVIEW (rev 2; RN visits to rn-oversight NOW/COMP clients) */}
        <ConditionalSection
          title="RN Oversight Review"
          keys={['q56_ordersReviewed', 'q56_marReviewed', 'q56_equipReviewed', 'q56_apptsReviewed', 'q56_oversightNotes']}
          data={data}
        >
          <FieldRow>
            {hasValue(data.q56_ordersReviewed) && <Field fieldKey="q56_ordersReviewed" label="Physician Orders Reviewed" value={data.q56_ordersReviewed} />}
            {hasValue(data.q56_marReviewed) && <Field fieldKey="q56_marReviewed" label="MAR Reviewed" value={data.q56_marReviewed} />}
          </FieldRow>
          <FieldRow>
            {hasValue(data.q56_equipReviewed) && <Field fieldKey="q56_equipReviewed" label="Adaptive Equipment Orders Reviewed" value={data.q56_equipReviewed} />}
            {hasValue(data.q56_apptsReviewed) && <Field fieldKey="q56_apptsReviewed" label="Medical Appointments Reviewed" value={data.q56_apptsReviewed} />}
          </FieldRow>
          {hasValue(data.q56_oversightNotes) && <TextBlock fieldKey="q56_oversightNotes" label="Oversight Notes" value={data.q56_oversightNotes} />}
        </ConditionalSection>

        {/* 16. GOALS OF CARE (LPN/RN only) */}
        {isLpnRn && anyHasValue([
          'q41_goalsDiscussed', 'q41_goal1Description', 'q41_goal1Progress', 'q41_goal1Notes',
          'q41_goal2Description', 'q41_goal2Progress', 'q41_goal2Notes',
          'q41_goal3Description', 'q41_goal3Progress', 'q41_goal3Notes',
          'q41_overallCarePlan', 'q41_goalsNotes',
        ]) && (
          <Section title="Goals of Care">
            {hasValue(data.q41_goalsDiscussed) && <Field fieldKey="q41_goalsDiscussed" label="Goals Discussed" value={data.q41_goalsDiscussed} />}
            {[1, 2, 3].map((n) => {
              const desc = data[`q41_goal${n}Description`];
              const progress = data[`q41_goal${n}Progress`];
              const notes = data[`q41_goal${n}Notes`];
              if (!hasValue(desc) && !hasValue(progress) && !hasValue(notes)) return null;
              return (
                <div key={n} style={{ marginTop: 8 }}>
                  <div style={{ ...textBlockLabelStyle, fontSize: 12 }}>Goal {n}:</div>
                  {hasValue(desc) && <Field label="Description" value={desc} />}
                  {hasValue(progress) && <Field label="Progress" value={progress} />}
                  {hasValue(notes) && <TextBlock label="Notes" value={notes} />}
                </div>
              );
            })}
            {hasValue(data.q41_overallCarePlan) && <TextBlock fieldKey="q41_overallCarePlan" label="Overall Status" value={data.q41_overallCarePlan} />}
            {hasValue(data.q41_goalsNotes) && <TextBlock fieldKey="q41_goalsNotes" label="Notes" value={data.q41_goalsNotes} />}
          </Section>
        )}

        {/* 17. COMMUNICATION */}
        <ConditionalSection
          title="Communication"
          keys={['q51_communication']}
          data={data}
        >
          {hasValue(data.q51_communication) && <TextBlock fieldKey="q51_communication" label="Summary" value={data.q51_communication} />}
        </ConditionalSection>

        {/* 18. PHYSICIAN NOTIFICATION (LPN/RN only) */}
        {isLpnRn && anyHasValue([
          'q52_physicianNotify', 'q54_notificationTime', 'q53_physicianName',
          'q52_notifyMethod', 'q52_infoReported', 'q55_physicianOrders',
        ]) && (
          <Section title="Physician Notification">
            <FieldRow>
              {hasValue(data.q52_physicianNotify) && <Field fieldKey="q52_physicianNotify" label="Notified" value={data.q52_physicianNotify} />}
              {hasValue(data.q54_notificationTime) && <Field fieldKey="q54_notificationTime" label="Time" value={data.q54_notificationTime} />}
            </FieldRow>
            <FieldRow>
              {hasValue(data.q53_physicianName) && <Field fieldKey="q53_physicianName" label="Name" value={data.q53_physicianName} />}
              {hasValue(data.q52_notifyMethod) && <Field fieldKey="q52_notifyMethod" label="Method" value={data.q52_notifyMethod} />}
            </FieldRow>
            {hasValue(data.q52_infoReported) && <TextBlock fieldKey="q52_infoReported" label="Info Reported" value={data.q52_infoReported} />}
            {hasValue(data.q55_physicianOrders) && <TextBlock fieldKey="q55_physicianOrders" label="Response" value={data.q55_physicianOrders} />}
          </Section>
        )}

        {/* 19. FAMILY/GUARDIAN NOTIFICATION */}
        <ConditionalSection
          title="Family/Guardian Notification"
          keys={[
            'q52_familyNotified', 'q52_familyTime', 'q52_familyContactName',
            'q52_familyRelationship', 'q52_familyMethod', 'q52_familyFollowup',
            'q52_familyFollowupTime', 'q52_familyNotes',
          ]}
          data={data}
        >
          <FieldRow>
            {hasValue(data.q52_familyNotified) && <Field fieldKey="q52_familyNotified" label="Notified" value={data.q52_familyNotified} />}
            {hasValue(data.q52_familyTime) && <Field fieldKey="q52_familyTime" label="Time" value={data.q52_familyTime} />}
          </FieldRow>
          <FieldRow>
            {hasValue(data.q52_familyContactName) && <Field fieldKey="q52_familyContactName" label="Contact" value={data.q52_familyContactName} />}
            {hasValue(data.q52_familyRelationship) && <Field fieldKey="q52_familyRelationship" label="Relationship" value={data.q52_familyRelationship} />}
          </FieldRow>
          {hasValue(data.q52_familyMethod) && <Field fieldKey="q52_familyMethod" label="Method" value={data.q52_familyMethod} />}
          <FieldRow>
            {hasValue(data.q52_familyFollowup) && <Field fieldKey="q52_familyFollowup" label="Follow-up" value={data.q52_familyFollowup} />}
            {hasValue(data.q52_familyFollowupTime) && <Field fieldKey="q52_familyFollowupTime" label="Follow-up Time" value={data.q52_familyFollowupTime} />}
          </FieldRow>
          {hasValue(data.q52_familyNotes) && <TextBlock fieldKey="q52_familyNotes" label="Notes" value={data.q52_familyNotes} />}
        </ConditionalSection>

        {/* 20. AGENCY SUPERVISOR NOTIFICATION */}
        <ConditionalSection
          title="Agency Supervisor Notification"
          keys={[
            'q52_supervisorNotified', 'q52_supervisorTime', 'q52_supervisorName',
            'q52_supervisorResponse', 'q52_incidentReportCompleted',
          ]}
          data={data}
        >
          <FieldRow>
            {hasValue(data.q52_supervisorNotified) && <Field fieldKey="q52_supervisorNotified" label="Notified" value={data.q52_supervisorNotified} />}
            {hasValue(data.q52_supervisorTime) && <Field fieldKey="q52_supervisorTime" label="Time" value={data.q52_supervisorTime} />}
          </FieldRow>
          {hasValue(data.q52_supervisorName) && <Field fieldKey="q52_supervisorName" label="Name" value={data.q52_supervisorName} />}
          {hasValue(data.q52_supervisorResponse) && <TextBlock fieldKey="q52_supervisorResponse" label="Response" value={data.q52_supervisorResponse} />}
          {hasValue(data.q52_incidentReportCompleted) && <Field fieldKey="q52_incidentReportCompleted" label="Incident Report" value={data.q52_incidentReportCompleted} />}
        </ConditionalSection>

        {/* 21. INCIDENTS */}
        <ConditionalSection
          title="Incidents"
          keys={['q56_incidents', 'q57_incidentDetails']}
          data={data}
        >
          {hasValue(data.q56_incidents) && <Field fieldKey="q56_incidents" label="Type" value={data.q56_incidents} />}
          {hasValue(data.q57_incidentDetails) && <TextBlock fieldKey="q57_incidentDetails" label="Details" value={data.q57_incidentDetails} />}
        </ConditionalSection>

        {/* === GROUP 7: Summary & Signature === */}
        <GroupHeader title="Summary & Signature" />

        {/* 22. END-OF-SHIFT HANDOFF */}
        <ConditionalSection
          title="End-of-Shift Handoff"
          keys={[
            'q60_oncomingCaregiver', 'q60_handoffTime', 'q60_verbalReport',
            'q60_conditionAtEnd', 'q60_endOfShiftNotes',
          ]}
          data={data}
        >
          <FieldRow>
            {hasValue(data.q60_oncomingCaregiver) && <Field fieldKey="q60_oncomingCaregiver" label="Oncoming Caregiver" value={data.q60_oncomingCaregiver} />}
            {hasValue(data.q60_handoffTime) && <Field fieldKey="q60_handoffTime" label="Handoff Time" value={data.q60_handoffTime} />}
          </FieldRow>
          {hasValue(data.q60_verbalReport) && <Field fieldKey="q60_verbalReport" label="Verbal Report" value={data.q60_verbalReport} />}
          {hasValue(data.q60_conditionAtEnd) && <TextBlock fieldKey="q60_conditionAtEnd" label="Condition at End" value={data.q60_conditionAtEnd} />}
          {hasValue(data.q60_endOfShiftNotes) && <TextBlock fieldKey="q60_endOfShiftNotes" label="Notes" value={data.q60_endOfShiftNotes} />}
        </ConditionalSection>

        {/* 23. FOLLOW-UP */}
        <ConditionalSection
          title="Follow-Up"
          keys={['q58_followup', 'q60_nextShiftPlan']}
          data={data}
        >
          {hasValue(data.q58_followup) && <TextBlock fieldKey="q58_followup" label="Care/Referrals" value={data.q58_followup} />}
          {hasValue(data.q60_nextShiftPlan) && <TextBlock fieldKey="q60_nextShiftPlan" label="Next Shift Plan" value={data.q60_nextShiftPlan} />}
        </ConditionalSection>

        {/* 24. CLINICAL SUMMARY */}
        <ConditionalSection
          title="Clinical Summary"
          keys={['q63_clinicalSummary', 'q64_carePlanStatus']}
          data={data}
        >
          {hasValue(data.q63_clinicalSummary) && (
            <>
              <AmendedVersions fieldKey="q63_clinicalSummary" />
              <p style={{ margin: 0, lineHeight: 1.6 }}>{data.q63_clinicalSummary}</p>
            </>
          )}
          {hasValue(data.q64_carePlanStatus) && <TextBlock fieldKey="q64_carePlanStatus" label="Care Plan Status" value={data.q64_carePlanStatus} />}
        </ConditionalSection>

        {/* 25. SIGNATURE */}
        <Section title="Signature">
          <FieldRow>
            <Field fieldKey="q11_nurseName" label="Printed Name" value={data.q11_nurseName} />
            <Field fieldKey="q12_credential" label="Credential" value={isSupervisory && data.sv_credentialsPrinted ? data.sv_credentialsPrinted : data.q12_credential} />
            <Field fieldKey="q62_shiftEndDate" label="Date Signed" value={fmtDate(data.q62_shiftEndDate)} />
          </FieldRow>
          {hasValue(data.q61_signature) && (
            <div style={{ marginTop: '12px' }}>
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#444', textTransform: 'uppercase' as const, marginBottom: '4px' }}>
                SIGNATURE:
              </div>
              <img
                src={data.q61_signature}
                alt="Nurse signature"
                style={{ maxWidth: '300px', height: 'auto', border: '1px solid #ddd', borderRadius: '4px' }}
              />
            </div>
          )}
        </Section>

        {/* 25b. RN CO-SIGNATURE — only for credentials that require one per
            settings (an RN written as "DNP, RN" is still an RN), or when a
            co-signature exists. cosignedAt is a Firestore Timestamp so we read
            it from rawData (Record<string, unknown>) rather than the
            string-cast data view. */}
        {(() => {
          const cosignedAt = rawData.cosignedAt as { toDate(): Date } | null | undefined;
          if (!cosignedAt && !credentialRequiresCosign(data.q12_credential, appSettings.cosign.requiredCredentials)) return null;
          return (
            <Section title="RN Co-Signature">
              {cosignedAt ? (
                <>
                  <FieldRow>
                    <Field label="Printed Name" value={data.cosignedByName || ''} />
                    <Field label="Credential" value={data.cosignedCredential || 'RN'} />
                    <Field label="Date Signed" value={cosignedAt.toDate().toLocaleString('en-US')} />
                  </FieldRow>
                  {hasValue(data.cosignedSignature) && (
                    <div style={{ marginTop: '12px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#444', textTransform: 'uppercase' as const, marginBottom: '4px' }}>
                        SIGNATURE:
                      </div>
                      <img
                        src={data.cosignedSignature}
                        alt="RN co-signature"
                        style={{ maxWidth: '300px', height: 'auto', border: '1px solid #ddd', borderRadius: '4px' }}
                      />
                    </div>
                  )}
                </>
              ) : (
                <p style={{ margin: 0, color: '#7f8c8d', fontStyle: 'italic' }}>
                  Pending RN review.
                </p>
              )}
            </Section>
          );
        })()}

        {/* Footer */}
        <div style={footerStyle}>
          <p style={{ margin: 0 }}>
            Confidential - {appSettings.branding.orgName} | This document contains protected health information (PHI)
          </p>
        </div>

        {/* Critical-vitals escalation — shown when the nurse acknowledged a
            provider-notification-level vital at submit time. */}
        {hasValue(data.q67_criticalFlags) && (
          <div style={{ border: '1px solid #fecaca', background: '#fef2f2', borderRadius: 8, padding: '12px 14px', marginTop: 20 }}>
            <div style={{ fontWeight: 700, color: '#b3261e', fontSize: 14, marginBottom: 6 }}>
              ⚠ Critical Vitals — Escalation Recorded
            </div>
            <div style={{ fontSize: 13, color: '#7a1f17', marginBottom: 4 }}>
              <strong>Threshold(s) crossed:</strong> {data.q67_criticalFlags}
            </div>
            <div style={{ fontSize: 13, color: '#333' }}>
              <strong>
                {data.q67_escalationAck === 'notified'
                  ? 'Escalation made: '
                  : data.q67_escalationAck === 'no_escalation_needed'
                    ? 'No escalation needed — reason: '
                    : 'Note: '}
              </strong>
              {data.q67_escalationNote || '—'}
            </div>
          </div>
        )}

        {/* Flag for clarification — visible to reviewers (to raise/resolve)
            and to the note's author (to respond). When the nurse arrives via the
            blocking queue (?clarify=1) we scroll to + briefly highlight this. */}
        <div
          id="clarification-section"
          style={
            clarifyHighlight
              ? { outline: '3px solid #f59e0b', outlineOffset: 4, borderRadius: 10, transition: 'outline-color 0.6s' }
              : undefined
          }
        >
          <ClarificationPanel
            noteId={id}
            clarification={formData.clarification}
            viewerRole={isViewingAs ? effectiveRole : role}
            viewerCredential={isViewingAs ? undefined : profile?.credential}
            viewerUid={isViewingAs ? (effectiveUid ?? undefined) : user?.uid}
            authorId={formData.nurseId}
            readOnly={isViewingAs}
            onChanged={loadNote}
          />
        </div>

        {/* Revision history — staff (any note) or the nurse author of THIS note
            (her own only). Firestore rules enforce the same scoping. */}
        {(!isNurse || isAuthor) && (editHistory ? (
          <RevisionHistory entries={editHistory} />
        ) : historyFailed ? (
          <p role="status">Amendment history unavailable.</p>
        ) : (
          <PortalLoadingPanel label="Loading amendment history…" compact />
        ))}
      </div>

      {/* Print styles */}
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; }
          .print-section { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      {/* Sticky cosign bar — only when the RN navigated here from the
          Submissions row Co-sign button (?cosign=1) AND the note is actually
          eligible for them to sign. Hidden once they sign (cosignedAt
          becomes non-null after refetch) so the bar disappears in place. */}
      {(() => {
        const noteCredential = data.q12_credential;
        const cosignedAt = rawData.cosignedAt as { toDate(): Date } | null | undefined;
        const noteAuthorUid = (data as Record<string, string>).nurseId || '';
        const cosignable =
          cosignMode &&
          isRn &&
          !cosignedAt &&
          noteCredential !== 'RN' &&
          noteCredential !== '' &&
          noteAuthorUid !== user?.uid;
        if (!cosignable) return null;
        return (
          <div className="no-print" style={stickyCosignBarStyle}>
            <div style={stickyCosignInnerStyle}>
              <div>
                <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 15 }}>
                  Reviewed This Note?
                </div>
                <div style={{ fontSize: 13, color: '#475569' }}>
                  Click below to add your RN co-signature.
                </div>
                {formData?.clarification?.status === 'open' && (
                  <div style={{ fontSize: 12.5, color: '#b45309', marginTop: 4, fontWeight: 600, maxWidth: 460 }}>
                    ⚠ This note has an open clarification flag. You can still co-sign,
                    but you may want it resolved first.
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCosignModalOpen(true)}
                className={btnPrimary}
              >
                <CheckCircle2 size={16} />
                Co-Sign This Note
              </button>
            </div>
          </div>
        );
      })()}

      {/* Toast after a successful single-note cosign on this page. */}
      {cosignToastCount > 0 && (
        <div className="no-print" style={cosignToastStyle} role="status">
          ✓ Co-signed. Your signature is now on this note.
        </div>
      )}

      {/* Single-note co-sign modal. Built from the in-memory note so we can
          show the client/author summary without re-fetching anything. */}
      {cosignModalOpen && (() => {
        const sinceLastShift = readShiftChange(data as Record<string, unknown>);
        const summary: SubmissionSummary = {
          id,
          clientName: data.q3_clientName || '',
          nurseName: data.q11_nurseName || '',
          noteType: data.noteType || '',
          credential: data.q12_credential || '',
          nurseId: (data as Record<string, string>).nurseId || '',
          diagnosis: data.q10_primaryDiagnosis || '',
          dateOfService: fmtDate(data.q6_dateofService) || data.q6_dateofService || '',
          dateISO: data.q6_dateofService || '',
          patientId: (data as Record<string, string>).patientId || '',
          shiftStart: data.q7_shiftStart || '',
          shiftEnd: data.q62_shiftEndTime || '',
          shiftEndDate: data.q62_shiftEndDate || '',
          totalHours: data.q9_totalHours || '',
          submittedAt: null,
          status: 'submitted',
          archivedAt: null,
          hospitalAdmission: sinceLastShift.hospitalAdmission,
          erUrgentCare: sinceLastShift.erUrgentCare,
          medChangeReported: sinceLastShift.medChange,
          nurseArchivedAt: null,
          hasAbnormalVitals: false,
          hasCriticalVitals: false,
          hasIncident: false,
          physicianNotified: false,
          cosignedAt: null,
          cosignedByName: '',
          cosignedCredential: '',
          clarificationStatus: formData?.clarification?.status ?? null,
          clarificationKind: formData?.clarification?.kind ?? null,
          clarificationBlocksNotes: formData?.clarification?.blocksNotes === true,
          clarificationTurn: clarificationTurn(
            formData?.clarification ?? null,
            (data as Record<string, string>).nurseId || undefined,
          ),
        };
        return (
          <CoSignModal
            notes={[summary]}
            onClose={() => setCosignModalOpen(false)}
            onSuccess={async (ids) => {
              setCosignModalOpen(false);
              setCosignToastCount(ids.length);
              await loadNote();
              setTimeout(() => setCosignToastCount(0), 5000);
            }}
          />
        );
      })()}
    </div>
    </AmendmentContext.Provider>
  );
}

// --- Sub-components ---

function GroupHeader({ title }: { title: string }) {
  return (
    <div style={groupHeaderStyle} className="print-group-header">
      <span style={groupHeaderTextStyle}>{title}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={sectionStyle} className="print-section">
      <div style={sectionHeaderStyle}>
        <strong style={sectionTitleStyle}>{title}</strong>
      </div>
      <div style={sectionBodyStyle}>{children}</div>
    </div>
  );
}

/** Section that only renders if at least one of the given keys has data */
function ConditionalSection({
  title,
  keys,
  data,
  children,
}: {
  title: string;
  keys: string[];
  data: Record<string, string>;
  children: React.ReactNode;
}) {
  const show = keys.some((k) => hasValue(data[k]));
  if (!show) return null;
  return <Section title={title}>{children}</Section>;
}

function FieldRow({ children }: { children: React.ReactNode }) {
  return <div style={fieldRowStyle}>{children}</div>;
}

// Renders a field's prior values struck through (tagged with who/when) ABOVE its
// current value — the in-place amendment convention. Returns null when the field
// was never changed, so unchanged fields render exactly as before.
function AmendedVersions({ fieldKey }: { fieldKey?: string }) {
  const amendments = useContext(AmendmentContext);
  const versions = (fieldKey && amendments[fieldKey]) || [];
  if (versions.length === 0) return null;
  return (
    <>
      {versions.map((v, i) => (
        <span key={i} style={struckLineStyle}>
          <span style={struckValStyle}>{displayOld(v.oldValue)}</span>
          <span style={correctedTagStyle}>
            {' '}— corrected {fmtWhen(v.correctedAt)}
            {v.correctedBy ? ` by ${v.correctedBy}` : ''}
          </span>
        </span>
      ))}
    </>
  );
}

/** "Added by amendment <when> by <who>" on a recheck block created while
 *  amending the note (see collapseAddedRechecks). Null otherwise. */
function RecheckAddedLine({ index }: { index: number }) {
  const amendments = useContext(AmendmentContext);
  const v = amendments[recheckAddedKey(index)]?.[0];
  if (!v) return null;
  return (
    <span style={{ ...correctedTagStyle, display: 'block', textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
      Added by amendment {fmtWhen(v.correctedAt)}
      {v.correctedBy ? ` by ${v.correctedBy}` : ''}
    </span>
  );
}

/** Old value for the struck-through line. Never truncated (the record must stay
 *  legible); a blank prior shows as "(blank)" so an added field is clear. */
function displayOld(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(blank)';
  if (typeof v === 'string') return v.startsWith('data:image/') ? '(signature image)' : formatDateUS(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function fmtWhen(d: Date | null): string {
  if (!d) return 'an earlier edit';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const struckLineStyle: React.CSSProperties = { display: 'block', marginBottom: 2 };
const struckValStyle: React.CSSProperties = { textDecoration: 'line-through', color: '#9aa5b1', whiteSpace: 'pre-wrap' };
const correctedTagStyle: React.CSSProperties = { color: '#9aa5b1', fontSize: 12, fontStyle: 'italic' };
const fieldValueWrapStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column' };

function Field({ label, value, fieldKey }: { label: string; value: string; fieldKey?: string }) {
  return (
    <div style={fieldStyle}>
      <span style={fieldLabelStyle}>{label}:</span>
      <span style={fieldValueWrapStyle}>
        <AmendedVersions fieldKey={fieldKey} />
        <span>{value || '--'}</span>
      </span>
    </div>
  );
}

function TextBlock({ label, value, fieldKey }: { label: string; value: string; fieldKey?: string }) {
  return (
    <div style={textBlockStyle}>
      <div style={textBlockLabelStyle}>{label}:</div>
      <AmendedVersions fieldKey={fieldKey} />
      <div>{value || '--'}</div>
    </div>
  );
}

function VitalCard({ label, value, fieldKey, alert }: { label: string; value: string; fieldKey?: string; alert?: boolean }) {
  return (
    <div style={alert ? { ...vitalCardStyle, background: '#fff3f0' } : vitalCardStyle}>
      <div style={vitalLabelStyle}>{label}</div>
      <AmendedVersions fieldKey={fieldKey} />
      <div style={alert ? { ...vitalValueStyle, color: '#c62828' } : vitalValueStyle}>{value || '--'}</div>
    </div>
  );
}

// --- Inline styles ---

const NAVY = '#1a3a5c';
const LIGHT_BLUE = '#e8eef4';

const stickyCosignBarStyle: React.CSSProperties = {
  position: 'sticky',
  bottom: 0,
  background: '#fff7ed',
  borderTop: '1px solid #fdba74',
  boxShadow: '0 -4px 12px rgba(15, 23, 42, 0.06)',
  zIndex: 50,
  padding: '12px 20px',
};

const stickyCosignInnerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  flexWrap: 'wrap',
};

const cosignToastStyle: React.CSSProperties = {
  position: 'fixed',
  bottom: 80,
  left: '50%',
  transform: 'translateX(-50%)',
  background: '#d1fae5',
  border: '1px solid #10b981',
  color: '#065f46',
  borderRadius: 6,
  padding: '12px 18px',
  fontSize: 14,
  fontWeight: 600,
  zIndex: 1100,
  boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
};

const headerStyle: React.CSSProperties = {
  textAlign: 'center',
  borderBottom: `3px solid ${NAVY}`,
  paddingBottom: 12,
  marginBottom: 20,
};

const archivedBadgeStyle: React.CSSProperties = {
  display: 'inline-block',
  marginTop: 8,
  padding: '4px 12px',
  background: '#fff3e0',
  color: '#9a4d00',
  border: '1px solid #ffcc80',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
};

const nurseArchivedNoteStyle: React.CSSProperties = {
  display: 'inline-block',
  marginTop: 6,
  marginLeft: 8,
  padding: '2px 10px',
  background: '#eef1f4',
  color: '#5c6b7a',
  border: '1px solid #dfe5ec',
  borderRadius: 999,
  fontSize: 11,
  fontWeight: 600,
};

const companyNameStyle: React.CSSProperties = {
  fontSize: 22,
  fontWeight: 700,
  color: NAVY,
  marginBottom: 2,
  marginTop: 0,
};

const taglineStyle: React.CSSProperties = {
  fontSize: 12,
  color: '#666',
  margin: '0 0 10px 0',
};

const formTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 700,
  color: NAVY,
  letterSpacing: 1,
  margin: 0,
};

const formDateStyle: React.CSSProperties = {
  fontSize: 12,
  color: '#555',
  marginTop: 4,
  marginBottom: 0,
};

const groupHeaderStyle: React.CSSProperties = {
  borderLeft: '4px solid #1a3a5c',
  background: '#f5f7fa',
  padding: '8px 14px',
  marginTop: 18,
  marginBottom: 10,
  borderRadius: 2,
};

const groupHeaderTextStyle: React.CSSProperties = {
  fontSize: 15,
  fontWeight: 700,
  color: '#1a3a5c',
  letterSpacing: 0.5,
  textTransform: 'uppercase',
};

const sectionStyle: React.CSSProperties = {
  border: '1px solid #ccc',
  borderRadius: 4,
  marginBottom: 16,
  overflow: 'hidden',
};

const sectionHeaderStyle: React.CSSProperties = {
  background: LIGHT_BLUE,
  padding: '6px 12px',
  borderBottom: '1px solid #ccc',
};

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 13,
  color: NAVY,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
};

const sectionBodyStyle: React.CSSProperties = {
  padding: '10px 12px',
};

const fieldRowStyle: React.CSSProperties = {
  display: 'flex',
  gap: 16,
  flexWrap: 'wrap',
};

const fieldStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 180,
  padding: '4px 0',
  borderBottom: '1px dotted #e0e0e0',
  fontSize: 14,
};

const fieldLabelStyle: React.CSSProperties = {
  fontWeight: 700,
  fontSize: 11,
  color: '#444',
  textTransform: 'uppercase',
  marginRight: 6,
};

const textBlockStyle: React.CSSProperties = {
  padding: '6px 0',
  borderBottom: '1px dotted #e0e0e0',
  fontSize: 14,
  lineHeight: 1.5,
};

const textBlockLabelStyle: React.CSSProperties = {
  fontWeight: 700,
  fontSize: 11,
  color: '#444',
  textTransform: 'uppercase',
  marginBottom: 2,
};

const vitalsGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: 0,
};

const vitalCardStyle: React.CSSProperties = {
  padding: '8px 12px',
  borderRight: '1px solid #eee',
  borderBottom: '1px solid #eee',
};

const vitalLabelStyle: React.CSSProperties = {
  fontWeight: 700,
  fontSize: 10,
  color: '#666',
  textTransform: 'uppercase',
};

const vitalValueStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 700,
  color: '#1a1a1a',
  marginTop: 2,
};

const recheckHeaderStyle: React.CSSProperties = {
  padding: '5px 12px',
  background: '#f4f6f9',
  fontSize: 11,
  fontWeight: 700,
  color: NAVY,
  textTransform: 'uppercase',
  letterSpacing: 0.3,
};

const systemSubsectionStyle: React.CSSProperties = {
  borderBottom: '1px dotted #e0e0e0',
  paddingBottom: 4,
  marginBottom: 4,
};

const systemSubsectionHeaderStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  padding: '6px 0',
};

const footerStyle: React.CSSProperties = {
  textAlign: 'center',
  fontSize: 11,
  color: '#999',
  borderTop: '1px solid #ddd',
  paddingTop: 10,
  marginTop: 20,
};
