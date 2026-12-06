import { AdminAuthError, requireRole } from '@/lib/adminAuthGuard';
import { epicTrainingEnabled, validChartId } from '@/lib/epicChart';
import { adminDb } from '@/lib/firebaseAdmin';

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!epicTrainingEnabled) return reply({ error: 'Epic training is unavailable.' }, 404);
    const caller = await requireRole(req, ['admin', 'supervisor', 'nurse']);
    const { id } = await context.params;
    if (!validChartId(id)) return reply({ error: 'Invalid chart.' }, 400);
    const db = adminDb();
    const chart = db.collection('patients').doc(id);
    const patient = await chart.get();
    if (!patient.exists || (caller.role === 'nurse' && !patient.get('assignedNurseIds')?.includes(caller.uid))) {
      return reply({ error: 'This chart is unavailable.' }, 403);
    }
    const records = chart.collection('epicNotes');
    const noteId = new URL(req.url).searchParams.get('note');
    if (noteId !== null) {
      if (!/^[a-f0-9]{64}$/.test(noteId)) return reply({ error: 'Invalid note.' }, 400);
      const note = await records.doc(noteId).get();
      if (!note.exists) return reply({ error: 'Note unavailable.' }, 404);
      return reply({ body: note.get('body'), format: note.get('format') });
    }
    const link = db.collection('epicChartLinks').doc(id);
    const [list, binding, history] = await Promise.all([
      records.select('title', 'documentDate', 'filedAt', 'filedBy').get(),
      link.get(),
      caller.role === 'admin'
        ? link.collection('imports').orderBy('filedAt', 'desc').limit(20).select('filedAt', 'filedBy', 'added', 'alreadyFiled', 'omitted').get()
        : null,
    ]);
    const lastImport = binding.get('lastImport') ?? null;
    const imports = history?.docs.map(d => ({ ...d.data(), id: d.id })) ?? [];
    if (caller.role === 'admin' && !imports.length && lastImport) imports.push({ ...lastImport, id: 'legacy' });
    return reply({ notes: list.docs.map(d => ({ id: d.id, ...d.data() })), lastImport, imports });
  } catch (error) {
    return error instanceof AdminAuthError ? reply({ error: error.message }, error.status) : reply({ error: 'Unable to load Epic records.' }, 503);
  }
}
