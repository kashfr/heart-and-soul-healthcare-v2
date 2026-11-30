// @vitest-environment node
// Fax Center drafts: saved PDFs are kept, reordered, or deleted with the list;
// sending needs the number typed again and removes the draft only once the
// outbox has a record.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ files: new Map<string, Buffer>(), deleted: [] as string[], docs: new Map<string, Record<string, unknown>>(), send: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => ({ toDate: () => new Date('2026-11-30T15:00:00Z') }) } }));
vi.mock('./faxCenterServer', () => ({ sendOutboundFax: m.send }));
vi.mock('./firebaseAdmin', () => ({
  adminDb: () => ({
    collection: () => ({
      where: (_f: string, _op: string, cutoff: Date) => ({
        limit: () => ({
          get: async () => ({
            docs: [...m.docs.entries()]
              .filter(([, d]) => (d.updatedAt as { toDate: () => Date }).toDate() < cutoff)
              .map(([id]) => ({ id })),
          }),
        }),
      }),
      doc: (id?: string) => {
        const key = id || 'draft1';
        return {
          id: key,
          get: async () => ({ id: key, exists: m.docs.has(key), data: () => m.docs.get(key) }),
          set: async (d: Record<string, unknown>) => { m.docs.set(key, { ...d }); },
          update: async (d: Record<string, unknown>) => { m.docs.set(key, { ...m.docs.get(key), ...d }); },
          delete: async () => { m.docs.delete(key); },
        };
      },
    }),
  }),
  adminBucket: () => ({
    file: (path: string) => ({
      save: async (b: Buffer) => { m.files.set(path, b); },
      download: async () => [m.files.get(path)],
      delete: async () => { m.deleted.push(path); m.files.delete(path); },
    }),
  }),
}));
import { purgeStaleFaxDrafts, saveFaxDraft, sendFaxDraft } from './faxDraftServer';
import type { AuthedCaller } from './adminAuthGuard';

const caller = { uid: 'u1', email: 'u1@example.test', profile: { displayName: 'Test Sender' } } as unknown as AuthedCaller;
const input = { recipientName: 'Medical Records', recipientOrg: 'Test Clinic', toNumber: '(404) 555-0100', regarding: 'ZZ Test Client', note: '', includeCover: true };
async function pdf(width: number) { const d = await PDFDocument.create(); d.addPage([width, 200]); return { fileName: `w${width}.pdf`, pdfBase64: Buffer.from(await d.save()).toString('base64') }; }

beforeEach(() => {
  vi.clearAllMocks();
  m.files.clear(); m.docs.clear(); m.deleted.length = 0;
  m.send.mockResolvedValue({ ok: true, fax: { id: 'fax1' } });
});

describe('saveFaxDraft', () => {
  it('saves a partial draft with its PDFs and no confirm number', async () => {
    const r = await saveFaxDraft({ input: { ...input, toNumber: '' }, attachments: [await pdf(101)], caller });
    expect(r.ok).toBe(true);
    expect(r.draft?.attachments).toHaveLength(1);
    expect(m.files.size).toBe(1);
    expect(m.docs.get('draft1')).not.toHaveProperty('confirmNumber');
  });
  it('keeps, reorders, and drops saved PDFs on a later save', async () => {
    const first = await saveFaxDraft({ input, attachments: [await pdf(101), await pdf(202)], caller });
    const [a, b] = first.draft!.attachments;
    const second = await saveFaxDraft({ draftId: 'draft1', input, attachments: [{ keep: b.id }, await pdf(303)], caller });
    expect(second.draft!.attachments.map((x) => x.id)[0]).toBe(b.id);
    expect(second.draft!.attachments).toHaveLength(2);
    expect(m.deleted).toEqual([`faxes/drafts/draft1/${a.id}.pdf`]);
  });
  it('writes nothing when one new PDF is bad', async () => {
    const r = await saveFaxDraft({ input, attachments: [await pdf(101), { fileName: 'bad.pdf', pdfBase64: 'bad' }], caller });
    expect(r.ok).toBe(false);
    expect(r.fields?.file).toBeTruthy();
    expect(m.files.size).toBe(0);
    expect(m.docs.size).toBe(0);
  });
  it('refuses a saved PDF that is not on the draft', async () => {
    await saveFaxDraft({ input, attachments: [await pdf(101)], caller });
    const r = await saveFaxDraft({ draftId: 'draft1', input, attachments: [{ keep: 'aaaaaaaaaaaaaaaa' }], caller });
    expect(r.ok).toBe(false);
  });
  it('says so when the draft was sent or deleted meanwhile', async () => {
    const r = await saveFaxDraft({ draftId: 'gone', input, attachments: [], caller });
    expect(r.status).toBe(404);
  });
});

describe('sendFaxDraft', () => {
  it('needs the fax number typed again, and keeps the draft when it does not match', async () => {
    await saveFaxDraft({ input, attachments: [await pdf(101)], caller });
    const r = await sendFaxDraft('draft1', '(404) 555-0199', caller);
    expect(r.ok).toBe(false);
    expect(r.fields?.confirmNumber).toBeTruthy();
    expect(m.send).not.toHaveBeenCalled();
    expect(m.docs.has('draft1')).toBe(true);
  });
  it('sends the saved PDFs in order through the normal send path, then removes the draft', async () => {
    await saveFaxDraft({ input, attachments: [await pdf(101), await pdf(202)], caller });
    const r = await sendFaxDraft('draft1', '404-555-0100', caller);
    expect(r.ok).toBe(true);
    const sent = m.send.mock.calls[0][0];
    expect((await PDFDocument.load(sent.pdf)).getPages().map((p) => p.getWidth())).toEqual([101, 202]);
    expect(sent.input.toNumber).toBe('(404) 555-0100');
    expect(m.docs.has('draft1')).toBe(false);
    expect(m.files.size).toBe(0);
  });
  it('removes the draft after a failed attempt the outbox recorded (it has Resend)', async () => {
    m.send.mockResolvedValue({ ok: false, status: 502, fax: { id: 'fax1' }, error: 'Busy' });
    await saveFaxDraft({ input, attachments: [await pdf(101)], caller });
    await sendFaxDraft('draft1', '4045550100', caller);
    expect(m.docs.has('draft1')).toBe(false);
  });
  it('keeps the draft when the send fails before anything is recorded', async () => {
    m.send.mockResolvedValue({ ok: false, status: 503, error: 'Fax service is not configured on the portal yet.' });
    await saveFaxDraft({ input, attachments: [await pdf(101)], caller });
    await sendFaxDraft('draft1', '4045550100', caller);
    expect(m.docs.has('draft1')).toBe(true);
  });
  it('refuses a draft with no document', async () => {
    await saveFaxDraft({ input, attachments: [], caller });
    const r = await sendFaxDraft('draft1', '4045550100', caller);
    expect(r.fields?.file).toBeTruthy();
  });
});

describe('purgeStaleFaxDrafts', () => {
  it('deletes drafts not saved in 30 days, PDFs included, and leaves newer ones', async () => {
    await saveFaxDraft({ input, attachments: [await pdf(101)], caller });
    // The mocked save time is 2026-11-30 15:00 UTC.
    expect((await purgeStaleFaxDrafts({ limit: 50, now: new Date('2026-12-29T15:00:00Z') })).deleted).toBe(0);
    expect(m.docs.has('draft1')).toBe(true);
    const r = await purgeStaleFaxDrafts({ limit: 50, now: new Date('2026-12-31T15:00:00Z') });
    expect(r.deleted).toBe(1);
    expect(m.docs.has('draft1')).toBe(false);
    expect(m.files.size).toBe(0);
  });
});
