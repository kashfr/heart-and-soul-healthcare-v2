import { afterEach, expect, it, vi } from 'vitest';
import { CAMILA_ID, FHIR_BASE } from './camilaNotes';
import { readCamilaNotes } from './epicSandboxReader';

const read = () => readCamilaNotes('example-code', 'example-verifier', 'example-client', 'http://localhost:3000/admin/epic-notes');
const letter = 'en2Xbos7HBZY8mb4SMpe5XQ3';
const consent = 'eHdaukweCtd3-X5ZxaOfbgw3';
const session = (patient = CAMILA_ID) => Response.json({ patient, access_token: 'test-token' });
function entry(id: string, patient = CAMILA_ID, url = 'Binary/' + id) {
  return { resource: { resourceType: 'DocumentReference', subject: { reference: 'Patient/' + patient },
    content: [{ attachment: { contentType: 'text/html', url } }] } };
}
afterEach(() => vi.unstubAllGlobals());

it('matches verified HTML attachments across pages and preserves individual read failures', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(session())
    .mockResolvedValueOnce(Response.json({ resourceType: 'Bundle', entry: [entry(consent)],
      link: [{ relation: 'next', url: '?page=2' }] }))
    .mockResolvedValueOnce(Response.json({ resourceType: 'Bundle', entry: [entry(letter), entry('unknown'),
      entry('elOgUyaJZeF.RQbDxjcj7yA3', 'other'), entry(letter, CAMILA_ID, 'https://example.org/Binary/' + letter)] }))
    .mockResolvedValueOnce(new Response('<p>Letter</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } }))
    .mockResolvedValueOnce(new Response('', { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  expect(await read()).toEqual([
    { id: letter, title: 'CAR-T medical necessity letter', html: '<p>Letter</p>' },
    { id: consent, title: 'CAR-T consent form', html: null },
  ]);
  expect(fetch.mock.calls.slice(3).map(args => args[0])).toEqual([FHIR_BASE + '/Binary/' + letter, FHIR_BASE + '/Binary/' + consent]);
});

it('checks the patient selected during sign-in before reading any notes', async () => {
  const fetch = vi.fn().mockResolvedValue(session('other'));
  vi.stubGlobal('fetch', fetch);
  await expect(read()).rejects.toThrow('Select Camila');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rejects an off-site pagination link before forwarding the credential', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(session()).mockResolvedValueOnce(Response.json({
    resourceType: 'Bundle', link: [{ relation: 'next', url: 'https://example.org/next' }],
  }));
  vi.stubGlobal('fetch', fetch);
  await expect(read()).rejects.toThrow('unexpected note list address');
  expect(fetch).toHaveBeenCalledTimes(2);
});
