import { describe, expect, it } from 'vitest';
import { doseMarkGaps, doseOutsideShift, draftDoseGaps, selectNoteMarks } from './marMarkGaps';
import { amendCarryForwardFields, buildMarAdminFields, parametersNotCheckedByOther } from './marShared';

const PARAMS = 'Give only if SBP less than 120. Check BP before each dose';

const mark = (over: Record<string, unknown> = {}) => ({
  key: 'p1|o1|09:00',
  patientId: 'p1',
  sessionId: 's1',
  medName: 'Midodrine',
  status: 'given',
  scheduledTime: '09:00',
  isPRN: false,
  reason: '',
  actualTime: '09:00',
  administeredByType: 'nurse',
  administratorName: '',
  parameters: PARAMS,
  ...over,
});

describe('doseMarkGaps: parameters', () => {
  it('requires the acknowledgment and the reading on a dose the nurse gave', () => {
    expect(doseMarkGaps(mark())).toEqual([
      'Midodrine: confirm the parameters were checked before the dose was given',
      'Midodrine: the reading you checked against the parameters (e.g., BP)',
    ]);
    expect(doseMarkGaps(mark({ parametersChecked: true, parametersReading: 'BP 110/70' }))).toEqual([]);
  });

  it('does not let a nurse use "not checked" for her own dose', () => {
    const gaps = doseMarkGaps(mark({ parametersNotChecked: true }));
    expect(gaps).toContain('Midodrine: confirm the parameters were checked before the dose was given');
  });

  it('asks a family-given dose whether the parameters were checked', () => {
    const family = { administeredByType: 'family', administratorName: 'Myra' };
    expect(doseMarkGaps(mark(family))).toEqual([
      'Midodrine: whether the parameters were checked before the dose was given',
      'Midodrine: the reading you checked against the parameters (e.g., BP)',
    ]);
  });

  it('accepts "not checked" on a family-given dose with no reading', () => {
    const m = mark({ administeredByType: 'family', administratorName: 'Myra', parametersNotChecked: true });
    expect(doseMarkGaps(m)).toEqual([]);
  });

  it('still requires the reading when a family-given dose was checked', () => {
    const m = mark({ administeredByType: 'family', administratorName: 'Myra', parametersChecked: true });
    expect(doseMarkGaps(m)).toEqual(['Midodrine: the reading you checked against the parameters (e.g., BP)']);
  });

  it('still requires the name of the person who gave it', () => {
    const m = mark({ administeredByType: 'family', parametersNotChecked: true });
    expect(doseMarkGaps(m)).toEqual(['Midodrine: name of the person who administered it']);
  });

  it('keeps the held-dose rules: a reason and the reading', () => {
    expect(doseMarkGaps(mark({ status: 'held' }))).toEqual([
      'Midodrine: reason it was held',
      'Midodrine: the reading you checked against the parameters (e.g., BP)',
    ]);
  });
});

describe('parametersNotCheckedByOther', () => {
  const base = { status: 'given', parameters: PARAMS, administeredByType: 'family', parametersNotChecked: true };
  it('is true only for a given, non-nurse dose on an order with parameters', () => {
    expect(parametersNotCheckedByOther(base)).toBe(true);
    expect(parametersNotCheckedByOther({ ...base, administeredByType: 'nurse' })).toBe(false);
    expect(parametersNotCheckedByOther({ ...base, administeredByType: '' })).toBe(false);
    expect(parametersNotCheckedByOther({ ...base, status: 'held' })).toBe(false);
    expect(parametersNotCheckedByOther({ ...base, parameters: ' ' })).toBe(false);
    expect(parametersNotCheckedByOther({ ...base, parametersChecked: true })).toBe(false);
  });
});

describe('buildMarAdminFields: parameters not checked', () => {
  const meta = {
    patientId: 'p1',
    date: '2026-11-28',
    sourceNoteId: 'n1',
    documenter: { uid: 'u1', name: 'Test Nurse', credential: 'LPN' },
  };
  const input = (over: Record<string, unknown> = {}) => ({
    patientId: 'p1',
    orderId: 'o1',
    medName: 'Midodrine',
    dose: '5',
    units: 'mg',
    route: 'PO',
    scheduledTime: '09:00',
    status: 'given' as const,
    administeredByType: 'family',
    administratorName: 'Myra',
    actualTime: '09:00',
    reason: '',
    parameters: PARAMS,
    ...over,
  });

  it('stores the flag and blanks any typed reading', () => {
    const f = buildMarAdminFields(input({ parametersNotChecked: true, parametersReading: 'none taken' }), meta);
    expect(f.parametersNotChecked).toBe(true);
    expect(f.parametersChecked).toBe(false);
    expect(f.parametersReading).toBe('');
  });

  it('never stores the flag on a nurse-given dose', () => {
    const f = buildMarAdminFields(
      input({ administeredByType: 'nurse', parametersNotChecked: true, parametersReading: 'BP 110/70' }),
      meta,
    );
    expect(f.parametersNotChecked).toBe(false);
    expect(f.parametersReading).toBe('BP 110/70');
  });

  it('survives an amendment that rebuilds the record', () => {
    const stored = buildMarAdminFields(input({ parametersNotChecked: true }), meta);
    const rebuilt = buildMarAdminFields(
      input({ actualTime: '09:15', ...amendCarryForwardFields(stored as unknown as Record<string, unknown>) }),
      meta,
    );
    expect(rebuilt.parametersNotChecked).toBe(true);
  });
});

describe('selectNoteMarks', () => {
  it('keeps only this client, this session, with a status', () => {
    const records = [
      mark(),
      mark({ key: 'b', patientId: 'p2' }),
      mark({ key: 'c', sessionId: 's2' }),
      mark({ key: 'd', status: '' }),
      mark({ key: 'e', sessionId: undefined }),
    ];
    expect(selectNoteMarks(records, { patientId: 'p1', sessionId: 's1' }).map((r) => r.key)).toEqual([
      'p1|o1|09:00',
      'e',
    ]);
  });
});

describe('doseOutsideShift', () => {
  const w = { shiftStart: '08:00', shiftEnd: '14:30', shiftEndsNextDay: false };
  it('flags a nurse-given dose outside the shift, never a family-given one', () => {
    expect(doseOutsideShift(mark({ actualTime: '22:00' }), w)).toBe('Midodrine at 22:00');
    expect(doseOutsideShift(mark({ actualTime: '22:00', administeredByType: 'family' }), w)).toBeNull();
    expect(doseOutsideShift(mark(), w)).toBeNull();
  });
});

describe('draftDoseGaps (the In-Progress inspector)', () => {
  const draft = (marks: Array<Record<string, unknown>>) => ({
    submissionId: 's1',
    formValues: {
      patientId: 'p1',
      q6_dateofService: '2026-11-28',
      q7_shiftStart: '08:00',
      q62_shiftEndTime: '14:30',
      q62_shiftEndDate: '2026-11-28',
    },
    marAdminState: marks,
  });

  it('lists a family-given dose that has not answered the parameters question', () => {
    const gaps = draftDoseGaps(draft([mark({ administeredByType: 'family', administratorName: 'Myra' })]));
    expect(gaps[0]).toBe('Midodrine: whether the parameters were checked before the dose was given');
  });

  it('is clean once the dose is fully documented', () => {
    const done = mark({ administeredByType: 'family', administratorName: 'Myra', parametersNotChecked: true });
    expect(draftDoseGaps(draft([done]))).toEqual([]);
  });

  it('lists a nurse-given dose outside the shift', () => {
    const late = mark({ actualTime: '22:00', parametersChecked: true, parametersReading: 'BP 110/70' });
    expect(draftDoseGaps(draft([late]))).toEqual([
      'Midodrine at 22:00: marked as given by the nurse, outside the shift times on the note',
    ]);
  });

  it('ignores marks from another client or another note, and drafts with no client', () => {
    expect(draftDoseGaps(draft([mark({ patientId: 'p2' }), mark({ sessionId: 'other' })]))).toEqual([]);
    expect(draftDoseGaps({ formValues: {}, marAdminState: [mark()] })).toEqual([]);
  });
});
