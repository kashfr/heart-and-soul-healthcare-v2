import type { Firestore, Query, Transaction } from 'firebase-admin/firestore';
import { adminDb } from './firebaseAdmin';
import { AdminAuthError, type AuthedCaller } from './adminAuthGuard';
import { mergeWithDefaults } from './settings';
import { listFilters, searchFields, searchSubmissionHistory } from './submissionListSearch';
import { listPageFields, submissionSummary } from './submissionSummary';
import { submissionHoursCsv } from './submissionHoursCsv';
import { listHours, oversightForList, type ListBilling } from './submissionListHours';
import { BILLING_RATES_COLLECTION, toRate } from './billingRatesData';
import { HOURS_AUTH_COLLECTION, toAuth } from './hoursAuthorizationsData';
import type { HoursAuthorization } from './shiftHours';
import type { SubmissionSummary } from './submissions';

interface ListRequest { query: string; page: number; target?: string; ids?: string[]; exportCsv?: boolean; timeZone?: string }
const validId = (id: unknown): id is string => typeof id === 'string' && !!id && id.length <= 1500 && !id.includes('/') && id !== '.' && id !== '..';

export function parseListRequest(raw: unknown): ListRequest {
  if (!raw || typeof raw !== 'object') throw new AdminAuthError(400, 'Invalid list request.');
  const { query = '', page = 1, target, ids, exportCsv, timeZone } = raw as Partial<ListRequest>;
  if (typeof query !== 'string' || query.length > 16000 || !Number.isSafeInteger(page) || page < 1 ||
      (target !== undefined && !validId(target)) ||
      (ids !== undefined && (!Array.isArray(ids) || ids.length > 100 || !ids.every(validId)))) {
    throw new AdminAuthError(400, 'Invalid list request.');
  }
  if (exportCsv !== undefined && (exportCsv !== true || ids !== undefined || target !== undefined)) throw new AdminAuthError(400, 'Invalid export.');
  if (timeZone !== undefined) {
    try {
      if (typeof timeZone !== 'string' || timeZone.length > 100) throw new Error();
      new Intl.DateTimeFormat('en-US', { timeZone });
    } catch { throw new AdminAuthError(400, 'Invalid time zone.'); }
  }
  return { query, page, target, ids, exportCsv, timeZone };
}

async function nursePatients(db: Firestore, tx: Transaction, uid: string) {
  const patients = await tx.get(db.collection('patients').where('assignedNurseIds', 'array-contains', uid).select());
  return patients.docs.map(d => d.id);
}

async function ownerBilling(db: Firestore, tx: Transaction) {
  const [rates, patients, authorizations] = await Promise.all([
    tx.get(db.collection(BILLING_RATES_COLLECTION).select('program', 'bucket', 'credential', 'serviceCode', 'modifier', 'ratePerUnit', 'effectiveFrom', 'effectiveTo')),
    tx.get(db.collection('patients').select('program')),
    tx.get(db.collection(HOURS_AUTH_COLLECTION)),
  ]);
  const auths = new Map<string, HoursAuthorization[]>();
  for (const doc of authorizations.docs) {
    const auth = toAuth(doc.id, doc.data());
    const list = auths.get(auth.patientId) ?? [];
    list.push(auth);
    auths.set(auth.patientId, list);
  }
  for (const list of auths.values()) list.sort((a, b) => b.from.localeCompare(a.from));
  return {
    rates: rates.docs.map(d => toRate(d.id, d.data())),
    programs: patients.docs.map(d => [d.id, String(d.get('program') || '')] as [string, string]),
    auths,
  };
}

export async function readSubmissionList(caller: AuthedCaller, input: ListRequest) {
  const db = adminDb();
  return db.runTransaction(async tx => {
    // Check both identities at the same snapshot as note and care-team reads.
    const user = (await tx.get(db.collection('users').doc(caller.uid))).data();
    if (user?.active !== true || !['admin', 'supervisor', 'nurse'].includes(user.role)) {
      throw new AdminAuthError(403, 'Submissions access required.');
    }
    let uid = caller.uid;
    let role = user.role;
    if (input.target) {
      if (role !== 'admin') throw new AdminAuthError(403, 'Administrator access required for View As.');
      const target = (await tx.get(db.collection('users').doc(input.target))).data();
      if (target?.active !== true || !['nurse', 'supervisor'].includes(target.role)) {
        throw new AdminAuthError(403, 'This staff member cannot view submissions.');
      }
      uid = input.target;
      role = target.role;
    }
    if (input.exportCsv && role !== 'admin') throw new AdminAuthError(403, 'Administrator access required for export.');
    const notes = db.collection('progressNotes');
    const nurseUid = role === 'nurse' ? uid : null;
    const [settingsDoc, teamIds] = await Promise.all([
      tx.get(db.doc('settings/global')),
      nurseUid ? nursePatients(db, tx, nurseUid) : Promise.resolve([]),
    ]);
    const settings = mergeWithDefaults(settingsDoc.data() ?? null);
    const summarize = (doc: { id: string; data(): Record<string, unknown> }) =>
      submissionSummary(doc, settings.vitals.rangesByAgeGroup);

    // IDs from a previous page are hints. Verify current visibility again on
    // every request, including after a care-team reassignment or deletion.
    async function readPage(ids: string[]) {
      if (!ids.length) return [];
      const docs = await tx.getAll(...ids.map(id => notes.doc(id)), { fieldMask: listPageFields });
      const rows: SubmissionSummary[] = [];
      for (const doc of docs) {
        const data = doc.data();
        if (!data || (nurseUid && data.nurseId !== nurseUid && !teamIds.includes(data.patientId))) {
          throw new AdminAuthError(409, 'The submissions list has changed. Refresh to see current results.');
        }
        rows.push(summarize({ id: doc.id, data: () => data }));
      }
      return rows;
    }
    if (input.ids) return { rows: await readPage(input.ids) };

    const filters = listFilters(new URLSearchParams(input.query), settings);
    const fields = searchFields(filters);
    const queries: Query[] = [];
    if (nurseUid) {
      queries.push(notes.where('nurseId', '==', nurseUid));
      for (let i = 0; i < teamIds.length; i += 30) {
        queries.push(notes.where('patientId', 'in', teamIds.slice(i, i + 30)));
      }
    } else {
      queries.push(notes);
    }
    const [snapshots, owner] = await Promise.all([
      Promise.all(queries.map(q => tx.get(q.select(...fields)))),
      role === 'admin' ? ownerBilling(db, tx) : Promise.resolve(null),
    ]);
    const unique = new Map<string, SubmissionSummary>();
    for (const snap of snapshots) {
      for (const doc of snap.docs) {
        if (!unique.has(doc.id)) unique.set(doc.id, submissionSummary(doc, settings.vitals.rangesByAgeGroup, filters.flagAbnormal || filters.sortParam === 'flags'));
      }
    }
    const history = [...unique.values()];
    const billing: ListBilling | null = owner && {
      rates: owner.rates, programs: owner.programs, oversight: [...oversightForList(history, owner.auths)],
    };
    const index = searchSubmissionHistory(history, filters, nurseUid, settings.cosign.requiredCredentials, billing);
    if (input.exportCsv && index.hoursStats) {
      const sorted = index.ids.map(id => unique.get(id)!);
      const csv = submissionHoursCsv(sorted, index.hoursStats, listHours(billing, filters.rangeFrom, filters.rangeTo),
        filters.rangeFrom, filters.rangeTo, input.timeZone || 'America/New_York');
      return { ids: index.ids, csv };
    }
    const size = settings.submissions.pageSize;
    const page = Math.min(input.page, Math.max(1, Math.ceil(index.ids.length / size)));
    return { index, pageSize: size, rows: await readPage(index.ids.slice((page - 1) * size, page * size)) };
  }, { readOnly: true });
}
