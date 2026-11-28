import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mock = vi.hoisted(() => ({
  post: vi.fn(), bell: vi.fn(), sms: vi.fn(), actorRole: 'admin', inactive: '',
}));
vi.mock('@/lib/adminAuthGuard', () => ({
  requireRole: async () => ({ uid: 'author', role: mock.actorRole, profile: {} }),
  AdminAuthError: class extends Error {},
}));
vi.mock('@/lib/sms/sendSms', () => ({ sendSms: mock.sms }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 1 } }));
vi.mock('@/lib/firebaseAdmin', () => ({
  adminDb: () => ({
    collection: (collection: string) => ({
      add: mock.bell,
      doc: (id: string) => ({
        id, create: mock.post,
        get: async () => {
          if (collection === 'patients') return { exists: true, data: () => ({ assignedNurseIds: ['author', 'a', 'b', 'c'] }) };
          if (collection === 'progressNotes') return { exists: true, data: () => ({ patientId: 'demo', nurseId: 'author', q60_nextShiftPlan: 'Ask about the next visit.' }) };
          if (collection === 'users') return { exists: true, data: () => ({ role: 'nurse', active: id !== mock.inactive, phone: id }) };
          throw new Error('Unexpected collection');
        },
      }),
    }),
  }),
}));
function submit(extra: Record<string, unknown>) {
  return POST(new Request('http://localhost/api/handoffs', {
    method: 'POST', body: JSON.stringify({ patientId: 'demo', text: 'Confirm the next visit.', urgent: true, ...extra }),
  }));
}
describe('handoff delivery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.sms.mockResolvedValue({ ok: true });
    mock.actorRole = 'admin';
    mock.inactive = '';
  });
  it.each([
    [{}, ['a', 'b', 'c']],
    [{ recipientIds: ['b', 'a'] }, ['a', 'b']],
    [{ source: 'note', sourceNoteId: 'n1' }, ['a', 'b', 'c']],
  ] as const)('stores receipts and routes bell and SMS notifications for %o', async (body, expected) => {
    expect((await submit(body)).status).toBe(200);
    expect(mock.post).toHaveBeenCalledWith(expect.objectContaining({ recipientIds: expected, pendingIds: expected, acks: {} }));
    expect(mock.bell.mock.calls.map(([bell]) => bell.userId)).toEqual(expected);
    expect(mock.sms.mock.calls.map(([phone]) => phone)).toEqual(expected);
  });
  it.each([
    ['admin', { recipientIds: [] }, 400],
    ['admin', { recipientIds: ['a', 'unknown'] }, 400],
    ['admin', { recipientIds: ['a', 'b'] }, 409],
    ['admin', { source: 'note', sourceNoteId: 'n1', recipientIds: ['a'] }, 403],
    ['nurse', { recipientIds: ['a'] }, 403],
  ] as const)('rejects invalid assignments before writing or notifying', async (role, body, status) => {
    mock.actorRole = role;
    mock.inactive = 'b';
    expect((await submit(body)).status).toBe(status);
    expect(mock.post).not.toHaveBeenCalled();
    expect(mock.bell).not.toHaveBeenCalled();
    expect(mock.sms).not.toHaveBeenCalled();
  });
});
