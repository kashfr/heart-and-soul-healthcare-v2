import { describe, expect, it } from 'vitest';
import {
  isPpotLookalike,
  looksLikePpot,
  cleanMedicaidId,
  defaultPpotNote,
  latestAuthEnd,
  ppotCandidatesForInbound,
  validatePpotFiling,
  ppotSubjectFromReferral,
  ppotPhysicianOptions,
  defaultPpotRequestType,
  samePhysician,
  recertStatus,
  validatePpotSendInput,
  ppotReminderNote,
  ppotRequestUrgency,
  shouldAdvanceOrderDate,
} from './ppotShared';

describe('cleanMedicaidId', () => {
  it('keeps a real ID, stripped of spaces and dashes', () => {
    expect(cleanMedicaidId('1234 5678 9012')).toBe('123456789012');
    expect(cleanMedicaidId('ab-123456')).toBe('AB123456');
  });
  it('drops placeholders so the physician fills it in', () => {
    expect(cleanMedicaidId('Will provide later')).toBe('');
    expect(cleanMedicaidId('N/A')).toBe('');
    expect(cleanMedicaidId('none')).toBe('');
    expect(cleanMedicaidId('')).toBe('');
    expect(cleanMedicaidId('123')).toBe('');
  });
});

describe('ppotSubjectFromReferral', () => {
  it('reads our own form (Medicaid # plus the physician section)', () => {
    const s = ppotSubjectFromReferral({
      id: 'r1',
      clientName: 'Jane Doe',
      stage: 'assessment',
      details: [
        { label: 'Date of birth', value: '01/02/2015' },
        { label: 'Medicaid #', value: '123456789012' },
        { label: "Child's physician", value: 'Dr. Patel' },
        { label: 'Physician office', value: 'Peachtree Pediatrics' },
        { label: 'Physician fax', value: '(404) 555-0101' },
      ],
    });
    expect(s).toMatchObject({ kind: 'referral', name: 'Jane Doe', dob: '01/02/2015', medicaidId: '123456789012', physicianName: 'Dr. Patel', physicianOffice: 'Peachtree Pediatrics', physicianFax: '4045550101', context: 'assessment' });
  });
  it('reads the GAPP website label and treats "Will provide later" as unknown', () => {
    const s = ppotSubjectFromReferral({ id: 'r2', clientName: 'Sam', details: [{ label: "Member's Medicaid ID", value: 'Will provide later' }] });
    expect(s.medicaidId).toBe('');
    expect(s.physicianFax).toBe('');
    const t = ppotSubjectFromReferral({ id: 'r3', clientName: 'Ann', details: [{ label: "Member's Medicaid ID", value: '999888777666' }] });
    expect(t.medicaidId).toBe('999888777666');
  });
});

describe('latestAuthEnd', () => {
  it('picks the latest valid end date', () => {
    expect(latestAuthEnd([{ to: '2026-10-31' }, { to: '2027-04-30' }, { to: '' }, { to: null }, { to: 'junk' }])).toBe('2027-04-30');
    expect(latestAuthEnd([])).toBe('');
  });
});

describe('recertStatus', () => {
  const base = { authEnd: '2026-11-07', leadDays: 45, lastRequestDate: '' };
  it('is due inside the 45-day window with no request yet', () => {
    expect(recertStatus({ ...base, today: '2026-09-24' })).toEqual({ due: true, daysLeft: 44, requestedThisCycle: false });
  });
  it('is not due before the window opens', () => {
    expect(recertStatus({ ...base, today: '2026-09-20' }).due).toBe(false);
  });
  it('stops once a request went out this cycle, including an early one', () => {
    expect(recertStatus({ ...base, today: '2026-10-01', lastRequestDate: '2026-09-25' }).due).toBe(false);
    expect(recertStatus({ ...base, today: '2026-10-01', lastRequestDate: '2026-08-25' }).due).toBe(false);
  });
  it("ignores last cycle's request", () => {
    expect(recertStatus({ ...base, today: '2026-10-01', lastRequestDate: '2026-05-01' }).due).toBe(true);
  });
  it('keeps flagging for a grace period after the end, then gives up', () => {
    expect(recertStatus({ ...base, today: '2026-11-20' }).due).toBe(true);
    expect(recertStatus({ ...base, today: '2026-12-20' }).due).toBe(false);
  });
  it('has nothing to say without an authorization', () => {
    expect(recertStatus({ ...base, authEnd: '', today: '2026-10-01' })).toEqual({ due: false, daysLeft: null, requestedThisCycle: false });
  });
});

describe('validatePpotSendInput', () => {
  const good = { subjectKind: 'client' as const, subjectId: 'p1', requestType: 'recert' as const, recipientName: 'Dr. Patel', recipientOrg: '', toNumber: '404-555-0101', confirmNumber: '(404) 555-0101', medicaidId: '', note: '' };
  it('accepts a complete request, with or without a Medicaid ID', () => {
    expect(validatePpotSendInput(good)).toEqual({});
    expect(validatePpotSendInput({ ...good, medicaidId: '123456789012' })).toEqual({});
  });
  it('requires a subject, a type, and a confirmed number', () => {
    const e = validatePpotSendInput({ ...good, subjectId: '', requestType: undefined, confirmNumber: '404-555-0102' });
    expect(e.subject).toBeTruthy();
    expect(e.requestType).toBeTruthy();
    expect(e.confirmNumber).toMatch(/do not match/);
  });
  it('rejects a malformed Medicaid ID', () => {
    expect(validatePpotSendInput({ ...good, medicaidId: '12' }).medicaidId).toBeTruthy();
  });
});

describe('defaultPpotNote', () => {
  it('asks for the Medicaid number only when we lack it, and never uses a dash', () => {
    expect(defaultPpotNote('new', false)).toMatch(/Medicaid number/);
    expect(defaultPpotNote('recert', true)).not.toMatch(/Medicaid number/);
    expect(defaultPpotNote('recert', true)).toMatch(/recertification/);
    expect(defaultPpotNote('new', false)).not.toMatch(/[–—]/);
  });
});

describe('ppotCandidatesForInbound', () => {
  const open = [
    { key: 'client_p1', subjectKind: 'client' as const, subjectId: 'p1', memberName: 'Jane', requestType: 'recert' as const, recipientName: 'Dr. Patel', toNumber: '4045550101', date: '2026-09-20', remindedDate: '' },
    { key: 'referral_r1', subjectKind: 'referral' as const, subjectId: 'r1', memberName: 'Sam', requestType: 'new' as const, recipientName: 'Dr. Lee', toNumber: '7705550199', date: '2026-09-21', remindedDate: '' },
  ];
  it('matches on caller ID or station ID, with or without the leading 1', () => {
    expect(ppotCandidatesForInbound(['14045550101', ''], open)).toEqual(['client_p1']);
    expect(ppotCandidatesForInbound(['', '(770) 555-0199'], open)).toEqual(['referral_r1']);
  });
  it('suggests nothing for an unknown or blank sender', () => {
    expect(ppotCandidatesForInbound(['6785550000'], open)).toEqual([]);
    expect(ppotCandidatesForInbound(['', 'FAX'], open)).toEqual([]);
  });
});

describe('validatePpotFiling', () => {
  it('needs a request and a real, past-or-today signed date', () => {
    expect(validatePpotFiling({ requestKey: 'client_p1', signedDate: '2026-09-24' }, '2026-09-24')).toBeNull();
    expect(validatePpotFiling({ requestKey: '', signedDate: '2026-09-24' }, '2026-09-24')).toMatch(/Choose/);
    expect(validatePpotFiling({ requestKey: 'client_p1', signedDate: '09/24/2026' }, '2026-09-24')).toMatch(/date/);
    expect(validatePpotFiling({ requestKey: 'client_p1', signedDate: '2026-09-25' }, '2026-09-24')).toMatch(/future/);
  });
});

describe('ppotRequestUrgency', () => {
  const t = { overdueDays: 14, escalateDays: 30 };
  it('is open before the overdue threshold, then overdue, then escalated', () => {
    expect(ppotRequestUrgency('2026-09-01', '2026-09-14', t)).toBe('open');
    expect(ppotRequestUrgency('2026-09-01', '2026-09-15', t)).toBe('overdue');
    expect(ppotRequestUrgency('2026-09-01', '2026-10-01', t)).toBe('escalated');
  });
  it('treats an undated request as open', () => {
    expect(ppotRequestUrgency('', '2026-10-01', t)).toBe('open');
  });
});

describe('ppotReminderNote', () => {
  it('says it is a follow-up request with the first date, and never uses a dash', () => {
    const n = ppotReminderNote('recert', '09/01/2026', true);
    expect(n).toMatch(/^Follow-up request\. We faxed this Appendix T request on 09\/01\/2026/);
    expect(n).toMatch(/recertification/);
    expect(n).not.toMatch(/[–—]/);
  });
});

describe('shouldAdvanceOrderDate', () => {
  it('moves a blank or older date forward, never backward', () => {
    expect(shouldAdvanceOrderDate('', '2026-09-25')).toBe(true);
    expect(shouldAdvanceOrderDate(undefined, '2026-09-25')).toBe(true);
    expect(shouldAdvanceOrderDate('2025-10-01', '2026-09-25')).toBe(true);
    expect(shouldAdvanceOrderDate('2026-09-25', '2026-09-25')).toBe(false);
    expect(shouldAdvanceOrderDate('2026-09-30', '2026-09-25')).toBe(false);
  });
  it('ignores a bad signed date', () => {
    expect(shouldAdvanceOrderDate('', 'soon')).toBe(false);
  });
});

describe('ppotPhysicianOptions', () => {
  it('lists the Physicians card with the practice, and folds the attending into the matching entry', () => {
    const opts = ppotPhysicianOptions(
      { name: 'Dana R. Sample, MD', fax: '(404) 555-0188' },
      [
        { name: 'Dr. Dana R. Sample', specialty: 'Primary Care', practice: 'Peachtree Pediatrics', fax: '' },
        { name: 'Sam Reed, MD', specialty: 'Neurology', practice: 'Atlanta Neuro', fax: '(404) 555-0102' },
      ],
    );
    expect(opts).toEqual([
      { name: 'Dr. Dana R. Sample', specialty: 'Primary Care', office: 'Peachtree Pediatrics', fax: '4045550188' },
      { name: 'Sam Reed, MD', specialty: 'Neurology', office: 'Atlanta Neuro', fax: '4045550102' },
    ]);
  });
  it('puts an attending the card does not list first, and is empty with nothing on file', () => {
    expect(ppotPhysicianOptions({ name: 'Dr. Patel', fax: '4045550101' }, [{ name: 'Sam Reed, MD', specialty: 'Neurology' }]).map((o) => o.name)).toEqual(['Dr. Patel', 'Sam Reed, MD']);
    expect(ppotPhysicianOptions({ name: '', fax: '' }, [])).toEqual([]);
  });
  it('a referral offers its intake physician with the office', () => {
    const s = ppotSubjectFromReferral({ id: 'r1', clientName: 'Jane', details: [{ label: "Child's physician", value: 'Dr. Patel' }, { label: 'Physician office', value: 'Peachtree Pediatrics' }, { label: 'Physician fax', value: '(404) 555-0101' }] });
    expect(s.physicians).toEqual([{ name: 'Dr. Patel', office: 'Peachtree Pediatrics', fax: '4045550101', specialty: '' }]);
  });
});

describe('samePhysician', () => {
  it('ignores titles and punctuation, and never matches a blank', () => {
    expect(samePhysician('Dana R. Sample, MD', 'Dr. Dana R Sample')).toBe(true);
    expect(samePhysician('Dana Sample', 'Sam Reed')).toBe(false);
    expect(samePhysician('', '')).toBe(false);
  });
});

describe('defaultPpotRequestType', () => {
  it('a referral is a new case; a client is a recertification only with an authorization on file', () => {
    expect(defaultPpotRequestType({ kind: 'referral', authEnd: '' })).toBe('new');
    expect(defaultPpotRequestType({ kind: 'client', authEnd: '2027-04-30' })).toBe('recert');
    expect(defaultPpotRequestType({ kind: 'client', authEnd: '' })).toBe('');
  });
});

describe('looksLikePpot', () => {
  it('recognizes the ways a signed Appendix T gets labeled', () => {
    expect(looksLikePpot({ title: 'Test Client   Physician Plan of Treatment (1)' })).toBe(true);
    expect(looksLikePpot({ title: 'signed ppot' })).toBe(true);
    expect(looksLikePpot({ fileName: 'Appendix_T_Signed_11-20-2026.pdf' })).toBe(true);
    expect(looksLikePpot({ title: 'Scan', category: 'ISP / Plan of Treatment' })).toBe(true);
  });
  it('leaves ordinary documents alone', () => {
    expect(looksLikePpot({ title: 'Georgia HIPAA Medical Release Form', category: 'Consent / Release (ROI)' })).toBe(false);
    expect(looksLikePpot({ title: 'Plan of care', category: 'Plan of Care (485)' })).toBe(false);
    expect(looksLikePpot({ title: 'Appendix P', fileName: 'spot-check.pdf' })).toBe(false);
  });
  it('stops asking once answered, archived, already linked, or not a PDF', () => {
    const d = { title: 'Signed PPOT', contentType: 'application/pdf' };
    expect(isPpotLookalike(d)).toBe(true);
    expect(isPpotLookalike({ ...d, ppotCheck: 'no' })).toBe(false);
    expect(isPpotLookalike({ ...d, archived: true })).toBe(false);
    expect(isPpotLookalike({ ...d, ppotRequestKey: 'client_p1' })).toBe(false);
    expect(isPpotLookalike({ ...d, contentType: 'image/jpeg' })).toBe(false);
  });
});
