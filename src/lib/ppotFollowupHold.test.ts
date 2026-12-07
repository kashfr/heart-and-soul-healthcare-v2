// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ db: vi.fn(), send: vi.fn(), settings: vi.fn(), lookalikes: vi.fn(), notify: vi.fn() }));
vi.mock('./firebaseAdmin', () => ({ adminDb: m.db, adminBucket: vi.fn() }));
vi.mock('./faxCenterServer', () => ({ sendOutboundFax: m.send }));
vi.mock('./fax/srfax', () => ({ srfaxConfig: () => ({}) }));
vi.mock('./settingsServer', () => ({ getServerSettings: m.settings }));
vi.mock('./referrals', () => ({ getReferral: vi.fn() }));
vi.mock('./verbalOrderServer', () => ({ agencyTodayISO: () => '2026-10-08' }));
vi.mock('./notificationsServer', () => ({ createPortalNotification: m.notify }));
vi.mock('./faxShared', () => ({ canUseFax: () => true }));
vi.mock('./ppotDocumentLinkServer', () => ({ clientPpotLookalikes: m.lookalikes }));
import { runPpotReminderSweep } from './ppotServer';

let row: Record<string, unknown>;
beforeEach(() => {
  vi.clearAllMocks();
  // Requested 10/01, first follow-up due on day 3: a fax is due on 10/08.
  row = { status: 'sent', subjectKind: 'client', subjectId: 'p1', memberName: 'Test Client', toNumber: '7705550100', recipientName: 'Test Physician', date: '2026-10-01' };
  const ref = { update: async (patch: object) => { Object.assign(row, patch); } };
  m.db.mockReturnValue({
    collection: (name: string) => ({
      where: () => ({
        get: async () => (name === 'users'
          ? { docs: [{ id: 'staff1', data: () => ({ role: 'admin' }) }] }
          : { docs: [{ id: 'client_p1', ref, data: () => ({ ...row }) }] }),
      }),
    }),
  });
  m.settings.mockResolvedValue({ fax: { enabled: true, ppotFollowupDays: [3] } });
});

it('holds the automatic follow-up and rings staff once a day when a lookalike is on the chart', async () => {
  m.lookalikes.mockResolvedValue([{ id: 'd1', title: 'Physician Plan of Treatment (1)' }]);
  const first = await runPpotReminderSweep({ overdueDays: 14, escalateDays: 30 }, true);
  expect(first).toMatchObject({ refaxed: 0, held: 1, errors: [] });
  expect(m.send).not.toHaveBeenCalled();
  expect(row.heldNoticeDate).toBe('2026-10-08');
  expect(m.notify).toHaveBeenCalledOnce();
  expect(m.notify.mock.calls[0][1]).toMatchObject({ userId: 'staff1', href: '/admin/clients/p1?tab=documents', text: expect.stringContaining('was held') });
  // The cron runs again the same day: still held, no second bell.
  const again = await runPpotReminderSweep({ overdueDays: 14, escalateDays: 30 }, true);
  expect(again).toMatchObject({ refaxed: 0, held: 0 });
  expect(m.notify).toHaveBeenCalledOnce();
  expect(m.send).not.toHaveBeenCalled();
});

it('does not look for lookalikes when no follow-up is due', async () => {
  row.date = '2026-10-07';
  m.lookalikes.mockResolvedValue([{ id: 'd1', title: 'Signed PPOT' }]);
  expect(await runPpotReminderSweep({ overdueDays: 14, escalateDays: 30 }, true)).toMatchObject({ refaxed: 0, held: 0 });
  expect(m.lookalikes).not.toHaveBeenCalled();
});
