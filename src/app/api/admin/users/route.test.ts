import { expect, it, vi } from 'vitest';
import { GET } from './route';

const { getProfiles, getUsers } = vi.hoisted(() => ({
  getProfiles: vi.fn(),
  getUsers: vi.fn(),
}));
vi.mock('@/lib/adminAuthGuard', () => ({ requireRole: vi.fn() }));
vi.mock('@/lib/emails/staffInvite', () => ({ sendStaffInvite: vi.fn() }));
vi.mock('@/lib/firebaseAdmin', () => ({
  adminDb: () => ({ collection: () => ({ get: getProfiles }) }),
  adminAuth: () => ({ getUsers }),
}));

it('keeps verified sign-ins distinct from missing accounts and failed lookups', async () => {
  const docs = Array.from({ length: 101 }, (_, index) => ({
    id: String(index), data: () => ({}),
  }));
  getProfiles.mockResolvedValue({ docs });
  getUsers.mockResolvedValueOnce({ users: [
    { uid: '0', metadata: { lastSignInTime: 'Mon, 30 Nov 2026 09:30:00 GMT' } },
    { uid: '1', metadata: {} },
  ] }).mockRejectedValueOnce(new Error('Sign-in history unavailable'));
  const response = await GET(new Request('http://localhost/api/admin/users'));
  expect(response.status).toBe(200);
  const { users } = await response.json();
  expect(getUsers.mock.calls.map(([batch]) => batch.length)).toEqual([100, 1]);
  expect(users[0].hasSignedIn).toBe(true);
  expect(users[1].hasSignedIn).toBe(false);
  expect(users[2].hasSignedIn).toBeNull();
  expect(users[100].hasSignedIn).toBeNull();
});
