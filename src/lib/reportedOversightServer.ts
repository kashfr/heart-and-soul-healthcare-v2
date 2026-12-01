import 'server-only';
import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import { AdminAuthError, type AuthedCaller } from './adminAuthGuard';
import { documentDateError } from './documentDate';

export async function recordOversightReport(body: unknown, actor: AuthedCaller, today: string) {
  if (!body || typeof body !== 'object') throw new AdminAuthError(400, 'Enter a report.');
  const { patientId, month, visitDate, source, previousRevision } = body as Record<string, unknown>;
  if (typeof patientId !== 'string' || !/^[\w-]{1,128}$/.test(patientId) ||
      typeof visitDate !== 'string' || documentDateError(visitDate, today) || month !== visitDate.slice(0, 7)) {
    throw new AdminAuthError(400, 'Choose a past or current visit date within the follow-up month.');
  }
  if (typeof source !== 'string' || !source.trim() || source.trim().length > 100 || typeof previousRevision !== 'string') {
    throw new AdminAuthError(400, 'Enter the name of the person who reported the visit.');
  }
  const db = adminDb();
  const ref = db.collection('reportedOversightVisits').doc(patientId + '__' + month);
  const revision = randomUUID();
  const report = {
    patientId, month, visitDate, source: source.trim(), revision,
    recordedOn: today, recordedAt: FieldValue.serverTimestamp(),
    recordedBy: actor.uid, recordedByName: actor.profile.displayName || actor.uid,
  };
  await db.runTransaction(async tx => {
    const [patient, prior] = await tx.getAll(db.collection('patients').doc(patientId), ref);
    if (!patient.exists) throw new AdminAuthError(404, 'Client record unavailable.');
    if (patient.get('serviceStartedOn') > visitDate) throw new AdminAuthError(400, 'Visit date precedes the start of service.');
    if (prior.get('visitDate') === visitDate && prior.get('source') === report.source) return;
    if ((prior.get('revision') || '') !== previousRevision) {
      throw new AdminAuthError(409, 'This report changed. Refresh the dashboard before editing it.');
    }
    tx.set(ref, report);
    tx.create(ref.collection('history').doc(revision), report);
  });
}
