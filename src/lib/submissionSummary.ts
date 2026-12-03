import type { Timestamp } from 'firebase/firestore';
import type { SubmissionSummary, NoteClarification, ClarificationKind } from './submissions';
import { clarificationBlocksNotes, clarificationTurn } from './clarificationShared';
import { VITAL_KEYS, baselineNoteKey, hasAnyAbnormalVital, type VitalRangesOverride } from './vitalRanges';
import { MAX_VITALS_RECHECKS, VITALS_RECHECK_COUNT_KEY, vitalsRecheckFieldKey } from './vitalsRecheck';
import { hasCriticalVital } from './criticalVitals';
import { normalizeDateISO } from './clientDashboardShared';
import { formatDateUS } from './dateFormat';
import { readShiftChange, SHIFT_CHANGE_YES_NO_KEYS } from './shiftChange';
import { SUPERVISORY_NOTE_TYPE } from './supervisoryVisit';

const NO_INCIDENT_VALUES = new Set([
  '',
  'none',
  'no',
  'no incidents',
  'no incident',
  'n/a',
  'na',
]);

/**
 * The documented clock window of a note, whichever type it is. Shift notes
 * carry q7/q62 start + end (end date included); RN oversight visit notes
 * carry ov_timeIn / ov_timeOut on the visit date. Returning both in one
 * shape lets shiftHours.ts split and total either kind with the same code,
 * while noteType keeps them in separate buckets everywhere they are shown.
 */
export function readShiftWindow(data: Record<string, unknown>): {
  shiftStart: string;
  shiftEnd: string;
  shiftEndDate: string;
  totalHours: string;
} {
  // A home supervisory visit is not a billed service: no window, so it never
  // counts toward shift or oversight hours anywhere.
  if ((data.noteType as string) === SUPERVISORY_NOTE_TYPE) {
    return { shiftStart: '', shiftEnd: '', shiftEndDate: '', totalHours: '' };
  }
  if ((data.noteType as string) === 'rn-oversight-visit') {
    return {
      shiftStart: (data.ov_timeIn as string) || '',
      shiftEnd: (data.ov_timeOut as string) || '',
      shiftEndDate: normalizeDateISO((data.q6_dateofService as string) || ''),
      totalHours: '',
    };
  }
  return {
    shiftStart: (data.q7_shiftStart as string) || '',
    shiftEnd: (data.q62_shiftEndTime as string) || '',
    shiftEndDate: (data.q62_shiftEndDate as string) || '',
    totalHours: (data.q9_totalHours as string) || '',
  };
}

// The first pass reads fields needed for ordering, scope counts, dropdowns and billing.
export const listIndexFields = [
  'submittedAt', 'archivedAt', 'nurseArchivedAt', 'patientId', 'nurseId', 'q3_clientName',
  'q11_nurseName', 'q12_credential', 'noteType', 'q6_dateofService', 'q7_shiftStart',
  'q62_shiftEndTime', 'q62_shiftEndDate', 'q9_totalHours', 'ov_timeIn', 'ov_timeOut',
];

export const listVitalFields = [
  'q5_ageYears', 'q4_dateofBirth', 'q16_temperature', 'q17_bloodPressure', 'q17_systolic', 'q18_pulse',
  'q19_respiration', 'q20_oxygenSaturation', VITALS_RECHECK_COUNT_KEY,
  ...VITAL_KEYS.flatMap((key) => [baselineNoteKey(key, 'low'), baselineNoteKey(key, 'high')]),
  ...Array.from({ length: MAX_VITALS_RECHECKS }, (_, i) => VITAL_KEYS.map((key) => vitalsRecheckFieldKey(i + 1, key))).flat(),
];
export const listPageFields = [...listIndexFields, ...listVitalFields, ...SHIFT_CHANGE_YES_NO_KEYS,
  'q10_primaryDiagnosis', 'status', 'cosignedAt', 'cosignedByName', 'cosignedCredential',
  'ov_nonBillable', 'q56_incidents', 'q57_incidentDetails', 'q52_physicianNotify', 'clarification',
];

export function submissionSummary(d: { id: string; data(): Record<string, unknown> }, ranges: VitalRangesOverride, checkVitals = true): SubmissionSummary {
  const data = d.data();
  const submittedAt = data.submittedAt as Timestamp | null;
  const archivedAt = data.archivedAt as Timestamp | null | undefined;
  const nurseArchivedAt = data.nurseArchivedAt as Timestamp | null | undefined;
  const incidentType = String(data.q56_incidents || '').trim();
  const incidentDetails = String(data.q57_incidentDetails || '').trim();
  const hasIncident = Boolean(
    incidentDetails || !NO_INCIDENT_VALUES.has(incidentType.toLowerCase())
  );
  const cosignedAt = data.cosignedAt as Timestamp | null | undefined;
  const shiftChange = readShiftChange(data);
  return {
    id: d.id,
    clientName: (data.q3_clientName as string) || '',
    nurseName: (data.q11_nurseName as string) || '',
    noteType: (data.noteType as string) || '',
    nonBillable: data.ov_nonBillable === 'Yes',
    credential: (data.q12_credential as string) || '',
    nurseId: (data.nurseId as string) || '',
    diagnosis: (data.q10_primaryDiagnosis as string) || '',
    dateOfService: formatDateUS((data.q6_dateofService as string) || ''),
    dateISO: normalizeDateISO((data.q6_dateofService as string) || ''),
    patientId: (data.patientId as string) || '',
    ...readShiftWindow(data),
    submittedAt: submittedAt ? submittedAt.toDate() : null,
    status: (data.status as string) || 'submitted',
    archivedAt: archivedAt ? archivedAt.toDate() : null,
    nurseArchivedAt: nurseArchivedAt ? nurseArchivedAt.toDate() : null,
    hasAbnormalVitals: checkVitals && hasAnyAbnormalVital(data, ranges),
    hasCriticalVitals: checkVitals && hasCriticalVital(data),
    hasIncident,
    physicianNotified: String(data.q52_physicianNotify || '').toLowerCase() === 'yes',
    hospitalAdmission: shiftChange.hospitalAdmission,
    erUrgentCare: shiftChange.erUrgentCare,
    medChangeReported: shiftChange.medChange,
    cosignedAt: cosignedAt ? cosignedAt.toDate() : null,
    cosignedByName: (data.cosignedByName as string) || '',
    cosignedCredential: (data.cosignedCredential as string) || '',
    clarificationStatus:
      ((data.clarification as { status?: string } | undefined)?.status as
        | 'open'
        | 'resolved'
        | undefined) ?? null,
    clarificationKind:
      ((data.clarification as { kind?: string } | undefined)?.kind as ClarificationKind | undefined) ?? null,
    clarificationBlocksNotes: clarificationBlocksNotes(
      (data.clarification as NoteClarification | undefined) ?? null,
    ),
    clarificationTurn: clarificationTurn(
      (data.clarification as NoteClarification | undefined) ?? null,
      (data.nurseId as string) || undefined,
    ),
  };
}
