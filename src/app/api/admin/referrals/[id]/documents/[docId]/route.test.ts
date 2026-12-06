// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
vi.mock('@/lib/referralAccessServer', () => ({ requireReferralAccess: vi.fn() }));
vi.mock('@/lib/adminAuthGuard', () => ({ AdminAuthError: class extends Error { status = 403; } }));
vi.mock('@/lib/referralDocumentsServer', () => ({ replaceReferralDocument: vi.fn(), editReferralDocumentDetails: vi.fn(), SIGNED_PPOT_DOC_ID: 'signed-ppot', ReferralDocumentError: class extends Error { status = 409; } }));
import { requireReferralAccess } from '@/lib/referralAccessServer';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { replaceReferralDocument, editReferralDocumentDetails } from '@/lib/referralDocumentsServer';
import { PUT, PATCH } from './route';
const params = Promise.resolve({ id: 'r1', docId: 'signed-ppot' });
const req = (body: Uint8Array | string, headers = {}) => new Request('http://localhost/api/test', { method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'If-Match': 'a'.repeat(64), ...headers }, body: body as BodyInit });
beforeEach(() => { vi.clearAllMocks(); vi.mocked(requireReferralAccess).mockResolvedValue({ uid: 'u1', profile: { displayName: 'Staff' }, role: 'va' } as any); });
it('accepts a valid PDF for authorized staff', async () => {
  const pdf = await PDFDocument.create(); pdf.addPage();
  expect((await PUT(req(await pdf.save()), { params })).status).toBe(200);
  expect(requireReferralAccess).toHaveBeenCalledWith(expect.any(Request), { supervisor: true });
  expect(replaceReferralDocument).toHaveBeenCalledWith(expect.objectContaining({ referralId: 'r1', docId: 'signed-ppot', by: { uid: 'u1', name: 'Staff', role: 'va' } }));
});
it('refuses unauthorized writes', async () => {
  vi.mocked(requireReferralAccess).mockRejectedValueOnce(new AdminAuthError(403, 'Forbidden'));
  expect((await PUT(req('fake'), { params })).status).toBe(403);
  expect(replaceReferralDocument).not.toHaveBeenCalled();
});
it('rejects malformed PDFs and missing version tokens', async () => {
  expect((await PUT(req('%PDF-fake'), { params })).status).toBe(400);
  expect((await PUT(req(''), { params })).status).toBe(400);
  expect((await PUT(req('fake', { 'If-Match': '' }), { params })).status).toBe(400);
  expect(replaceReferralDocument).not.toHaveBeenCalled();
});
it('enforces the actual body size rather than trusting content length', async () => {
  expect((await PUT(req(new Uint8Array(20 * 1024 * 1024 + 1)), { params })).status).toBe(413);
  expect(replaceReferralDocument).not.toHaveBeenCalled();
});

it('edits the physician signed date through the authenticated metadata endpoint', async () => {
  const request = new Request('http://localhost/test', { method: 'PATCH', headers: { 'If-Match': 'a'.repeat(64) }, body: JSON.stringify({ docDate: '2026-10-01' }) });
  expect((await PATCH(request, { params })).status).toBe(200);
  expect(editReferralDocumentDetails).toHaveBeenCalledWith(expect.objectContaining({ docDate: '2026-10-01', docId: 'signed-ppot' }));
});
it.each(['2026-02-30', '2026-99-01', '2999-01-01', ''])('rejects invalid or future dates %s', async (docDate) => {
  const request = new Request('http://localhost/test', { method: 'PATCH', headers: { 'If-Match': 'a'.repeat(64) }, body: JSON.stringify({ docDate }) });
  expect((await PATCH(request, { params })).status).toBe(400);
  expect(editReferralDocumentDetails).not.toHaveBeenCalled();
});
it('refuses unauthorized metadata edits', async () => {
  vi.mocked(requireReferralAccess).mockRejectedValueOnce(new AdminAuthError(403, 'Forbidden'));
  expect((await PATCH(req(''), { params })).status).toBe(403);
  expect(editReferralDocumentDetails).not.toHaveBeenCalled();
});
