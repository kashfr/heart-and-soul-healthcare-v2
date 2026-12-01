// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
vi.mock('server-only', () => ({}));
vi.mock('./firebaseAdmin', () => ({ adminDb: () => ({ collection }) }));
import { sendOversightBells, supervisorFollowUp } from './supervisorFollowUpServer';

type Row = { id: string; [field: string]: unknown };
const records: Record<string, Row[]> = {};
const bells = new Map<string, unknown>();

interface CollectionStub {
  select(): CollectionStub;
  where(field: string, op: string, value: unknown): CollectionStub;
  get(): Promise<{ docs: { id: string; get(field: string): unknown; ref: { collection(child: string): CollectionStub } }[] }>;
  doc(id: string): { get(): Promise<{ get(field: string): unknown }>; create(data: unknown): Promise<void> };
}

function collection(name: string, rows = records[name] || []): CollectionStub {
  return {
    select: () => collection(name, rows),
    where: (field: string, op: string, value: unknown) =>
      collection(name, rows.filter(r => op === 'in' ? (value as unknown[]).includes(r[field]) : r[field] === value)),
    get: async () => ({ docs: rows.map(row => ({
      id: row.id, get: (field: string) => row[field], ref: { collection: (child: string) => collection(name + '/' + row.id + '/' + child) },
    })) }),
    doc: (id: string) => ({
      get: async () => ({ get: (field: string) => rows.find(r => r.id === id)?.[field] }),
      create: async (data: unknown) => {
        if (bells.has(id)) throw Object.assign(new Error('already exists'), { code: 6 });
        bells.set(id, data);
      },
    }),
  };
}

beforeEach(() => {
  bells.clear();
  Object.assign(records, {
    patients: [{ id: 'c', name: 'Sample client', serviceStartedOn: '2026-11-01', serviceLevel: 'rn-oversight', assignedNurseIds: ['a', 'b', 'inactive'] }],
    users: ['a', 'b', 'inactive'].map(id => ({ id, displayName: id, active: id !== 'inactive', credential: 'RN', role: 'nurse' })),
    servicePlans: [{ id: 'sp', patientId: 'c', signedDate: '2026-09-01' }],
    'servicePlans/sp/reviews': [{ id: 'review', reviewedDate: '2026-10-01' }],
    patientDocuments: [
      { id: 'plan', patientId: 'c', title: 'Transfer plan', category: 'Healthcare Plan', replacedAt: true, storagePath: 'revision' },
      { id: 'new', patientId: 'c', category: 'Healthcare Plan', storagePath: 'first' },
    ],
    healthcarePlanReviews: [
      { id: 'old', patientId: 'c', nurseId: 'a', documentId: 'plan', version: 'older', reviewedAt: true },
      { id: 'opened', patientId: 'c', nurseId: 'a', documentId: 'plan', version: createHash('sha256').update('revision').digest('hex').slice(0, 16), openedAt: true },
      { id: 'current', patientId: 'c', nurseId: 'b', documentId: 'plan', version: createHash('sha256').update('revision').digest('hex').slice(0, 16), reviewedAt: true },
    ],
    progressNotes: [], hoursAuthorizations: [], reportedOversightVisits: [],
    oversightReminderSettings: [{ id: 'routing', clients: {} }],
  });
});


describe('supervisor dashboard and oversight bells', () => {
  it('reads current-version receipts and the latest service-plan review without sending any alerts', async () => {
    const data = await supervisorFollowUp('2026-11-30');
    expect(data.items.filter(i => i.category === 'hcp')).toMatchObject([{ detail: 'Transfer plan · a' }]);
    expect(data.items.find(i => i.category === 'service')).toMatchObject({ due: '2026-12-02', status: 'Due soon' });
    expect(bells.size).toBe(0);
  });
  it('uses only the selected active RNs for a configured chart at every stage and keeps the other chart on normal routing', async () => {
    const recipients = ['first', 'second'];
    records.oversightReminderSettings[0].clients = { c: [...recipients, 'inactive', 'outsider'] };
    records.users.push(...[...recipients, 'third'].map(id => ({ id, displayName: id, role: 'supervisor', active: true, credential: 'RN' })),
      { id: 'outsider', role: 'nurse', active: true, credential: 'RN' });
    records.patients.push({ ...records.patients[0], id: 'other' });
    const view = await supervisorFollowUp('2026-11-30');
    expect(view.alerts.find(a => a.id === 'oversight-c-2026-11')?.recipients.map(p => p.id)).toEqual(recipients);
    expect(view.alerts.find(a => a.id === 'oversight-other-2026-11')?.recipients.map(p => p.id)).toEqual(['a', 'b']);
    expect(bells.size).toBe(0);
    for (const date of ['2026-11-21', '2026-11-30', '2026-12-01']) await sendOversightBells(date);
    expect([...bells.keys()].filter(id => id.startsWith('oversight-c-')).sort()).toEqual(
      ['upcoming', 'urgent', 'overdue'].flatMap(stage => recipients.map(id => 'oversight-c-2026-11__' + stage + '__' + id)).sort());
  });

  it('does not broadcast when selected recipients are unavailable or the configuration is invalid', async () => {
    records.oversightReminderSettings[0].clients = { c: ['inactive', 'missing'] };
    expect(await sendOversightBells('2026-11-30')).toBe(0);
    records.oversightReminderSettings[0].clients = { c: 'unexpected' };
    await expect(sendOversightBells('2026-11-30')).rejects.toThrow('Invalid oversight recipient list');
    expect(bells.size).toBe(0);
  });

  it('keeps reported visits open past month rollover and reminds weekly until the matching note is filed', async () => {
    records.reportedOversightVisits.push({ id: 'r', patientId: 'c', visitDate: '2026-11-19', source: 'Coordinator',
      revision: 'v1', recordedOn: '2026-12-01', recordedByName: 'Supervisor' });
    records.progressNotes.push({ id: 'other-visit', patientId: 'c', noteType: 'rn-oversight-visit', q6_dateofService: '11/10/2026' });
    const findNovember = async (today: string) => (await supervisorFollowUp(today)).items.find(i => i.id === 'oversight-c-2026-11');
    expect(await findNovember('2027-01-02')).toMatchObject({ status: 'Note pending' });
    expect(await sendOversightBells('2026-12-01')).toBe(2);
    expect(await sendOversightBells('2026-12-02')).toBe(0);
    expect(await sendOversightBells('2026-12-08')).toBe(2);
    records.progressNotes.push({ id: 'late', patientId: 'c', noteType: 'rn-oversight-visit', q6_dateofService: '11/19/2026' });
    expect(await findNovember('2026-12-15')).toBeUndefined();
    expect(await sendOversightBells('2026-12-15')).toBe(0);
  });

  it('creates one bell per recipient and stage across retries and concurrent morning runs, stopping after filing', async () => {
    await Promise.all([sendOversightBells('2026-11-21'), sendOversightBells('2026-11-21')]);
    expect(bells.size).toBe(2);
    expect(await sendOversightBells('2026-11-28')).toBe(2);
    expect(await sendOversightBells('2026-11-30')).toBe(0);
    records.progressNotes.push({ id: 'visit', patientId: 'c', noteType: 'rn-oversight-visit', q6_dateofService: '11/30/2026' });
    expect(await sendOversightBells('2026-12-01')).toBe(0);
    expect((await supervisorFollowUp('2026-12-01')).items.some(i => i.category === 'oversight')).toBe(false);
  });
});
