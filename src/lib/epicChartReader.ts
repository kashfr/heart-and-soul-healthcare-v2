import { FHIR_BASE } from './camilaNotes';
import { EpicReadError, openEpicSession } from './epicSandboxReader';
import type { EpicChartNote } from './epicChart';

type Session = Awaited<ReturnType<typeof openEpicSession>>;
type HumanName = { use?: string; given?: string[]; family?: string };
type Reference = {
  id?: string; resourceType?: string; status?: string; docStatus?: string; date?: string;
  subject?: { reference?: string }; description?: string; type?: { text?: string; coding?: { display?: string }[] };
  content?: { attachment?: { url?: string; contentType?: string; title?: string; creation?: string } }[];
};

export async function readEpicChart(session: Session) {
  const { patientId, read } = session;
  const patientPath = 'Patient/' + patientId;
  const patientResponse = await read(FHIR_BASE + '/' + patientPath, 'application/fhir+json');
  if (!patientResponse.ok) throw new EpicReadError('Epic could not confirm the patient’s identity.');
  const patient = await patientResponse.json();
  const names: HumanName[] = Array.isArray(patient.name) ? patient.name : [];
  const official = names.find(n => n.use === 'official') ?? names.find(n => !n.use || n.use === 'usual');
  if (patient.resourceType !== 'Patient' || patient.id !== patientId || !official?.family || !official.given?.length ||
      !/^\d{4}-\d{2}-\d{2}$/.test(patient.birthDate ?? '')) {
    throw new EpicReadError('Epic did not supply a full patient name and date of birth for matching.');
  }
  const name = [...official.given, official.family].join(' ');
  const dob: string = patient.birthDate;
  const notes: EpicChartNote[] = [];
  const visited = new Set<string>();
  const attachments = new Set<string>();
  let omitted = 0;
  let bytes = 0;
  let page = FHIR_BASE + '/DocumentReference?patient=' + encodeURIComponent(patientId) + '&category=clinical-note';
  while (page) {
    if (visited.has(page) || visited.size >= 20 || !page.startsWith(FHIR_BASE + '/')) throw new EpicReadError('Epic returned an invalid or oversized note list.');
    visited.add(page);
    const res = await read(page, 'application/fhir+json');
    if (!res.ok) throw new EpicReadError('Epic could not open the clinical note list.');
    const bundle = await res.json();
    if (bundle.resourceType !== 'Bundle') throw new EpicReadError('Epic returned an invalid note list.');
    for (const { resource: r } of (bundle.entry ?? []) as { resource?: Reference }[]) {
      if (r?.resourceType !== 'DocumentReference' || !r.id || r.status !== 'current' || r.docStatus === 'entered-in-error' ||
          ![patientPath, FHIR_BASE + '/' + patientPath].includes(r.subject?.reference ?? '')) continue;
      for (const { attachment: a } of r.content ?? []) {
        const format = a?.contentType?.split(';')[0].trim().toLowerCase();
        if (!a?.url || (format !== 'text/html' && format !== 'text/plain')) { omitted++; continue; }
        const url = new URL(a.url, FHIR_BASE + '/');
        const prefix = FHIR_BASE + '/Binary/';
        const id = url.href.slice(prefix.length);
        if (!url.href.startsWith(prefix) || !/^[A-Za-z0-9.-]{1,64}$/.test(id)) { omitted++; continue; }
        const key = r.id + '/' + id;
        if (attachments.has(key)) continue;
        attachments.add(key);
        if (attachments.size > 100) throw new EpicReadError('This import exceeds the 100-attachment limit.');
        const attachment = await read(url.href, format);
        if (!attachment.ok || attachment.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== format) { omitted++; continue; }
        const body = await attachment.text();
        const size = Buffer.byteLength(body);
        if (!body.trim() || size > 500_000) { omitted++; continue; }
        bytes += size;
        if (bytes > 4_000_000) throw new EpicReadError('These notes exceed the size limit for one import.');
        notes.push({ documentId: r.id, attachmentId: id, title: a.title || r.description || r.type?.text || r.type?.coding?.[0]?.display || 'Epic clinical note',
          documentDate: a.creation || r.date || '', format, body });
      }
    }
    const next = bundle.link?.find((link: { relation?: string }) => link.relation === 'next')?.url;
    page = next ? new URL(next, page).href : '';
  }
  if (!notes.length) throw new EpicReadError('Epic returned no readable, current text notes for this patient. Nothing was filed.');
  return { patientId, name, dob, notes, omitted };
}
