import 'server-only';
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import { FHIR_BASE } from './camilaNotes';
import { EpicReadError } from './epicSandboxReader';
import type { readEpicChart } from './epicChartReader';
import type { AuthedCaller } from './adminAuthGuard';

const digest = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const normalized = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');

export async function fileEpicChart(source: Awaited<ReturnType<typeof readEpicChart>>, target: string | null, caller: AuthedCaller) {
  const db = adminDb();
  const patients = db.collection('patients');
  const issuerLink = db.collection('epicPatientLinks').doc(digest([FHIR_BASE, source.patientId]));
  const newChart = patients.doc();
  const filedAt = new Date().toISOString();
  const filedBy = caller.profile.displayName || caller.email || caller.uid;
  return db.runTransaction(async tx => {
    const linkedId = (await tx.get(issuerLink)).get('chartId') as string | undefined;
    if (target && linkedId && linkedId !== target) throw new EpicReadError('This Epic patient is linked to a different client chart.');
    const chartId = target ?? linkedId;
    const chart = chartId ? patients.doc(chartId) : newChart;
    const binding = db.collection('epicChartLinks').doc(chart.id);
    const [local, previous] = await tx.getAll(chart, binding);
    if (previous.exists && (previous.get('patientId') !== source.patientId || previous.get('issuer') !== FHIR_BASE)) {
      throw new EpicReadError('This client chart is linked to a different Epic patient.');
    }
    const creating = !target && !linkedId;
    if (!creating && (!local.exists || local.get('dob') !== source.dob || normalized(local.get('name') || '') !== normalized(source.name))) {
      throw new EpicReadError('The Epic name or birth date differs from the selected chart. Nothing was filed.');
    }
    const counter = db.collection('counters').doc('patients');
    let nextNumber = 0;
    if (!linkedId) {
      const sameDob = await tx.get(patients.where('dob', '==', source.dob));
      if (sameDob.docs.some(doc => doc.id !== chart.id && normalized(doc.get('name') || '') === normalized(source.name))) {
        throw new EpicReadError(creating ? 'A client with this name and birth date already exists. Start the import from that client’s Documents tab.' : 'More than one chart matches this patient. Resolve the duplicate before importing.');
      }
    }
    if (creating) {
      nextNumber = Number((await tx.get(counter)).get('nextRecordNumber') ?? 1);
      if (!Number.isSafeInteger(nextNumber) || nextNumber < 1) throw new EpicReadError('The portal could not assign a chart number.');
    }
    // An identical re-import reuses its copy. Changed content remains a separate, attributable version.
    const refs = source.notes.map(n => chart.collection('epicNotes').doc(digest([FHIR_BASE, source.patientId, n.documentId,
      n.attachmentId, n.title, n.documentDate, n.format, n.body])));
    const existing = await tx.getAll(...refs);
    let added = 0;
    for (const [i, snap] of existing.entries()) {
      if (snap.exists) continue;
      tx.create(snap.ref, { ...source.notes[i], issuer: FHIR_BASE, epicPatientId: source.patientId,
        filedAt, filedBy, filedByUid: caller.uid });
      added++;
    }
    if (creating) {
      tx.create(chart, { name: source.name, dob: source.dob, mrn: String(nextNumber).padStart(6, '0'), diagnosis: '',
        street: '', city: '', state: '', zip: '', assignedNurseIds: [], createdAt: FieldValue.serverTimestamp() });
      tx.set(counter, { nextRecordNumber: nextNumber + 1 }, { merge: true });
    }
    if (!linkedId) tx.create(issuerLink, { chartId: chart.id });
    const history = binding.collection('imports');
    const receipt = history.doc();
    const lastImport = { filedAt, filedBy, added, alreadyFiled: existing.length - added, omitted: source.omitted, uid: caller.uid };
    // Older training charts kept only the latest import. Preserve it on the first new filing.
    const legacy = previous.get('lastImport');
    if (legacy?.filedAt && !previous.get('lastImportId')) tx.create(history.doc('legacy'), legacy);
    tx.create(receipt, lastImport);
    tx.set(binding, { issuer: FHIR_BASE, patientId: source.patientId, lastImport, lastImportId: receipt.id });
    return { chartId: chart.id };
  });
}
