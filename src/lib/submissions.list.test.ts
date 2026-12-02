import { expect, it, vi } from 'vitest';
import { getNurseSubmissionListRows } from './submissions';
import { hasAnyAbnormalVital } from './vitalRanges';

const read = vi.hoisted(() => vi.fn());
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...await importOriginal<typeof import('firebase/firestore')>(),
  collection: (_db: unknown, name: string) => name,
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  query: (name: string, filter: object) => ({ name, ...filter }),
  getDocs: read,
}));

it('starts both nurse lookups together and preserves rechecks, baselines and authored-only notes in the merged list', async () => {
  const note = { id: 'shared', data: vi.fn(() => ({
    q5_ageYears: '37', q18_pulse: '88', q16r_readingCount: '1', q16r_reading1_pulse: '110',
    q16b_pulse_low: '60', q16b_pulse_high: '105',
    submittedAt: { toDate: () => new Date('2026-01-01') },
  })) };
  let resolveAuthored!: (snapshot: unknown) => void;
  read.mockImplementationOnce(() => new Promise((resolve) => { resolveAuthored = resolve; }))
    .mockResolvedValueOnce({ docs: [{ id: 'patient' }] })
    .mockResolvedValueOnce({ docs: [note] });
  const rows = getNurseSubmissionListRows('nurse');
  expect(read.mock.calls.map(([query]) => query)).toEqual([
    { name: 'progressNotes', field: 'nurseId', op: '==', value: 'nurse' },
    { name: 'patients', field: 'assignedNurseIds', op: 'array-contains', value: 'nurse' },
  ]);
  resolveAuthored({ docs: [note, { id: 'legacy', data: () => ({}) }] });
  const result = await rows;
  expect(result.map((row) => row.id)).toEqual(['shared', 'legacy']);
  expect(note.data).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenLastCalledWith({ name: 'progressNotes', field: 'patientId', op: 'in', value: ['patient'] });
  expect(hasAnyAbnormalVital(result[0].vitalFields)).toBe(true);
  expect(hasAnyAbnormalVital({ ...result[0].vitalFields, q16r_reading1_pulse: '104' })).toBe(false);
});
