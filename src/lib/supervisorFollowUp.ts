import { rnOversightExpected } from './programVisitRules';
import { formatDateUS } from './dateFormat';
import { addDaysISO } from './servicePlanShared';
import { monthEndISO, RN_VISIT_NUDGE_DAY } from './shiftHours';

export interface FollowUpPerson {
  id: string;
  name: string;
  role: string;
  credential: string;
}

export interface ReportedOversight {
  visitDate: string;
  source: string;
  recordedOn: string;
  recordedByName: string;
  revision: string;
}

export interface FollowUpItem {
  report?: ReportedOversight;
  id: string;
  client: string;
  patientId: string;
  category: 'oversight' | 'service' | 'hcp';
  status: string;
  detail: string;
  due: string;
  href: string;
  priority: number;
}

export interface OversightReminder {
  item: FollowUpItem;
  recipients: FollowUpPerson[];
  stage: 'upcoming' | 'urgent' | 'overdue' | 'documentation';
  coverage: 'selected' | 'assigned' | 'supervisors';
}

export function oversightReminders(
  client: { id: string; name: string; program?: string; serviceLevel: string; started: string; team: string[] },
  evidenceDates: string[],
  monthlyAuthorizations: { from: string; to: string }[],
  people: FollowUpPerson[],
  today: string,
  selectedIds?: string[],
  reports: ReportedOversight[] = [],
): OversightReminder[] {
  const dates = evidenceDates.filter(date => date && date <= today).sort();
  const started = client.started || [dates[0], ...reports.map(r => r.visitDate)].filter(Boolean).sort()[0];
  if (!started || started > today) return [];
  const thisMonth = today.slice(0, 7);
  const previous = addDaysISO(thisMonth + '-01', -1).slice(0, 7);
  const nurses = people.filter(p => p.credential === 'RN' && ['nurse', 'supervisor', 'admin'].includes(p.role));
  const assigned = nurses.filter(p => client.team.includes(p.id));
  const coverage = selectedIds !== undefined ? 'selected' : assigned.length ? 'assigned' : 'supervisors';
  // Selecting reminder recipients never grants chart access. Supervisors already
  // have access; a regular nurse must also still belong to this care team.
  const recipients = selectedIds !== undefined
    ? nurses.filter(p => selectedIds.includes(p.id) && (p.role !== 'nurse' || client.team.includes(p.id)))
    : assigned.length ? assigned : nurses.filter(p => p.role === 'supervisor');
  const rows: OversightReminder[] = [];
  const byMonth = new Map(reports.map(report => [report.visitDate.slice(0, 7), report]));
  for (const month of new Set([previous, thisMonth, ...byMonth.keys()])) {
    const due = monthEndISO(month);
    const report = byMonth.get(month);
    if (report) {
      if (dates.includes(report.visitDate)) continue;
      rows.push({
        stage: 'documentation', recipients, coverage,
        item: {
          id: 'oversight-' + client.id + '-' + month, patientId: client.id, client: client.name,
          category: 'oversight', due, status: 'Note pending', priority: 1, report,
          detail: 'Visit reported for ' + formatDateUS(report.visitDate) + ' by ' + report.source,
          href: '/admin/clients/' + encodeURIComponent(client.id) + '?tab=documents',
        },
      });
      continue;
    }
    if (started > due || dates.some(date => date.startsWith(month))) continue;
    const authorized = monthlyAuthorizations.some(a => a.from <= due && a.to >= month + '-01');
    if (!rnOversightExpected({ program: client.program, serviceLevel: client.serviceLevel, hasOversightAuthorization: authorized })) continue;
    if (month === thisMonth && Number(today.slice(8)) <= RN_VISIT_NUDGE_DAY) continue;
    const stage = due < today ? 'overdue' : addDaysISO(today, 2) >= due ? 'urgent' : 'upcoming';
    const status = due === today ? 'Due today' : stage === 'overdue' ? 'Overdue' : stage === 'urgent' ? 'Month closing' : 'Due this month';
    rows.push({
      stage, recipients, coverage,
      item: {
        id: 'oversight-' + client.id + '-' + month, client: client.name, patientId: client.id,
        category: 'oversight', due, status, priority: stage === 'overdue' ? 0 : stage === 'urgent' ? 1 : 2,
        detail: 'No monthly RN oversight visit documented',
        href: '/admin/clients/' + encodeURIComponent(client.id) + '?tab=documents',
      },
    });
  }
  return rows;
}

export function pendingReaders(team: string[], people: FollowUpPerson[], acknowledged: Set<string>) {
  return people.filter(p => team.includes(p.id) && !acknowledged.has(p.id)
    && (p.role === 'nurse' || p.role === 'supervisor' || (p.role === 'admin' && !!p.credential)));
}
