// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/lib/referralAccessServer', () => ({ requireReferralAccess: vi.fn() }));
vi.mock('@/lib/adminAuthGuard', () => ({ AdminAuthError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
vi.mock('@/lib/settingsServer', () => ({ getServerSettings: vi.fn() }));
vi.mock('@/lib/referralConvertServer', () => ({ previewReferralConversion: vi.fn(), convertReferralToClient: vi.fn() }));
import { requireReferralAccess } from '@/lib/referralAccessServer';
import { AdminAuthError, type AuthedCaller } from '@/lib/adminAuthGuard';
import { getServerSettings } from '@/lib/settingsServer';
import { previewReferralConversion, convertReferralToClient } from '@/lib/referralConvertServer';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { GET, POST } from './route';
const params = Promise.resolve({ id: 'referral1' });
const request = () => new Request('https://example.com/api/convert', { method: 'POST', body: '{}' });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireReferralAccess).mockResolvedValue({ uid: 'va1', role: 'va', profile: { displayName: 'Assistant' } } as AuthedCaller);
  vi.mocked(getServerSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, referralConversion: { userUids: [] } });
  vi.mocked(previewReferralConversion).mockResolvedValue({ ok: true });
  vi.mocked(convertReferralToClient).mockResolvedValue({ ok: true, patientId: 'client1' });
});
it('blocks both preview and create for an unselected VA before reading referral data', async () => {
  expect((await GET(request(), { params })).status).toBe(403);
  expect((await POST(request(), { params })).status).toBe(403);
  expect(previewReferralConversion).not.toHaveBeenCalled();
  expect(convertReferralToClient).not.toHaveBeenCalled();
});
it('permits the selected VA and checks revocation again at submission', async () => {
  vi.mocked(getServerSettings).mockResolvedValueOnce({ ...DEFAULT_SETTINGS, referralAccess: { userUids: ['va1'] }, referralConversion: { userUids: ['va1'] } });
  expect((await GET(request(), { params })).status).toBe(200);
  expect((await POST(request(), { params })).status).toBe(403);
  expect(convertReferralToClient).not.toHaveBeenCalled();
});
it('passes the authorized VA identity to the conversion audit', async () => {
  vi.mocked(getServerSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, referralAccess: { userUids: ['va1'] }, referralConversion: { userUids: ['va1'] } });
  expect((await POST(request(), { params })).status).toBe(200);
  expect(convertReferralToClient).toHaveBeenCalledWith('referral1', {}, expect.objectContaining({ uid: 'va1', role: 'va' }));
});
it('still rejects inactive or unauthenticated users through the shared guard', async () => {
  vi.mocked(requireReferralAccess).mockRejectedValue(new AdminAuthError(403, 'Account deactivated'));
  expect((await POST(request(), { params })).status).toBe(403);
  expect(getServerSettings).not.toHaveBeenCalled();
  expect(convertReferralToClient).not.toHaveBeenCalled();
});

it('always permits an admin and refuses a supervisor even when listed', async () => {
  vi.mocked(requireReferralAccess).mockResolvedValue({ uid: 'staff', role: 'admin', profile: { displayName: 'Staff' } } as AuthedCaller);
  expect((await GET(request(), { params })).status).toBe(200);
  vi.mocked(requireReferralAccess).mockResolvedValue({ uid: 'staff', role: 'supervisor', profile: { displayName: 'Staff' } } as AuthedCaller);
  vi.mocked(getServerSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, referralAccess: { userUids: ['staff'] }, referralConversion: { userUids: ['staff'] } });
  expect((await GET(request(), { params })).status).toBe(403);
  expect((await POST(request(), { params })).status).toBe(403);
  expect(convertReferralToClient).not.toHaveBeenCalled();
});

it('refuses a checked assistant who has lost Referrals Access', async () => {
  vi.mocked(getServerSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, referralAccess: { userUids: [] }, referralConversion: { userUids: ['va1'] } });
  expect((await POST(request(), { params })).status).toBe(403);
  expect(convertReferralToClient).not.toHaveBeenCalled();
});
