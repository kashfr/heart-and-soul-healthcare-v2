import 'server-only';
import { FieldValue, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import { formatDateUS } from './dateFormat';
import { normalizeDateISO } from './clientDashboardShared';
import { HEALTHCARE_PLAN_CATEGORY } from './healthcarePlanReview';
import { planVersion } from './healthcarePlanReviewServer';
import { SERVICE_PLAN_DOC_CATEGORY, servicePlanStatus, needsServicePlanAction } from './servicePlanShared';
import { SERVICE_PLAN_REMINDER_SOON_DAYS } from './servicePlanReminders';
import { oversightReminders, pendingReaders, type FollowUpItem, type FollowUpPerson, type OversightReminder, type ReportedOversight } from './supervisorFollowUp';

function groupByClient(docs: QueryDocumentSnapshot[]) {
  const grouped = new Map<string, QueryDocumentSnapshot[]>();
  for (const doc of docs) {
    const id = doc.get('patientId');
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id)!.push(doc);
  }
  return grouped;
}

/** Deployment-specific client and user IDs stay outside source control. Invalid
 * configuration stops delivery instead of widening the recipient list. */
async function selectedOversightRecipients(): Promise<Map<string, string[]>> {
  const snap = await adminDb().collection('oversightReminderSettings').doc('routing').get();
  const value: unknown = snap.get('clients');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid oversight recipient configuration.');
  const routes = new Map<string, string[]>();
  for (const [clientId, ids] of Object.entries(value)) {
    if (!clientId || !Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id.length > 0)) {
      throw new Error('Invalid oversight recipient list.');
    }
    routes.set(clientId, ids);
  }
  return routes;
}

async function readOversight(today: string) {
  const db = adminDb();
  const [selected, reports, patients, users, forms, notes, authorizations] = await Promise.all([
    selectedOversightRecipients(),
    db.collection('reportedOversightVisits').get(),
    db.collection('patients').select('name', 'program', 'serviceLevel', 'serviceStartedOn', 'assignedNurseIds', 'active', 'archived', 'isTestAccount').get(),
    db.collection('users').select('displayName', 'name', 'role', 'credential', 'active', 'isTestAccount').get(),
    db.collection('patientDocuments').where('category', '==', 'RN Oversight').select('patientId', 'docDate', 'archived').get(),
    db.collection('progressNotes').where('noteType', '==', 'rn-oversight-visit').select('patientId', 'q6_dateofService', 'archivedAt', 'status').get(),
    db.collection('hoursAuthorizations').where('covers', '==', 'oversight').select('patientId', 'from', 'to').get(),
  ]);
  const people: FollowUpPerson[] = users.docs.filter(d => d.get('active') !== false && !d.get('isTestAccount')).map(d => ({
    id: d.id, name: d.get('displayName') || d.get('name') || 'Unnamed staff member', role: d.get('role'), credential: String(d.get('credential') || '').toUpperCase(),
  })).sort((a, b) => a.name.localeCompare(b.name));
  const clients = patients.docs.filter(d => d.get('name') && d.get('active') !== false && !d.get('archived') && !d.get('isTestAccount') && !(d.get('serviceStartedOn') > today)).map(d => ({
    id: d.id, name: String(d.get('name')), program: d.get('program'), serviceLevel: String(d.get('serviceLevel') || ''), started: String(d.get('serviceStartedOn') || ''),
    team: Array.isArray(d.get('assignedNurseIds')) ? d.get('assignedNurseIds') as string[] : [],
  }));
  const byForm = groupByClient(forms.docs.filter(d => !d.get('archived')));
  const byNote = groupByClient(notes.docs.filter(d => !d.get('archivedAt') && !['draft', 'archived'].includes(d.get('status'))));
  const byAuth = groupByClient(authorizations.docs);
  const byReport = groupByClient(reports.docs);
  const reminders = clients.flatMap(client => {
    const dates = [
      ...(byForm.get(client.id) || []).map(d => normalizeDateISO(d.get('docDate'))),
      ...(byNote.get(client.id) || []).map(d => normalizeDateISO(d.get('q6_dateofService'))),
    ];
    const authorizations = (byAuth.get(client.id) || []).map(d => ({ from: d.get('from'), to: d.get('to') }));
    const reports: ReportedOversight[] = (byReport.get(client.id) || []).map(d => ({
      visitDate: d.get('visitDate'), source: d.get('source'), recordedOn: d.get('recordedOn'),
      recordedByName: d.get('recordedByName'), revision: d.get('revision'),
    }));
    return oversightReminders(client, dates, authorizations, people, today, selected.get(client.id), reports);
  });
  return { clients, people, reminders };
}

export function oversightBellText(r: OversightReminder) {
  if (r.item.report) return r.item.client + ' · Visit reported for ' + formatDateUS(r.item.report.visitDate)
    + '. Oversight note pending. Please coordinate with the visiting RN to confirm and file the note.';
  return r.item.client + ' · ' + r.item.status + '. No RN oversight visit documented for the month ending ' + formatDateUS(r.item.due) + '.';
}

export async function supervisorFollowUp(today: string) {
  const db = adminDb();
  const [{ clients, people, reminders }, documents, plans] = await Promise.all([
    readOversight(today),
    db.collection('patientDocuments').where('category', 'in', [SERVICE_PLAN_DOC_CATEGORY, HEALTHCARE_PLAN_CATEGORY])
      .select('category', 'patientId', 'docDate', 'archived', 'replacedAt', 'storagePath', 'title', 'fileName').get(),
    db.collection('servicePlans').select('patientId', 'signedDate', 'createdAt').get(),
  ]);
  const byDocument = groupByClient(documents.docs.filter(d => !d.get('archived')));
  const byPlan = groupByClient(plans.docs);
  const items: FollowUpItem[] = reminders.map(r => r.item);
  await Promise.all(clients.map(async client => {
    const docs = byDocument.get(client.id) || [];
    const dates = docs.filter(d => d.get('category') === SERVICE_PLAN_DOC_CATEGORY).map(d => d.get('docDate'));
    const latest = byPlan.get(client.id)?.sort((a, b) => String(b.get('signedDate')).localeCompare(String(a.get('signedDate')))
      || (b.get('createdAt')?.toMillis() || 0) - (a.get('createdAt')?.toMillis() || 0))[0];
    if (latest) {
      dates.push(latest.get('signedDate'));
      const reviews = await latest.ref.collection('reviews').select('reviewedDate').get();
      for (const review of reviews.docs) dates.push(review.get('reviewedDate'));
    }
    const plan = servicePlanStatus(null, today, SERVICE_PLAN_REMINDER_SOON_DAYS, dates.filter(d => d && d <= today));
    const base = '/admin/clients/' + encodeURIComponent(client.id);
    if (needsServicePlanAction(plan.stage)) items.push({
      id: 'service-' + client.id, client: client.name, patientId: client.id, category: 'service', due: plan.dueISO,
      status: plan.stage === 'none' ? 'Missing' : plan.stage === 'overdue' ? 'Overdue' : plan.dueISO === today ? 'Due today' : 'Due soon',
      detail: plan.stage === 'none' ? 'No service plan on file' : 'Service plan review', href: base + '?tab=serviceplan', priority: plan.stage === 'overdue' ? 0 : 3,
    });
    const revised = docs.filter(d => d.get('category') === HEALTHCARE_PLAN_CATEGORY && d.get('replacedAt') && d.get('storagePath'));
    if (!revised.length) return;
    const receipts = await db.collection('healthcarePlanReviews').where('patientId', '==', client.id)
      .select('documentId', 'version', 'nurseId', 'reviewedAt').get();
    for (const doc of revised) {
      const version = planVersion(doc.get('storagePath'));
      const acknowledged = new Set<string>(receipts.docs.filter(d => d.get('documentId') === doc.id && d.get('version') === version && d.get('reviewedAt')).map(d => d.get('nurseId')));
      const missing = pendingReaders(client.team, people, acknowledged);
      if (missing.length) items.push({
        id: 'hcp-' + doc.id, patientId: client.id, client: client.name, category: 'hcp', due: '', status: 'Pending review',
        detail: (doc.get('title') || doc.get('fileName') || 'Revised healthcare plan') + ' · ' + missing.map(p => p.name).join(', '),
        href: base + '?tab=documents', priority: 4,
      });
    }
  }));
  items.sort((a, b) => a.priority - b.priority || a.due.localeCompare(b.due) || a.client.localeCompare(b.client) || a.id.localeCompare(b.id));
  return { today, items, alerts: reminders.map(r => ({
    id: r.item.id, text: oversightBellText(r), href: r.item.href, coverage: r.coverage,
    recipients: r.recipients.map(({ id, name }) => ({ id, name })),
  })) };
}

/** Called only by the authenticated morning job. Deterministic creates keep retries and concurrent runs from sending duplicate bells. */
export async function sendOversightBells(today: string) {
  const { reminders } = await readOversight(today);
  const db = adminDb();
  let sent = 0;
  for (const reminder of reminders) {
    for (const recipient of reminder.recipients) {
      const report = reminder.item.report;
      const week = report ? Math.floor((Date.parse(today) - Date.parse(report.recordedOn)) / 604800000) : 0;
      const stageKey = report ? 'documentation-' + report.revision + '-' + week : reminder.stage;
      const id = [reminder.item.id, stageKey, recipient.id].join('__');
      try {
        await db.collection('notifications').doc(id).create({
          userId: recipient.id, kind: 'monthly-oversight', text: oversightBellText(reminder), href: reminder.item.href,
          createdAt: FieldValue.serverTimestamp(), readAt: null,
        });
        sent++;
      } catch (error) {
        if ((error as { code?: number }).code !== 6) throw error;
      }
    }
  }
  return sent;
}
