import { beforeEach, expect, it, vi } from 'vitest';
import { parseListRequest, readSubmissionList } from './submissionListServer';
import type { AuthedCaller } from './adminAuthGuard';

vi.mock('./adminAuthGuard', () => ({
  AdminAuthError: class extends Error {
    constructor(readonly status: number, message: string) { super(message); }
  },
}));
vi.mock('./firebaseAdmin', () => ({ adminDb: () => db }));
type Data = Record<string, unknown>;
const stamp = { toDate: () => new Date('2026-12-01') };
const users: Record<string, Data> = {
  reviewer: { role: 'supervisor', active: true }, owner: { role: 'admin', active: true },
  nurse: { role: 'nurse', active: true }, assistant: { role: 'va', active: true },
};
const collections: Record<string, Record<string, Data>> = {
  users, settings: { global: { submissions: { pageSize: 5 } } },
  progressNotes: Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['note-' + i, {
    q3_clientName: 'Client ' + i, q6_dateofService: `2026-11-0${i+1}`, submittedAt: stamp,
    q10_primaryDiagnosis: i ? '' : 'Historic example', q56_incidents: i ? '' : 'Yes',
    q16r_readingCount: '1', q16r_reading1_pulse: i ? '88' : '110',
    q5_ageYears: '37', q16b_pulse_low: '60', q16b_pulse_high: '105',
    q7_shiftStart: '09:00', q62_shiftEndTime: '10:00',
    nurseId: i === 8 || i === 7 ? 'nurse' : 'other', patientId: i === 6 || i === 7 ? 'team' : '',
  }])),
  patients: { team: { assignedNurseIds: ['nurse'] } }, billingRates: {}, hoursAuthorizations: {},
};
type Filter = { key: string; op: string; value: string | string[] };
class Query {
  constructor(readonly name: string, readonly filter?: Filter, readonly fields?: string[]) {}
  doc(id: string) { return { name: this.name, id }; }
  select(...fields: string[]) { return new Query(this.name, this.filter, fields); }
  where(key: string, op: string, value: string | string[]) { return new Query(this.name, { key, op, value }); }
}
const snapshot = (id: string, data?: Data) => ({ id, data: () => data, get: (k: string) => data?.[k] });
const pageRead = vi.fn(async (...args: ({ name: string; id: string } | { fieldMask: string[] })[]) =>
  args.flatMap(ref => 'id' in ref ? [snapshot(ref.id, collections[ref.name][ref.id])] : []));
const scan = vi.fn(async (ref: Query | { name: string; id: string }) => {
  if ('id' in ref) return snapshot(ref.id, collections[ref.name][ref.id]);
  const docs = Object.entries(collections[ref.name]).filter(([, data]) => {
    if (!ref.filter) return true;
    const { key, op, value } = ref.filter;
    if (op === 'in') return value.includes(String(data[key]));
    if (op === 'array-contains') return (data[key] as string[]).includes(String(value));
    return data[key] === value;
  }).map(([id, data]) => snapshot(id, ref.fields ? Object.fromEntries(ref.fields.map(k => [k, data[k]])) : data));
  return { docs };
});
const tx = { get: scan, getAll: pageRead };
const db = { collection: (name: string) => new Query(name),
  doc: (path: string) => { const [name, id] = path.split('/'); return { name, id }; },
  runTransaction: (run: (transaction: typeof tx) => unknown) => run(tx) };
const run = (uid: string, body: object) => readSubmissionList({ uid } as AuthedCaller, parseListRequest(body));
beforeEach(() => vi.clearAllMocks());

it('hydrates one page and finds an older match using the full history, including rechecks', async () => {
  const first = await run('reviewer', {});
  expect(first.index?.ids).toHaveLength(9);
  expect(first.rows?.map(r => r.id)).toEqual(['note-8', 'note-7', 'note-6', 'note-5', 'note-4']);
  expect(pageRead.mock.calls[0]).toHaveLength(6); // five document references and the field mask
  const fields = (scan.mock.calls.find(([q]) => q instanceof Query && q.name === 'progressNotes')![0] as Query).fields!;
  expect(fields).not.toContain('clarification');
  expect(fields).not.toContain('q10_primaryDiagnosis');
  const matches = await run('reviewer', { query: 'q=historic&inc=1&abn=1' });
  expect(matches.rows?.map(r => r.id)).toEqual(['note-0']);
  expect(matches.index?.crossScopeCounts.total).toBe(1);
  expect(matches.index?.billing).toBeNull();
  scan.mockClear();
  const next = await run('reviewer', { ids: first.index!.ids.slice(5) });
  expect(scan.mock.calls.some(([q]) => q instanceof Query && q.name === 'progressNotes')).toBe(false);
  expect(next.rows?.map(r => r.id)).toEqual(['note-3', 'note-2', 'note-1', 'note-0']);
});

it('deduplicates authored and team notes and rechecks visibility for direct page requests and previews', async () => {
  for (const [uid, body] of [['nurse', {}], ['owner', { target: 'nurse' }]] as const) {
    const result = await run(uid, body);
    expect(result.index?.ids).toEqual(['note-8', 'note-7', 'note-6']);
    expect(result.index?.teamCount).toBe(1);
    expect(result.index?.billing).toBeNull();
    await expect(run(uid, { ...body, ids: ['note-0'] })).rejects.toMatchObject({ status: 409 });
  }
  await expect(run('nurse', { target: 'reviewer' })).rejects.toMatchObject({ status: 403 });
  await expect(run('assistant', {})).rejects.toMatchObject({ status: 403 });
  await expect(run('nurse', { exportCsv: true })).rejects.toMatchObject({ status: 403 });
  expect(() => parseListRequest({ ids: Array(101).fill('sample') })).toThrow();
});

it('keeps totals and the explicit CSV export scoped to all matching notes', async () => {
  const first = await run('owner', {});
  expect(first.rows).toHaveLength(5);
  expect(first.index?.hoursStats?.hours).toBe(9);
  const report = await run('owner', { exportCsv: true });
  expect(report.ids).toHaveLength(9);
  expect(report.csv).toContain('note-0');
  expect(report.csv).toContain('Shift hours,9');
});
