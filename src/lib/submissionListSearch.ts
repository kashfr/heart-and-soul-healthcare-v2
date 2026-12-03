import { needsCosign } from './cosignClient';
import { listHours, listHourTotals, type ListBilling } from './submissionListHours';
import type { SubmissionSummary } from './submissions';
import type { AppSettings } from './settings';
import { listIndexFields, listVitalFields } from './submissionSummary';
import { SHIFT_CHANGE_YES_NO_KEYS } from './shiftChange';

export function listFilters(params: URLSearchParams, settings: AppSettings) {
  return {
    scope: params.get('view') || settings.submissions.defaultScope,
    sortParam: params.get('sort') || settings.submissions.defaultSort,
    dirParam: params.get('dir') || settings.submissions.defaultDir,
    q: (params.get('q') ?? '').trim().toLowerCase(),
    nurseParam: params.get('nurse'), clientParam: params.get('client'), credParam: params.get('cred'),
    rangeFrom: params.get('from') || '', rangeTo: params.get('to') || '',
    flagAbnormal: params.get('abn') === '1', flagIncident: params.get('inc') === '1',
    flagPhysNotified: params.get('phy') === '1', flagNeedsCosign: params.get('cosign') === '1',
    flagHospitalEr: params.get('hosp') === '1', flagMedChange: params.get('med') === '1', flagOpen: params.get('flag') === '1',
  };
}
export function searchFields(filters: ReturnType<typeof listFilters>) {
  const flags = filters.sortParam === 'flags';
  return [...listIndexFields,
    ...(filters.q ? ['q10_primaryDiagnosis'] : []),
    ...(flags || filters.flagAbnormal ? listVitalFields : []),
    ...(flags || filters.flagIncident ? ['q56_incidents', 'q57_incidentDetails'] : []),
    ...(flags || filters.flagPhysNotified ? ['q52_physicianNotify'] : []),
    ...(flags || filters.flagNeedsCosign ? ['status', 'cosignedAt'] : []),
    ...(flags || filters.flagHospitalEr || filters.flagMedChange ? SHIFT_CHANGE_YES_NO_KEYS : []),
    ...(flags ? ['clarification.status', 'clarification.kind', 'clarification.blocksNotes'] :
      filters.flagOpen ? ['clarification.status'] : []),
  ];
}
const CREDENTIAL_RANK: Record<string, number> = { RN: 0, LPN: 1, CNA: 2, HHA: 3 };
function credentialRank(c: string): number {
  return CREDENTIAL_RANK[(c || '').toUpperCase()] ?? 9;
}

export function searchSubmissionHistory(rows: SubmissionSummary[], filters: ReturnType<typeof listFilters>,
  nurseUid: string | null, requiredCosignCreds: readonly string[], billing: ListBilling | null) {
  const { scope, q, sortParam, dirParam, credParam, nurseParam, clientParam, flagAbnormal, flagIncident,
    flagPhysNotified, flagNeedsCosign, flagHospitalEr, flagMedChange, flagOpen, rangeFrom, rangeTo } = filters;
  const rangeActive = !!(rangeFrom || rangeTo);
  const hours = listHours(billing, rangeFrom, rangeTo);
  const cosignCreds = new Set(requiredCosignCreds);
  const archived = (s: SubmissionSummary) => (nurseUid ? s.nurseArchivedAt : s.archivedAt) != null;
  const team = (s: SubmissionSummary) => !!nurseUid && !archived(s) && !!s.nurseId && s.nurseId !== nurseUid;
  const activeCount = rows.filter(s => !archived(s)).length;
  const archivedCount = rows.length - activeCount;
  const teamCount = rows.filter(team).length;
  const matches = rows.filter((s) => {
    if (q) {
      const hay =
        `${s.clientName} ${s.nurseName} ${s.diagnosis} ${s.dateOfService}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (credParam && s.credential !== credParam) return false;
    if (nurseParam && s.nurseName !== nurseParam) return false;
    if (clientParam && s.clientName !== clientParam) return false;
    if (flagAbnormal && !s.hasAbnormalVitals) return false;
    if (flagIncident && !s.hasIncident) return false;
    if (flagPhysNotified && !s.physicianNotified) return false;
    if (flagNeedsCosign && !needsCosign(s, cosignCreds)) return false;
    if (flagHospitalEr && !(s.hospitalAdmission || s.erUrgentCare)) return false;
    if (flagMedChange && !s.medChangeReported) return false;
    if (flagOpen && s.clarificationStatus !== 'open') return false;
    if (rangeActive && !hours.noteTouchesRange(s)) return false;
    return true;
  });
  const archivedMatches = matches.filter(archived).length;
  const sorted = matches.filter(s => scope === 'all' || (scope === 'team' ? team(s) : archived(s) === (scope === 'archived')));
  const flagCount = (s: SubmissionSummary) => [
    s.hasCriticalVitals || s.hasAbnormalVitals,
    s.hasIncident,
    s.physicianNotified,
    s.hospitalAdmission || s.erUrgentCare,
    s.medChangeReported,
    needsCosign(s, cosignCreds),
    s.clarificationStatus === 'open',
    s.clarificationBlocksNotes,
  ].filter(Boolean).length;
  sorted.sort((a, b) => {
    let av: string | number | null = '';
    let bv: string | number | null = '';
    if (sortParam === 'submittedAt') {
      av = a.submittedAt?.getTime() ?? 0;
      bv = b.submittedAt?.getTime() ?? 0;
    } else if (sortParam === 'dateOfService') {
      av = a.dateISO;
      bv = b.dateISO;
    } else if (sortParam === 'clientName') {
      av = a.clientName.toLowerCase();
      bv = b.clientName.toLowerCase();
    } else if (sortParam === 'hours') {
      av = hours.rowHours(a) ?? -1;
      bv = hours.rowHours(b) ?? -1;
    } else if (sortParam === 'credential') {
      // Skill order (RN, LPN, CNA, HHA), not alphabetical.
      av = credentialRank(a.credential);
      bv = credentialRank(b.credential);
    } else if (sortParam === 'flags') {
      av = flagCount(a);
      bv = flagCount(b);
    } else {
      av = a.nurseName.toLowerCase();
      bv = b.nurseName.toLowerCase();
    }
    if (av < bv) return dirParam === 'asc' ? -1 : 1;
    if (av > bv) return dirParam === 'asc' ? 1 : -1;
    return b.dateISO.localeCompare(a.dateISO) || (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0) || a.id.localeCompare(b.id);
  });
  return {
    ids: sorted.map(row => row.id), activeCount, archivedCount, teamCount,
    nurseOptions: Array.from(new Set(rows.map(s => s.nurseName).filter(Boolean))).sort(),
    clientOptions: Array.from(new Set(rows.map(s => s.clientName).filter(Boolean))).sort(),
    crossScopeCounts: { active: matches.length - archivedMatches, archived: archivedMatches, total: matches.length },
    hoursStats: billing ? listHourTotals(sorted, hours) : null,
    billing,
  };
}
export type SubmissionSearchResult = ReturnType<typeof searchSubmissionHistory>;
