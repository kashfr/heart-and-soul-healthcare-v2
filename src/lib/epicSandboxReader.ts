import { CAMILA_ID, EPIC_BASE, FHIR_BASE, sampleNotes } from './camilaNotes';

export class EpicReadError extends Error {}

interface SearchBundle {
  resourceType?: string;
  entry?: { resource?: {
    resourceType?: string;
    subject?: { reference?: string };
    content?: { attachment?: { contentType?: string; url?: string } }[];
  } }[];
  link?: { relation?: string; url?: string }[];
}

export async function openEpicSession(code: string, verifier: string, clientId: string, redirectUri: string) {
  const exchange = await fetch(EPIC_BASE + '/oauth2/token', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri,
    }),
  });
  if (!exchange.ok) throw new EpicReadError('Epic sign-in expired or was declined. Connect again.');
  const token = await exchange.json();
  if (typeof token.patient !== 'string' || !/^[A-Za-z0-9.-]{1,64}$/.test(token.patient)) throw new EpicReadError('Epic did not identify the selected patient.');
  if (typeof token.access_token !== 'string' || !token.access_token) throw new EpicReadError('Epic did not return an access token. Connect again.');

  // Only fixed sandbox endpoints receive this credential. It lives for this request.
  const read = (url: string, accept: string) => fetch(url, {
    headers: { Authorization: 'Bearer ' + token.access_token, Accept: accept },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  return { patientId: token.patient as string, read };
}

export async function readCamilaNotes(code: string, verifier: string, clientId: string, redirectUri: string) {
  const { patientId, read } = await openEpicSession(code, verifier, clientId, redirectUri);
  if (patientId !== CAMILA_ID) throw new EpicReadError('Select Camila Lopez at Epic to open this demo.');
  const search = FHIR_BASE + '/DocumentReference?patient=' + CAMILA_ID + '&category=clinical-note';
  let next: string | undefined = search;
  const visited = new Set<string>();
  const listed = new Set<string>();
  while (next) {
    if (visited.has(next) || visited.size >= 20) throw new EpicReadError('Epic returned an incomplete note list. Connect again.');
    visited.add(next);
    const response = await read(next, 'application/fhir+json');
    if (!response.ok) throw new EpicReadError('Epic could not open the clinical note list. Connect again.');
    const bundle: SearchBundle = await response.json();
    if (bundle.resourceType !== 'Bundle') throw new EpicReadError('Epic did not return a clinical note list.');
    for (const { resource } of bundle.entry ?? []) {
      if (resource?.resourceType !== 'DocumentReference') continue;
      const subject = resource.subject?.reference;
      if (subject !== 'Patient/' + CAMILA_ID && subject !== FHIR_BASE + '/Patient/' + CAMILA_ID) continue;
      for (const { attachment } of resource.content ?? []) {
        if (attachment?.contentType?.split(';')[0].trim() !== 'text/html' || !attachment.url) continue;
        listed.add(new URL(attachment.url, FHIR_BASE + '/').href);
      }
    }
    const link = bundle.link?.find(item => item.relation === 'next')?.url;
    next = link ? new URL(link, next).href : undefined;
    if (next && !next.startsWith(FHIR_BASE + '/')) throw new EpicReadError('Epic returned an unexpected note list address.');
  }
  // Fetch only the verified demo notes that Epic actually listed for this patient.
  return Promise.all(sampleNotes.filter(note => listed.has(FHIR_BASE + '/Binary/' + note.id)).map(async ({ id, title }) => {
    try {
      const note = await read(FHIR_BASE + '/Binary/' + id, 'text/html');
      if (note.ok && note.headers.get('content-type')?.split(';')[0].trim() === 'text/html') {
        return { id, title, html: await note.text() };
      }
    } catch {
      // An unavailable attachment shouldn't prevent the other notes from opening.
    }
    return { id, title, html: null };
  }));
}
