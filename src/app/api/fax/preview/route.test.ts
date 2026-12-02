// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
vi.mock('@/lib/adminAuthGuard', () => ({ AdminAuthError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
vi.mock('@/lib/faxCenterServer', () => ({ requireFaxAccess: vi.fn(), previewOutboundFax: vi.fn(), sendOutboundFax: vi.fn() }));
vi.mock('@/lib/faxDraftServer', () => ({ readFaxDraftAttachment: vi.fn() }));
import { previewOutboundFax, requireFaxAccess, sendOutboundFax } from '@/lib/faxCenterServer';
import { readFaxDraftAttachment } from '@/lib/faxDraftServer';
import { AdminAuthError } from '@/lib/adminAuthGuard';
import { POST } from './route';

const input = { recipientName: 'Test office', recipientOrg: '', toNumber: '', regarding: 'ZZ Test Client', note: '', includeCover: true };
const request = (body: unknown) => new Request('http://localhost/api/fax/preview', { method: 'POST', body: JSON.stringify(body) });
async function pdf(width: number) { const d = await PDFDocument.create(); d.addPage([width, 200]); return Buffer.from(await d.save()); }
async function attachment(width: number) { return { fileName: 'test.pdf', pdfBase64: (await pdf(width)).toString('base64') }; }

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireFaxAccess).mockResolvedValue({ uid: 'test' } as never);
  vi.mocked(previewOutboundFax).mockImplementation(async (p) => ({ ok: true, bytes: p.pdf, pages: 1 }));
});

it('returns the packet as a PDF, saved and new documents in the order given, without sending', async () => {
  vi.mocked(readFaxDraftAttachment).mockResolvedValue({ bytes: await pdf(303), fileName: 'Saved.pdf' });
  const res = await POST(request({ ...input, draftId: 'draft1', attachments: [await attachment(101), { keep: 'aaaaaaaaaaaaaaaa' }, await attachment(202)] }));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/pdf');
  expect(readFaxDraftAttachment).toHaveBeenCalledWith('draft1', 'aaaaaaaaaaaaaaaa');
  const sent = vi.mocked(previewOutboundFax).mock.calls[0][0];
  expect((await PDFDocument.load(sent.pdf)).getPages().map((p) => p.getWidth())).toEqual([101, 303, 202]);
  expect(sendOutboundFax).not.toHaveBeenCalled();
});

it('previews before the fax number is entered', async () => {
  expect((await POST(request({ ...input, attachments: [await attachment(101)] }))).status).toBe(200);
});

it('explains what is wrong when there is nothing to preview or a PDF is unreadable', async () => {
  const none = await POST(request({ ...input, attachments: [] }));
  expect(none.status).toBe(400);
  expect((await none.json()).fields.file).toMatch(/at least one PDF/);
  expect((await POST(request({ ...input, attachments: [{ fileName: 'bad.pdf', pdfBase64: 'bad' }] }))).status).toBe(400);
  vi.mocked(readFaxDraftAttachment).mockResolvedValue(null);
  expect((await POST(request({ ...input, draftId: 'draft1', attachments: [{ keep: 'aaaaaaaaaaaaaaaa' }] }))).status).toBe(404);
  expect(previewOutboundFax).not.toHaveBeenCalled();
});

it('requires Fax Center access', async () => {
  vi.mocked(requireFaxAccess).mockRejectedValueOnce(new AdminAuthError(403, 'Forbidden'));
  expect((await POST(request({ ...input, attachments: [await attachment(101)] }))).status).toBe(403);
});
