// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FHIR_BASE } from './camilaNotes';
import { fileEpicChart } from './epicChartStore';
import { readEpicChart } from './epicChartReader';
import type { AuthedCaller } from './adminAuthGuard';

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock('./firebaseAdmin', () => ({ adminDb: getDb }));
vi.mock('server-only', () => ({}));
const caller = { uid: 'staff', profile: { displayName: 'Training Admin' } } as AuthedCaller;

function memoryDb() {
  let autoId = 0;
  const docs = new Map<string, Record<string, unknown>>();
  const ref = (path: string) => ({
    id: path.split('/').pop()!, path,
    collection: (name: string) => collection(path + '/' + name),
  });
  const collection = (path: string) => ({
    doc: (id = path === 'patients' ? 'new-chart' : 'auto-' + ++autoId) => ref(path + '/' + id),
    where: (field: string, _op: string, value: unknown) => ({
      docs: [...docs].filter(([p, v]) => p.startsWith(path + '/') && p.split('/').length === 2 && v[field] === value).map(([p]) => snapshot(ref(p))),
    }),
  });
  const snapshot = (r: ReturnType<typeof ref>) => ({ ref: r, id: r.id, exists: docs.has(r.path), get: (field: string) => docs.get(r.path)?.[field] });
  const tx = {
    get: async (r: ReturnType<typeof ref> | { docs: unknown[] }) => 'docs' in r ? r : snapshot(r),
    getAll: async (...refs: ReturnType<typeof ref>[]) => refs.map(snapshot),
    create: (r: ReturnType<typeof ref>, v: Record<string, unknown>) => { if (docs.has(r.path)) throw Error('Duplicate'); docs.set(r.path, v); },
    set: (r: ReturnType<typeof ref>, v: Record<string, unknown>) => docs.set(r.path, v),
  };
  getDb.mockReturnValue({ collection, runTransaction: (run: (t: typeof tx) => unknown) => run(tx) });
  return docs;
}

describe('chart imports', () => {
  const source = { patientId: 'external-patient', name: 'Training Patient', dob: '2000-01-01', omitted: 0,
    notes: [{ documentId: 'doc', attachmentId: 'attachment', title: 'Visit note', documentDate: '', format: 'text/plain' as const, body: 'Original text' }] };
  it('files a live copy, reuses the chart and preserves both versions when the source changes', async () => {
    const docs = memoryDb();
    await fileEpicChart(source, null, caller);
    await fileEpicChart(source, null, caller);
    expect(docs.get('patients/new-chart')?.mrn).toBe('000001');
    const copies = () => [...docs.keys()].filter(k => k.includes('/epicNotes/'));
    expect(copies()).toHaveLength(1);
    await fileEpicChart({ ...source, notes: [{ ...source.notes[0], body: 'Corrected text' }] }, 'new-chart', caller);
    expect(copies()).toHaveLength(2);
    const receipts = [...docs.entries()].filter(([key]) => key.startsWith('epicChartLinks/new-chart/imports/')).map(([, value]) => value);
    expect(receipts).toHaveLength(3);
    expect(receipts[1]).toMatchObject({ added: 0, alreadyFiled: 1, omitted: 0, filedBy: 'Training Admin' });
    expect(docs.get(copies()[0])).toMatchObject({ body: 'Original text', filedByUid: 'staff', issuer: FHIR_BASE });
    await expect(fileEpicChart(source, 'other-chart', caller)).rejects.toThrow('different client chart');
  });
  it('preserves the last filing from before import history was available', async () => {
    const docs = memoryDb();
    await fileEpicChart(source, null, caller);
    const path = 'epicChartLinks/new-chart';
    const previous = { filedAt: '2025-06-01T00:00:00Z', added: 1, alreadyFiled: 0, omitted: 0, uid: 'staff' };
    docs.set(path, { issuer: FHIR_BASE, patientId: source.patientId, lastImport: previous });
    await fileEpicChart(source, 'new-chart', caller);
    await fileEpicChart(source, 'new-chart', caller);
    expect(docs.get(path + '/imports/legacy')).toEqual(previous);
  });
  it('requires an unambiguous name and birth date before attaching to an existing chart', async () => {
    const docs = memoryDb();
    docs.set('patients/one', { name: source.name, dob: '1980-01-01' });
    await expect(fileEpicChart(source, 'one', caller)).rejects.toThrow('birth date');
    docs.set('patients/one', { name: source.name, dob: source.dob });
    await expect(fileEpicChart(source, null, caller)).rejects.toThrow('already exists');
    docs.set('patients/two', { name: source.name, dob: source.dob });
    await expect(fileEpicChart(source, 'one', caller)).rejects.toThrow('More than one');
    docs.delete('patients/two');
    await expect(fileEpicChart(source, 'one', caller)).resolves.toEqual({ chartId: 'one' });
  });
  it('imports a current note for any authorized test patient and ignores records for another patient', async () => {
    const patientId = 'test-person';
    const doc = { resourceType: 'DocumentReference', id: 'example', status: 'current',
      subject: { reference: 'Patient/' + patientId }, content: [{ attachment: { title: 'New note', url: 'Binary/new', contentType: 'text/plain' } }] };
    const read = vi.fn().mockResolvedValueOnce(Response.json({ resourceType: 'Patient', id: patientId,
      name: [{ family: 'Patient', given: ['Training'] }], birthDate: source.dob }))
      .mockResolvedValueOnce(Response.json({ resourceType: 'Bundle', entry: [{ resource: doc },
        { resource: { ...doc, subject: { reference: 'Patient/other' } } }] }))
      .mockResolvedValueOnce(new Response('Epic note', { headers: { 'content-type': 'text/plain' } }));
    const chart = await readEpicChart({ patientId, read });
    expect(chart.notes).toHaveLength(1);
    expect(chart.notes[0]).toMatchObject({ title: 'New note', body: 'Epic note' });
    expect(read).toHaveBeenCalledTimes(3);
  });
});
