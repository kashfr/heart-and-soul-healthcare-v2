import { describe, expect, it } from 'vitest';
import {
  amendCarryForwardFields,
  amendmentChain,
  buildMarAdminFields,
  classifyDoseAgainstShift,
  classifyDoseAgainstShiftSet,
  decideNurseDoseGate,
  compareMarOrders,
  computeRequiredDoseGaps,
  deriveInitials,
  doseTimeStatus,
  looksLikeUnknownPhysician,
  orderSignedAgeDays,
  physicianAttributionPending,
  physicianOrderStale,
  regimenFieldsChanged,
  regimenFields,
  REGIMEN_FIELDS,
  inheritMeasurement,
  measurementFields,
  isSameDayAmendable,
  isCorrectionOnly,
  describeRegimenChanges,
  describeFrequency,
  parseHHMM,
  parseValueOptions,
  resolveCurrentAdministrations,
  anchorDefaultTime,
  cleanTimeLabels,
  describeSlot,
  isPristineSchedule,
  slotAnchor,
  suggestedScheduleFor,
  timeLabelsFromRows,
  type MarAdminFieldInput,
  type MarAdminFieldMeta,
} from './marShared';

const meta: MarAdminFieldMeta = {
  patientId: 'pat-1',
  date: '2026-06-15',
  sourceNoteId: 'note-1',
  documenter: { uid: 'uid-9', name: 'Sam Jones', credential: 'RN' },
};

function input(overrides: Partial<MarAdminFieldInput> = {}): MarAdminFieldInput {
  return {
    orderId: 'ord-1',
    medName: 'Acetaminophen',
    dose: '500',
    units: 'mg',
    route: 'PO (by mouth)',
    scheduledTime: '08:00',
    status: 'given',
    administeredByType: 'nurse',
    administratorName: '',
    actualTime: '08:05',
    initials: 'SJ',
    reason: '',
    ...overrides,
  };
}

describe('buildMarAdminFields', () => {
  it('pins identity + documenter from meta, never from the row', () => {
    const f = buildMarAdminFields(input(), meta);
    expect(f.patientId).toBe('pat-1');
    expect(f.date).toBe('2026-06-15');
    expect(f.sourceNoteId).toBe('note-1');
    expect(f.documentedBy).toBe('uid-9');
    expect(f.documentedByName).toBe('Sam Jones');
    expect(f.documentedByCredential).toBe('RN');
  });

  it('blanks the reason for a SCHEDULED given dose (a scheduled dose carries no reason)', () => {
    const f = buildMarAdminFields(input({ status: 'given', reason: 'should be dropped' }), meta);
    expect(f.reason).toBe('');
    expect(f.actualTime).toBe('08:05');
  });

  it('PRESERVES the reason for a PRN given dose (the why-given indication)', () => {
    const f = buildMarAdminFields(
      input({ status: 'given', scheduledTime: 'PRN', isPRN: true, reason: '  pain 6/10  ' }),
      meta,
    );
    expect(f.reason).toBe('pain 6/10');
  });

  it('treats scheduledTime "PRN" as PRN even when isPRN flag is absent', () => {
    const f = buildMarAdminFields(input({ status: 'given', scheduledTime: 'PRN', reason: 'fever' }), meta);
    expect(f.reason).toBe('fever');
  });

  it('keeps the reason for held / refused and drops the actual time', () => {
    const held = buildMarAdminFields(input({ status: 'held', actualTime: '08:05', reason: ' asleep ' }), meta);
    expect(held.reason).toBe('asleep');
    expect(held.actualTime).toBe('');
    const refused = buildMarAdminFields(input({ status: 'refused', reason: 'declined' }), meta);
    expect(refused.reason).toBe('declined');
  });

  it('snapshots the order indication onto the record', () => {
    const f = buildMarAdminFields(input({ indication: '  Moderate pain  ' }), meta);
    expect(f.indicationSnapshot).toBe('Moderate pain');
    expect(buildMarAdminFields(input(), meta).indicationSnapshot).toBe('');
  });

  it('snapshots the order parameters and keeps the checked flag only on a given dose', () => {
    const given = buildMarAdminFields(
      input({ parameters: ' Hold if SBP > 140 ', parametersChecked: true }),
      meta,
    );
    expect(given.parametersSnapshot).toBe('Hold if SBP > 140');
    expect(given.parametersChecked).toBe(true);

    // Held/refused: nothing was given, so "checked before giving" is moot.
    const held = buildMarAdminFields(
      input({ status: 'held', reason: 'SBP 152', parameters: 'Hold if SBP > 140', parametersChecked: true }),
      meta,
    );
    expect(held.parametersSnapshot).toBe('Hold if SBP > 140');
    expect(held.parametersChecked).toBe(false);

    // No parameters on the order: the flag cannot be true, whatever the row says.
    const none = buildMarAdminFields(input({ parametersChecked: true, parametersReading: 'BP 120/80' }), meta);
    expect(none.parametersSnapshot).toBe('');
    expect(none.parametersChecked).toBe(false);
    expect(none.parametersReading).toBe('');
  });

  it('keeps the reading checked against the parameters on given and held doses', () => {
    const given = buildMarAdminFields(
      input({ parameters: 'Give if SBP < 120', parametersChecked: true, parametersReading: ' BP 112/70 ' }),
      meta,
    );
    expect(given.parametersReading).toBe('BP 112/70');
    const held = buildMarAdminFields(
      input({ status: 'held', reason: 'above parameters', parameters: 'Give if SBP < 120', parametersReading: 'BP 132/84' }),
      meta,
    );
    expect(held.parametersReading).toBe('BP 132/84');
  });

  it('blanks administratorName when the nurse gave it, keeps it (trimmed) otherwise', () => {
    expect(buildMarAdminFields(input({ administeredByType: 'nurse', administratorName: 'X' }), meta).administratorName).toBe('');
    const fam = buildMarAdminFields(input({ administeredByType: 'family', administratorName: '  Jane Doe ' }), meta);
    expect(fam.administeredByType).toBe('family');
    expect(fam.administratorName).toBe('Jane Doe');
  });

  it('keeps the outcome (trimmed) only for a GIVEN PRN dose', () => {
    const prn = buildMarAdminFields(
      input({ scheduledTime: 'PRN', isPRN: true, reason: 'pain 6/10', outcome: '  pain 2/10 after 45 min ' }),
      meta,
    );
    expect(prn.outcome).toBe('pain 2/10 after 45 min');
  });

  it('blanks the outcome for scheduled given, held, and refused doses', () => {
    expect(buildMarAdminFields(input({ outcome: 'x' }), meta).outcome).toBe('');
    expect(
      buildMarAdminFields(
        input({ scheduledTime: 'PRN', isPRN: true, status: 'held', reason: 'asleep', outcome: 'x' }),
        meta,
      ).outcome,
    ).toBe('');
    expect(
      buildMarAdminFields(
        input({ scheduledTime: 'PRN', isPRN: true, status: 'refused', reason: 'declined', outcome: 'x' }),
        meta,
      ).outcome,
    ).toBe('');
  });

  it('a given PRN dose with no outcome yet stores an empty string (result pending), never undefined', () => {
    const f = buildMarAdminFields(input({ scheduledTime: 'PRN', isPRN: true, reason: 'pain' }), meta);
    expect(f.outcome).toBe('');
  });
});

describe('compareMarOrders', () => {
  it('orders by med name, then start date, then id', () => {
    const rows = [
      { medName: 'Zinc', startDate: '2026-01-01', id: 'b' },
      { medName: 'Aspirin', startDate: '2026-02-01', id: 'a' },
      { medName: 'Aspirin', startDate: '2026-01-01', id: 'c' },
    ];
    const sorted = [...rows].sort(compareMarOrders).map((r) => r.id);
    expect(sorted).toEqual(['c', 'a', 'b']);
  });
});

describe('parseHHMM', () => {
  it('parses valid 24h times to minutes since midnight', () => {
    expect(parseHHMM('08:00')).toBe(480);
    expect(parseHHMM('8:00')).toBe(480);
    expect(parseHHMM('00:00')).toBe(0);
    expect(parseHHMM('23:59')).toBe(1439);
  });
  it('rejects out-of-range, non-time, and empty values', () => {
    expect(parseHHMM('24:00')).toBeNull();
    expect(parseHHMM('08:60')).toBeNull();
    expect(parseHHMM('PRN')).toBeNull();
    expect(parseHHMM('')).toBeNull();
    expect(parseHHMM('unscheduled')).toBeNull();
  });
});

describe('doseTimeStatus', () => {
  it('is "none" for a non-today date no matter the clock (never paints a backdated note)', () => {
    expect(doseTimeStatus('08:00', 9 * 60, { isToday: false })).toBe('none');
    expect(doseTimeStatus('08:00', 23 * 60, { isToday: false })).toBe('none');
  });
  it('is "none" for PRN / unparseable times', () => {
    expect(doseTimeStatus('PRN', 600, { isToday: true })).toBe('none');
    expect(doseTimeStatus('', 600, { isToday: true })).toBe('none');
  });
  it('is "future" before the scheduled time', () => {
    expect(doseTimeStatus('08:00', 8 * 60 - 1, { isToday: true })).toBe('future');
  });
  it('is "due" from the scheduled time through the grace window (default 60m)', () => {
    expect(doseTimeStatus('08:00', 8 * 60, { isToday: true })).toBe('due'); // exactly due
    expect(doseTimeStatus('08:00', 9 * 60, { isToday: true })).toBe('due'); // +60m, edge
  });
  it('is "late" past the grace window', () => {
    expect(doseTimeStatus('08:00', 9 * 60 + 1, { isToday: true })).toBe('late'); // +61m
  });
  it('respects a custom grace window', () => {
    expect(doseTimeStatus('08:00', 8 * 60 + 20, { isToday: true, graceMin: 15 })).toBe('late');
    expect(doseTimeStatus('08:00', 8 * 60 + 10, { isToday: true, graceMin: 15 })).toBe('due');
  });
});

describe('resolveCurrentAdministrations / amendmentChain', () => {
  // a (original) -> b (amends a) -> c (amends b); plus standalone d.
  const list = [
    { id: 'a', amends: undefined, status: 'given' },
    { id: 'b', amends: 'a', status: 'held' },
    { id: 'c', amends: 'b', status: 'refused' },
    { id: 'd', amends: undefined, status: 'given' },
  ];

  it('keeps only the live (non-superseded) record of each chain', () => {
    const current = resolveCurrentAdministrations(list).map((r) => r.id).sort();
    expect(current).toEqual(['c', 'd']);
  });

  it('returns standalone records untouched when nothing is amended', () => {
    const flat = [{ id: 'x' }, { id: 'y' }];
    expect(resolveCurrentAdministrations(flat).map((r) => r.id)).toEqual(['x', 'y']);
  });

  it('walks the full chain oldest-first for the audit trail', () => {
    const c = list.find((r) => r.id === 'c')!;
    expect(amendmentChain(c, list).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('a record with no amendments is its own one-item chain', () => {
    const d = list.find((r) => r.id === 'd')!;
    expect(amendmentChain(d, list).map((r) => r.id)).toEqual(['d']);
  });

  it('is cycle-safe if pointers ever loop', () => {
    const looped = [
      { id: 'p', amends: 'q' },
      { id: 'q', amends: 'p' },
    ];
    const p = looped[0];
    expect(() => amendmentChain(p, looped)).not.toThrow();
  });

  it('drops a voided (entered-in-error) record from the live view', () => {
    const withVoided = [
      { id: 'a', voided: true },
      { id: 'b' },
    ];
    expect(resolveCurrentAdministrations(withVoided).map((r) => r.id)).toEqual(['b']);
  });

  it('voiding the head of an amend chain removes the whole logical dose (the original stays superseded)', () => {
    const chain = [
      { id: 'a' },
      { id: 'b', amends: 'a', voided: true },
    ];
    expect(resolveCurrentAdministrations(chain)).toEqual([]);
  });
});

describe('deriveInitials', () => {
  it('takes first-name + last-name initials, uppercased (middle names do not sign)', () => {
    expect(deriveInitials('Sarah Smith')).toBe('SS');
    expect(deriveInitials('Ma Jamie Ann Yap')).toBe('MY');
    expect(deriveInitials('  sam   jones  ')).toBe('SJ');
  });

  it('handles one-word and empty names', () => {
    expect(deriveInitials('Cher')).toBe('C');
    expect(deriveInitials('')).toBe('');
    expect(deriveInitials('   ')).toBe('');
  });
});

describe('buildMarAdminFields — initials are derived, never typed', () => {
  it('derives initials from the documenter name and ignores the row value', () => {
    const f = buildMarAdminFields(input({ initials: 'MYap' }), meta);
    expect(f.initials).toBe('SJ');
  });

  it('falls back to the trimmed uppercased row value only when the documenter has no name', () => {
    const f = buildMarAdminFields(input({ initials: ' ab ' }), {
      ...meta,
      documenter: { ...meta.documenter, name: '' },
    });
    expect(f.initials).toBe('AB');
  });
});

describe('physician attribution', () => {
  it('flags junk non-answers, tolerant of punctuation and case', () => {
    for (const junk of ['', '  ', 'N/A', 'n/a', 'NA', 'None', 'none.', 'UNKNOWN', 'unk', '?', '???', 'TBD', 't.b.d.', 'not available', 'Not Applicable', "don't know", 'x', 'XXX', 'pending']) {
      expect(looksLikeUnknownPhysician(junk), `"${junk}" should be junk`).toBe(true);
    }
  });

  it('accepts real names, including short and punctuated ones', () => {
    for (const name of ['Dr. Ali', 'Dr. Barnwell', 'Kendra Freeman', 'Emanuel mordi', 'Dr. X. Nunez', 'Wu']) {
      expect(looksLikeUnknownPhysician(name), `"${name}" should be accepted`).toBe(false);
    }
  });

  it('token-collision boundaries: prefixed short surnames pass; bare tokens are the documented tradeoff', () => {
    // "Na" and "Ng" are real surnames. With a Dr. prefix (how physicians are
    // recorded here) the strip yields 'drna'/'drng', which are accepted.
    expect(looksLikeUnknownPhysician('Dr. Na')).toBe(false);
    expect(looksLikeUnknownPhysician('Dr. Ng')).toBe(false);
    expect(looksLikeUnknownPhysician('Pending, Dr. Sarah')).toBe(false);
    // BARE 'na'/'unk' collide with the junk tokens: the form guides the user
    // to add the Dr. prefix. Documented false positive, entry-time only.
    expect(looksLikeUnknownPhysician('Na')).toBe(true);
    expect(looksLikeUnknownPhysician('unk')).toBe(true);
  });

  it('non-Latin-script names survive the strip (Unicode letters kept)', () => {
    expect(looksLikeUnknownPhysician('\uae40\uc601\uc218')).toBe(false); // Korean
    expect(looksLikeUnknownPhysician('\u0418\u0432\u0430\u043d\u043e\u0432')).toBe(false); // Cyrillic
    expect(looksLikeUnknownPhysician('N\u00fa\u00f1ez')).toBe(false); // accented Latin
  });

  it('pending when explicitly flagged OR when the stored value is legacy junk', () => {
    expect(physicianAttributionPending({ physicianPending: true, orderingPhysician: 'Dr. Ali' })).toBe(true);
    expect(physicianAttributionPending({ orderingPhysician: 'N/A' })).toBe(true);
    expect(physicianAttributionPending({ orderingPhysician: '' })).toBe(true);
    expect(physicianAttributionPending({})).toBe(true);
    expect(physicianAttributionPending({ orderingPhysician: 'Dr. Barnwell' })).toBe(false);
    expect(physicianAttributionPending({ physicianPending: false, orderingPhysician: 'Dr. Ali' })).toBe(false);
  });
});

describe('physician-order currency', () => {
  it('ages from orderSignedDate when present, else startDate', () => {
    expect(orderSignedAgeDays({ orderSignedDate: '2026-07-01', startDate: '2020-01-01' }, '2026-07-13')).toBe(12);
    expect(orderSignedAgeDays({ startDate: '2026-06-13' }, '2026-07-13')).toBe(30);
    expect(orderSignedAgeDays({}, '2026-07-13')).toBeNull();
    expect(orderSignedAgeDays({ startDate: 'garbage' }, '2026-07-13')).toBeNull();
  });

  it('stale past 365 days, or when undatable; a renewal refreshes it', () => {
    expect(physicianOrderStale({ startDate: '2025-06-07' }, '2026-07-13')).toBe(true); // 401d
    expect(physicianOrderStale({ startDate: '2025-08-01' }, '2026-07-13')).toBe(false); // 346d
    expect(physicianOrderStale({ startDate: '2025-06-07', orderSignedDate: '2026-05-01' }, '2026-07-13')).toBe(false);
    expect(physicianOrderStale({}, '2026-07-13')).toBe(true);
    // boundary: exactly 365 is still current
    expect(physicianOrderStale({ startDate: '2025-07-13' }, '2026-07-13')).toBe(false);
  });
});

describe('buildMarAdminFields: prescriber-notified attestation', () => {
  const meta: MarAdminFieldMeta = {
    patientId: 'p1',
    date: '2026-07-13',
    sourceNoteId: '',
    documenter: { uid: 'u1', name: 'Sam Jones', credential: 'RN' },
  };
  const base: MarAdminFieldInput = {
    orderId: 'o1', medName: 'Keppra', dose: '500', units: 'mg', route: 'PO',
    scheduledTime: '08:00', status: 'refused', administeredByType: 'nurse',
    administratorName: '', actualTime: '', initials: 'SJ', reason: 'Client refused',
  };

  it('persists the attestation on held/refused doses', () => {
    expect(buildMarAdminFields({ ...base, prescriberNotified: true }, meta).prescriberNotified).toBe(true);
    expect(buildMarAdminFields({ ...base, status: 'held', prescriberNotified: true }, meta).prescriberNotified).toBe(true);
    expect(buildMarAdminFields(base, meta).prescriberNotified).toBe(false);
  });

  it('forces FALSE on given doses — the load-bearing line for refused-to-given amendments', () => {
    // amendMarAdministration passes the original attestation through even when
    // the corrected status is 'given'; this is what guarantees it gets dropped.
    const rebuilt = buildMarAdminFields(
      { ...base, status: 'given', actualTime: '08:05', reason: '', prescriberNotified: true },
      meta,
    );
    expect(rebuilt.prescriberNotified).toBe(false);
  });
});

describe('amendCarryForwardFields (what an amendment keeps from the original)', () => {
  const meta: MarAdminFieldMeta = {
    patientId: 'p1',
    date: '2026-09-18',
    sourceNoteId: '',
    documenter: { uid: 'u1', name: 'Sam Jones', credential: 'LPN' },
  };
  const amender: MarAdminFieldMeta = {
    ...meta,
    documenter: { uid: 'u2', name: 'Rita Nash', credential: 'RN' },
  };
  const row: MarAdminFieldInput = {
    orderId: 'o1', medName: 'Midodrine', dose: '5', units: 'mg', route: 'PO',
    scheduledTime: '08:00', status: 'given', administeredByType: 'nurse',
    administratorName: '', actualTime: '08:05', initials: 'SJ', reason: '',
  };
  // Mirrors amendMarAdministration: rebuild from the STORED doc's snapshots,
  // with only status / time / reason coming from the amender.
  const amend = (
    stored: ReturnType<typeof buildMarAdminFields>,
    change: Pick<MarAdminFieldInput, 'status' | 'actualTime' | 'reason'>,
  ) =>
    buildMarAdminFields(
      {
        orderId: stored.orderId,
        medName: stored.medNameSnapshot,
        dose: stored.doseSnapshot,
        units: stored.unitsSnapshot,
        route: stored.routeSnapshot,
        scheduledTime: stored.scheduledTime,
        administeredByType: 'nurse',
        administratorName: '',
        ...change,
        ...amendCarryForwardFields(stored),
      },
      amender,
    );

  it('maps the stored snapshot names back to builder inputs', () => {
    const stored = buildMarAdminFields(
      {
        ...row,
        parameters: 'Give if SBP < 120', parametersChecked: true, parametersReading: 'BP 112/70',
        value: '30', valueLabel: 'Residual', valueUnit: 'mL',
      },
      meta,
    );
    expect(amendCarryForwardFields(stored)).toEqual({
      parameters: 'Give if SBP < 120',
      parametersChecked: true,
      parametersNotChecked: false,
      parametersReading: 'BP 112/70',
      value: '30',
      valueLabel: 'Residual',
      valueUnit: 'mL',
    });
  });

  it('keeps the parameters, acknowledgment and reading when only the time is corrected', () => {
    const stored = buildMarAdminFields(
      { ...row, parameters: 'Give if SBP < 120', parametersChecked: true, parametersReading: 'BP 112/70' },
      meta,
    );
    const next = amend(stored, { status: 'given', actualTime: '08:20', reason: '' });
    expect(next.actualTime).toBe('08:20');
    expect(next.parametersSnapshot).toBe('Give if SBP < 120');
    expect(next.parametersChecked).toBe(true);
    expect(next.parametersReading).toBe('BP 112/70');
  });

  it('keeps a check-style measurement, label and unit when only the time is corrected', () => {
    const stored = buildMarAdminFields(
      { ...row, medName: 'Gastric residual check', value: '30', valueLabel: 'Residual', valueUnit: 'mL' },
      meta,
    );
    const next = amend(stored, { status: 'given', actualTime: '08:20', reason: '' });
    expect(next.value).toBe('30');
    expect(next.valueLabelSnapshot).toBe('Residual');
    expect(next.valueUnitSnapshot).toBe('mL');
  });

  it('still applies the status rules: given corrected to held drops the value and the acknowledgment, keeps the reading', () => {
    const stored = buildMarAdminFields(
      {
        ...row,
        parameters: 'Give if SBP < 120', parametersChecked: true, parametersReading: 'BP 112/70',
        value: '30', valueLabel: 'Residual', valueUnit: 'mL',
      },
      meta,
    );
    const next = amend(stored, { status: 'held', actualTime: '', reason: 'Charted on the wrong slot' });
    expect(next.value).toBe('');
    expect(next.parametersChecked).toBe(false);
    expect(next.parametersSnapshot).toBe('Give if SBP < 120');
    expect(next.parametersReading).toBe('BP 112/70');
  });

  it('carries a held dose\'s reading forward and never invents an acknowledgment on held-to-given', () => {
    const stored = buildMarAdminFields(
      { ...row, status: 'held', actualTime: '', reason: 'Above parameters', parameters: 'Give if SBP < 120', parametersReading: 'BP 132/84' },
      meta,
    );
    const next = amend(stored, { status: 'given', actualTime: '08:30', reason: '' });
    expect(next.parametersReading).toBe('BP 132/84');
    expect(next.parametersChecked).toBe(false);
  });

  it('is blank-safe on legacy docs that predate these fields', () => {
    expect(amendCarryForwardFields({})).toEqual({
      parameters: '', parametersChecked: false, parametersNotChecked: false, parametersReading: '',
      value: '', valueLabel: '', valueUnit: '',
    });
  });
});

describe('computeRequiredDoseGaps', () => {
  const row = (orderId: string, slot: string, medName = 'Keppra', isPRN = false) => ({
    orderId,
    medName,
    slot,
    isPRN,
  });
  const base = {
    markedSlots: [] as Array<{ orderId: string; slot: string }>,
    priorSlots: [] as Array<{ orderId: string; slot: string }>,
    shiftStart: '08:00',
    shiftEnd: '16:00',
    shiftEndsNextDay: false,
  };

  it('requires only doses inside the shift window', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      rows: [row('o1', '07:00'), row('o1', '09:00'), row('o1', '20:00')],
    });
    expect(gaps.map((g) => g.slot)).toEqual(['09:00']);
  });

  it('window is inclusive at both ends', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      rows: [row('o1', '08:00'), row('o1', '16:00')],
    });
    expect(gaps.map((g) => g.slot)).toEqual(['08:00', '16:00']);
  });

  it('skips doses already marked in this note and doses documented by an earlier note today', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      rows: [row('o1', '09:00'), row('o1', '12:00'), row('o2', '12:00')],
      markedSlots: [{ orderId: 'o1', slot: '09:00' }],
      priorSlots: [{ orderId: 'o1', slot: '12:00' }],
    });
    // same slot on a DIFFERENT order is still owed
    expect(gaps).toEqual([{ orderId: 'o2', medName: 'Keppra', slot: '12:00' }]);
  });

  it('never requires PRN rows', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      rows: [row('o1', 'PRN', 'Tylenol', true), row('o2', 'PRN', 'Tylenol')],
    });
    expect(gaps).toEqual([]);
  });

  it('falls back to the whole day when the shift start is blank or unparseable', () => {
    for (const shiftStart of ['', 'soon']) {
      const gaps = computeRequiredDoseGaps({
        ...base,
        shiftStart,
        rows: [row('o1', '06:00'), row('o1', '22:00')],
      });
      expect(gaps.map((g) => g.slot)).toEqual(['06:00', '22:00']);
    }
  });

  it('missing shift end leaves the rest of the day in scope (nurse may not have clocked out)', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      shiftEnd: '',
      rows: [row('o1', '07:00'), row('o1', '20:00')],
    });
    expect(gaps.map((g) => g.slot)).toEqual(['20:00']);
  });

  it('overnight shift (explicit next-day end date) drops the upper bound', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      shiftStart: '19:00',
      shiftEnd: '07:00',
      shiftEndsNextDay: true,
      rows: [row('o1', '08:00'), row('o1', '21:00'), row('o1', '23:00')],
    });
    expect(gaps.map((g) => g.slot)).toEqual(['21:00', '23:00']);
  });

  it('infers overnight when the end time is before the start time', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      shiftStart: '22:00',
      shiftEnd: '06:00',
      shiftEndsNextDay: false,
      rows: [row('o1', '21:00'), row('o1', '23:00')],
    });
    expect(gaps.map((g) => g.slot)).toEqual(['23:00']);
  });

  it('a slot with an unparseable time cannot be window-scoped, so it stays owed', () => {
    const gaps = computeRequiredDoseGaps({
      ...base,
      rows: [row('o1', 'bedtime')],
    });
    expect(gaps.map((g) => g.slot)).toEqual(['bedtime']);
  });
});

describe('buildMarAdminFields — check-style orders (measured value)', () => {
  const check = (overrides: Partial<MarAdminFieldInput> = {}) =>
    input({
      medName: 'Gastric residual check',
      dose: '',
      units: '',
      valueLabel: 'Gastric residual',
      valueUnit: 'mL',
      value: ' 30 ',
      ...overrides,
    });

  it('keeps the trimmed reading on a performed check', () => {
    const f = buildMarAdminFields(check(), meta);
    expect(f.value).toBe('30');
    expect(f.valueLabelSnapshot).toBe('Gastric residual');
    expect(f.valueUnitSnapshot).toBe('mL');
  });

  it('blanks the reading when the check was held or refused (no reading exists)', () => {
    expect(buildMarAdminFields(check({ status: 'held', reason: 'asleep' }), meta).value).toBe('');
    expect(buildMarAdminFields(check({ status: 'refused', reason: 'declined' }), meta).value).toBe('');
  });

  it('still snapshots the label and unit on a not-done check, so the row stays readable', () => {
    const f = buildMarAdminFields(check({ status: 'held', reason: 'asleep' }), meta);
    expect(f.valueLabelSnapshot).toBe('Gastric residual');
    expect(f.valueUnitSnapshot).toBe('mL');
  });

  it('leaves value empty on an ordinary dose that carries no measurement', () => {
    const f = buildMarAdminFields(input(), meta);
    expect(f.value).toBe('');
    expect(f.valueLabelSnapshot).toBe('');
    expect(f.valueUnitSnapshot).toBe('');
  });
});

describe('parseValueOptions', () => {
  it('splits a comma-separated scale and trims each entry', () => {
    expect(parseValueOptions('0, 5, 10 , 15')).toEqual(['0', '5', '10', '15']);
  });

  it('PRESERVES the author order — a clinical scale must not be re-sorted', () => {
    expect(parseValueOptions('30, 0, 100, 5')).toEqual(['30', '0', '100', '5']);
  });

  it('drops blanks and duplicates', () => {
    expect(parseValueOptions('0, , 5, 5,  ,10')).toEqual(['0', '5', '10']);
  });

  it('accepts an array (the stored shape) unchanged', () => {
    expect(parseValueOptions([' 0 ', '5'])).toEqual(['0', '5']);
  });

  it('keeps non-numeric entries, so "More than 250" survives', () => {
    expect(parseValueOptions('200, 250, More than 250')).toEqual(['200', '250', 'More than 250']);
  });

  it('returns an empty list for undefined or empty input', () => {
    expect(parseValueOptions(undefined)).toEqual([]);
    expect(parseValueOptions('')).toEqual([]);
    expect(parseValueOptions('  ,  ')).toEqual([]);
  });
});

describe('regimenFieldsChanged', () => {
  // The order as Lilian found it: a live med with no ordering physician
  // transcribed, flagged for attribution follow-up.
  const order = {
    medName: 'Carnitor (levocarnitine)',
    dose: '5',
    units: 'mL',
    route: 'G-tube',
    frequencyLabel: 'Twice daily (BID)',
    scheduledTimes: ['06:00', '18:00'],
    isPRN: false,
    valueLabel: '',
    valueUnit: '',
  };

  it('reports nothing when only the ordering physician is filled in', () => {
    // The bug this guards: adding the MD discontinued the med and started a
    // duplicate row on the MAR, which reads as the med being stopped.
    expect(regimenFieldsChanged(order, { ...order })).toEqual([]);
    expect(isCorrectionOnly(order, { ...order })).toBe(true);
  });

  it('ignores scheduled-time order and duplicates', () => {
    expect(regimenFieldsChanged(order, { ...order, scheduledTimes: ['18:00', '06:00', '06:00'] })).toEqual([]);
  });

  it('ignores surrounding whitespace', () => {
    expect(regimenFieldsChanged(order, { ...order, dose: ' 5 ', route: 'G-tube ' })).toEqual([]);
  });

  it('flags a dose change', () => {
    expect(regimenFieldsChanged(order, { ...order, dose: '10' })).toEqual(['dose']);
    expect(isCorrectionOnly(order, { ...order, dose: '10' })).toBe(false);
  });

  it('flags added and removed scheduled times', () => {
    expect(regimenFieldsChanged(order, { ...order, scheduledTimes: ['06:00', '12:00', '18:00'] })).toEqual([
      'scheduledTimes',
    ]);
    expect(regimenFieldsChanged(order, { ...order, scheduledTimes: ['06:00'] })).toEqual(['scheduledTimes']);
  });

  it('flags every moved field, so the notice can name them', () => {
    const changed = regimenFieldsChanged(order, { ...order, dose: '10', route: 'PO (by mouth)' });
    expect(changed).toEqual(['dose', 'route']);
    expect(describeRegimenChanges(changed)).toBe('dose and route');
  });

  it('flags a switch to PRN and drops the now-meaningless times', () => {
    const changed = regimenFieldsChanged(order, { ...order, isPRN: true, scheduledTimes: [] });
    expect(changed).toContain('isPRN');
  });

  it('does not read a PRN order re-saved with a different frequency label as a change', () => {
    // PRN orders carry whatever label the form that created them used, so
    // comparing labels would restart the regimen on every PRN detail edit.
    const prn = { ...order, isPRN: true, scheduledTimes: [], frequencyLabel: 'PRN' };
    expect(regimenFieldsChanged(prn, { ...prn, frequencyLabel: 'As needed (PRN)' })).toEqual([]);
  });

  it('flags a change to how often a PRN med may be given', () => {
    // "Q4H PRN" → "Q6H PRN" is a new order from the physician, not a detail edit.
    const prn = { ...order, isPRN: true, scheduledTimes: [], frequencyLabel: 'As needed (PRN)', prnFrequencyLabel: 'Every 4 hours (Q4H)' };
    expect(regimenFieldsChanged(prn, { ...prn, prnFrequencyLabel: 'Every 6 hours (Q6H)' })).toEqual(['prnFrequencyLabel']);
    expect(regimenFieldsChanged(prn, { ...prn, prnFrequencyLabel: '' })).toEqual(['prnFrequencyLabel']);
    expect(describeRegimenChanges(['prnFrequencyLabel'])).toBe('PRN frequency');
  });

  it('does not re-read a PRN sub-frequency as a change when nothing moved', () => {
    const prn = { ...order, isPRN: true, scheduledTimes: [], frequencyLabel: 'As needed (PRN)', prnFrequencyLabel: 'Every 4 hours (Q4H)' };
    expect(regimenFieldsChanged(prn, { ...prn, prnFrequencyLabel: ' Every 4 hours (Q4H) ' })).toEqual([]);
  });

  it('ignores a PRN sub-frequency on a scheduled order (it only qualifies PRN)', () => {
    expect(regimenFieldsChanged(order, { ...order, prnFrequencyLabel: 'Every 4 hours (Q4H)' })).toEqual([]);
  });

  it('flags a change to what a check-style order measures', () => {
    const check = { ...order, dose: '', units: '', valueLabel: 'Gastric residual', valueUnit: 'mL' };
    expect(regimenFieldsChanged(check, { ...check, valueUnit: 'cc' })).toEqual(['valueUnit']);
  });

  it('treats the allowed-readings list as documentation, not a regimen change', () => {
    // valueOptions is the charting picker, not a term of the physician's order.
    const check = { ...order, valueLabel: 'Gastric residual', valueUnit: 'mL' };
    expect(regimenFieldsChanged(check, { ...check })).toEqual([]);
  });
});

describe('measurementFields / inheritMeasurement', () => {
  const residualCheck = {
    medName: 'Gastric residual check',
    dose: '',
    units: '',
    route: 'G-tube',
    frequencyLabel: 'Every 4 hours (Q4H)',
    scheduledTimes: ['08:00', '12:00'],
    isPRN: false,
    valueLabel: 'Gastric residual',
    valueUnit: 'mL',
    valueOptions: ['0', '10', '20', '30'],
  };
  // What the progress note's modal collects: no measurement keys at all.
  const noteEdit = {
    medName: 'Gastric residual check',
    dose: '',
    units: '',
    route: 'G-tube',
    frequencyLabel: 'Every 4 hours (Q4H)',
    scheduledTimes: ['08:00', '12:00', '16:00'],
    isPRN: false,
  };

  it('measurementFields stores the config normalized, or nothing when the proposal has none', () => {
    expect(measurementFields({ valueLabel: ' Gastric residual ', valueUnit: ' mL ', valueOptions: '0, 10, 10, 20' })).toEqual({
      valueLabel: 'Gastric residual',
      valueUnit: 'mL',
      valueOptions: ['0', '10', '20'],
    });
    // Blank is a statement ("not a check") and is kept; absent is not.
    expect(measurementFields({ valueLabel: '' })).toEqual({ valueLabel: '', valueUnit: '', valueOptions: [] });
    expect(measurementFields({})).toEqual({});
    expect(measurementFields({ valueUnit: 'mL', valueOptions: ['0', '10'] })).toEqual({});
  });

  it('a proposal with no measurement inherits the order\'s, unchanged', () => {
    const p = inheritMeasurement(noteEdit, residualCheck);
    expect(p.valueLabel).toBe('Gastric residual');
    expect(p.valueUnit).toBe('mL');
    expect(p.valueOptions).toEqual(['0', '10', '20', '30']);
    // Everything the nurse did enter is untouched.
    expect(p.scheduledTimes).toEqual(['08:00', '12:00', '16:00']);
  });

  it('a note-side edit of a check-style order no longer reads as the measurement being removed', () => {
    // Before: the bare proposal compared as valueLabel + valueUnit removed.
    expect(regimenFieldsChanged(residualCheck, noteEdit)).toEqual(['scheduledTimes', 'valueLabel', 'valueUnit']);
    const p = inheritMeasurement(noteEdit, residualCheck);
    expect(regimenFieldsChanged(residualCheck, p)).toEqual(['scheduledTimes']);
    // And the replacement order (or the amended one) still records the reading.
    expect(regimenFields(p)).toMatchObject({ valueLabel: 'Gastric residual', valueUnit: 'mL' });
    expect(measurementFields(p)).toEqual({ valueLabel: 'Gastric residual', valueUnit: 'mL', valueOptions: ['0', '10', '20', '30'] });
  });

  it('a documentation-only note edit of a check-style order stays a correction', () => {
    const p = inheritMeasurement({ ...noteEdit, scheduledTimes: ['08:00', '12:00'] }, residualCheck);
    expect(isCorrectionOnly(residualCheck, p)).toBe(true);
  });

  it('an explicit measurement on the proposal wins, including an explicit blank', () => {
    // The standalone MAR form always sends the keys, so it can still rename
    // the measurement or turn a check back into an ordinary dose row.
    const renamed = inheritMeasurement({ ...noteEdit, valueLabel: 'Residual volume', valueUnit: 'cc', valueOptions: ['0', '5'] }, residualCheck);
    expect(renamed).toMatchObject({ valueLabel: 'Residual volume', valueUnit: 'cc', valueOptions: ['0', '5'] });
    const cleared = inheritMeasurement({ ...noteEdit, valueLabel: '', valueUnit: '', valueOptions: [] }, residualCheck);
    expect(cleared.valueLabel).toBe('');
    expect(regimenFieldsChanged(residualCheck, cleared)).toContain('valueLabel');
  });

  it('inheriting from an ordinary order yields an explicit "not a check"', () => {
    const plain: { medName: string; dose: string; units: string; valueLabel?: string } = { medName: 'Keppra', dose: '10', units: 'mL' };
    expect(inheritMeasurement({ medName: 'Keppra', dose: '15', units: 'mL' }, plain)).toMatchObject({
      valueLabel: '',
      valueUnit: '',
      valueOptions: [],
    });
  });
});

describe('describeFrequency', () => {
  it('reads a PRN order with a sub-frequency the way the order is written', () => {
    expect(
      describeFrequency({ frequencyLabel: 'As needed (PRN)', isPRN: true, prnFrequencyLabel: 'Every 4 hours (Q4H)' }),
    ).toBe('Every 4 hours (Q4H) as needed (PRN)');
    // Legacy PRN rows stored the bare label; the sub-frequency still wins.
    expect(describeFrequency({ frequencyLabel: 'PRN', isPRN: true, prnFrequencyLabel: 'At bedtime' })).toBe(
      'At bedtime as needed (PRN)',
    );
  });

  it('falls back to the stored label without a sub-frequency', () => {
    expect(describeFrequency({ frequencyLabel: 'As needed (PRN)', isPRN: true })).toBe('As needed (PRN)');
    expect(describeFrequency({ frequencyLabel: 'Twice daily (BID)', isPRN: false })).toBe('Twice daily (BID)');
    expect(describeFrequency({})).toBe('');
  });

  it('ignores a stray sub-frequency on a scheduled order', () => {
    expect(
      describeFrequency({ frequencyLabel: 'Twice daily (BID)', isPRN: false, prnFrequencyLabel: 'Every 4 hours (Q4H)' }),
    ).toBe('Twice daily (BID)');
  });
});

describe('describeRegimenChanges', () => {
  it('renders one, two, and three field names', () => {
    expect(describeRegimenChanges([])).toBe('');
    expect(describeRegimenChanges(['dose'])).toBe('dose');
    expect(describeRegimenChanges(['dose', 'route'])).toBe('dose and route');
    expect(describeRegimenChanges(['dose', 'route', 'scheduledTimes'])).toBe(
      'dose, route and scheduled times',
    );
  });
});

describe('classifyDoseAgainstShift', () => {
  const day = { shiftEndsNextDay: false };
  it('the real incident: 22:00 dose on an 08:45-14:45 shift is outside', () => {
    expect(classifyDoseAgainstShift({ doseTime: '22:00', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('outside');
  });
  it('inside the window, and within the 60-minute grace at both edges', () => {
    expect(classifyDoseAgainstShift({ doseTime: '09:00', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('inside');
    expect(classifyDoseAgainstShift({ doseTime: '08:00', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('inside'); // 45m early
    expect(classifyDoseAgainstShift({ doseTime: '15:30', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('inside'); // 45m late
    expect(classifyDoseAgainstShift({ doseTime: '07:30', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('outside'); // 75m early
    expect(classifyDoseAgainstShift({ doseTime: '16:00', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('outside'); // 75m late
  });
  it('overnight shifts have no service-day upper bound (matches the dose gate)', () => {
    expect(classifyDoseAgainstShift({ doseTime: '22:00', shiftStart: '19:30', shiftEnd: '07:30', shiftEndsNextDay: true })).toBe('inside');
    expect(classifyDoseAgainstShift({ doseTime: '23:59', shiftStart: '19:30', shiftEnd: '16:30', shiftEndsNextDay: false })).toBe('inside'); // end<start implies overnight
    expect(classifyDoseAgainstShift({ doseTime: '17:00', shiftStart: '19:30', shiftEnd: '07:30', shiftEndsNextDay: true })).toBe('outside'); // 2.5h before start
    expect(classifyDoseAgainstShift({ doseTime: '18:45', shiftStart: '19:30', shiftEnd: '07:30', shiftEndsNextDay: true })).toBe('inside'); // 45m before start
  });
  it('custom grace and unparseable times', () => {
    expect(classifyDoseAgainstShift({ doseTime: '15:30', shiftStart: '08:45', shiftEnd: '14:45', ...day, graceMinutes: 30 })).toBe('outside');
    expect(classifyDoseAgainstShift({ doseTime: '', shiftStart: '08:45', shiftEnd: '14:45', ...day })).toBe('unknown');
    expect(classifyDoseAgainstShift({ doseTime: '22:00', shiftStart: '', shiftEnd: '14:45', ...day })).toBe('unknown');
    expect(classifyDoseAgainstShift({ doseTime: '22:00', shiftStart: '08:45', shiftEnd: 'garbage', ...day })).toBe('unknown');
  });
  it('a dose before the shift starts is outside even without a parseable end (early-edge, Page 5 forward fill)', () => {
    expect(classifyDoseAgainstShift({ doseTime: '07:00', shiftStart: '08:45', shiftEnd: '', ...day })).toBe('outside');
    expect(classifyDoseAgainstShift({ doseTime: '08:00', shiftStart: '08:45', shiftEnd: '', ...day })).toBe('unknown'); // within grace but end unknown
  });
});

describe('classifyDoseAgainstShiftSet', () => {
  const dayW = { start: '08:45', end: '14:45', endsNextDay: false };
  const overnightW = { start: '19:30', end: '07:30', endsNextDay: true };
  const tailW = { start: '00:00', end: '06:00', endsNextDay: false }; // prev-day overnight tail
  it('inside if ANY window contains the dose (split shift / overnight tail)', () => {
    expect(classifyDoseAgainstShiftSet('22:00', [dayW, overnightW])).toBe('inside');
    expect(classifyDoseAgainstShiftSet('05:30', [tailW])).toBe('inside');
    expect(classifyDoseAgainstShiftSet('06:45', [tailW])).toBe('inside'); // within grace of the tail end
  });
  it('outside only when every window parsed and excluded it', () => {
    expect(classifyDoseAgainstShiftSet('22:00', [dayW])).toBe('outside');
    expect(classifyDoseAgainstShiftSet('08:00', [tailW])).toBe('outside');
    // A dose AFTER an unparseable-end window's start can't be proven outside it: fails open.
    expect(classifyDoseAgainstShiftSet('20:00', [dayW, { start: '19:30', end: 'garbage', endsNextDay: false }])).toBe('unknown');
    // But BEFORE that window's start (minus grace) it is provably outside both.
    expect(classifyDoseAgainstShiftSet('17:00', [dayW, { start: '19:30', end: 'garbage', endsNextDay: false }])).toBe('outside');
  });
  it('empty set is unknown (the caller owns no-note handling)', () => {
    expect(classifyDoseAgainstShiftSet('22:00', [])).toBe('unknown');
  });
});

describe('decideNurseDoseGate', () => {
  const dayNote = { start: '08:45', end: '14:45', endsNextDay: false };
  const tonightNote = { start: '22:00', end: '06:00', endsNextDay: true };
  const lastNightTail = { start: '00:00', end: '06:00', endsNextDay: false, prevDayTail: true };

  it('the incident: same-date day note excludes a 22:00 dose -> block', () => {
    expect(decideNurseDoseGate('22:00', [dayNote])).toBe('block');
    expect(decideNurseDoseGate('22:00', [dayNote, lastNightTail])).toBe('block');
  });

  it('consecutive nights WITH tonight\'s note on file -> allow', () => {
    expect(decideNurseDoseGate('22:00', [tonightNote, lastNightTail])).toBe('allow');
  });

  it("consecutive nights, tonight's note NOT yet submitted (tail-only) -> attest, never block", () => {
    expect(decideNurseDoseGate('22:00', [lastNightTail])).toBe('attest');
  });

  it("tail covers early-morning back-charting -> allow without attestation", () => {
    expect(decideNurseDoseGate('05:30', [lastNightTail])).toBe('allow');
  });

  it('no windows at all -> attest', () => {
    expect(decideNurseDoseGate('22:00', [])).toBe('attest');
  });

  it('same-date note with unparseable times fails open -> allow', () => {
    expect(decideNurseDoseGate('22:00', [{ start: '08:45', end: 'garbage', endsNextDay: false }])).toBe('allow');
  });
});

describe('isSameDayAmendable', () => {
  const today = '2026-09-14';

  it('amends in place when the order was entered today and nothing was charted', () => {
    expect(isSameDayAmendable({ createdDayISO: '2026-09-14', today, hasDoses: false })).toBe(true);
  });

  it('never amends once a dose exists, even on the same day', () => {
    // The dose was given under the entered terms; those terms are now part of its record.
    expect(isSameDayAmendable({ createdDayISO: '2026-09-14', today, hasDoses: true })).toBe(false);
  });

  it('falls back to discontinue-and-replace for anything entered before today', () => {
    expect(isSameDayAmendable({ createdDayISO: '2026-09-13', today, hasDoses: false })).toBe(false);
    expect(isSameDayAmendable({ createdDayISO: '2026-07-24', today, hasDoses: false })).toBe(false);
  });

  it('treats an unknown or malformed creation day as not amendable', () => {
    expect(isSameDayAmendable({ createdDayISO: null, today, hasDoses: false })).toBe(false);
    expect(isSameDayAmendable({ createdDayISO: '09/14/2026', today, hasDoses: false })).toBe(false);
  });
});

describe('regimenFields', () => {
  it('snapshots exactly the regimen half, normalizing times and blanking them for PRN', () => {
    expect(
      regimenFields({
        medName: 'Isosource 1.5 Cal',
        dose: '200',
        units: 'mL',
        route: 'PO (by mouth)',
        frequencyLabel: 'Every 5 hours',
        scheduledTimes: ['13:00', '08:00', '08:00', ''],
        isPRN: false,
        valueLabel: '',
        valueUnit: '',
      }),
    ).toEqual({
      medName: 'Isosource 1.5 Cal',
      dose: '200',
      units: 'mL',
      route: 'PO (by mouth)',
      frequencyLabel: 'Every 5 hours',
      scheduledTimes: ['08:00', '13:00'],
      timeLabels: {},
      isPRN: false,
      prnFrequencyLabel: '',
      valueLabel: '',
      valueUnit: '',
      slidingScale: [],
    });
    expect(regimenFields({ isPRN: true, scheduledTimes: ['08:00'] }).scheduledTimes).toEqual([]);
  });

  it('carries the PRN sub-frequency, and blanks it on a scheduled order', () => {
    const prn = { medName: 'Acetaminophen', isPRN: true, frequencyLabel: 'As needed (PRN)', prnFrequencyLabel: ' Every 6 hours (Q6H) ' };
    expect(regimenFields(prn).prnFrequencyLabel).toBe('Every 6 hours (Q6H)');
    expect(regimenFields({ ...prn, prnFrequencyLabel: undefined }).prnFrequencyLabel).toBe('');
    expect(regimenFields({ ...prn, isPRN: false }).prnFrequencyLabel).toBe('');
  });

  it('a same-day amendment of only the PRN interval writes the new interval and remembers the old', () => {
    // What applyChangeInBatch does on the amendment path: the order is
    // rewritten with regimenFields(proposal), and previousValues keeps
    // regimenFields(order as it stood).
    const order = { medName: 'Acetaminophen', dose: '500', units: 'mg', route: 'PO (by mouth)', frequencyLabel: 'As needed (PRN)', isPRN: true, prnFrequencyLabel: 'Every 4 hours (Q4H)' };
    const proposal = { ...order, prnFrequencyLabel: 'Every 6 hours (Q6H)' };
    expect(regimenFieldsChanged(order, proposal)).toEqual(['prnFrequencyLabel']);
    expect(regimenFields(proposal).prnFrequencyLabel).toBe('Every 6 hours (Q6H)');
    expect(regimenFields(order).prnFrequencyLabel).toBe('Every 4 hours (Q4H)');
    // Once written, the amended order no longer differs from the proposal.
    expect(regimenFieldsChanged({ ...order, ...regimenFields(proposal) }, proposal)).toEqual([]);
  });

  it('snapshots every field the comparison can report, so an amendment never records a change it did not write', () => {
    const snapshot = regimenFields({});
    for (const field of REGIMEN_FIELDS) expect(snapshot).toHaveProperty(field);
  });

  it('carries meal anchors and the sliding scale, and drops anchors for times not on the schedule', () => {
    const f = regimenFields({
      medName: 'Insulin lispro',
      scheduledTimes: ['07:30', '17:00'],
      timeLabels: { '07:30': 'Before Breakfast', '12:00': 'Before Lunch', '17:00': 'Nonsense' },
      slidingScale: [
        { min: 0, max: 150, units: 0, instruction: '' },
        { min: 151, max: null, units: 2, instruction: '' },
      ],
    });
    expect(f.timeLabels).toEqual({ '07:30': 'Before Breakfast' });
    expect(f.slidingScale).toHaveLength(2);
    expect(regimenFields({ isPRN: true, scheduledTimes: ['07:30'], timeLabels: { '07:30': 'Before Breakfast' } }).timeLabels).toEqual({});
  });

  it('round-trips with regimenFieldsChanged: a snapshot of an order changes nothing', () => {
    const order = { medName: 'Keppra', dose: '10', units: 'mL', route: 'G-tube', frequencyLabel: 'BID', scheduledTimes: ['08:00', '20:00'], isPRN: false };
    expect(regimenFieldsChanged(order, regimenFields(order))).toEqual([]);
  });
});

describe('meal-anchored scheduled times', () => {
  const order = { timeLabels: { '07:30': 'Before Breakfast', '21:00': 'At Bedtime' } };

  it('reads a slot as the instruction with its clock time', () => {
    expect(slotAnchor(order, '07:30')).toBe('Before Breakfast');
    expect(describeSlot(order, '07:30')).toBe('Before Breakfast (07:30)');
    expect(describeSlot(order, '12:00')).toBe('12:00');
    expect(describeSlot({}, '08:00')).toBe('08:00');
    expect(describeSlot(null, 'PRN')).toBe('PRN');
  });

  it('ignores a stored label that is not a known anchor', () => {
    expect(slotAnchor({ timeLabels: { '08:00': 'Whenever' } }, '08:00')).toBe('');
  });

  it('keeps only known anchors for times on the schedule, and none for PRN', () => {
    expect(
      cleanTimeLabels({ '07:30': 'Before Breakfast', '09:00': 'Before Lunch', '17:00': 'junk' }, ['07:30', '17:00'], false),
    ).toEqual({ '07:30': 'Before Breakfast' });
    expect(cleanTimeLabels({ '07:30': 'Before Breakfast' }, ['07:30'], true)).toEqual({});
    expect(cleanTimeLabels(null, ['07:30'], false)).toEqual({});
    expect(cleanTimeLabels(['Before Breakfast'], ['07:30'], false)).toEqual({});
  });

  it('builds the label map from the form rows, skipping blank rows', () => {
    expect(timeLabelsFromRows(['07:30', '', '20:00'], ['Before Breakfast', 'Before Lunch', ''])).toEqual({
      '07:30': 'Before Breakfast',
    });
  });

  it('suggests a schedule only for frequencies that imply one', () => {
    expect(suggestedScheduleFor('Before meals (AC)')).toEqual({
      times: ['07:30', '11:30', '17:00'],
      anchors: ['Before Breakfast', 'Before Lunch', 'Before Dinner'],
    });
    expect(suggestedScheduleFor('Before meals and at bedtime')?.anchors).toEqual([
      'Before Breakfast',
      'Before Lunch',
      'Before Dinner',
      'At Bedtime',
    ]);
    expect(suggestedScheduleFor('At bedtime')).toEqual({ times: ['21:00'], anchors: ['At Bedtime'] });
    expect(suggestedScheduleFor('Twice daily (BID)')).toBeNull();
    expect(anchorDefaultTime('')).toBe('');
  });

  it('only an untouched schedule may be replaced by a suggestion', () => {
    expect(isPristineSchedule(['08:00'], [''])).toBe(true);
    expect(isPristineSchedule([''], [])).toBe(true);
    expect(isPristineSchedule(['09:00'], [''])).toBe(false);
    expect(isPristineSchedule(['08:00', '20:00'], ['', ''])).toBe(false);
    expect(isPristineSchedule(['08:00'], ['Before Breakfast'])).toBe(false);
  });

  it('tying a time to a meal (or untying it) is a schedule change', () => {
    const plain = { medName: 'Insulin', scheduledTimes: ['07:30'] };
    const anchored = { ...plain, timeLabels: { '07:30': 'Before Breakfast' } };
    expect(regimenFieldsChanged(plain, anchored)).toEqual(['scheduledTimes']);
    expect(regimenFieldsChanged(anchored, plain)).toEqual(['scheduledTimes']);
    expect(regimenFieldsChanged(anchored, { ...anchored })).toEqual([]);
    // A label for a time that is not on the schedule is storage noise.
    expect(regimenFieldsChanged(plain, { ...plain, timeLabels: { '12:00': 'Before Lunch' } })).toEqual([]);
  });
});

describe('sliding scale on the regimen and the administration record', () => {
  const scale = [
    { min: 0, max: 150, units: 0, instruction: '' },
    { min: 151, max: 200, units: 2, instruction: '' },
    { min: 201, max: null, units: 4, instruction: 'Call the physician' },
  ];
  const order = { medName: 'Insulin lispro', dose: 'Per sliding scale', scheduledTimes: ['07:30'], slidingScale: scale };

  it('editing the scale is a regimen change; re-saving it is not', () => {
    expect(regimenFieldsChanged(order, { ...order, slidingScale: scale.map((r) => ({ ...r })) })).toEqual([]);
    const moved = scale.map((r) => (r.min === 151 ? { ...r, units: 3 } : r));
    expect(regimenFieldsChanged(order, { ...order, slidingScale: moved })).toEqual(['slidingScale']);
    expect(regimenFieldsChanged(order, { ...order, slidingScale: [] })).toEqual(['slidingScale']);
    expect(describeRegimenChanges(['slidingScale'])).toBe('sliding scale');
  });

  it('snapshots the reading, what the scale called for, and the units given', () => {
    const f = buildMarAdminFields(
      input({
        dose: '4',
        units: 'units',
        glucoseReading: ' 232 ',
        scaleDose: '4',
        scaleRange: 'Above 200 mg/dL: 4 units. Call the physician',
        scaleDeviationReason: 'should be dropped: the amount matches the scale',
      }),
      meta,
    );
    expect(f.glucoseReading).toBe('232');
    expect(f.scaleDose).toBe('4');
    expect(f.scaleRangeSnapshot).toBe('Above 200 mg/dL: 4 units. Call the physician');
    expect(f.doseSnapshot).toBe('4');
    expect(f.scaleDeviationReason).toBe('');
  });

  it('keeps the deviation reason only when a given amount differs from the scale', () => {
    const differs = buildMarAdminFields(
      input({ dose: '6', glucoseReading: '232', scaleDose: '4', scaleDeviationReason: ' one-time phone order ' }),
      meta,
    );
    expect(differs.scaleDeviationReason).toBe('one-time phone order');
    const held = buildMarAdminFields(
      input({ status: 'held', reason: 'NPO', dose: 'Per sliding scale', glucoseReading: '232', scaleDose: '4', scaleDeviationReason: 'x' }),
      meta,
    );
    expect(held.glucoseReading).toBe('232');
    expect(held.scaleDeviationReason).toBe('');
  });

  it('an ordinary dose carries no sliding-scale fields', () => {
    const f = buildMarAdminFields(input({ scaleDose: '4', scaleRange: 'x' }), meta);
    expect(f.glucoseReading).toBe('');
    expect(f.scaleDose).toBe('');
    expect(f.scaleRangeSnapshot).toBe('');
  });
});
