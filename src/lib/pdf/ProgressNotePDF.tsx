import React from 'react';
import {
  Document,
  Page,
  View,
  Text,
  Image,
  StyleSheet,
} from '@react-pdf/renderer';
import { getVitalRanges, getAgeGroupLabel, noteVitalRanges, readNoteBaselines, type VitalRangesOverride } from '@/lib/vitalRanges';
import { describeBaselines } from '@/lib/vitalsBaselines';
import { readVitalsRechecks, recheckAbnormalVitals, recheckBloodPressure, recheckWhen, vitalsRecheckAllKeys, MAX_VITALS_RECHECKS, recheckAddedKey, type VitalsRecheck } from '@/lib/vitalsRecheck';
import { formatDuration, readSeizureEntries, seizureDurationSeconds, sortSeizuresByStart } from '../seizureShared';
import { parseCareTaskCharting } from '@/lib/careTaskCharting';
import { hcpReviewLines } from '@/lib/healthcarePlanReview';
import { spReviewLine } from '@/lib/servicePlanStaffReview';
import { SUPERVISORY_NOTE_TYPE } from '@/lib/supervisoryVisit';
import { servicePlanStatusLabel } from '@/lib/servicePlanShared';
import { followUpSummary, FOLLOW_UP_ACTION_KEY } from '@/lib/vitalsFollowUp';
import { credentialRequiresCosign } from '@/lib/cosignClient';

/**
 * Raw form data stored on a progress-note document. Every field is a string
 * because that's how react-hook-form + Firestore stored them. Unknown / future
 * fields are tolerated — `hasValue` skips empty ones and sections only render
 * when at least one of their keys has real content.
 */
export type ProgressNoteFormData = Record<string, string | undefined>;

export interface ProgressNotePDFProps {
  data: ProgressNoteFormData;
  /**
   * Optional per-leaf overrides to the hard-coded age-aware vital
   * ranges. Comes from /admin/settings via the PDF route. When
   * omitted, the PDF falls back to defaults (existing behavior).
   */
  vitalsOverride?: VitalRangesOverride;
  /**
   * Optional org-identity strings. Comes from /admin/settings via
   * the PDF route. When omitted, falls back to the hardcoded
   * "Heart and Soul Healthcare" values — preserves behavior for any
   * call site that hasn't been threaded through settings yet.
   */
  branding?: {
    orgName?: string;
    tagline?: string;
  };
  /**
   * Credentials whose notes need an RN co-signature (from /admin/settings
   * via the PDF route). Falls back to the built-in default list.
   */
  cosignRequiredCredentials?: readonly string[];
  /**
   * Post-submission edit history (the audit trail / amendments), already
   * formatted for display by the PDF route. When present and non-empty, an
   * "Amendments & Audit Trail" section is appended so corrections made after
   * the original submission travel with the exported record. Omitted for
   * unsaved previews, which have no history.
   */
  editHistory?: PdfAuditEntry[];
  /**
   * Per-field prior values (keyed by qXX field key) for the in-place
   * "struck old value, corrected value" rendering in the note body. Built by the
   * PDF route from the same edit history. Omitted for unsaved previews.
   */
  fieldAmendments?: Record<string, PdfFieldVersion[]>;
}

export interface PdfAuditEntry {
  editedByName: string;
  editedByRole: string;
  editedAt: string; // pre-formatted timestamp
  reason?: string;
  correctionNote?: string;
  action?: string; // e.g. 'staff:archive'
}

/**
 * One superseded value of a field, pre-formatted by the PDF route for the
 * in-place amendment rendering: the struck-through prior value with when/who
 * corrected it. Oldest-first. Mirrors the on-screen inline convention.
 */
export interface PdfFieldVersion {
  oldValue: string; // display string ('(blank)' for empty); never truncated
  correctedAt: string; // pre-formatted timestamp
  correctedBy: string;
}

// Legacy export kept so any lingering imports don't break.
export type ProgressNoteData = ProgressNotePDFProps;

const NAVY = '#1a3a5c';
const LIGHT_BLUE = '#e8eef4';
const GREEN = '#2e7d32';
const RED = '#c62828';
const GRAY_TEXT = '#444';
const LIGHT_GRAY = '#e0e0e0';

const s = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: '#1a1a1a',
    padding: 36,
    backgroundColor: '#ffffff',
  },
  header: {
    textAlign: 'center',
    borderBottomWidth: 3,
    borderBottomColor: NAVY,
    borderBottomStyle: 'solid',
    paddingBottom: 10,
    marginBottom: 14,
  },
  companyName: {
    fontSize: 18,
    fontFamily: 'Helvetica-Bold',
    color: NAVY,
    letterSpacing: 0.5,
  },
  companyTagline: {
    fontSize: 9,
    color: '#666',
    marginBottom: 6,
  },
  formTitle: {
    fontSize: 13,
    fontFamily: 'Helvetica-Bold',
    color: NAVY,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  formDate: {
    fontSize: 9,
    color: '#555',
    marginTop: 3,
  },
  alertBanner: {
    backgroundColor: '#fff3f0',
    borderWidth: 1,
    borderColor: '#ef9a9a',
    borderLeftWidth: 3,
    borderLeftColor: RED,
    borderRadius: 2,
    padding: 6,
    marginBottom: 10,
  },
  alertBannerTitle: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: '#b71c1c',
    marginBottom: 3,
  },
  alertBannerSub: {
    fontSize: 8,
    color: '#777',
    fontStyle: 'italic',
    marginBottom: 2,
  },
  alertBannerItem: {
    fontSize: 9,
    color: RED,
  },
  groupHeader: {
    borderLeftWidth: 3,
    borderLeftColor: NAVY,
    borderLeftStyle: 'solid',
    backgroundColor: '#f5f7fa',
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginTop: 8,
    marginBottom: 6,
  },
  groupHeaderText: {
    fontSize: 11,
    fontFamily: 'Helvetica-Bold',
    color: NAVY,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  section: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 2,
    marginBottom: 10,
  },
  sectionHeader: {
    backgroundColor: LIGHT_BLUE,
    padding: 4,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#ccc',
  },
  sectionHeaderText: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: NAVY,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  sectionBody: {
    padding: 6,
    paddingHorizontal: 8,
  },
  fieldRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_GRAY,
    borderBottomStyle: 'dotted',
  },
  fieldLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    color: GRAY_TEXT,
    textTransform: 'uppercase',
    width: 110,
    marginRight: 4,
  },
  fieldValue: {
    fontSize: 10,
    color: '#1a1a1a',
  },
  fieldValueWrap: {
    flex: 1,
    flexDirection: 'column',
  },
  amendPrior: {
    marginBottom: 1,
  },
  amendStrike: {
    fontSize: 9,
    color: '#9aa5b1',
    textDecoration: 'line-through',
  },
  amendTag: {
    fontSize: 8,
    color: '#9aa5b1',
  },
  textBlock: {
    paddingVertical: 3,
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_GRAY,
    borderBottomStyle: 'dotted',
  },
  textBlockLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    color: GRAY_TEXT,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  textBlockValue: {
    fontSize: 10,
    color: '#1a1a1a',
    lineHeight: 1.4,
  },
  fieldGrid: {
    flexDirection: 'row',
  },
  fieldGridItem: {
    flex: 1,
  },
  vitalsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  vitalCell: {
    width: '33.33%',
    padding: 5,
    paddingHorizontal: 8,
    borderRightWidth: 1,
    borderRightColor: '#eee',
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  vitalCellAlert: {
    width: '33.33%',
    padding: 5,
    paddingHorizontal: 8,
    borderRightWidth: 1,
    borderRightColor: '#eee',
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
    backgroundColor: '#fff3f0',
  },
  vitalLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    color: '#666',
    textTransform: 'uppercase',
  },
  vitalValue: {
    fontSize: 12,
    fontFamily: 'Helvetica-Bold',
    color: '#1a1a1a',
    marginTop: 1,
  },
  vitalValueAlert: {
    fontSize: 12,
    fontFamily: 'Helvetica-Bold',
    color: RED,
    marginTop: 1,
  },
  recheckHeader: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: '#f4f6f9',
    borderTopWidth: 1,
    borderTopColor: '#ddd',
  },
  recheckHeaderText: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8.5,
    color: '#1a3a5c',
    textTransform: 'uppercase',
  },
  systemSubsection: {
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_GRAY,
    borderBottomStyle: 'dotted',
    paddingBottom: 3,
    marginBottom: 3,
  },
  systemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3,
  },
  systemLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 9,
    color: GRAY_TEXT,
    textTransform: 'uppercase',
  },
  statusWNL: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: GREEN,
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 2,
    marginLeft: 10,
  },
  statusAbnormal: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: RED,
    backgroundColor: '#ffebee',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 2,
    marginLeft: 10,
  },
  systemFieldRow: {
    flexDirection: 'row',
    paddingVertical: 1,
    paddingLeft: 12,
  },
  systemFieldLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    color: GRAY_TEXT,
    textTransform: 'uppercase',
    width: 120,
    marginRight: 4,
  },
  systemFieldValue: {
    fontSize: 9,
    color: '#1a1a1a',
    flex: 1,
  },
  subBlockLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    color: GRAY_TEXT,
    textTransform: 'uppercase',
    marginTop: 4,
    marginBottom: 2,
  },
  signatureGrid: {
    flexDirection: 'row',
    gap: 20,
    marginTop: 6,
  },
  signatureLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    color: GRAY_TEXT,
    textTransform: 'uppercase',
    marginTop: 4,
    marginBottom: 2,
  },
  footer: {
    textAlign: 'center',
    fontSize: 8,
    color: '#999',
    borderTopWidth: 1,
    borderTopColor: '#ddd',
    paddingTop: 6,
    marginTop: 14,
  },
  pageNumber: {
    position: 'absolute',
    bottom: 20,
    right: 36,
    fontSize: 8,
    color: '#999',
  },
  auditIntro: {
    fontSize: 8,
    color: '#555',
    fontStyle: 'italic',
    marginBottom: 6,
  },
  auditEntry: {
    borderWidth: 1,
    borderColor: '#e0e0e0',
    borderRadius: 2,
    backgroundColor: '#fafbfc',
    padding: 6,
    marginBottom: 6,
  },
  auditHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  auditWho: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: '#1a1a1a',
  },
  auditWhen: {
    fontSize: 8,
    color: '#777',
  },
  auditMeta: {
    fontSize: 8.5,
    color: '#334155',
    marginTop: 2,
    lineHeight: 1.4,
  },
  auditMetaLabel: {
    fontFamily: 'Helvetica-Bold',
    color: GRAY_TEXT,
  },
  auditTable: {
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
  },
  auditRowHead: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
  },
  auditRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#eef1f4',
  },
  auditColField: {
    width: '24%',
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: '#2c3e50',
    padding: 3,
  },
  auditColVal: {
    width: '38%',
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: GRAY_TEXT,
    textTransform: 'uppercase',
    padding: 3,
  },
  auditColFrom: {
    width: '38%',
    fontSize: 8,
    color: '#a33',
    backgroundColor: '#fdecea',
    padding: 3,
  },
  auditColTo: {
    width: '38%',
    fontSize: 8,
    color: '#2a7a2a',
    backgroundColor: '#e8f4e8',
    padding: 3,
  },
});

// --- Helpers ---

function hasValue(v: string | undefined): boolean {
  if (!v) return false;
  const t = v.trim();
  return t !== '' && t !== '--' && t !== '-';
}

function fmtDate(v: string | undefined): string {
  if (!v) return '';
  const parts = v.split('-');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}/${parts[0]}`;
  return v;
}

function anyHasValue(data: ProgressNoteFormData, keys: string[]): boolean {
  return keys.some((k) => hasValue(data[k]));
}

function parseNumeric(val: string | undefined): number {
  if (!val) return NaN;
  return parseFloat(val.replace(/[^0-9.]/g, ''));
}

// `cosignedAt` reaches the PDF renderer in three different shapes depending
// on the call path:
//   1. Firestore `Timestamp` (rare — only when the caller hands the renderer
//      a live snapshot without round-tripping through JSON).
//   2. Plain `{ seconds, nanoseconds }` POJO — the common case. The PDF
//      route receives form data via JSON body, and `JSON.stringify` strips
//      `Timestamp.toDate`, leaving only the seconds/nanos fields behind.
//   3. ISO date string — defensive fallback if anyone pre-serializes.
// Falling back through these shapes keeps both the bulk export and the
// single-note Download PDF working for co-signed notes.
function readCosignedDate(v: unknown): Date | null {
  if (!v) return null;
  if (typeof v === 'string') {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    if (typeof (obj as { toDate?: unknown }).toDate === 'function') {
      try {
        return (obj as { toDate: () => Date }).toDate();
      } catch {
        return null;
      }
    }
    if (typeof obj.seconds === 'number') return new Date(obj.seconds * 1000);
    if (typeof obj._seconds === 'number') return new Date((obj._seconds as number) * 1000);
  }
  return null;
}

// Age-appropriate vital-sign ranges are pulled from the shared
// `vitalRanges.ts` helper so the PDF stays in lockstep with the dashboard
// pill, the detail view banner, and the in-form real-time alerts. The
// extra `unit` / `label` fields on the shared shape are ignored here — we
// only use the numeric bounds.
function checkVitals(data: ProgressNoteFormData, overrides?: VitalRangesOverride) {
  const ageStr = data.q5_ageYears || '';
  const dob = data.q4_dateofBirth || '';
  // Age range (admin overrides) plus the client-baseline snapshot on the note.
  const ranges = noteVitalRanges(data as unknown as Record<string, unknown>, overrides);
  const baselineText = describeBaselines(readNoteBaselines(data as unknown as Record<string, unknown>));
  const ageGroupLabel = getAgeGroupLabel(ageStr, dob) + (baselineText ? `; client baselines: ${baselineText}` : '');
  const alerts: string[] = [];
  const temp = parseNumeric(data.q16_temperature);
  const tempAbnormal = !isNaN(temp) && (temp < ranges.temperature.low || temp > ranges.temperature.high);
  if (tempAbnormal) alerts.push(`Temperature: ${data.q16_temperature}\u00b0F (${temp < ranges.temperature.low ? 'LOW' : 'HIGH'})`);

  const bpParts = (data.q17_bloodPressure || '').split('/');
  const sys = bpParts.length === 2 ? parseFloat(bpParts[0]) : NaN;
  const dia = bpParts.length === 2 ? parseFloat(bpParts[1]) : NaN;
  const bpAbnormal = (!isNaN(sys) && (sys < ranges.systolic.low || sys > ranges.systolic.high))
    || (!isNaN(dia) && (dia < ranges.diastolic.low || dia > ranges.diastolic.high));
  if (bpAbnormal) alerts.push(`Blood Pressure: ${data.q17_bloodPressure} mmHg`);

  const pulse = parseNumeric(data.q18_pulse);
  const pulseAbnormal = !isNaN(pulse) && (pulse < ranges.pulse.low || pulse > ranges.pulse.high);
  if (pulseAbnormal) alerts.push(`Pulse: ${data.q18_pulse} bpm (${pulse < ranges.pulse.low ? 'LOW' : 'HIGH'})`);

  const resp = parseNumeric(data.q19_respiration);
  const respAbnormal = !isNaN(resp) && (resp < ranges.respiration.low || resp > ranges.respiration.high);
  if (respAbnormal) alerts.push(`Respirations: ${data.q19_respiration}/min (${resp < ranges.respiration.low ? 'LOW' : 'HIGH'})`);

  const spo2 = parseNumeric(data.q20_oxygenSaturation);
  const spo2Abnormal = !isNaN(spo2) && (spo2 < ranges.oxygenSaturation.low || spo2 > ranges.oxygenSaturation.high);
  if (spo2Abnormal) alerts.push(`SpO2: ${data.q20_oxygenSaturation}% (LOW)`);

  // How each reading was taken, appended in parentheses (e.g. "98.6 (Temporal)").
  const bpMethodSite = [data.q17_bpMethod, data.q17_bpSite].filter(Boolean).join(', ');

  // Later readings in the same shift: each abnormal value gets its own alert
  // line naming the reading and time, so a recheck that was still high is as
  // visible in the banner as the first set. (Printed deliverable: no dashes.)
  const rechecks = readVitalsRechecks(data as unknown as Record<string, unknown>);
  for (const r of rechecks) {
    const ab = recheckAbnormalVitals(r, ranges);
    const tag = `Recheck ${r.index}${recheckWhen(r) ? ` ${recheckWhen(r)}` : ''}`;
    if (ab.temperature) alerts.push(`${tag}: Temperature ${r.temperature}\u00b0F (${ab.temperature.toUpperCase()})`);
    if (ab.systolic || ab.diastolic) alerts.push(`${tag}: Blood Pressure ${recheckBloodPressure(r) || `${r.systolic}/${r.diastolic}`} mmHg`);
    if (ab.pulse) alerts.push(`${tag}: Pulse ${r.pulse} bpm (${ab.pulse.toUpperCase()})`);
    if (ab.respiration) alerts.push(`${tag}: Respirations ${r.respiration}/min (${ab.respiration.toUpperCase()})`);
    if (ab.oxygenSaturation) alerts.push(`${tag}: SpO2 ${r.oxygenSaturation}% (LOW)`);
  }

  return {
    alerts,
    ageGroupLabel,
    rechecks,
    ranges,
    cells: [
      {
        label: 'Temperature',
        fieldKey: 'q16_temperature',
        value: data.q16_temperature
          ? `${data.q16_temperature}${data.q16_temperatureRoute ? ` (${data.q16_temperatureRoute})` : ''}`
          : '--',
        abnormal: tempAbnormal,
      },
      {
        label: 'Blood Pressure',
        fieldKey: 'q17_bloodPressure',
        value:
          (data.q17_bloodPressure
            ? `${data.q17_bloodPressure}${bpMethodSite ? ` (${bpMethodSite})` : ''}`
            : '') ||
          // (Printed deliverable: colon, not an em dash.)
          (data.q17_bpNotObtainedReason
            ? `Not obtained: ${data.q17_bpNotObtainedReason}${
                data.q17_bpNotObtainedNote ? ` (${data.q17_bpNotObtainedNote})` : ''
              }`
            : '--'),
        abnormal: bpAbnormal,
      },
      {
        label: 'Pulse',
        fieldKey: 'q18_pulse',
        value: data.q18_pulse
          ? `${data.q18_pulse}${data.q18_pulseSite ? ` (${data.q18_pulseSite})` : ''}`
          : '--',
        abnormal: pulseAbnormal,
      },
      { label: 'Respirations', fieldKey: 'q19_respiration', value: data.q19_respiration || '--', abnormal: respAbnormal },
      { label: 'SpO2', fieldKey: 'q20_oxygenSaturation', value: data.q20_oxygenSaturation || '--', abnormal: spo2Abnormal },
    ],
  };
}

// --- Reusable components ---

function GroupHeader({ title }: { title: string }) {
  return (
    <View style={s.groupHeader} wrap={false}>
      <Text style={s.groupHeaderText}>{title}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.section} wrap={false}>
      <View style={s.sectionHeader}>
        <Text style={s.sectionHeaderText}>{title}</Text>
      </View>
      <View style={s.sectionBody}>{children}</View>
    </View>
  );
}

function SectionBreakable({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <View style={s.sectionHeader}>
        <Text style={s.sectionHeaderText}>{title}</Text>
      </View>
      <View style={s.sectionBody}>{children}</View>
    </View>
  );
}

// Per-field amendment history for the in-place "struck old -> corrected" render,
// mirroring the on-screen note. Set once at the top of ProgressNotePDF's render
// (see below) and read by AmendedVersions. A render-scoped MODULE variable, not
// React Context, because this component is rendered server-side (imported by the
// PDF API route) where createContext is disallowed. Safe: react-pdf renders each
// document synchronously within one renderToBuffer call, so one request's render
// completes before another's begins (Node is single-threaded) and each rendered
// tree captures its own values before any await.
let currentFieldAmendments: Record<string, PdfFieldVersion[]> = {};

/**
 * Renders a field's superseded values struck through, each tagged with when and
 * by whom it was corrected, ABOVE the current value. Returns null when the field
 * was never amended, so unchanged fields render exactly as before. Uses
 * "(corrected ...)" rather than an em dash, per printed-document style.
 */
function AmendedVersions({ fieldKey }: { fieldKey?: string }) {
  const versions = (fieldKey && currentFieldAmendments[fieldKey]) || [];
  if (versions.length === 0) return null;
  return (
    <>
      {versions.map((v, i) => (
        <Text key={i} style={s.amendPrior}>
          <Text style={s.amendStrike}>{v.oldValue}</Text>
          <Text style={s.amendTag}>
            {`  (corrected ${v.correctedAt}${v.correctedBy ? ` by ${v.correctedBy}` : ''})`}
          </Text>
        </Text>
      ))}
    </>
  );
}

/**
 * Multi-paragraph text, one <Text> per line. react-pdf under-measures blank
 * lines inside a single <Text> (each one leaves the box about a line short),
 * so a long answer with paragraph breaks spilled its last paragraph over the
 * next field (a client's 10/08/2026 oversight note: six blank lines in
 * Actions, the last line printed on top of Communication). Each blank line
 * becomes a fixed-height spacer instead.
 */
function Paragraphs({ value, style, blankHeight }: { value: string; style: (typeof s)[keyof typeof s]; blankHeight: number }) {
  const lines = value.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length === 1) return <Text style={style}>{value}</Text>;
  return (
    <>
      {lines.map((line, i) =>
        line.trim() === '' ? <View key={i} style={{ height: blankHeight }} /> : <Text key={i} style={style}>{line}</Text>,
      )}
    </>
  );
}

function Field({ label, value, fieldKey }: { label: string; value: string | undefined; fieldKey?: string }) {
  return (
    <View style={s.fieldRow}>
      <Text style={s.fieldLabel}>{label}:</Text>
      <View style={s.fieldValueWrap}>
        <AmendedVersions fieldKey={fieldKey} />
        <Paragraphs style={s.fieldValue} blankHeight={12} value={hasValue(value) ? String(value) : '--'} />
      </View>
    </View>
  );
}

function FieldRow({ children }: { children: React.ReactNode }) {
  return <View style={s.fieldGrid}>{children}</View>;
}

function FieldCol({ children }: { children: React.ReactNode }) {
  return <View style={s.fieldGridItem}>{children}</View>;
}

function TextBlock({ label, value, fieldKey }: { label: string; value: string | undefined; fieldKey?: string }) {
  return (
    <View style={s.textBlock}>
      <Text style={s.textBlockLabel}>{label}:</Text>
      <AmendedVersions fieldKey={fieldKey} />
      <Paragraphs style={s.textBlockValue} blankHeight={14} value={hasValue(value) ? String(value) : '--'} />
    </View>
  );
}

/**
 * One later-in-shift vitals reading (q16r_reading{n}_*), printed under the
 * first set as a labeled strip of cells: only the vitals that were retaken,
 * abnormal ones in red, each cell carrying its own amendment history.
 */
function VitalsRecheckBlock({ reading: r, ranges }: { reading: VitalsRecheck; ranges: ReturnType<typeof getVitalRanges> }) {
  const ab = recheckAbnormalVitals(r, ranges);
  const key = (f: keyof Omit<VitalsRecheck, 'index'>) => `q16r_reading${r.index}_${f}`;
  const cells: Array<{ label: string; fieldKey: string; value: string; abnormal: boolean }> = [];
  if (hasValue(r.temperature)) {
    cells.push({ label: 'Temperature', fieldKey: key('temperature'), value: `${r.temperature}${r.temperatureRoute ? ` (${r.temperatureRoute})` : ''}`, abnormal: !!ab.temperature });
  }
  const bp = recheckBloodPressure(r);
  if (bp) {
    const ms = [r.bpMethod, r.bpSite].filter(Boolean).join(', ');
    cells.push({ label: 'Blood Pressure', fieldKey: key('systolic'), value: `${bp}${ms ? ` (${ms})` : ''}`, abnormal: !!(ab.systolic || ab.diastolic) });
  }
  if (hasValue(r.pulse)) cells.push({ label: 'Pulse', fieldKey: key('pulse'), value: `${r.pulse}${r.pulseSite ? ` (${r.pulseSite})` : ''}`, abnormal: !!ab.pulse });
  if (hasValue(r.respiration)) cells.push({ label: 'Respirations', fieldKey: key('respiration'), value: r.respiration, abnormal: !!ab.respiration });
  if (hasValue(r.oxygenSaturation)) {
    cells.push({ label: 'SpO2', fieldKey: key('oxygenSaturation'), value: `${r.oxygenSaturation}${r.oxygenSource ? ` (${r.oxygenSource})` : ''}`, abnormal: !!ab.oxygenSaturation });
  }
  const when = recheckWhen(r);
  const added = currentFieldAmendments[recheckAddedKey(r.index)]?.[0];
  return (
    <View wrap={false}>
      <View style={s.recheckHeader}>
        <Text style={s.recheckHeaderText}>
          Recheck {r.index}{when ? ` ${when}` : ''}
        </Text>
        {added && (
          // Printed deliverable: parentheses, no em dash.
          <Text style={s.amendTag}>
            {`(added by amendment ${added.correctedAt}${added.correctedBy ? ` by ${added.correctedBy}` : ''})`}
          </Text>
        )}
        <AmendedVersions fieldKey={key('time')} />
      </View>
      <View style={s.vitalsGrid}>
        {cells.map((v) => (
          <View key={v.label} style={v.abnormal ? s.vitalCellAlert : s.vitalCell}>
            <Text style={s.vitalLabel}>{v.label}</Text>
            <AmendedVersions fieldKey={v.fieldKey} />
            <Text style={v.abnormal ? s.vitalValueAlert : s.vitalValue}>{v.value}</Text>
          </View>
        ))}
      </View>
      {hasValue(r.notes) && (
        <View style={s.sectionBody}>
          <TextBlock fieldKey={key('notes')} label="Recheck notes" value={r.notes} />
        </View>
      )}
    </View>
  );
}

/** Seizure log entries (q69_seizure{n}_*), one numbered block per seizure,
 *  chronological. Prints nothing for notes that used the legacy single block
 *  (those fields print through the Neurological field list above). */
function SeizureLogBlock({ data }: { data: ProgressNoteFormData }) {
  if (String(data.q30_seizureEvent || '') !== 'Yes') return null;
  const entries = sortSeizuresByStart(readSeizureEntries(data as unknown as Record<string, unknown>));
  if (entries.length === 0) return null;
  const line = (label: string, value: string) =>
    hasValue(value) ? (
      <View style={s.systemFieldRow}>
        <Text style={s.systemFieldLabel}>{label}:</Text>
        <View style={s.fieldValueWrap}>
          <Text style={s.systemFieldValue}>{value}</Text>
        </View>
      </View>
    ) : null;
  return (
    <View>
      <Text style={[s.systemFieldLabel, { marginTop: 4, fontFamily: 'Helvetica-Bold' }]}>
        Seizure log: {entries.length} seizure{entries.length === 1 ? '' : 's'} this shift
      </Text>
      {entries.map((e, i) => (
        <View key={e.index} style={{ marginLeft: 8, marginTop: 3 }} wrap={false}>
          <Text style={[s.systemFieldLabel, { fontFamily: 'Helvetica-Bold' }]}>Seizure {i + 1}</Text>
          {line('Time', `${e.startTime || '?'}${e.endTime ? ` to ${e.endTime}` : ''}${seizureDurationSeconds(e) !== null ? ` (${formatDuration(seizureDurationSeconds(e))})` : ''}`)}
          {line('Type', e.seizureType)}
          {line('Witnessed by', e.witnessedBy)}
          {line('Observed', e.observations)}
          {line('Interventions', e.interventions)}
          {line('Rescue medication', e.rescueMed ? `${e.rescueMed}${e.rescueMedTime ? ` at ${e.rescueMedTime}` : ''}` : '')}
          {line('Emergency response', e.response)}
          {line('After the seizure', `${e.postState}${e.minutesToBaseline ? ` (${e.minutesToBaseline} min to baseline)` : ''}`.trim())}
          {line('Physician notified', e.physicianNotified ? `${e.physicianNotified}${e.physicianNotifiedTime ? ` at ${e.physicianNotifiedTime}` : ''}` : '')}
          {line('Family notified', e.familyNotified)}
          {line('Notes', e.notes)}
        </View>
      ))}
    </View>
  );
}

function SystemField({ label, value, fieldKey }: { label: string; value: string | undefined; fieldKey?: string }) {
  if (!hasValue(value)) return null;
  return (
    <View style={s.systemFieldRow}>
      <Text style={s.systemFieldLabel}>{label}:</Text>
      <View style={s.fieldValueWrap}>
        <AmendedVersions fieldKey={fieldKey} />
        <Text style={s.systemFieldValue}>{value}</Text>
      </View>
    </View>
  );
}

// --- System assessments config (mirrors detail page) ---

interface SystemConfig {
  name: string;
  statusKey: string;
  fields: { label: string; key: string }[];
}

const SYSTEM_ASSESSMENTS: SystemConfig[] = [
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
    name: 'Skin / Integumentary',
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

// --- Main document ---

function auditActionLabel(action: string): string {
  const map: Record<string, string> = {
    'staff:archive': 'Archived (staff)',
    'staff:restore': 'Restored (staff)',
    'nurse:archive': 'Archived (nurse view)',
    'nurse:restore': 'Restored (nurse view)',
  };
  return map[action] || action;
}

export default function ProgressNotePDF({ data, vitalsOverride, branding, editHistory, fieldAmendments, cosignRequiredCredentials }: ProgressNotePDFProps) {
  const orgName = branding?.orgName || 'Heart and Soul Healthcare';
  const tagline = branding?.tagline ?? 'Compassionate Care, Professional Excellence';
  const credential = data.q12_credential || '';
  const isLpnRn = /^(LPN|RN)$/i.test(credential);

  const address = [data.q200_addr_line1, data.q200_city, data.q200_state, data.q200_postal]
    .filter((p) => hasValue(p))
    .join(', ');

  const { alerts: abnormalVitals, cells: vitalCells, ageGroupLabel, rechecks: vitalRechecks, ranges: vitalRangeSet } = checkVitals(data, vitalsOverride);

  // Set the render-scoped amendment index before the tree renders (children read
  // it synchronously during this same render).
  currentFieldAmendments = fieldAmendments || {};

  const isOversight = data.noteType === 'rn-oversight-visit';
  const isSupervisory = data.noteType === SUPERVISORY_NOTE_TYPE;
  // Supervisory-only keys not on the shared note type.
  const svRaw = data as unknown as Record<string, string | undefined>;
  /** Shift progress note: the only type that renders the shift groups. */
  const isShift = !isOversight && !isSupervisory;

  return (
    <Document>
      <Page size="LETTER" style={s.page}>
        <View style={s.header} fixed>
          <Text style={s.companyName}>{orgName}</Text>
          <Text style={s.companyTagline}>{tagline}</Text>
          <Text style={s.formTitle}>
            {isOversight
              ? 'RN Oversight Visit Note'
              : isSupervisory
                ? 'Home Supervisory Visit'
                : 'Home Health Progress Note'}
          </Text>
          <Text style={s.formDate}>
            Form Date: {fmtDate(data.q6_dateofService) || data.q6_dateofService || ''}
          </Text>
        </View>

        {abnormalVitals.length > 0 && (
          <View style={s.alertBanner} wrap={false}>
            <Text style={s.alertBannerTitle}>ABNORMAL VITAL SIGNS DETECTED</Text>
            <Text style={s.alertBannerSub}>Ranges based on age group: {ageGroupLabel}</Text>
            {abnormalVitals.map((a, i) => (
              <Text key={i} style={s.alertBannerItem}>• {a}</Text>
            ))}
          </View>
        )}

        {/* === GROUP 1: Client & Shift === */}
        <GroupHeader title={isSupervisory ? 'Client' : 'Client & Shift'} />

        {/* 1. Client Information */}
        {anyHasValue(data, ['q3_clientName', 'q4_dateofBirth', 'q5_ageYears', 'q10_primaryDiagnosis', 'q200_addr_line1']) && (
          <Section title="Client Information">
            <FieldRow>
              <FieldCol><Field fieldKey="q3_clientName" label="Client Name" value={data.q3_clientName} /></FieldCol>
              <FieldCol><Field fieldKey="q4_dateofBirth" label="Date of Birth" value={fmtDate(data.q4_dateofBirth)} /></FieldCol>
            </FieldRow>
            <FieldRow>
              <FieldCol><Field fieldKey="q5_ageYears" label="Age" value={data.q5_ageYears} /></FieldCol>
              <FieldCol><Field fieldKey="q10_primaryDiagnosis" label="Primary Diagnosis" value={data.q10_primaryDiagnosis} /></FieldCol>
            </FieldRow>
            {hasValue(address) && <Field label="Address" value={address} />}
          </Section>
        )}

        {/* 2. Shift Information (shift notes only; oversight notes carry times in Visit Details) */}
        {isShift && anyHasValue(data, ['q6_dateofService', 'q7_shiftStart', 'q62_shiftEndTime', 'q9_totalHours']) && (
          <Section title="Shift Information">
            <FieldRow>
              <FieldCol><Field fieldKey="q6_dateofService" label="Date of Service" value={fmtDate(data.q6_dateofService)} /></FieldCol>
              <FieldCol><Field fieldKey="q7_shiftStart" label="Start Time" value={data.q7_shiftStart} /></FieldCol>
              <FieldCol><Field fieldKey="q62_shiftEndTime" label="End Time" value={data.q62_shiftEndTime} /></FieldCol>
            </FieldRow>
            {hasValue(data.q9_totalHours) && <Field fieldKey="q9_totalHours" label="Total Hours" value={data.q9_totalHours} />}
          </Section>
        )}

        {/* 3. Nurse / Caregiver */}
        {!isSupervisory && anyHasValue(data, ['q11_nurseName', 'q12_credential']) && (
          <Section title="Nurse / Caregiver">
            <FieldRow>
              <FieldCol><Field fieldKey="q11_nurseName" label="Name" value={data.q11_nurseName} /></FieldCol>
              <FieldCol><Field fieldKey="q12_credential" label="Credential" value={data.q12_credential} /></FieldCol>
            </FieldRow>
          </Section>
        )}

        {/* === GROUP 2: Status & Vitals === */}
        {/* RN Oversight Visit sections (noteType 'rn-oversight-visit' only) */}
        {data.noteType === 'rn-oversight-visit' && (
          <>
            <GroupHeader title="RN Oversight Visit" />
            {anyHasValue(data, ['ov_visitType', 'ov_timeIn', 'ov_timeOut', 'ov_location']) && (
              <Section title="Visit Details">
                {hasValue(data.ov_visitType) && <Field fieldKey="ov_visitType" label="Visit Type" value={data.ov_visitType} />}
                {hasValue(data.ov_timeIn) && <Field fieldKey="ov_timeIn" label="Start Time" value={data.ov_timeIn} />}
                {hasValue(data.ov_timeOut) && <Field fieldKey="ov_timeOut" label="End Time" value={data.ov_timeOut} />}
                {(data as unknown as Record<string, unknown>).ov_nonBillable === 'Yes' && (
                  <Field label="Billing" value="Non-billable visit (the month's authorized RN hours bill with an earlier visit)" />
                )}
                {hasValue(data.ov_location) && <Field fieldKey="ov_location" label="Location" value={data.ov_location} />}
              </Section>
            )}
            {anyHasValue(data, ['ov_generalCondition', 'ov_interactions', 'ov_concerns']) && (
              <SectionBreakable title="Individual Status and Observations">
                {hasValue(data.ov_generalCondition) && <TextBlock fieldKey="ov_generalCondition" label="General Condition / Changes" value={data.ov_generalCondition} />}
                {hasValue(data.ov_interactions) && <TextBlock fieldKey="ov_interactions" label="Conversations, Interactions, and Responses" value={data.ov_interactions} />}
                {hasValue(data.ov_concerns) && <TextBlock fieldKey="ov_concerns" label="Concerns Voiced" value={data.ov_concerns} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_hcpStatus', 'ov_hcpStaffTrained', 'ov_proxyPlan', 'ov_hcpNotes']) && (
              <SectionBreakable title="Healthcare Plan">
                {hasValue(data.ov_hcpStatus) && <Field fieldKey="ov_hcpStatus" label="HCP Review" value={data.ov_hcpStatus} />}
                {hasValue(data.ov_hcpStaffTrained) && <Field fieldKey="ov_hcpStaffTrained" label="Staff Trained on HCP" value={data.ov_hcpStaffTrained} />}
                {hasValue(data.ov_proxyPlan) && <Field fieldKey="ov_proxyPlan" label="Proxy Caregiver Teaching Plan" value={data.ov_proxyPlan} />}
                {hasValue(data.ov_hcpNotes) && <TextBlock fieldKey="ov_hcpNotes" label="HCP Notes" value={data.ov_hcpNotes} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_ordersVerified', 'ov_ordersRenewals', 'ov_marReviewed', 'ov_refillsTimely', 'ov_sideEffects', 'ov_equipOrders', 'ov_medsNotes']) && (
              <SectionBreakable title="Physician Orders and Medications">
                {hasValue(data.ov_ordersVerified) && <Field fieldKey="ov_ordersVerified" label="Orders Verified (All Meds)" value={data.ov_ordersVerified} />}
                {hasValue(data.ov_ordersRenewals) && <Field fieldKey="ov_ordersRenewals" label="Renewals" value={data.ov_ordersRenewals} />}
                {hasValue(data.ov_marReviewed) && <Field fieldKey="ov_marReviewed" label="MAR Reviewed" value={data.ov_marReviewed} />}
                {hasValue(data.ov_refillsTimely) && <Field fieldKey="ov_refillsTimely" label="Refills Timely" value={data.ov_refillsTimely} />}
                {hasValue(data.ov_sideEffects) && <Field fieldKey="ov_sideEffects" label="Side Effects / Effectiveness" value={data.ov_sideEffects} />}
                {hasValue(data.ov_equipOrders) && <Field fieldKey="ov_equipOrders" label="Adaptive Equipment Orders" value={data.ov_equipOrders} />}
                {hasValue(data.ov_medsNotes) && <TextBlock fieldKey="ov_medsNotes" label="Medication and Order Notes" value={data.ov_medsNotes} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_appt1_provider', 'ov_appt2_provider', 'ov_appt3_provider', 'ov_appt4_provider', 'ov_preventiveReviewed', 'ov_aims', 'ov_hospitalization', 'ov_apptsNotes']) && (
              <SectionBreakable title="Medical Appointments and Follow-Up">
                {[1, 2, 3, 4].map((n) =>
                  anyHasValue(data, [`ov_appt${n}_provider`, `ov_appt${n}_date`, `ov_appt${n}_outcome`, `ov_appt${n}_followup`]) ? (
                    <TextBlock
                      key={n}
                      fieldKey={`ov_appt${n}_provider`}
                      label={`Appointment ${n}`}
                      value={[
                        data[`ov_appt${n}_provider`] || '(provider not recorded)',
                        data[`ov_appt${n}_date`] && `on ${fmtDate(data[`ov_appt${n}_date`])}`,
                        data[`ov_appt${n}_outcome`] && `outcome: ${data[`ov_appt${n}_outcome`]}`,
                        data[`ov_appt${n}_followup`] && `follow-up: ${data[`ov_appt${n}_followup`]}`,
                      ]
                        .filter(Boolean)
                        .join('; ')}
                    />
                  ) : null,
                )}
                {hasValue(data.ov_preventiveReviewed) && <Field fieldKey="ov_preventiveReviewed" label="Preventive Care" value={data.ov_preventiveReviewed} />}
                {hasValue(data.ov_aims) && <Field fieldKey="ov_aims" label="AIMS" value={data.ov_aims} />}
                {hasValue(data.ov_hospitalization) && <Field fieldKey="ov_hospitalization" label="Hospitalization / ER" value={data.ov_hospitalization} />}
                {hasValue(data.ov_apptsNotes) && <TextBlock fieldKey="ov_apptsNotes" label="Appointment Notes" value={data.ov_apptsNotes} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_logsReviewed', 'ov_hrst', 'ov_dataFindings']) && (
              <SectionBreakable title="Health Data and Tracking Logs">
                {hasValue(data.ov_logsReviewed) && <Field fieldKey="ov_logsReviewed" label="Tracking Logs Reviewed" value={data.ov_logsReviewed} />}
                {hasValue(data.ov_hrst) && <Field fieldKey="ov_hrst" label="HRST" value={data.ov_hrst} />}
                {hasValue(data.ov_dataFindings) && <TextBlock fieldKey="ov_dataFindings" label="Findings / Trends" value={data.ov_dataFindings} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_educationTopics', 'ov_educationRecipients', 'ov_educationOther', 'ov_educationResponse']) && (
              <SectionBreakable title="Education Provided">
                {hasValue(data.ov_educationTopics) && <TextBlock fieldKey="ov_educationTopics" label="Topics" value={data.ov_educationTopics} />}
                {hasValue(data.ov_educationRecipients) && <Field fieldKey="ov_educationRecipients" label="Recipients" value={data.ov_educationRecipients} />}
                {hasValue(data.ov_educationOther) && <TextBlock fieldKey="ov_educationOther" label="Other Topics / Details" value={data.ov_educationOther} />}
                {hasValue(data.ov_educationResponse) && <TextBlock fieldKey="ov_educationResponse" label="Individual's Response / Understanding" value={data.ov_educationResponse} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_choicesInfo', 'ov_choicesMade', 'ov_choicesCommunicated', 'ov_preferencesHonored', 'ov_goalsSupport']) && (
              <SectionBreakable title="Choice and Person-Centered Care">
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
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_goalProgress', 'ov_quarterly', 'ov_quarterlySummary']) && (
              <SectionBreakable title="Goal Progress">
                {hasValue(data.ov_goalProgress) && <TextBlock fieldKey="ov_goalProgress" label="Progress on HCP / Plan of Care Goals" value={data.ov_goalProgress} />}
                {hasValue(data.ov_quarterly) && <Field fieldKey="ov_quarterly" label="Quarterly Review" value={data.ov_quarterly} />}
                {hasValue(data.ov_quarterlySummary) && <TextBlock fieldKey="ov_quarterlySummary" label="Quarterly Data Summary" value={data.ov_quarterlySummary} />}
              </SectionBreakable>
            )}
            {anyHasValue(data, ['ov_actions', 'ov_communication', 'ov_nextVisit']) && (
              <SectionBreakable title="Recommendations, Follow-Up, and Communication">
                {hasValue(data.ov_actions) && <TextBlock fieldKey="ov_actions" label="Actions / Requests / Referrals" value={data.ov_actions} />}
                {hasValue(data.ov_communication) && <Field fieldKey="ov_communication" label="Communication" value={data.ov_communication} />}
                {hasValue(data.ov_nextVisit) && <Field fieldKey="ov_nextVisit" label="Next Visit Plan" value={data.ov_nextVisit} />}
              </SectionBreakable>
            )}
          </>
        )}

        {/* Home Supervisory Visit sections (noteType 'home-supervisory-visit' only) */}
        {isSupervisory && (
          <>
            <GroupHeader title="Home Supervisory Visit" />
            <Section title="Visit Details">
              <FieldRow>
                <FieldCol><Field fieldKey="q6_dateofService" label="Date" value={fmtDate(data.q6_dateofService)} /></FieldCol>
                <FieldCol><Field fieldKey="sv_timeIn" label="Time In" value={data.sv_timeIn} /></FieldCol>
                <FieldCol><Field fieldKey="sv_timeOut" label="Time Out" value={data.sv_timeOut} /></FieldCol>
              </FieldRow>
              {hasValue(data.sv_address) && <Field fieldKey="sv_address" label="Address" value={data.sv_address} />}
              <Field fieldKey="sv_staffName" label="Staff Performing Duties" value={data.sv_staffName} />
              <Field fieldKey="q11_nurseName" label="Supervisor" value={data.q11_nurseName} />
            </Section>
            {anyHasValue(data, ['sv_complaint', 'sv_anythingElse']) && (
              <SectionBreakable title="Client Questions">
                {hasValue(data.sv_complaint) && <TextBlock fieldKey="sv_complaint" label="What would you do if you had a complaint?" value={data.sv_complaint} />}
                {hasValue(data.sv_anythingElse) && <TextBlock fieldKey="sv_anythingElse" label="Is there anything else you would like to tell me?" value={data.sv_anythingElse} />}
              </SectionBreakable>
            )}
            {/* Vitals print once, in the full Vital Signs block below (with
                abnormal highlighting and rechecks), not here as well. */}
            <SectionBreakable title="Overall Assessment of Client">
              {hasValue(data.sv_generalConditions) && <TextBlock fieldKey="sv_generalConditions" label="General Conditions" value={data.sv_generalConditions} />}
              {hasValue(data.sv_clientProgress) && <TextBlock fieldKey="sv_clientProgress" label="Client Progress" value={data.sv_clientProgress} />}
              <Field fieldKey="sv_problems" label="Problems Encountered by Client" value={data.sv_problems} />
              {hasValue(data.sv_problemsDetail) && <TextBlock fieldKey="sv_problemsDetail" label="Problems Encountered" value={data.sv_problemsDetail} />}
              <Field fieldKey="sv_rightsInformed" label="Client Informed of Rights" value={data.sv_rightsInformed} />
              <Field fieldKey="sv_clientSatisfied" label="Client Satisfied with the Services" value={data.sv_clientSatisfied} />
              {hasValue(data.sv_dissatisfaction) && <TextBlock fieldKey="sv_dissatisfaction" label="Client's Dissatisfaction" value={data.sv_dissatisfaction} />}
            </SectionBreakable>
            <SectionBreakable title="Interview with the Client">
              <Field fieldKey="sv_interviewMethod" label="Interview" value={data.sv_interviewMethod} />
              {hasValue(data.sv_interviewNotes) && <TextBlock fieldKey="sv_interviewNotes" label="Interview Notes" value={data.sv_interviewNotes} />}
              <Field fieldKey="sv_levelOfCare" label="Level of Care Appropriate for Client's Needs" value={data.sv_levelOfCare} />
              {hasValue(data.sv_levelOfCareRecs) && <TextBlock fieldKey="sv_levelOfCareRecs" label="Level of Care Recommendations" value={data.sv_levelOfCareRecs} />}
              <Field fieldKey="sv_satisfiedWithStaff" label="Client Satisfied with the Staff" value={data.sv_satisfiedWithStaff} />
              {hasValue(data.sv_staffFeedback) && <TextBlock fieldKey="sv_staffFeedback" label="Client's Feedback on Staff Performance" value={data.sv_staffFeedback} />}
            </SectionBreakable>
            {hasValue(data.sv_recommendations) && (
              <SectionBreakable title="Recommendations">
                <TextBlock fieldKey="sv_recommendations" label="Recommendations" value={data.sv_recommendations} />
              </SectionBreakable>
            )}
            {hasValue(svRaw.sv_servicePlanStatus) && (
              <SectionBreakable title="Service Plan">
                <Field label="Status at This Visit" value={servicePlanStatusLabel(String(svRaw.sv_servicePlanStatus), String(svRaw.sv_servicePlanDue || ''))} />
                {hasValue(svRaw.sv_servicePlanAction) && <Field fieldKey="sv_servicePlanAction" label="Action" value={String(svRaw.sv_servicePlanAction)} />}
                {hasValue(svRaw.sv_servicePlanReason) && <TextBlock fieldKey="sv_servicePlanReason" label="Reason Not Done Today" value={String(svRaw.sv_servicePlanReason)} />}
              </SectionBreakable>
            )}
          </>
        )}

        {isShift && <GroupHeader title="Status & Vitals" />}

        {/* 3b. Since Your Last Shift (rev 3+) */}
        {anyHasValue(data, ['q68_sinceHospitalAdmission', 'q68_sinceErUrgentCare', 'q68_sinceMedChange', 'q68_sinceDetails']) && (
          <Section title="Since Your Last Shift">
            <FieldRow>
              <FieldCol><Field fieldKey="q68_sinceHospitalAdmission" label="Hospital admission" value={data.q68_sinceHospitalAdmission} /></FieldCol>
              <FieldCol><Field fieldKey="q68_sinceErUrgentCare" label="Urgent care / ER visit" value={data.q68_sinceErUrgentCare} /></FieldCol>
              <FieldCol><Field fieldKey="q68_sinceMedChange" label="Medication started, changed, or stopped" value={data.q68_sinceMedChange} /></FieldCol>
            </FieldRow>
            {hasValue(data.q68_sinceDetails) && (
              <TextBlock fieldKey="q68_sinceDetails" label="Details" value={data.q68_sinceDetails} />
            )}
          </Section>
        )}

        {/* 4. Client Status */}
        {anyHasValue(data, [
          'q13_alertnessLevel', 'q13_orientationLevel', 'q14_behavior',
          'q14_orientationBehaviorNotes', 'q15_generalAppearance', 'q15_appearance',
          'q15_skinColor', 'q15_skinIntegrity', 'q15_appearanceNotes',
        ]) && (
          <Section title="Client Status">
            <FieldRow>
              {hasValue(data.q13_alertnessLevel) && <FieldCol><Field fieldKey="q13_alertnessLevel" label="Alertness Level" value={data.q13_alertnessLevel} /></FieldCol>}
              {hasValue(data.q13_orientationLevel) && <FieldCol><Field fieldKey="q13_orientationLevel" label="Orientation" value={data.q13_orientationLevel} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q14_behavior) && <Field fieldKey="q14_behavior" label="Behavior" value={data.q14_behavior} />}
            {hasValue(data.q14_orientationBehaviorNotes) && (
              <TextBlock fieldKey="q14_orientationBehaviorNotes" label="Orientation & Behavior Notes" value={data.q14_orientationBehaviorNotes} />
            )}
            <FieldRow>
              {hasValue(data.q15_generalAppearance) && <FieldCol><Field fieldKey="q15_generalAppearance" label="General Appearance" value={data.q15_generalAppearance} /></FieldCol>}
              {hasValue(data.q15_appearance) && <FieldCol><Field fieldKey="q15_appearance" label="Appearance" value={data.q15_appearance} /></FieldCol>}
            </FieldRow>
            <FieldRow>
              {hasValue(data.q15_skinColor) && <FieldCol><Field fieldKey="q15_skinColor" label="Skin Color" value={data.q15_skinColor} /></FieldCol>}
              {hasValue(data.q15_skinIntegrity) && <FieldCol><Field fieldKey="q15_skinIntegrity" label="Skin Integrity" value={data.q15_skinIntegrity} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q15_appearanceNotes) && <TextBlock fieldKey="q15_appearanceNotes" label="Appearance Notes" value={data.q15_appearanceNotes} />}
          </Section>
        )}

        {/* 5. Vital Signs (every note type: the supervisory visit records
            the same full block, see #234) */}
        {anyHasValue(data, [
          'q16_vitalsNotObtainedReason',
          'q16_temperature', 'q16_temperatureRoute', 'q17_bloodPressure',
          'q17_bpMethod', 'q17_bpSite', 'q18_pulse', 'q18_pulseSite', 'q19_respiration',
          'q20_oxygenSaturation', 'q21_oxygenSource', 'q22_additionalObservations',
          ...vitalsRecheckAllKeys(MAX_VITALS_RECHECKS),
        ]) && (
          <View style={s.section} wrap={false}>
            <View style={s.sectionHeader}>
              <Text style={s.sectionHeaderText}>Vital Signs</Text>
            </View>
            <View style={s.vitalsGrid}>
              {vitalCells.map((v) => (
                <View key={v.label} style={v.abnormal ? s.vitalCellAlert : s.vitalCell}>
                  <Text style={s.vitalLabel}>{v.label}</Text>
                  <AmendedVersions fieldKey={v.fieldKey} />
                  <Text style={v.abnormal ? s.vitalValueAlert : s.vitalValue}>{v.value}</Text>
                </View>
              ))}
              {hasValue(data.q21_oxygenSource) && (
                <View style={s.vitalCell}>
                  <Text style={s.vitalLabel}>Oxygen Source</Text>
                  <AmendedVersions fieldKey="q21_oxygenSource" />
                  <Text style={s.vitalValue}>{data.q21_oxygenSource}</Text>
                </View>
              )}
            </View>
            {vitalRechecks.map((r) => (
              <VitalsRecheckBlock key={r.index} reading={r} ranges={vitalRangeSet} />
            ))}
            {hasValue(data[FOLLOW_UP_ACTION_KEY]) && (
              <View style={s.sectionBody}>
                {/* What was done about a vital still out of range after its recheck. */}
                <TextBlock fieldKey={FOLLOW_UP_ACTION_KEY} label="Abnormal Vitals Follow-Up" value={followUpSummary(data as unknown as Record<string, unknown>)} />
              </View>
            )}
            {(hasValue(data.q16_vitalsNotObtainedReason) || hasValue(data.q22_additionalObservations)) && (
              <View style={s.sectionBody}>
                {hasValue(data.q16_vitalsNotObtainedReason) && (
                  // Covers whichever vitals are blank ("--") in the grid
                  // above. (Printed deliverable: parentheses, no em dashes.)
                  <TextBlock fieldKey="q16_vitalsNotObtainedReason"
                    label="Vitals Not Obtained"
                    value={`${data.q16_vitalsNotObtainedReason}${
                      data.q16_vitalsNotObtainedNote ? ` (${data.q16_vitalsNotObtainedNote})` : ''
                    }`}
                  />
                )}
                {hasValue(data.q22_additionalObservations) && (
                  <TextBlock fieldKey="q22_additionalObservations" label="Additional Observations" value={data.q22_additionalObservations} />
                )}
              </View>
            )}
          </View>
        )}

        {/* === GROUP 3: Observations & Systems === */}
        {isShift && <GroupHeader title="Observations & Systems" />}

        {/* 6. Observations */}
        {anyHasValue(data, [
          'q23_activityLevel', 'q24_scaleUsed', 'q24_painScore', 'q24_verbalComplaints',
          'q24_nonverbalCues', 'q25_painLocation', 'q26_painDescription', 'q26_painNotes',
        ]) && (
          <Section title="Observations">
            {hasValue(data.q23_activityLevel) && <TextBlock fieldKey="q23_activityLevel" label="Activity Level" value={data.q23_activityLevel} />}
            <FieldRow>
              {hasValue(data.q24_scaleUsed) && <FieldCol><Field fieldKey="q24_scaleUsed" label="Pain Scale Used" value={data.q24_scaleUsed} /></FieldCol>}
              {hasValue(data.q24_painScore) && <FieldCol><Field fieldKey="q24_painScore" label="Pain Score" value={data.q24_painScore} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q24_verbalComplaints) && <TextBlock fieldKey="q24_verbalComplaints" label="Verbal Complaints" value={data.q24_verbalComplaints} />}
            {hasValue(data.q24_nonverbalCues) && <TextBlock fieldKey="q24_nonverbalCues" label="Non-verbal Cues" value={data.q24_nonverbalCues} />}
            {hasValue(data.q25_painLocation) && <Field fieldKey="q25_painLocation" label="Pain Location" value={data.q25_painLocation} />}
            {hasValue(data.q26_painDescription) && <TextBlock fieldKey="q26_painDescription" label="Pain Description" value={data.q26_painDescription} />}
            {hasValue(data.q26_painNotes) && <TextBlock fieldKey="q26_painNotes" label="Pain Notes" value={data.q26_painNotes} />}
          </Section>
        )}

        {/* 7. Safety Checklist */}
        {anyHasValue(data, ['q27_safetyChecklist', 'hcpReviewMeta', 'spReviewMeta', 'q27_safetyOther', 'q27_fallsInjuries', 'q27_allSystemsWNL', 'q27_safetyNotes']) && (
          <Section title="Safety Checklist">
            {hasValue(data.q27_safetyChecklist) && <TextBlock fieldKey="q27_safetyChecklist" label="Checklist Items" value={data.q27_safetyChecklist} />}
            {spReviewLine(data) ? <TextBlock label="Service Plan Reviewed by This Nurse" value={spReviewLine(data)} /> : null}
            {hcpReviewLines(data).length > 0 && <TextBlock label="Healthcare Plans Reviewed by This Nurse" value={hcpReviewLines(data).join('\n')} />}
            {hasValue(data.q27_safetyOther) && <TextBlock fieldKey="q27_safetyOther" label="Other" value={data.q27_safetyOther} />}
            {hasValue(data.q27_fallsInjuries) && <TextBlock fieldKey="q27_fallsInjuries" label="Falls / Injuries" value={data.q27_fallsInjuries} />}
            {hasValue(data.q27_allSystemsWNL) && <Field fieldKey="q27_allSystemsWNL" label="All Systems WNL" value={data.q27_allSystemsWNL} />}
            {hasValue(data.q27_safetyNotes) && <TextBlock fieldKey="q27_safetyNotes" label="Safety Notes" value={data.q27_safetyNotes} />}
          </Section>
        )}

        {/* 8. System Assessments (LPN/RN only) */}
        {isLpnRn && SYSTEM_ASSESSMENTS.some((sys) => anyHasValue(data, [sys.statusKey, ...sys.fields.map((f) => f.key)])) && (
          <SectionBreakable title="System Assessments">
            {SYSTEM_ASSESSMENTS.map((sys) => {
              const allKeys = [sys.statusKey, ...sys.fields.map((f) => f.key)];
              if (!anyHasValue(data, allKeys)) return null;
              const status = data[sys.statusKey] || '';
              const isWnl = /wn?l/i.test(status) || status.toLowerCase() === 'wnl';
              const isAbnormal = hasValue(status) && !isWnl;
              return (
                <View key={sys.name} style={s.systemSubsection} wrap={false}>
                  <View style={s.systemHeaderRow}>
                    <Text style={s.systemLabel}>{sys.name}</Text>
                    {hasValue(status) && (
                      <Text style={isAbnormal ? s.statusAbnormal : s.statusWNL}>{status}</Text>
                    )}
                  </View>
                  {sys.fields.map((f) => (
                    <SystemField key={f.key} fieldKey={f.key} label={f.label} value={data[f.key]} />
                  ))}
                  {sys.name === 'Neurological' && <SeizureLogBlock data={data} />}
                </View>
              );
            })}
          </SectionBreakable>
        )}

        {/* === GROUP 4: Personal Care & Nutrition === */}
        {isShift && <GroupHeader title="Personal Care & Nutrition" />}

        {/* 8b. Care Plan Tasks — plan-of-care charting. Renders from the
            careTasksMeta snapshot stored on the note, so it prints exactly
            what the nurse was shown, regardless of later plan edits. */}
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

        {/* 9. Personal Care / ADLs */}
        {anyHasValue(data, ['q38_personalCare', 'q38_personalCareNotes']) && (
          <Section title="Personal Care / ADLs">
            {hasValue(data.q38_personalCare) && <TextBlock fieldKey="q38_personalCare" label="Personal Care" value={data.q38_personalCare} />}
            {hasValue(data.q38_personalCareNotes) && <TextBlock fieldKey="q38_personalCareNotes" label="Notes" value={data.q38_personalCareNotes} />}
          </Section>
        )}

        {/* 10. Nutrition & Hydration */}
        {anyHasValue(data, [
          'q38_breakfastPct', 'q38_lunchPct', 'q38_dinnerPct',
          'q38_fluidsEncouraged', 'q38_aspirationConcerns', 'q38_nutritionNotes',
        ]) && (
          <Section title="Nutrition & Hydration">
            <FieldRow>
              {hasValue(data.q38_breakfastPct) && <FieldCol><Field fieldKey="q38_breakfastPct" label="Breakfast %" value={data.q38_breakfastPct} /></FieldCol>}
              {hasValue(data.q38_lunchPct) && <FieldCol><Field fieldKey="q38_lunchPct" label="Lunch %" value={data.q38_lunchPct} /></FieldCol>}
              {hasValue(data.q38_dinnerPct) && <FieldCol><Field fieldKey="q38_dinnerPct" label="Dinner %" value={data.q38_dinnerPct} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q38_fluidsEncouraged) && <Field fieldKey="q38_fluidsEncouraged" label="Fluids Encouraged" value={data.q38_fluidsEncouraged} />}
            {hasValue(data.q38_aspirationConcerns) && <TextBlock fieldKey="q38_aspirationConcerns" label="Aspiration Concerns" value={data.q38_aspirationConcerns} />}
            {hasValue(data.q38_nutritionNotes) && <TextBlock fieldKey="q38_nutritionNotes" label="Notes" value={data.q38_nutritionNotes} />}
          </Section>
        )}

        {/* 11. Housekeeping */}
        {hasValue(data.q38_housekeeping) && (
          <Section title="Housekeeping">
            <TextBlock fieldKey="q38_housekeeping" label="Items" value={data.q38_housekeeping} />
          </Section>
        )}

        {/* 12. Abuse / Neglect Screening */}
        {anyHasValue(data, ['q38_abuseScreening', 'q38_abuseNotes']) && (
          <Section title="Abuse / Neglect Screening">
            {hasValue(data.q38_abuseScreening) && <Field fieldKey="q38_abuseScreening" label="Screening Performed" value={data.q38_abuseScreening} />}
            {hasValue(data.q38_abuseNotes) && <TextBlock fieldKey="q38_abuseNotes" label="Notes" value={data.q38_abuseNotes} />}
          </Section>
        )}

        {/* === GROUP 5: Meds & Interventions === */}
        {isShift && <GroupHeader title="Meds & Interventions" />}

        {/* 13. Skilled Nursing Interventions (LPN/RN only) */}
        {isLpnRn && anyHasValue(data, ['q38_interventions', 'q39_interventionDetails', 'q39_individualResponse', 'q40_skillJustification']) && (
          <SectionBreakable title="Skilled Nursing Interventions">
            {hasValue(data.q38_interventions) && <TextBlock fieldKey="q38_interventions" label="Interventions" value={data.q38_interventions} />}
            {hasValue(data.q39_interventionDetails) && <TextBlock fieldKey="q39_interventionDetails" label="Details" value={data.q39_interventionDetails} />}
            {hasValue(data.q39_individualResponse) && <TextBlock fieldKey="q39_individualResponse" label="Individual's Response" value={data.q39_individualResponse} />}
            {hasValue(data.q40_skillJustification) && <TextBlock fieldKey="q40_skillJustification" label="Justification" value={data.q40_skillJustification} />}
          </SectionBreakable>
        )}

        {/* 14. Medications (LPN/RN only) */}
        {isLpnRn && anyHasValue(data, [
          'q43_scheduledMeds', 'q43_prnMeds', 'q43_medTolerance', 'q43_reactionMed',
          'q43_reactionTime', 'q43_reactionType', 'q43_reactionDescription',
          'q43_reactionPhysNotified', 'q43_reactionPhysTime', 'q43_safetyMeasures',
          'q43_interventionTime', 'q43_eventInterventionDetails', 'q43_postEventMonitoring',
        ]) && (
          <SectionBreakable title="Medications">
            {/* The narrative text below is nurse-written context, NOT the dose
                record; captioned so a reader (or surveyor) never mistakes a
                free-typed med list for the official MAR. */}
            {anyHasValue(data, ['q43_scheduledMeds', 'q43_prnMeds']) && (
              <Text style={{ fontStyle: 'italic', color: '#555', marginBottom: 3 }}>
                Nurse narrative only. The official record of each dose is the client&apos;s
                Medication Administration Record (MAR).
              </Text>
            )}
            {hasValue(data.q43_scheduledMeds) && <TextBlock fieldKey="q43_scheduledMeds" label="Medication Notes" value={data.q43_scheduledMeds} />}
            {hasValue(data.q43_prnMeds) && <TextBlock fieldKey="q43_prnMeds" label="PRN Notes" value={data.q43_prnMeds} />}
            {hasValue(data.q43_medTolerance) && <TextBlock fieldKey="q43_medTolerance" label="Tolerance" value={data.q43_medTolerance} />}
            {anyHasValue(data, ['q43_reactionMed', 'q43_reactionTime', 'q43_reactionType', 'q43_reactionDescription', 'q43_reactionPhysNotified', 'q43_reactionPhysTime']) && (
              <View>
                <Text style={s.subBlockLabel}>Adverse Reaction:</Text>
                <FieldRow>
                  {hasValue(data.q43_reactionMed) && <FieldCol><Field fieldKey="q43_reactionMed" label="Medication" value={data.q43_reactionMed} /></FieldCol>}
                  {hasValue(data.q43_reactionTime) && <FieldCol><Field fieldKey="q43_reactionTime" label="Time" value={data.q43_reactionTime} /></FieldCol>}
                  {hasValue(data.q43_reactionType) && <FieldCol><Field fieldKey="q43_reactionType" label="Type" value={data.q43_reactionType} /></FieldCol>}
                </FieldRow>
                {hasValue(data.q43_reactionDescription) && <TextBlock fieldKey="q43_reactionDescription" label="Description" value={data.q43_reactionDescription} />}
                <FieldRow>
                  {hasValue(data.q43_reactionPhysNotified) && <FieldCol><Field fieldKey="q43_reactionPhysNotified" label="Physician Notified" value={data.q43_reactionPhysNotified} /></FieldCol>}
                  {hasValue(data.q43_reactionPhysTime) && <FieldCol><Field fieldKey="q43_reactionPhysTime" label="Notification Time" value={data.q43_reactionPhysTime} /></FieldCol>}
                </FieldRow>
              </View>
            )}
            {hasValue(data.q43_safetyMeasures) && <TextBlock fieldKey="q43_safetyMeasures" label="Safety Measures" value={data.q43_safetyMeasures} />}
            {hasValue(data.q43_interventionTime) && <Field fieldKey="q43_interventionTime" label="Intervention Time" value={data.q43_interventionTime} />}
            {hasValue(data.q43_eventInterventionDetails) && <TextBlock fieldKey="q43_eventInterventionDetails" label="Event Details" value={data.q43_eventInterventionDetails} />}
            {hasValue(data.q43_postEventMonitoring) && <TextBlock fieldKey="q43_postEventMonitoring" label="Post-Event" value={data.q43_postEventMonitoring} />}
          </SectionBreakable>
        )}

        {/* === GROUP 6: Education & Notifications === */}
        {isShift && <GroupHeader title="Education & Notifications" />}

        {/* 15. Education */}
        {anyHasValue(data, [
          'q41_educationProvided', 'q41_educationTopics', 'q41_educationRecipients',
          'q41_educationMethod', 'q41_teachback', 'q41_educationNotes',
        ]) && (
          <Section title="Education">
            {hasValue(data.q41_educationProvided) && <Field fieldKey="q41_educationProvided" label="Education Provided" value={data.q41_educationProvided} />}
            {hasValue(data.q41_educationTopics) && <TextBlock fieldKey="q41_educationTopics" label="Topics" value={data.q41_educationTopics} />}
            {hasValue(data.q41_educationRecipients) && <Field fieldKey="q41_educationRecipients" label="Recipients" value={data.q41_educationRecipients} />}
            {hasValue(data.q41_educationMethod) && <Field fieldKey="q41_educationMethod" label="Method" value={data.q41_educationMethod} />}
            {hasValue(data.q41_teachback) && <Field fieldKey="q41_teachback" label="Teach-back" value={data.q41_teachback} />}
            {hasValue(data.q41_educationNotes) && <TextBlock fieldKey="q41_educationNotes" label="Notes" value={data.q41_educationNotes} />}
          </Section>
        )}

        {/* 15b. Individual Choice & Preferences (rev 2, QEPR Choice FOA) */}
        {anyHasValue(data, ['q42_choicesMade', 'q42_choicesOffered', 'q42_choicesInfoProvided', 'q42_preferencesHonored']) && (
          <Section title="Individual Choice & Preferences">
            {hasValue(data.q42_choicesMade) && <TextBlock fieldKey="q42_choicesMade" label="Choices Made or Declined" value={data.q42_choicesMade} />}
            {hasValue(data.q42_choicesOffered) && <TextBlock fieldKey="q42_choicesOffered" label="Choices Offered" value={data.q42_choicesOffered} />}
            {hasValue(data.q42_choicesInfoProvided) && <TextBlock fieldKey="q42_choicesInfoProvided" label="Healthcare Information Provided" value={data.q42_choicesInfoProvided} />}
            {hasValue(data.q42_preferencesHonored) && <TextBlock fieldKey="q42_preferencesHonored" label="Preferences Honored" value={data.q42_preferencesHonored} />}
          </Section>
        )}

        {/* 15c. RN Oversight Review (rev 2; RN visits to rn-oversight NOW/COMP clients) */}
        {anyHasValue(data, ['q56_ordersReviewed', 'q56_marReviewed', 'q56_equipReviewed', 'q56_apptsReviewed', 'q56_oversightNotes']) && (
          <Section title="RN Oversight Review">
            {hasValue(data.q56_ordersReviewed) && <Field fieldKey="q56_ordersReviewed" label="Physician Orders Reviewed" value={data.q56_ordersReviewed} />}
            {hasValue(data.q56_marReviewed) && <Field fieldKey="q56_marReviewed" label="MAR Reviewed" value={data.q56_marReviewed} />}
            {hasValue(data.q56_equipReviewed) && <Field fieldKey="q56_equipReviewed" label="Adaptive Equipment Orders Reviewed" value={data.q56_equipReviewed} />}
            {hasValue(data.q56_apptsReviewed) && <Field fieldKey="q56_apptsReviewed" label="Medical Appointments Reviewed" value={data.q56_apptsReviewed} />}
            {hasValue(data.q56_oversightNotes) && <TextBlock fieldKey="q56_oversightNotes" label="Oversight Notes" value={data.q56_oversightNotes} />}
          </Section>
        )}

        {/* 16. Goals of Care (LPN/RN only) */}
        {isLpnRn && anyHasValue(data, [
          'q41_goalsDiscussed', 'q41_goal1Description', 'q41_goal1Progress', 'q41_goal1Notes',
          'q41_goal2Description', 'q41_goal2Progress', 'q41_goal2Notes',
          'q41_goal3Description', 'q41_goal3Progress', 'q41_goal3Notes',
          'q41_overallCarePlan', 'q41_goalsNotes',
        ]) && (
          <SectionBreakable title="Goals of Care">
            {hasValue(data.q41_goalsDiscussed) && <Field fieldKey="q41_goalsDiscussed" label="Goals Discussed" value={data.q41_goalsDiscussed} />}
            {[1, 2, 3].map((n) => {
              const desc = data[`q41_goal${n}Description`];
              const progress = data[`q41_goal${n}Progress`];
              const notes = data[`q41_goal${n}Notes`];
              if (!hasValue(desc) && !hasValue(progress) && !hasValue(notes)) return null;
              return (
                <View key={n}>
                  <Text style={s.subBlockLabel}>Goal {n}:</Text>
                  {hasValue(desc) && <Field label="Description" value={desc} />}
                  {hasValue(progress) && <Field label="Progress" value={progress} />}
                  {hasValue(notes) && <TextBlock label="Notes" value={notes} />}
                </View>
              );
            })}
            {hasValue(data.q41_overallCarePlan) && <TextBlock fieldKey="q41_overallCarePlan" label="Overall Status" value={data.q41_overallCarePlan} />}
            {hasValue(data.q41_goalsNotes) && <TextBlock fieldKey="q41_goalsNotes" label="Notes" value={data.q41_goalsNotes} />}
          </SectionBreakable>
        )}

        {/* 17. Communication */}
        {hasValue(data.q51_communication) && (
          <Section title="Communication">
            <TextBlock fieldKey="q51_communication" label="Summary" value={data.q51_communication} />
          </Section>
        )}

        {/* 18. Physician Notification (LPN/RN only) */}
        {isLpnRn && anyHasValue(data, [
          'q52_physicianNotify', 'q54_notificationTime', 'q53_physicianName',
          'q52_notifyMethod', 'q52_infoReported', 'q55_physicianOrders',
        ]) && (
          <SectionBreakable title="Physician Notification">
            <FieldRow>
              {hasValue(data.q52_physicianNotify) && <FieldCol><Field fieldKey="q52_physicianNotify" label="Notified" value={data.q52_physicianNotify} /></FieldCol>}
              {hasValue(data.q54_notificationTime) && <FieldCol><Field fieldKey="q54_notificationTime" label="Time" value={data.q54_notificationTime} /></FieldCol>}
            </FieldRow>
            <FieldRow>
              {hasValue(data.q53_physicianName) && <FieldCol><Field fieldKey="q53_physicianName" label="Name" value={data.q53_physicianName} /></FieldCol>}
              {hasValue(data.q52_notifyMethod) && <FieldCol><Field fieldKey="q52_notifyMethod" label="Method" value={data.q52_notifyMethod} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q52_infoReported) && <TextBlock fieldKey="q52_infoReported" label="Info Reported" value={data.q52_infoReported} />}
            {hasValue(data.q55_physicianOrders) && <TextBlock fieldKey="q55_physicianOrders" label="Response" value={data.q55_physicianOrders} />}
          </SectionBreakable>
        )}

        {/* 19. Family / Guardian Notification */}
        {anyHasValue(data, [
          'q52_familyNotified', 'q52_familyTime', 'q52_familyContactName',
          'q52_familyRelationship', 'q52_familyMethod', 'q52_familyFollowup',
          'q52_familyFollowupTime', 'q52_familyNotes',
        ]) && (
          <SectionBreakable title="Family / Guardian Notification">
            <FieldRow>
              {hasValue(data.q52_familyNotified) && <FieldCol><Field fieldKey="q52_familyNotified" label="Notified" value={data.q52_familyNotified} /></FieldCol>}
              {hasValue(data.q52_familyTime) && <FieldCol><Field fieldKey="q52_familyTime" label="Time" value={data.q52_familyTime} /></FieldCol>}
            </FieldRow>
            <FieldRow>
              {hasValue(data.q52_familyContactName) && <FieldCol><Field fieldKey="q52_familyContactName" label="Contact" value={data.q52_familyContactName} /></FieldCol>}
              {hasValue(data.q52_familyRelationship) && <FieldCol><Field fieldKey="q52_familyRelationship" label="Relationship" value={data.q52_familyRelationship} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q52_familyMethod) && <Field fieldKey="q52_familyMethod" label="Method" value={data.q52_familyMethod} />}
            <FieldRow>
              {hasValue(data.q52_familyFollowup) && <FieldCol><Field fieldKey="q52_familyFollowup" label="Follow-up" value={data.q52_familyFollowup} /></FieldCol>}
              {hasValue(data.q52_familyFollowupTime) && <FieldCol><Field fieldKey="q52_familyFollowupTime" label="Follow-up Time" value={data.q52_familyFollowupTime} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q52_familyNotes) && <TextBlock fieldKey="q52_familyNotes" label="Notes" value={data.q52_familyNotes} />}
          </SectionBreakable>
        )}

        {/* 20. Agency Supervisor Notification */}
        {anyHasValue(data, [
          'q52_supervisorNotified', 'q52_supervisorTime', 'q52_supervisorName',
          'q52_supervisorResponse', 'q52_incidentReportCompleted',
        ]) && (
          <SectionBreakable title="Agency Supervisor Notification">
            <FieldRow>
              {hasValue(data.q52_supervisorNotified) && <FieldCol><Field fieldKey="q52_supervisorNotified" label="Notified" value={data.q52_supervisorNotified} /></FieldCol>}
              {hasValue(data.q52_supervisorTime) && <FieldCol><Field fieldKey="q52_supervisorTime" label="Time" value={data.q52_supervisorTime} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q52_supervisorName) && <Field fieldKey="q52_supervisorName" label="Name" value={data.q52_supervisorName} />}
            {hasValue(data.q52_supervisorResponse) && <TextBlock fieldKey="q52_supervisorResponse" label="Response" value={data.q52_supervisorResponse} />}
            {hasValue(data.q52_incidentReportCompleted) && <Field fieldKey="q52_incidentReportCompleted" label="Incident Report" value={data.q52_incidentReportCompleted} />}
          </SectionBreakable>
        )}

        {/* 21. Incidents */}
        {anyHasValue(data, ['q56_incidents', 'q57_incidentDetails']) && (
          <Section title="Incidents">
            {hasValue(data.q56_incidents) && <Field fieldKey="q56_incidents" label="Type" value={data.q56_incidents} />}
            {hasValue(data.q57_incidentDetails) && <TextBlock fieldKey="q57_incidentDetails" label="Details" value={data.q57_incidentDetails} />}
          </Section>
        )}

        {/* === GROUP 7: Summary & Signature === */}
        <GroupHeader title="Summary & Signature" />

        {/* 22. End-of-Shift Handoff */}
        {anyHasValue(data, [
          'q60_oncomingCaregiver', 'q60_handoffTime', 'q60_verbalReport',
          'q60_conditionAtEnd', 'q60_endOfShiftNotes',
        ]) && (
          <SectionBreakable title="End-of-Shift Handoff">
            <FieldRow>
              {hasValue(data.q60_oncomingCaregiver) && <FieldCol><Field fieldKey="q60_oncomingCaregiver" label="Oncoming Caregiver" value={data.q60_oncomingCaregiver} /></FieldCol>}
              {hasValue(data.q60_handoffTime) && <FieldCol><Field fieldKey="q60_handoffTime" label="Handoff Time" value={data.q60_handoffTime} /></FieldCol>}
            </FieldRow>
            {hasValue(data.q60_verbalReport) && <Field fieldKey="q60_verbalReport" label="Verbal Report" value={data.q60_verbalReport} />}
            {hasValue(data.q60_conditionAtEnd) && <TextBlock fieldKey="q60_conditionAtEnd" label="Condition at End" value={data.q60_conditionAtEnd} />}
            {hasValue(data.q60_endOfShiftNotes) && <TextBlock fieldKey="q60_endOfShiftNotes" label="Notes" value={data.q60_endOfShiftNotes} />}
          </SectionBreakable>
        )}

        {/* 23. Follow-Up */}
        {anyHasValue(data, ['q58_followup', 'q60_nextShiftPlan']) && (
          <Section title="Follow-Up">
            {hasValue(data.q58_followup) && <TextBlock fieldKey="q58_followup" label="Care / Referrals" value={data.q58_followup} />}
            {hasValue(data.q60_nextShiftPlan) && <TextBlock fieldKey="q60_nextShiftPlan" label="Next Shift Plan" value={data.q60_nextShiftPlan} />}
          </Section>
        )}

        {/* 24. Clinical Summary */}
        {anyHasValue(data, ['q63_clinicalSummary', 'q64_carePlanStatus']) && (
          <Section title="Clinical Summary">
            {hasValue(data.q63_clinicalSummary) && (
              <View>
                <AmendedVersions fieldKey="q63_clinicalSummary" />
                <Text style={s.textBlockValue}>{data.q63_clinicalSummary}</Text>
              </View>
            )}
            {hasValue(data.q64_carePlanStatus) && <TextBlock fieldKey="q64_carePlanStatus" label="Care Plan Status" value={data.q64_carePlanStatus} />}
          </Section>
        )}

        {/* 25. Signature */}
        <Section title="Signature">
          <View style={s.signatureGrid}>
            <View style={{ flex: 1 }}>
              <Field fieldKey="q11_nurseName" label="Printed Name" value={data.q11_nurseName} />
              <Field fieldKey="q12_credential" label="Credential" value={isSupervisory && data.sv_credentialsPrinted ? data.sv_credentialsPrinted : data.q12_credential} />
              <Field fieldKey="q62_shiftEndDate" label="Date Signed" value={fmtDate(data.q62_shiftEndDate)} />
            </View>
            <View style={{ flex: 1 }}>
              {hasValue(data.q61_signature) ? (
                <View>
                  <Text style={s.signatureLabel}>Signature:</Text>
                  <Image src={data.q61_signature as string} style={{ width: 200, height: 75, marginTop: 4 }} />
                </View>
              ) : (
                <View style={{ marginTop: 30, paddingTop: 4, borderTopWidth: 1, borderTopColor: '#333', width: 250 }}>
                  <Text style={s.signatureLabel}>Signature</Text>
                </View>
              )}
            </View>
          </View>
        </Section>

        {/* 25b. RN Co-Signature — only for credentials that require one
            (HHA/CNA/LPN per settings; an RN written as "DNP, RN" is still an
            RN). Rendered even when pending so the printed PDF shows the
            compliance status at a glance, and always when a co-signature
            exists. `cosignedAt` reaches the renderer in multiple shapes
            (Timestamp / POJO / string), so `readCosignedDate` normalizes
            them — see the helper above. */}
        {(() => {
          const cosignedDate = readCosignedDate(data.cosignedAt);
          if (!cosignedDate && !credentialRequiresCosign(data.q12_credential, cosignRequiredCredentials)) return null;
          return (
            <Section title="RN Co-Signature">
              {cosignedDate ? (
                <View style={s.signatureGrid}>
                  <View style={{ flex: 1 }}>
                    <Field label="Printed Name" value={data.cosignedByName || ''} />
                    <Field label="Credential" value={data.cosignedCredential || 'RN'} />
                    <Field label="Date Signed" value={cosignedDate.toLocaleDateString('en-US')} />
                  </View>
                  <View style={{ flex: 1 }}>
                    {hasValue(data.cosignedSignature) ? (
                      <View>
                        <Text style={s.signatureLabel}>Signature:</Text>
                        <Image src={data.cosignedSignature as string} style={{ width: 200, height: 75, marginTop: 4 }} />
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : (
                <Text style={{ fontStyle: 'italic', color: '#555' }}>Pending RN review.</Text>
              )}
            </Section>
          );
        })()}

        {/* 27. Amendments & Audit Trail — edits made after the original
            submission. Append-only; the original entries are never removed.
            Rendered last and allowed to break across pages. */}
        {editHistory && editHistory.length > 0 && (
          <SectionBreakable title="Amendments & Audit Trail">
            <Text style={s.auditIntro}>
              Each corrected field is shown in place in the note above, struck through with the
              corrected value. This section lists who amended the note and why. Original entries are
              never deleted.
            </Text>
            {editHistory.map((e, i) => (
              <View key={i} style={s.auditEntry}>
                <View style={s.auditHead}>
                  <Text style={s.auditWho}>
                    {e.editedByName || 'Unknown editor'}
                    {e.editedByRole ? ` · ${e.editedByRole}` : ''}
                  </Text>
                  <Text style={s.auditWhen}>{e.editedAt}</Text>
                </View>
                {e.action ? (
                  <Text style={s.auditMeta}>
                    <Text style={s.auditMetaLabel}>Action: </Text>
                    {auditActionLabel(e.action)}
                  </Text>
                ) : null}
                {e.reason ? (
                  <Text style={s.auditMeta}>
                    <Text style={s.auditMetaLabel}>Reason for amendment: </Text>
                    {e.reason}
                  </Text>
                ) : null}
                {e.correctionNote ? (
                  <Text style={s.auditMeta}>
                    <Text style={s.auditMetaLabel}>Correction note: </Text>
                    {e.correctionNote}
                  </Text>
                ) : null}
                {/* Field-level changes now render in place in the note body,
                    struck through with the corrected value; no from/to table here. */}
              </View>
            ))}
          </SectionBreakable>
        )}

        <View style={s.footer} fixed>
          <Text>
            Confidential · {orgName} · This document contains protected health
            information (PHI)
          </Text>
        </View>

        <Text
          style={s.pageNumber}
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
          fixed
        />
      </Page>
    </Document>
  );
}
