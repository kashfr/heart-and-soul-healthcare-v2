import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import type { AuthedCaller } from './adminAuthGuard';
import { clientAuditActor } from './clientAuditActor';
import { isPpotLookalike, PPOT_DOC_CATEGORY } from './ppotShared';

/**
 * A signed Appendix T that reached a client's Documents as an ordinary
 * document (uploaded by hand, carried over from the referral, recategorized)
 * leaves the PPOT request waiting, and the Fax Center keeps faxing the
 * physician. These helpers let the Documents tab ask "is this the signed
 * PPOT?" and close the request from the document that is already on file.
 * See docs/features/fax-center-inbound.md.
 */

const REQUESTS = 'ppotRequests';

export interface OpenClientPpot {
  recipientName: string;
  /** YYYY-MM-DD the request was first faxed. */
  date: string;
  requestType: 'new' | 'recert';
  followupCount: number;
}

/** The client's PPOT request, when it is still waiting on the signed form. */
export async function openPpotForClient(patientId: string): Promise<OpenClientPpot | null> {
  const snap = await adminDb().collection(REQUESTS).doc(`client_${patientId}`).get();
  const x = snap.data();
  if (!x || x.status !== 'sent') return null;
  return {
    recipientName: String(x.recipientName || ''),
    date: String(x.date || ''),
    requestType: x.requestType === 'recert' ? 'recert' : 'new',
    followupCount: Number(x.followupCount || 0),
  };
}

/** Titles of documents on the chart that look like a signed PPOT nobody has answered for. */
export async function clientPpotLookalikes(patientId: string): Promise<{ id: string; title: string }[]> {
  const snap = await adminDb().collection('patientDocuments').where('patientId', '==', patientId).get();
  return snap.docs
    .filter((d) => isPpotLookalike(d.data()))
    .map((d) => ({ id: d.id, title: String(d.data().title || d.data().fileName || 'Document') }));
}

type Result = { ok: true } | { ok: false; status: number; error: string };

/**
 * Mark a document already on the chart as the signed Appendix T for the
 * client's open request: the request becomes received (so follow-ups stop,
 * exactly as File as Signed PPOT), and the document is labeled as the signed
 * PPOT. The file itself is not touched. One transaction, so two people
 * cannot both close the request.
 */
export async function markDocumentAsSignedPpot(documentId: string, signedDate: string, caller: AuthedCaller): Promise<Result> {
  const db = adminDb();
  const docRef = db.collection('patientDocuments').doc(documentId);
  const byName = caller.profile.displayName || caller.email || '';
  return db.runTransaction<Result>(async (tx) => {
    const docSnap = await tx.get(docRef);
    if (!docSnap.exists) return { ok: false, status: 404, error: 'Document not found.' };
    const d = docSnap.data() as Record<string, unknown>;
    if (d.contentType !== 'application/pdf') return { ok: false, status: 400, error: 'Only a PDF can be marked as the signed PPOT.' };
    if (d.autoFiled) return { ok: false, status: 400, error: 'This PDF was generated from a note or service plan; it is not a signed PPOT.' };
    const patientId = String(d.patientId || '');
    const key = `client_${patientId}`;
    const reqRef = db.collection(REQUESTS).doc(key);
    const req = await tx.get(reqRef);
    if (!req.exists || req.data()?.status !== 'sent') {
      return { ok: false, status: 409, error: 'This client has no PPOT request waiting. It may already have been marked received or cancelled.' };
    }
    tx.update(reqRef, {
      status: 'received',
      received: {
        signedDate,
        inboundFaxId: String(d.inboundFaxId || ''),
        source: 'document',
        documentId,
        storagePath: String(d.storagePath || ''),
        byUid: caller.uid,
        byName,
        at: FieldValue.serverTimestamp(),
      },
    });
    tx.update(docRef, {
      ...clientAuditActor(caller),
      category: PPOT_DOC_CATEGORY,
      docDate: signedDate,
      ppotRequestKey: key,
      ppotCheck: 'yes',
      ppotCheckBy: caller.uid,
      ppotCheckByName: byName,
      ppotCheckAt: FieldValue.serverTimestamp(),
    });
    return { ok: true };
  });
}

/** Record that a lookalike is NOT the signed PPOT, so the tab stops asking and follow-up faxes resume. */
export async function dismissPpotLookalike(documentId: string, caller: AuthedCaller): Promise<Result> {
  const ref = adminDb().collection('patientDocuments').doc(documentId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, error: 'Document not found.' };
  await ref.update({
    ...clientAuditActor(caller),
    ppotCheck: 'no',
    ppotCheckBy: caller.uid,
    ppotCheckByName: caller.profile.displayName || caller.email || '',
    ppotCheckAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
}
