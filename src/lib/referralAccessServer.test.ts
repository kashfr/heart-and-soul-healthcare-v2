// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('./adminAuthGuard', () => ({ requireRole: vi.fn(), AdminAuthError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
vi.mock('./settingsServer', () => ({ getServerSettings: vi.fn() }));
import { requireRole, type AuthedCaller } from './adminAuthGuard';
import { getServerSettings } from './settingsServer';
import { DEFAULT_SETTINGS } from './settings';
import { requireReferralAccess } from './referralAccessServer';

const request = new Request('http://localhost/test');
const caller = (uid: string, role: string) => ({ uid, role, profile: { displayName: uid } } as AuthedCaller);
const saved = (userUids: string[] | null) => vi.mocked(getServerSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, referralAccess: { userUids } });

beforeEach(() => { vi.clearAllMocks(); saved(null); });

it('asks for the office roles, adding supervisors only where the route allows them', async () => {
  vi.mocked(requireRole).mockResolvedValue(caller('owner', 'admin'));
  await requireReferralAccess(request);
  expect(requireRole).toHaveBeenLastCalledWith(request, ['admin', 'va', 'assistant']);
  await requireReferralAccess(request, { supervisor: true });
  expect(requireRole).toHaveBeenLastCalledWith(request, ['admin', 'supervisor', 'va', 'assistant']);
});

it('passes admins and supervisors without reading the list', async () => {
  for (const role of ['admin', 'supervisor']) {
    vi.mocked(requireRole).mockResolvedValue(caller('staff', role));
    await expect(requireReferralAccess(request, { supervisor: true })).resolves.toMatchObject({ uid: 'staff' });
  }
  expect(getServerSettings).not.toHaveBeenCalled();
});

it('before a list is saved, admits the virtual assistant and refuses the assistant', async () => {
  vi.mocked(requireRole).mockResolvedValue(caller('rosita', 'va'));
  await expect(requireReferralAccess(request)).resolves.toMatchObject({ uid: 'rosita' });
  vi.mocked(requireRole).mockResolvedValue(caller('kate', 'assistant'));
  await expect(requireReferralAccess(request)).rejects.toMatchObject({ status: 403 });
});

it('follows the saved list for both assistant roles', async () => {
  saved(['kate']);
  vi.mocked(requireRole).mockResolvedValue(caller('kate', 'assistant'));
  await expect(requireReferralAccess(request)).resolves.toMatchObject({ uid: 'kate' });
  vi.mocked(requireRole).mockResolvedValue(caller('rosita', 'va'));
  await expect(requireReferralAccess(request, { supervisor: true })).rejects.toMatchObject({ status: 403 });
});
