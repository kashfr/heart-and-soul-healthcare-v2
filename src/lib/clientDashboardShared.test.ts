import { describe, expect, it } from 'vitest';
import {
  adverseEvents,
  isAdverseTolerance,
  ageYears,
  careTeamFromNotes,
  bestCurrency,
  dateCurrency,
  daysBetweenISO,
  documentCurrency,
  planOfTreatmentCurrency,
  largestGapDays,
  latestCompletedVisitISO,
  lastDocumentedVisit,
  overdueVisits,
  recentResolvedVisits,
  scheduledBeyond,
  upcomingVisits,
  marComplianceStats,
  normalizeDateISO,
  notesInWindow,
  outOfWindowDoseCount,
  shiftISO,
  sortNotesDesc,
  timelinessStats,
  vitalSeries,
  weeklyBuckets,
  weeklyMedBuckets,
  type DashboardNote,
  type DashAdmin,
  type DashOrder,
  groupVisitsByDate,
  monthGridDays,
  monthTitle,
  shiftMonth,
} from './clientDashboardShared';

function note(overrides: Partial<DashboardNote> = {}): DashboardNote {
  return {
    id: 'n1',
    noteType: '',
    dateISO: '2026-07-01',
    submittedAt: new Date('2026-07-01T18:00:00'),
    nurseId: 'u1',
    nurseName: 'Sam Jones',
    credential: 'RN',
    totalHours: '8',
    temperature: '',
    bloodPressure: '',
    pulse: '',
    respiration: '',
    oxygenSaturation: '',
    painScore: '',
    medTolerance: '',
    physNotified: '',
    shiftStart: '',
    shiftEnd: '',
    shiftEndDate: '',
    addrLine1: '',
    city: '',
    state: '',
    postal: '',
    ...overrides,
  };
}

describe('lastDocumentedVisit', () => {
  const day = '2026-11-30';
  const visit = { date: day, type: 'shift', status: 'completed', startTime: '10:00', nurseName: 'Nurse B' };
  it('uses the later visit on the same date and links a matching note', () => {
    const morning = note({ dateISO: day, shiftStart: '08:00' });
    expect(lastDocumentedVisit([morning], [visit], day)?.nurse).toBe('Nurse B');
    const matching = note({ dateISO: day, shiftStart: '10:00', id: 'later' });
    expect(lastDocumentedVisit([morning, matching], [visit], day)?.noteId).toBe('later');
  });
  it('excludes future, undocumented and cancelled visits', () => {
    expect(lastDocumentedVisit([], [{ ...visit, date: '2026-12-01' }, { ...visit, status: 'cancelled' },
      { ...visit, status: 'scheduled' }], day)).toBeUndefined();
  });
});

describe('normalizeDateISO', () => {
  it('passes ISO through, converts US format, rejects garbage', () => {
    expect(normalizeDateISO('2026-07-04')).toBe('2026-07-04');
    expect(normalizeDateISO('7/4/2026')).toBe('2026-07-04');
    expect(normalizeDateISO('07/04/2026')).toBe('2026-07-04');
    expect(normalizeDateISO('not a date')).toBe('');
    expect(normalizeDateISO('')).toBe('');
  });
});

describe('date math', () => {
  it('daysBetweenISO and shiftISO round-trip across a month boundary', () => {
    expect(daysBetweenISO('2026-06-28', '2026-07-02')).toBe(4);
    expect(shiftISO('2026-07-01', -1)).toBe('2026-06-30');
    expect(shiftISO('2026-06-30', 1)).toBe('2026-07-01');
  });
  it('ageYears handles pre/post birthday and rejects junk', () => {
    expect(ageYears('1985-06-07', '2026-07-04')).toBe(41);
    expect(ageYears('1985-08-07', '2026-07-04')).toBe(40);
    expect(ageYears('', '2026-07-04')).toBeNull();
  });
});

describe('timelinessStats', () => {
  it('splits same-day from late entries', () => {
    const t = timelinessStats([
      note({ id: 'a', dateISO: '2026-07-01', submittedAt: new Date('2026-07-01T20:00:00') }),
      note({ id: 'b', dateISO: '2026-07-01', submittedAt: new Date('2026-07-03T09:00:00') }),
    ]);
    expect(t.sameDay).toBe(1);
    expect(t.late).toBe(1);
    expect(t.pctSameDay).toBe(50);
  });
  it('a note submitted before its (pre-charted) service date counts as timely, and empties yield null', () => {
    expect(timelinessStats([]).pctSameDay).toBeNull();
    const t = timelinessStats([
      note({ dateISO: '2026-07-05', submittedAt: new Date('2026-07-04T10:00:00') }),
    ]);
    expect(t.sameDay).toBe(1);
  });

  it('classifies by the AGENCY timezone, not the viewer clock (late-evening ET submission)', () => {
    // 2026-07-02T03:30Z is 11:30 PM ET on 7/1 — same-day for a 7/1 service
    // date, even when this test runs on a UTC machine.
    const t = timelinessStats([
      note({ dateISO: '2026-07-01', submittedAt: new Date('2026-07-02T03:30:00Z') }),
    ]);
    expect(t.sameDay).toBe(1);
    expect(t.late).toBe(0);
  });
});

describe('largestGapDays', () => {
  it('finds the biggest gap between visits INCLUDING the tail to today', () => {
    const notes = [
      note({ id: 'a', dateISO: '2026-06-01' }),
      note({ id: 'b', dateISO: '2026-06-04' }),
      note({ id: 'c', dateISO: '2026-06-20' }),
    ];
    // gaps: 3, 16, tail 20-30 = 10 → 16
    expect(largestGapDays(notes, '2026-05-15', '2026-06-30')).toBe(16);
  });
  it('uses the tail gap when it dominates, and null with no visits', () => {
    expect(largestGapDays([note({ dateISO: '2026-06-01' })], '2026-05-15', '2026-06-30')).toBe(29);
    expect(largestGapDays([], '2026-05-15', '2026-06-30')).toBeNull();
  });

  it('counts the HEAD gap when the client has history before the window (boundary-straddling hiatus)', () => {
    const notes = [
      note({ id: 'old', dateISO: '2026-04-01' }), // prior history, outside window
      note({ id: 'a', dateISO: '2026-06-25' }),
      note({ id: 'b', dateISO: '2026-06-28' }),
    ];
    // window 5/15..6/30: head gap 5/15 -> 6/25 = 41d dominates (tail = 2, mid = 3)
    expect(largestGapDays(notes, '2026-05-15', '2026-06-30')).toBe(41);
  });

  it('does NOT penalize a brand-new client for days before care started', () => {
    const notes = [note({ id: 'a', dateISO: '2026-06-25' }), note({ id: 'b', dateISO: '2026-06-28' })];
    expect(largestGapDays(notes, '2026-05-15', '2026-06-30')).toBe(3);
  });
});

describe('adverseEvents / careTeamFromNotes', () => {
  it('matches BOTH stored punctuation variants of the adverse-tolerance label', () => {
    // The literal strings the form has stored over time — do not "clean up" to
    // a shared constant, or this test can no longer catch a drifting label.
    const semicolonVariant = 'Adverse reaction / intolerance; document below'; // current (FormPageFive)
    const emDashVariant = 'Adverse reaction / intolerance — document below'; // pre-2026-06-10 notes
    expect(isAdverseTolerance(semicolonVariant)).toBe(true);
    expect(isAdverseTolerance(emDashVariant)).toBe(true);
    expect(isAdverseTolerance('No issues observed')).toBe(false);
    expect(isAdverseTolerance('')).toBe(false);
    const evts = adverseEvents([
      note({ id: 'a', dateISO: '2026-06-01', medTolerance: emDashVariant, physNotified: 'Yes' }),
      note({ id: 'c', dateISO: '2026-06-15', medTolerance: semicolonVariant, physNotified: 'No' }),
    ]);
    expect(evts).toHaveLength(2);
  });

  it('picks only adverse-tolerance notes, newest first', () => {
    const v = 'Adverse reaction / intolerance; document below';
    const evts = adverseEvents([
      note({ id: 'a', dateISO: '2026-06-01', medTolerance: v, physNotified: 'Yes' }),
      note({ id: 'b', dateISO: '2026-06-10' }),
      note({ id: 'c', dateISO: '2026-06-15', medTolerance: v, physNotified: 'No' }),
    ]);
    expect(evts.map((e) => e.dateISO)).toEqual(['2026-06-15', '2026-06-01']);
  });
  it('derives a deduped care team with the most recent name per uid', () => {
    const team = careTeamFromNotes([
      note({ id: 'a', dateISO: '2026-06-01', nurseId: 'u1', nurseName: 'Old Name' }),
      note({ id: 'b', dateISO: '2026-06-20', nurseId: 'u1', nurseName: 'Sam Jones' }),
      note({ id: 'c', dateISO: '2026-06-10', nurseId: 'u2', nurseName: 'Ana Brown', credential: 'LPN' }),
    ]);
    expect(team).toHaveLength(2);
    expect(team.find((m) => m.uid === 'u1')?.name).toBe('Sam Jones');
  });
});

describe('marComplianceStats', () => {
  const orders: DashOrder[] = [
    { id: 'o1', status: 'active', scheduledTimes: ['08:00', '20:00'], startDate: '2026-06-01' },
    { id: 'o2', status: 'active', isPRN: true, scheduledTimes: [], startDate: '2026-06-01' },
  ];
  const admins: DashAdmin[] = [
    { id: 'a1', orderId: 'o1', date: '2026-07-01', scheduledTime: '08:00', status: 'given' },
    { id: 'a2', orderId: 'o1', date: '2026-07-01', scheduledTime: '20:00', status: 'held' },
    { id: 'a3', orderId: 'o2', date: '2026-07-01', scheduledTime: 'PRN', status: 'given', outcome: '' },
    { id: 'a4', orderId: 'o2', date: '2026-07-02', scheduledTime: 'PRN', status: 'given', outcome: 'pain relieved' },
  ];

  it('counts expected slots per applicable day and fills from current admins', () => {
    // window 7/1..7/2: o1 has 2 slots × 2 days = 4 expected
    const s = marComplianceStats(orders, admins, '2026-07-01', '2026-07-02', '2026-07-02');
    expect(s.expected).toBe(4);
    expect(s.given).toBe(1);
    expect(s.held).toBe(1);
    expect(s.undocumented).toBe(2);
    expect(s.pctGiven).toBe(25);
    expect(s.prnGiven).toBe(2);
    expect(s.prnPendingResult).toBe(1);
  });

  it('a voided (entered-in-error) dose is not a given dose: its slot goes back to undocumented', () => {
    const withVoided: DashAdmin[] = [
      ...admins,
      // a5 voids nothing here — it IS the voided record: charted, then removed
      // as entered in error and never re-charted.
      { id: 'a5', orderId: 'o1', date: '2026-07-02', scheduledTime: '08:00', status: 'given', voided: true },
    ];
    const s = marComplianceStats(orders, withVoided, '2026-07-01', '2026-07-02', '2026-07-02');
    expect(s.given).toBe(1); // a5 does not count
    expect(s.undocumented).toBe(2); // its slot stays undocumented
  });

  it('never expects future doses and respects order windows', () => {
    // today caps the window: only 7/1 counts even though the range runs to 7/5
    const s = marComplianceStats(orders, admins, '2026-07-01', '2026-07-05', '2026-07-01');
    expect(s.expected).toBe(2);
    const s2 = marComplianceStats(
      [{ id: 'o3', status: 'discontinued', scheduledTimes: ['08:00'], startDate: '2026-06-01', endDate: '2026-06-30' }],
      [],
      '2026-07-01',
      '2026-07-05',
      '2026-07-05',
    );
    expect(s2.expected).toBe(0);
    expect(s2.pctGiven).toBeNull();
  });

  it('a med change does not double-count the handoff day (old endDate == new startDate)', () => {
    const changed: DashOrder[] = [
      {
        id: 'old',
        status: 'discontinued',
        scheduledTimes: ['08:00'],
        startDate: '2026-06-01',
        endDate: '2026-07-01',
        supersededByOrderId: 'new',
      },
      { id: 'new', status: 'active', scheduledTimes: ['08:00'], startDate: '2026-07-01', supersedesOrderId: 'old' },
    ];
    // 7/1 (handoff) + 7/2: exactly one 08:00 dose per day = 2 expected, not 3
    const s = marComplianceStats(changed, [], '2026-07-01', '2026-07-02', '2026-07-02');
    expect(s.expected).toBe(2);
    // A dose charted on the handoff day against the OLD order still counts.
    const s2 = marComplianceStats(
      changed,
      [{ id: 'h1', orderId: 'old', date: '2026-07-01', scheduledTime: '08:00', status: 'given' }],
      '2026-07-01',
      '2026-07-01',
      '2026-07-01',
    );
    expect(s2.expected).toBe(1);
    expect(s2.given).toBe(1);
    expect(s2.undocumented).toBe(0);
  });

  it('counts unscheduled one-off PRN doses in the PRN tallies', () => {
    const s = marComplianceStats(
      [],
      [
        { id: 'u1', orderId: '', date: '2026-07-01', scheduledTime: 'unscheduled', status: 'given', outcome: '' },
        { id: 'u2', orderId: '', date: '2026-07-01', scheduledTime: 'unscheduled', status: 'given', outcome: 'relieved' },
      ],
      '2026-07-01',
      '2026-07-02',
      '2026-07-02',
    );
    expect(s.prnGiven).toBe(2);
    expect(s.prnPendingResult).toBe(1);
  });

  it('an amended record counts once at its corrected value', () => {
    const s = marComplianceStats(
      [{ id: 'o1', status: 'active', scheduledTimes: ['08:00'], startDate: '2026-06-01' }],
      [
        { id: 'x1', orderId: 'o1', date: '2026-07-01', scheduledTime: '08:00', status: 'given' },
        { id: 'x2', amends: 'x1', orderId: 'o1', date: '2026-07-01', scheduledTime: '08:00', status: 'refused' },
      ],
      '2026-07-01',
      '2026-07-01',
      '2026-07-01',
    );
    expect(s.expected).toBe(1);
    expect(s.given).toBe(0);
    expect(s.refused).toBe(1);
  });
});

describe('weeklyBuckets / notesInWindow / sortNotesDesc', () => {
  it('buckets visits+hours by Monday week and includes empty weeks', () => {
    const buckets = weeklyBuckets(
      [
        note({ id: 'a', dateISO: '2026-06-29', totalHours: '8' }), // Monday
        note({ id: 'b', dateISO: '2026-07-01', totalHours: '4.5' }),
        note({ id: 'c', dateISO: '2026-06-22', totalHours: '8' }), // prior week
      ],
      3,
      '2026-07-04', // Saturday of the 6/29 week
    );
    expect(buckets).toHaveLength(3);
    expect(buckets[2].weekStartISO).toBe('2026-06-29');
    expect(buckets[2].visits).toBe(2);
    expect(buckets[2].hours).toBeCloseTo(12.5);
    expect(buckets[1].visits).toBe(1);
    expect(buckets[0].visits).toBe(0);
  });
  it('window filter + sort behave', () => {
    const ns = [note({ id: 'a', dateISO: '2026-06-01' }), note({ id: 'b', dateISO: '2026-07-01' })];
    expect(notesInWindow(ns, '2026-06-15', '2026-07-15')).toHaveLength(1);
    expect(sortNotesDesc(ns)[0].id).toBe('b');
  });
});

describe('vitalSeries', () => {
  it('parses vitals, splits BP, and sorts oldest first', () => {
    const pts = vitalSeries([
      note({ id: 'b', dateISO: '2026-07-02', bloodPressure: '118/76', pulse: '72', oxygenSaturation: '98' }),
      note({ id: 'a', dateISO: '2026-07-01', temperature: '98.6', painScore: '6' }),
    ]);
    expect(pts.map((p) => p.dateISO)).toEqual(['2026-07-01', '2026-07-02']);
    expect(pts[0].temp).toBeCloseTo(98.6);
    expect(pts[0].pain).toBe(6);
    expect(pts[1].sys).toBe(118);
    expect(pts[1].dia).toBe(76);
    expect(pts[1].pulse).toBe(72);
    expect(pts[1].spo2).toBe(98);
  });

  it('drops implausible values (typos) instead of charting them, and skips vital-less notes', () => {
    const pts = vitalSeries([
      note({ id: 'a', dateISO: '2026-07-01', bloodPressure: '980/60', temperature: '9.86', pulse: '72' }),
      note({ id: 'b', dateISO: '2026-07-02' }), // no vitals at all
      note({ id: 'c', dateISO: '', pulse: '80' }), // no date
    ]);
    expect(pts).toHaveLength(1);
    expect(pts[0].sys).toBeUndefined(); // 980 out of bounds — dropped
    expect(pts[0].dia).toBe(60); // the plausible half of the pair is kept
    expect(pts[0].temp).toBeUndefined(); // 9.86 out of bounds
    expect(pts[0].pulse).toBe(72);
  });

  it('keeps a note whose ONLY plausible vital is the diastolic half of a BP reading', () => {
    const pts = vitalSeries([note({ id: 'a', dateISO: '2026-07-01', bloodPressure: '300/80' })]);
    expect(pts).toHaveLength(1);
    expect(pts[0].sys).toBeUndefined();
    expect(pts[0].dia).toBe(80);
  });

  it('adds one point per vitals recheck after the first set, tagged and ordered by time', () => {
    const pts = vitalSeries([
      note({ id: 'b', dateISO: '2026-09-23', pulse: '70' }),
      note({
        id: 'a',
        dateISO: '2026-09-22',
        pulse: '102',
        bloodPressure: '125/82',
        rechecks: [
          { time: '14:30', context: 'After activity or exertion', temperature: '', bloodPressure: '150/88', pulse: '112', respiration: '', oxygenSaturation: '' },
          { time: '11:00', context: 'Resting / calm', temperature: '', bloodPressure: '', pulse: '100', respiration: '', oxygenSaturation: '' },
        ],
      }),
    ]);
    expect(pts.map((p) => [p.dateISO, p.recheck?.time ?? 'first', p.pulse])).toEqual([
      ['2026-09-22', 'first', 102],
      ['2026-09-22', '11:00', 100],
      ['2026-09-22', '14:30', 112],
      ['2026-09-23', 'first', 70],
    ]);
    // A pulse-only recheck carries no BP; the 14:30 one does.
    expect(pts[1].sys).toBeUndefined();
    expect(pts[2].sys).toBe(150);
    expect(pts[1].recheck).toEqual({ index: 2, time: '11:00', context: 'Resting / calm' });
  });

  it('skips a recheck with no plausible vital and leaves old notes (no rechecks field) unchanged', () => {
    const pts = vitalSeries([
      note({ id: 'a', dateISO: '2026-09-22', pulse: '80', rechecks: [{ time: '12:00', context: '', temperature: '', bloodPressure: '', pulse: '999', respiration: '', oxygenSaturation: '' }] }),
      note({ id: 'b', dateISO: '2026-09-21', pulse: '78' }),
    ]);
    expect(pts).toHaveLength(2);
    expect(pts.every((p) => !p.recheck)).toBe(true);
  });
});

describe('weeklyMedBuckets', () => {
  it('buckets current administrations by week and resolves amendment chains', () => {
    const admins: DashAdmin[] = [
      { id: 'a1', orderId: 'o', date: '2026-06-29', scheduledTime: '08:00', status: 'given' },
      { id: 'a2', orderId: 'o', date: '2026-06-30', scheduledTime: '08:00', status: 'given' },
      // amended: original given, corrected to held — must count ONCE as held
      { id: 'a3', orderId: 'o', date: '2026-07-01', scheduledTime: '08:00', status: 'given' },
      { id: 'a4', amends: 'a3', orderId: 'o', date: '2026-07-01', scheduledTime: '08:00', status: 'held' },
      { id: 'a5', orderId: 'o', date: '2026-06-22', scheduledTime: 'PRN', status: 'refused' },
    ];
    const weeks = weeklyMedBuckets(admins, 3, '2026-07-04');
    expect(weeks).toHaveLength(3);
    expect(weeks[2].weekStartISO).toBe('2026-06-29');
    expect(weeks[2].given).toBe(2);
    expect(weeks[2].held).toBe(1);
    expect(weeks[1].refused).toBe(1);
    expect(weeks[0].given + weeks[0].held + weeks[0].refused).toBe(0);
  });
});

describe('documentCurrency', () => {
  const docs = [
    { id: 'a', category: 'Supervisory Visit', docDate: '2026-06-20', archived: false },
    { id: 'b', category: 'Supervisory Visit', docDate: '2026-05-01', archived: false },
    { id: 'c', category: 'Plan of Care (485)', docDate: '2026-05-10', archived: false },
    { id: 'd', category: 'RN Oversight', docDate: '2026-06-14', archived: false },
  ];

  it('grades the NEWEST non-archived document in the category', () => {
    // newest supervisory = 6/20; 14 days before 7/4 → good at 30d
    const c = documentCurrency(docs, 'Supervisory Visit', 30, '2026-07-04');
    expect(c.status).toBe('good');
    expect(c.daysSince).toBe(14);
    expect(c.newestDateISO).toBe('2026-06-20');
  });

  it('warns inside the 25% grace window and goes bad beyond it', () => {
    // POC 5/10 → 55d at 7/4: good at 60d; warn at 61-75; bad past 75
    expect(documentCurrency(docs, 'Plan of Care (485)', 60, '2026-07-04').status).toBe('good');
    expect(documentCurrency(docs, 'Plan of Care (485)', 60, '2026-07-15').status).toBe('warn');
    expect(documentCurrency(docs, 'Plan of Care (485)', 60, '2026-08-01').status).toBe('bad');
  });

  it('tracks RN oversight on its own monthly clock, separate from supervisory', () => {
    // RN oversight 6/14 → 20d at 7/4: good at 30d. The supervisory doc dated
    // 6/20 must NOT satisfy it — the two are graded independently.
    const c = documentCurrency(docs, 'RN Oversight', 30, '2026-07-04');
    expect(c.status).toBe('good');
    expect(c.newestDateISO).toBe('2026-06-14');
    // 32d → past 30 but inside the 25% grace; 45d → bad.
    expect(documentCurrency(docs, 'RN Oversight', 30, '2026-07-16').status).toBe('warn');
    expect(documentCurrency(docs, 'RN Oversight', 30, '2026-07-29').status).toBe('bad');
    // A client with only supervisory evidence has no oversight on file.
    const supOnly = [{ id: 's', category: 'Supervisory Visit', docDate: '2026-06-20', archived: false }];
    expect(documentCurrency(supOnly, 'RN Oversight', 30, '2026-07-04').status).toBe('none');
  });

  it('ignores archived documents and returns none when nothing qualifies', () => {
    const archivedOnly = [{ id: 'x', category: 'Supervisory Visit', docDate: '2026-06-20', archived: true }];
    expect(documentCurrency(archivedOnly, 'Supervisory Visit', 30, '2026-07-04').status).toBe('none');
    expect(documentCurrency([], 'Plan of Care (485)', 60, '2026-07-04').status).toBe('none');
    expect(documentCurrency(docs, 'Initial Assessment', 30, '2026-07-04').daysSince).toBeNull();
  });

  it('clamps a future-dated document to 0 days and skips junk dates', () => {
    const future = [{ id: 'f', category: 'Plan of Care (485)', docDate: '2026-08-01', archived: false }];
    const c = documentCurrency(future, 'Plan of Care (485)', 60, '2026-07-04');
    expect(c.status).toBe('good');
    expect(c.daysSince).toBe(0);
    const junk = [{ id: 'j', category: 'Plan of Care (485)', docDate: 'soon', archived: false }];
    expect(documentCurrency(junk, 'Plan of Care (485)', 60, '2026-07-04').status).toBe('none');
  });
});

describe('visits (phase 4)', () => {
  const visits = [
    { id: 'a', date: '2026-07-10', startTime: '09:00', type: 'shift', status: 'scheduled' },
    { id: 'b', date: '2026-07-08', startTime: '14:00', type: 'supervisory', status: 'scheduled' },
    { id: 'c', date: '2026-07-08', startTime: '08:00', type: 'shift', status: 'scheduled' },
    { id: 'd', date: '2026-07-01', type: 'shift', status: 'scheduled' }, // past, never completed
    { id: 'e', date: '2026-06-20', type: 'supervisory', status: 'completed' },
    { id: 'f', date: '2026-06-28', type: 'supervisory', status: 'cancelled' },
    { id: 'g', date: '2026-06-25', type: 'supervisory', status: 'completed' },
  ];

  it('upcomingVisits: scheduled, today-or-later, soonest first (time breaks ties), limited', () => {
    const up = upcomingVisits(visits, '2026-07-07', 5);
    expect(up.map((v) => v.id)).toEqual(['c', 'b', 'a']);
    expect(upcomingVisits(visits, '2026-07-07', 2).map((v) => v.id)).toEqual(['c', 'b']);
    // a visit dated today still counts as upcoming
    expect(upcomingVisits(visits, '2026-07-10', 5).map((v) => v.id)).toEqual(['a']);
  });

  it('overdueVisits: scheduled visits whose date passed without completion', () => {
    expect(overdueVisits(visits, '2026-07-07').map((v) => v.id)).toEqual(['d']);
    expect(overdueVisits(visits, '2026-07-01')).toHaveLength(0); // not overdue on its own day
  });

  it('latestCompletedVisitISO: newest COMPLETED of the type (cancelled ignored)', () => {
    expect(latestCompletedVisitISO(visits, 'supervisory', '2026-07-07')).toBe('2026-06-25');
    expect(latestCompletedVisitISO(visits, 'shift', '2026-07-07')).toBe('');
  });

  it('latestCompletedVisitISO ignores FUTURE-dated completions (a visit that has not happened is not evidence)', () => {
    const withFuture = [...visits, { id: 'z', date: '2026-08-01', type: 'supervisory', status: 'completed' }];
    expect(latestCompletedVisitISO(withFuture, 'supervisory', '2026-07-07')).toBe('2026-06-25');
    expect(latestCompletedVisitISO(withFuture, 'supervisory', '2026-08-01')).toBe('2026-08-01');
  });

  it('recentResolvedVisits: completed+cancelled newest first, capped; scheduledBeyond counts overflow', () => {
    expect(recentResolvedVisits(visits, 5).map((v) => v.id)).toEqual(['f', 'g', 'e']);
    expect(recentResolvedVisits(visits, 2).map((v) => v.id)).toEqual(['f', 'g']);
    expect(scheduledBeyond(visits, '2026-07-07', 2)).toBe(1); // 3 upcoming, cap 2
    expect(scheduledBeyond(visits, '2026-07-07', 5)).toBe(0);
  });

  it('dateCurrency + bestCurrency: fresher evidence wins; none loses to anything', () => {
    const fromVisit = dateCurrency('2026-06-25', 30, '2026-07-07'); // 12d → good
    const fromDoc = dateCurrency('2026-05-20', 30, '2026-07-07'); // 48d → bad
    expect(fromVisit.status).toBe('good');
    expect(fromDoc.status).toBe('bad');
    expect(bestCurrency(fromDoc, fromVisit).newestDateISO).toBe('2026-06-25');
    const none = dateCurrency('', 30, '2026-07-07');
    expect(none.status).toBe('none');
    expect(bestCurrency(none, fromDoc).status).toBe('bad');
    expect(bestCurrency(none, none).status).toBe('none');
  });
});

describe('monthGridDays / monthTitle / shiftMonth', () => {
  it('builds a Sunday-first 42-cell grid for July 2026', () => {
    const grid = monthGridDays(2026, 6); // July 2026 starts on a Wednesday
    expect(grid).toHaveLength(42);
    expect(grid[0].iso).toBe('2026-06-28'); // the Sunday before
    expect(grid[0].inMonth).toBe(false);
    expect(grid[3].iso).toBe('2026-07-01');
    expect(grid[3].inMonth).toBe(true);
    expect(grid.filter((d) => d.inMonth)).toHaveLength(31);
  });

  it('handles a month that starts on Sunday without a leading foreign week', () => {
    const grid = monthGridDays(2026, 2); // March 2026 starts on a Sunday
    expect(grid[0].iso).toBe('2026-03-01');
    expect(grid[0].inMonth).toBe(true);
  });

  it('titles and shifts months across year boundaries', () => {
    expect(monthTitle(2026, 6)).toBe('July 2026');
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month0: 0 });
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month0: 11 });
  });
});

describe('groupVisitsByDate', () => {
  it('groups by date and orders each day by start time, untimed last', () => {
    const visits = [
      { date: '2026-07-10', startTime: '14:00', type: 'shift', status: 'scheduled' },
      { date: '2026-07-10', type: 'supervisory', status: 'scheduled' },
      { date: '2026-07-10', startTime: '08:00', type: 'shift', status: 'completed' },
      { date: '2026-07-11', startTime: '09:00', type: 'shift', status: 'scheduled' },
      { date: '', type: 'shift', status: 'scheduled' },
    ];
    const map = groupVisitsByDate(visits);
    expect([...map.keys()].sort()).toEqual(['2026-07-10', '2026-07-11']);
    expect(map.get('2026-07-10')!.map((v) => v.startTime || 'none')).toEqual(['08:00', '14:00', 'none']);
  });
});

describe('marComplianceStats: prescriber notification (D.4.d)', () => {
  const order: DashOrder = {
    id: 'o1',
    startDate: '2026-07-01',
    endDate: null,
    isPRN: false,
    scheduledTimes: ['08:00'],
    status: 'active',
  };
  const prnOrder: DashOrder = {
    id: 'o2',
    startDate: '2026-07-01',
    endDate: null,
    isPRN: true,
    scheduledTimes: [],
    status: 'active',
  };

  it('counts PRN refusals in refusedTotal/refusedNoNotify even though the grid skips PRN orders', () => {
    const admins: DashAdmin[] = [
      { id: 'a1', orderId: 'o2', date: '2026-07-05', scheduledTime: 'PRN', status: 'refused' },
    ];
    const s = marComplianceStats([order, prnOrder], admins, '2026-07-01', '2026-07-10', '2026-07-10');
    expect(s.refused).toBe(0); // grid-scoped count skips PRN — the old gate bug
    expect(s.refusedTotal).toBe(1);
    expect(s.refusedNoNotify).toBe(1);
  });

  it('an amended refusal chain counts once, using the CURRENT record attestation', () => {
    const admins: DashAdmin[] = [
      { id: 'a1', orderId: 'o1', date: '2026-07-05', scheduledTime: '08:00', status: 'refused' },
      { id: 'a2', amends: 'a1', orderId: 'o1', date: '2026-07-05', scheduledTime: '08:00', status: 'refused', prescriberNotified: true },
    ];
    const s = marComplianceStats([order], admins, '2026-07-01', '2026-07-10', '2026-07-10');
    expect(s.refusedTotal).toBe(1);
    expect(s.refusedNoNotify).toBe(0); // the correction attests notification
  });

  it('window boundaries match the other stats (inclusive start/end)', () => {
    const admins: DashAdmin[] = [
      { id: 'a1', orderId: 'o1', date: '2026-06-30', scheduledTime: '08:00', status: 'refused' }, // before window
      { id: 'a2', orderId: 'o1', date: '2026-07-01', scheduledTime: '08:00', status: 'refused' }, // first day
      { id: 'a3', orderId: 'o1', date: '2026-07-10', scheduledTime: '08:00', status: 'refused', prescriberNotified: true }, // last day
    ];
    const s = marComplianceStats([order], admins, '2026-07-01', '2026-07-10', '2026-07-10');
    expect(s.refusedTotal).toBe(2);
    expect(s.refusedNoNotify).toBe(1);
  });
});

describe('outOfWindowDoseCount', () => {
  const n = (over: Partial<DashboardNote>): DashboardNote => note({ ...over });
  const adm = (over: Partial<DashAdmin>): DashAdmin => ({
    id: Math.random().toString(36).slice(2),
    orderId: 'o1',
    date: '2026-08-21',
    scheduledTime: '22:00',
    status: 'given',
    documentedBy: 'uA',
    administeredByType: 'nurse',
    actualTime: '22:00',
    ...over,
  });
  const dayNote = n({ nurseId: 'uA', dateISO: '2026-08-21', shiftStart: '08:45', shiftEnd: '14:45' });

  it('counts the real incident: nurse-given 22:00 on an 08:45-14:45 shift', () => {
    expect(outOfWindowDoseCount([adm({})], [dayNote], '2026-08-01', '2026-08-31')).toBe(1);
  });

  it('skips family/proxy doses, no-note days, unknown times, and out-of-range dates', () => {
    expect(outOfWindowDoseCount([adm({ administeredByType: 'family' })], [dayNote], '2026-08-01', '2026-08-31')).toBe(0);
    expect(outOfWindowDoseCount([adm({ documentedBy: 'uB' })], [dayNote], '2026-08-01', '2026-08-31')).toBe(0);
    expect(outOfWindowDoseCount([adm({ actualTime: '', scheduledTime: 'PRN' })], [dayNote], '2026-08-01', '2026-08-31')).toBe(0);
    expect(outOfWindowDoseCount([adm({})], [dayNote], '2026-07-01', '2026-07-31')).toBe(0);
  });

  it('inside-window and amended-away doses do not count', () => {
    expect(outOfWindowDoseCount([adm({ actualTime: '10:00' })], [dayNote], '2026-08-01', '2026-08-31')).toBe(0);
    const orig = adm({ id: 'x1' });
    const corrected = adm({ id: 'x2', amends: 'x1', administeredByType: 'family' });
    expect(outOfWindowDoseCount([orig, corrected], [dayNote], '2026-08-01', '2026-08-31')).toBe(0);
  });

  it('overnight note windows keep evening doses legal', () => {
    const overnight = n({ nurseId: 'uA', dateISO: '2026-08-21', shiftStart: '19:30', shiftEnd: '07:30', shiftEndDate: '2026-08-22' });
    expect(outOfWindowDoseCount([adm({})], [overnight], '2026-08-01', '2026-08-31')).toBe(0);
  });

  it('voided (entered-in-error) doses never count', () => {
    expect(outOfWindowDoseCount([adm({ voided: true })], [dayNote], '2026-08-01', '2026-08-31')).toBe(1 - 1);
  });

  it("the previous day's overnight note covers next-day tail doses (the Sarah-Smith back-charting shape)", () => {
    const overnight = n({ nurseId: 'uA', dateISO: '2026-08-20', shiftStart: '22:00', shiftEnd: '06:00', shiftEndDate: '2026-08-21' });
    // 05:30 dose dated the 21st, documented by the overnight nurse: inside her tail.
    expect(
      outOfWindowDoseCount([adm({ date: '2026-08-21', scheduledTime: '05:30', actualTime: '05:30' })], [overnight], '2026-08-01', '2026-08-31'),
    ).toBe(0);
    // But a 22:00 dose dated the 21st is NOT covered by the tail alone.
    expect(outOfWindowDoseCount([adm({ date: '2026-08-21' })], [overnight], '2026-08-01', '2026-08-31')).toBe(1);
  });

  it("a supervisor amendment keeps the GIVING nurse's windows (chain root), not the amender's", () => {
    // uA (day shift) charted 22:00; supervisor uSup amends it — still counts
    // against uA's window even though the live record is documentedBy uSup.
    const orig = adm({ id: 'r1' });
    const supAmend = adm({ id: 'r2', amends: 'r1', documentedBy: 'uSup', actualTime: '22:00' });
    expect(outOfWindowDoseCount([orig, supAmend], [dayNote], '2026-08-01', '2026-08-31')).toBe(1);
    // And an amendment to an inside-window time clears it.
    const fixAmend = adm({ id: 'r3', amends: 'r1', documentedBy: 'uSup', actualTime: '10:00' });
    expect(outOfWindowDoseCount([orig, fixAmend], [dayNote], '2026-08-01', '2026-08-31')).toBe(0);
  });

  it('an approved split-shift second note contributes a second window (no newest-wins)', () => {
    const evening = n({ nurseId: 'uA', dateISO: '2026-08-21', shiftStart: '20:00', shiftEnd: '23:00' });
    expect(outOfWindowDoseCount([adm({ actualTime: '22:00' })], [evening, dayNote], '2026-08-01', '2026-08-31')).toBe(0);
    expect(outOfWindowDoseCount([adm({ actualTime: '10:00' })], [evening, dayNote], '2026-08-01', '2026-08-31')).toBe(0);
    expect(outOfWindowDoseCount([adm({ actualTime: '17:00' })], [evening, dayNote], '2026-08-01', '2026-08-31')).toBe(1);
  });
});

describe('planOfTreatmentCurrency', () => {
  const run = (docs: Parameters<typeof planOfTreatmentCurrency>[0], today = '2026-12-09') => planOfTreatmentCurrency(docs, 183, 30, today);

  it('reads the newest signed plan of treatment and ignores other documents', () => {
    const r = run([
      { category: 'ISP / Plan of Treatment', docDate: '2026-09-01' },
      { category: 'Physician Orders', docDate: '2026-12-01' },
      { category: 'Miscellaneous', docDate: '2026-10-15', title: 'Signed PPOT Appendix T' },
    ]);
    expect(r).toMatchObject({ status: 'good', newestDateISO: '2026-10-15' });
  });

  it('turns amber in the last 30 days and red past 6 months', () => {
    expect(run([{ category: 'ISP / Plan of Treatment', docDate: '2026-07-01' }]).status).toBe('warn');
    expect(run([{ category: 'ISP / Plan of Treatment', docDate: '2026-05-01' }]).status).toBe('bad');
  });

  it('skips archived documents and ones marked as not a plan of treatment', () => {
    expect(run([
      { category: 'ISP / Plan of Treatment', docDate: '2026-11-01', archived: true },
      { category: 'ISP / Plan of Treatment', docDate: '2026-11-02', ppotCheck: 'no' },
    ]).status).toBe('none');
  });
});
