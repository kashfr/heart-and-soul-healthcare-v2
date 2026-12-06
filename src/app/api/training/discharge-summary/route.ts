import { epicTrainingEnabled } from '@/lib/epicChart';
import { AdminAuthError, requireRole } from '@/lib/adminAuthGuard';
import { adminDb } from '@/lib/firebaseAdmin';
import { trainingPatient, type FiledTrainingSummary, type TrainingDischargeSummary } from '@/lib/dischargeSummaryTraining';

const summary: TrainingDischargeSummary = {
  id: 'example-discharge-001',
  patientId: trainingPatient.id,
  patientName: trainingPatient.name,
  recordNumber: trainingPatient.recordNumber,
  source: 'Example Hospital (fictional)',
  dischargeDate: '2026-05-14',
  signedBy: 'Taylor Example, MD (fictional)',
  status: 'Final',
  body: 'Hospital course: Riley was observed overnight following a fall and returned home with family.\n\nDischarge handoff: The hospital team reviewed the discharge packet with Riley and the family caregiver. Home nursing follow-up was requested.\n\nFollow-up: A primary care visit was scheduled for May 21.',
};

const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

function failure(error: unknown) {
  return error instanceof AdminAuthError
    ? reply({ error: error.message }, error.status)
    : reply({ error: 'The training chart is unavailable. Please try again.' }, 503);
}

// Each staff member practices independently. No client-supplied patient ID or
// document content can direct a training write into a clinical collection.
function trainingCopy(uid: string) {
  return adminDb().collection('dischargeTrainingCharts').doc(uid).collection('documents').doc(summary.id);
}

export async function GET(request: Request) {
  if (!epicTrainingEnabled) return reply({ error: 'Training chart is unavailable.' }, 404);
  try {
    const caller = await requireRole(request, ['nurse', 'supervisor', 'admin']);
    if (new URL(request.url).searchParams.get('source') === 'hospital') return reply({ summary });
    const copy = await trainingCopy(caller.uid).get();
    return reply({ filed: copy.exists ? copy.data() : null });
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request) {
  if (!epicTrainingEnabled) return reply({ error: 'Training chart is unavailable.' }, 404);
  try {
    const caller = await requireRole(request, ['nurse', 'supervisor', 'admin']);
    const ref = trainingCopy(caller.uid);
    const filed = await adminDb().runTransaction(async tx => {
      const existing = await tx.get(ref);
      if (existing.exists) return existing.data();
      const copy: FiledTrainingSummary = {
        summary,
        savedBy: caller.uid,
        savedAt: new Date().toISOString(),
      };
      tx.create(ref, copy);
      return copy;
    });
    return reply({ filed });
  } catch (error) {
    return failure(error);
  }
}
