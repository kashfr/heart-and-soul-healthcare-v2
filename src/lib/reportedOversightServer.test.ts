// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { AuthedCaller } from './adminAuthGuard';
import { recordOversightReport } from './reportedOversightServer';

vi.mock('server-only', () => ({}));
const { getAll, set, create } = vi.hoisted(() => ({ getAll: vi.fn(), set: vi.fn(), create: vi.fn() }));
vi.mock('./firebaseAdmin', () => {
  const collection = (collectionName: string) => ({ doc: (id: string) => ({
    id, collection: (nested: string) => collection(collectionName + '/' + id + '/' + nested),
  }) });
  return { adminDb: () => ({ collection, runTransaction: (run: Function) => run({ getAll, set, create }) }) };
});

const actor = { uid: 'supervisor', role: 'supervisor', profile: { displayName: 'Supervisor' } } as AuthedCaller;
const input = { patientId: 'example', month: '2026-11', visitDate: '2026-11-19', source: 'Office', previousRevision: '' };
function snapshot(data: Record<string, string>) { return { exists: true, get: (key: string) => data[key] }; }
beforeEach(() => { vi.clearAllMocks(); getAll.mockResolvedValue([snapshot({ serviceStartedOn: '2026-01-01' }), snapshot({})]); });

it('records the reported date, source and real recorder with a separate recording timestamp and immutable revision', async () => {
  await recordOversightReport(input, actor, '2026-12-01');
  const saved = set.mock.calls[0][1];
  expect(saved).toMatchObject({ visitDate: input.visitDate, source: 'Office', recordedOn: '2026-12-01', recordedBy: 'supervisor' });
  expect(saved.recordedAt).toBeTruthy();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ id: saved.revision }), saved);
});

it('rejects invalid dates and months, duplicate retries do not add history, and competing edits conflict', async () => {
  await expect(recordOversightReport({ ...input, visitDate: '2026-12-01' }, actor, '2026-12-01')).rejects.toMatchObject({ status: 400 });
  await expect(recordOversightReport({ ...input, visitDate: '2026-11-31' }, actor, '2026-12-01')).rejects.toMatchObject({ status: 400 });
  getAll.mockResolvedValue([snapshot({}), snapshot({ source: 'Office', visitDate: input.visitDate, revision: 'v1' })]);
  await recordOversightReport(input, actor, '2026-12-01');
  await expect(recordOversightReport({ ...input, visitDate: '2026-11-20' }, actor, '2026-12-01')).rejects.toMatchObject({ status: 409 });
  expect(set).not.toHaveBeenCalled();
  await recordOversightReport({ ...input, visitDate: '2026-11-20', previousRevision: 'v1' }, actor, '2026-12-01');
  expect(create).toHaveBeenCalledOnce();
});
