/**
 * What is still missing from the medication dose marks on a shift note.
 *
 * One set of rules for two readers: the nurse's submit gate (page.tsx) and the
 * admin In-Progress inspector, which judges a saved draft. Both must give the
 * same answer, or the office sees "Ready" on a note the nurse cannot submit.
 * Everything here is judged from the mark alone (never the DOM or the live
 * order), because a dose card can be collapsed or never mounted, and a draft
 * has no DOM at all.
 */

import { classifyDoseAgainstShift, parametersNotCheckedByOther } from './marShared';
import { scaleMarkProblems } from './slidingScale';

/** The slice of a dose mark these rules read. A draft stores marks as loose
 *  records, so every field is optional. */
export interface DoseMarkFields {
  key?: string;
  patientId?: string;
  sessionId?: string;
  medName?: string;
  status?: string;
  scheduledTime?: string;
  isPRN?: boolean;
  reason?: string;
  outcome?: string;
  actualTime?: string;
  administeredByType?: string;
  administratorName?: string;
  parameters?: string;
  parametersChecked?: boolean;
  parametersNotChecked?: boolean;
  parametersReading?: string;
  hasSlidingScale?: boolean;
  glucoseReading?: string;
  scaleDose?: string;
  scaleRange?: string;
  scaleCustomDose?: boolean;
  scaleUnitsGiven?: string;
  scaleDeviationReason?: string;
}

/**
 * The marks that belong to THIS note: the current client, a status chosen,
 * and either no session stamp (legacy drafts) or this note's session id. The
 * session check is the guard against a mark left resident from another note.
 */
export function selectNoteMarks<T extends DoseMarkFields>(
  records: T[],
  opts: { patientId: string; sessionId: string },
): T[] {
  return records.filter(
    (r) =>
      r.patientId === opts.patientId &&
      !!r.status &&
      (!r.sessionId || r.sessionId === opts.sessionId),
  );
}

/** Missing documentation on one dose mark, as "Med: what is missing" lines. */
export function doseMarkGaps(m: DoseMarkFields): string[] {
  const out: string[] = [];
  const med = m.medName || 'a medication';
  const isPrnMark = !!m.isPRN || m.scheduledTime === 'PRN';
  const hasParameters = !!(m.parameters || '').trim();

  if ((m.status === 'held' || m.status === 'refused') && !(m.reason || '').trim()) {
    out.push(`${med}: reason it was ${m.status}`);
  } else if (m.status === 'given' && isPrnMark) {
    if (!(m.reason || '').trim()) out.push(`${med}: reason the PRN dose was given`);
    if (!(m.outcome || '').trim()) out.push(`${med}: outcome / result of the PRN dose`);
  }
  // A given PRN / one-off mark has no scheduled slot to fall back on, so a
  // blank "Time given" would make the dose untimed on the legal record AND
  // slip past the shift-window gate ('' classifies as 'unknown'). Scheduled
  // marks fall back to the slot, so only the slotless kinds are required.
  if (
    m.status === 'given' &&
    (isPrnMark || m.scheduledTime === 'unscheduled') &&
    !(m.actualTime || '').trim()
  ) {
    out.push(`${med}: time the dose was given`);
  }
  // An order with hold / check-before-giving parameters. A dose the nurse
  // gave must carry her acknowledgment that she checked them. A dose someone
  // else gave (family, proxy, the client) must say whether they were checked:
  // "not checked" is a legal answer there, because the nurse cannot attest to
  // a check she did not see and the dose was still given.
  const notCheckedByOther = parametersNotCheckedByOther(m);
  if (m.status === 'given' && hasParameters && m.parametersChecked !== true && !notCheckedByOther) {
    out.push(
      m.administeredByType && m.administeredByType !== 'nurse'
        ? `${med}: whether the parameters were checked before the dose was given`
        : `${med}: confirm the parameters were checked before the dose was given`,
    );
  }
  // ...and the reading the decision was based on (given OR held): a "hold if
  // BP above 120/80" order is only defensible with the BP. No reading exists
  // when someone else gave the dose without checking.
  if (
    (m.status === 'given' || m.status === 'held') &&
    hasParameters &&
    !notCheckedByOther &&
    !(m.parametersReading || '').trim()
  ) {
    out.push(`${med}: the reading you checked against the parameters (e.g., BP)`);
  }
  // Sliding-scale dose: the reading the dose was looked up from, and (when the
  // amount given differs from the scale) the amount and why.
  if (m.hasSlidingScale) {
    for (const problem of scaleMarkProblems(m)) out.push(`${med}: ${problem}`);
  }
  // A family/proxy dose is legal (starred on the MAR) but must say WHO gave
  // it. An anonymous escape hatch would defeat the attestation.
  if (
    m.status === 'given' &&
    m.administeredByType &&
    m.administeredByType !== 'nurse' &&
    m.administeredByType !== 'self' &&
    !(m.administratorName || '').trim()
  ) {
    out.push(`${med}: name of the person who administered it`);
  }
  return out;
}

export interface ShiftWindow {
  shiftStart: string;
  shiftEnd: string;
  shiftEndsNextDay: boolean;
}

/**
 * "Med at HH:MM" when a dose is marked given BY THE NURSE at a time outside
 * her shift window, else null. Doses someone else gave are never judged here.
 */
export function doseOutsideShift(m: DoseMarkFields, w: ShiftWindow): string | null {
  if (m.status !== 'given') return null;
  if (m.administeredByType && m.administeredByType !== 'nurse') return null;
  const doseTime =
    (m.actualTime || '').trim() ||
    (m.scheduledTime && m.scheduledTime !== 'PRN' && m.scheduledTime !== 'unscheduled'
      ? m.scheduledTime
      : '');
  const verdict = classifyDoseAgainstShift({ doseTime, ...w });
  return verdict === 'outside' ? `${m.medName || 'a medication'} at ${doseTime}` : null;
}

/** The slice of a saved draft the dose checks read. */
export interface DoseDraft {
  submissionId?: string;
  formValues?: Record<string, unknown>;
  marAdminState?: Array<Record<string, unknown>>;
}

/**
 * Every dose problem on a saved draft that would stop the nurse's submit:
 * missing documentation on a marked dose, and doses she marked as given by
 * herself outside her shift. Does NOT cover scheduled doses she has not marked
 * at all (that check needs the client's orders, not just the draft).
 */
export function draftDoseGaps(draft: DoseDraft): string[] {
  const fv = draft.formValues || {};
  const patientId = String(fv.patientId || '').trim();
  if (!patientId) return [];
  const marks = selectNoteMarks((draft.marAdminState || []) as DoseMarkFields[], {
    patientId,
    sessionId: draft.submissionId || '',
  });
  const out: string[] = [];
  for (const m of marks) out.push(...doseMarkGaps(m));

  const serviceDate = String(fv.q6_dateofService || '');
  const endDate = String(fv.q62_shiftEndDate || '');
  const window: ShiftWindow = {
    shiftStart: String(fv.q7_shiftStart || ''),
    shiftEnd: String(fv.q62_shiftEndTime || ''),
    shiftEndsNextDay: !!endDate && !!serviceDate && endDate > serviceDate,
  };
  for (const m of marks) {
    const outside = doseOutsideShift(m, window);
    if (outside) out.push(`${outside}: marked as given by the nurse, outside the shift times on the note`);
  }
  return out;
}
