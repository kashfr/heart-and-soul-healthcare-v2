import { formatDateUS } from './dateFormat';
import { describeRange } from './dateRange';
import { fmtH, fmtUnits } from './shiftHours';
import { SUPERVISORY_NOTE_TYPE } from './supervisoryVisit';
import type { SubmissionSummary } from './submissions';
import type { listHours, listHourTotals } from './submissionListHours';

function csvCell(v: string | number): string {
  const str = String(v ?? '');
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function submissionHoursCsv(sorted: SubmissionSummary[], hoursStats: ReturnType<typeof listHourTotals>,
  hours: ReturnType<typeof listHours>, rangeFrom: string, rangeTo: string, timeZone: string) {
  const { rowHours, rowUnits, rowDollars } = hours;
  const header = [
    'Date of service', 'Client', 'Nurse', 'Credential', 'Note type', 'Start', 'End date', 'End',
    'Total hours', 'Shift hours in range', 'RN oversight hours in range', 'Units in range', 'Amount in range', 'Submitted at', 'Note ID',
  ];
  const lines = [header.join(',')];
  for (const s of sorted) {
    const h = rowHours(s);
    const rn = s.noteType === 'rn-oversight-visit';
    lines.push([
      s.dateOfService,
      s.clientName,
      s.nurseName,
      s.credential,
      rn ? 'RN oversight visit' : s.noteType === SUPERVISORY_NOTE_TYPE ? 'Home supervisory visit' : 'Shift note',
      s.shiftStart,
      formatDateUS(s.shiftEndDate),
      s.shiftEnd,
      s.totalHours,
      h == null || rn ? '' : fmtH(h),
      h == null || !rn ? '' : fmtH(h),
      h == null ? '' : fmtUnits(rowUnits(s)),
      (() => { const d = rowDollars(s); return d == null ? '' : d.toFixed(2); })(),
      s.submittedAt ? s.submittedAt.toLocaleString('en-US', { timeZone }) : '',
      s.id,
    ].map(csvCell).join(','));
  }
  lines.push('');
  lines.push(['Shift hours', fmtH(hoursStats.hours)].join(','));
  lines.push(['Shifts', String(hoursStats.shifts)].join(','));
  lines.push(['RN oversight hours', fmtH(hoursStats.rnHours)].join(','));
  lines.push(['RN visits', String(hoursStats.visits)].join(','));
  lines.push(['Shift units', fmtUnits(hoursStats.units)].join(','));
  lines.push(['RN oversight units', fmtUnits(hoursStats.rnUnits)].join(','));
  lines.push(['Shift amount', hoursStats.dollars == null ? 'n/a (missing rate)' : hoursStats.dollars.toFixed(2)].join(','));
  lines.push(['RN oversight amount', hoursStats.rnDollars == null ? 'n/a (missing rate)' : hoursStats.rnDollars.toFixed(2)].join(','));
  lines.push(['Range', describeRange({ fromISO: rangeFrom, toISO: rangeTo })].join(','));
  return lines.join('\n');
}
