// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { AuthedCaller } from './adminAuthGuard';
import { addReferralActivity, listReferrals } from './referrals';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({
  batch: vi.fn(), collection: vi.fn(),
}));
vi.mock('./firebaseAdmin', () => ({ adminDb: () => db }));

const caller = { uid: 'staff', role: 'va', profile: { displayName: 'Test Staff' } } as AuthedCaller;
const timestamp = (iso: string) => ({
  toDate: () => new Date(iso), toMillis: () => Date.parse(iso),
});
const at = timestamp('2026-08-20T12:00:00Z');
const activityRef = { id: 'event' };
const parent = { get: async () => ({ exists: true }), collection: () => ({ doc: () => activityRef }) };
const batch = { create: vi.fn(), update: vi.fn(), commit: vi.fn(async () => [{ writeTime: at }]) };

beforeEach(() => {
  vi.clearAllMocks();
  db.batch.mockReturnValue(batch);
  db.collection.mockReturnValue({ doc: () => parent });
});

it.each([
  ['contact', '2027-04-12'], ['contact', null], ['contact', undefined], ['note', undefined],
] as const)('saves a %s and its requested scheduling change (%s) atomically', async (type, nextFollowUp) => {
  const entry = await addReferralActivity('sample', { type, text: 'Sample activity', nextFollowUp }, caller);
  const stamp = batch.create.mock.calls[0][1].at;
  const datePatch = nextFollowUp === undefined ? {} : { nextFollowUp };
  expect(batch.update).toHaveBeenCalledWith(parent, {
    updatedAt: stamp, ...(type === 'contact' ? { lastOutreachAt: stamp } : {}), ...datePatch,
  });
  expect(entry).toEqual({
    id: 'event', type, text: 'Sample activity', at: at.toDate().toISOString(),
    byUid: caller.uid, byRole: caller.role, byName: caller.profile.displayName, ...datePatch,
  });
  expect(batch.commit).toHaveBeenCalledOnce();
});

it.each([['contact', '2027-02-29'], ['note', '2027-02-28']] as const)(
  'rejects invalid scheduling on %s before writing', async (type, nextFollowUp) => {
    await expect(addReferralActivity('sample', { type, nextFollowUp, text: 'Sample' }, caller)).rejects.toThrow('follow-up date');
    expect(db.batch).not.toHaveBeenCalled();
  }
);

it('reads older contact histories once and caches their latest outreach with a version check', async () => {
  const cached = vi.fn();
  const older = timestamp('2025-06-01T13:10:03Z');
  const history = { docs: [at, older].map(value => ({ get: () => value })) };
  const where = vi.fn(() => ({ select: () => ({ get: async () => history }) }));
  const docs = [
    { id: 'old', data: () => ({}), updateTime: older, ref: { collection: () => ({ where }), update: cached } },
    { id: 'tracked', data: () => ({ lastOutreachAt: null }) },
  ];
  db.collection.mockReturnValue({ orderBy: () => ({ get: async () => ({ size: docs.length, docs }) }) });
  const rows = await listReferrals();
  expect(where).toHaveBeenCalledWith('type', '==', 'contact');
  expect(cached).toHaveBeenCalledWith({ lastOutreachAt: at }, { lastUpdateTime: older });
  expect(rows.map(r => r.lastOutreachAt)).toEqual([at.toDate().toISOString(), null]);
});
