import { describe, expect, it } from 'vitest';
import {
  draftInput,
  validateDraftForSigning,
  pendingTasksMessage,
  caregiverSignerLine,
  isGappPlan,
  addDaysISO,
  developedWithLabel,
  EMPTY_REVIEW_INPUT,
  lastReviewedISO,
  planDifferences,
  sanitizeReviewInput,
  SERVICE_PLAN_MAX_DAYS,
  validateReview,
  dayHours,
  draftFromPlan,
  emptySchedule,
  EMPTY_SERVICE_PLAN_INPUT,
  hoursLabel,
  planTypeLabel,
  scheduleLines,
  suggestedVisitLength,
  taskListChanges,
  weeklyHours,
  medicationsText,
  sanitizeServicePlanInput,
  SERVICE_PLAN_ERROR_ORDER,
  serviceTypesLabel,
  servicesTextFromTasks,
  specialDietLabel,
  validateServicePlan,
  type ServicePlanInput,
  type ServicePlanRecord,
} from './servicePlanShared';

// A plan on the original two-page form; the rev 2 cases are at the bottom.
const complete: ServicePlanInput = {
  ...EMPTY_SERVICE_PLAN_INPUT,
  formRev: 1,
  patientId: 'p1',
  address: '1 Main St, Atlanta, GA 30309',
  diagnosis: 'Cerebral palsy',
  functionalLimitations: 'Non-ambulatory; total assist with transfers.',
  serviceTypes: ['nursing'],
  nutritionalNeeds: 'Pureed diet',
  allergies: 'No known allergies',
  expectedTimesFrequency: 'Monday through Friday, 8 AM to 4 PM',
  expectedDuration: 'Ongoing',
  descriptionOfServices: 'Skilled nursing: medication administration, G-tube feeds.',
  regularDiet: 'no',
  tubBath: 'no',
  bedBath: 'yes',
  lotionToBack: 'yes',
  goals: [{ goal: 'Skin stays intact', objective: 'Reposition every 2 hours' }],
  medications: 'Keppra 500 mg, PO, BID',
  dischargePlans: 'Family assumes care when nursing hours end.',
  supervisorName: 'S. Lilian Payne',
  supervisorCredentials: 'RN',
  signature: 'data:image/png;base64,abc=',
};

describe('validateServicePlan', () => {
  it('accepts a complete plan', () => {
    expect(validateServicePlan(complete)).toEqual({});
  });

  it('names every blank required line, in display order', () => {
    const e = validateServicePlan(EMPTY_SERVICE_PLAN_INPUT);
    // The caregiver block is optional (covered below). On the current form
    // the schedule grid replaces the free-text times line, physician orders
    // apply to nursing only, and the declined reason only when they declined.
    // The GAPP lines apply to GAPP clients only (covered at the bottom).
    const notAsked = ['caregiverName', 'caregiverSignature', 'caregiverSignerType', 'caregiverRelationship', 'teachingPlan', 'goalProgress', 'gappPeriodEnd', 'expectedTimesFrequency', 'physicianName', 'physicianOrdersDate', 'declinedReason'];
    const required = SERVICE_PLAN_ERROR_ORDER.filter((k) => !notAsked.includes(k));
    for (const k of required) expect(e[k], k).toBeTruthy();
    expect(Object.keys(e).length).toBe(required.length);
  });

  it('leaves the optional lines optional', () => {
    const e = validateServicePlan({ ...complete, specialTreatments: '', specialEquipment: '', behaviors: '', specialDiets: [], specialDietOther: '' });
    expect(e).toEqual({});
  });

  it('requires at least one used goal, and both halves of every used row', () => {
    expect(validateServicePlan({ ...complete, goals: [{ goal: '', objective: '' }] }).goals).toMatch(/at least one goal/);
    expect(validateServicePlan({ ...complete, goals: [{ goal: 'Only a goal', objective: '' }] }).goals).toMatch(/needs an objective/);
    // A trailing blank row (the spare row on the form) is ignored.
    expect(validateServicePlan({ ...complete, goals: [...complete.goals, { goal: '', objective: '' }] }).goals).toBeUndefined();
  });

  it('requires a Yes/No answer, not just any string', () => {
    expect(validateServicePlan({ ...complete, regularDiet: 'maybe' as never }).regularDiet).toBeTruthy();
  });
});

describe('sanitizeServicePlanInput', () => {
  it('drops unknown keys and values, caps text, and keeps a spare goal row', () => {
    const out = sanitizeServicePlanInput({
      patientId: ' p1 ',
      serviceTypes: ['nursing', 'bogus'],
      specialDiets: ['low-fat', 'keto'],
      regularDiet: 'YES',
      tubBath: 'yes',
      goals: [],
      diagnosis: 'x'.repeat(2000),
      extra: 'ignored',
    });
    expect(out.patientId).toBe('p1');
    expect(out.serviceTypes).toEqual(['nursing']);
    expect(out.specialDiets).toEqual(['low-fat']);
    expect(out.regularDiet).toBe('');
    expect(out.tubBath).toBe('yes');
    expect(out.goals).toEqual([{ goal: '', objective: '' }]);
    expect(out.diagnosis.length).toBe(1000);
    expect('extra' in out).toBe(false);
  });
});

describe('draftFromPlan', () => {
  it('carries the plan over but never the signature or the earlier signer', () => {
    const plan: ServicePlanRecord = {
      ...complete,
      id: 'plan1',
      clientName: 'ZZ Test Client',
      dob: '2010-01-01',
      signedDate: '2026-01-15',
      createdAt: null,
      createdBy: 'u1',
      createdByName: 'S. Lilian Payne',
      documentId: 'd1',
      reviews: [],
      goals: [...complete.goals, { goal: '', objective: '' }],
    };
    const d = draftFromPlan(plan, { name: 'Kaheem Freeman', credentials: '' });
    expect(d.diagnosis).toBe('Cerebral palsy');
    expect(d.goals).toMatchObject(complete.goals);
    expect(d.signature).toBe('');
    expect(d.supervisorName).toBe('Kaheem Freeman');
    expect(d.supervisorCredentials).toBe('');
    expect(d.revisesPlanId).toBe('plan1');
  });

  it('keeps the credentials the same signer typed before when the profile has none', () => {
    const plan = { ...complete, id: 'plan1', clientName: '', dob: '', signedDate: '', createdAt: null, createdBy: '', createdByName: '', documentId: '', reviews: [], supervisorName: 'Kaheem Freeman', supervisorCredentials: 'RN' } as ServicePlanRecord;
    expect(draftFromPlan(plan, { name: 'kaheem freeman ', credentials: '' }).supervisorCredentials).toBe('RN');
    expect(draftFromPlan(plan, { name: 'Kaheem Freeman', credentials: 'MSN, RN' }).supervisorCredentials).toBe('MSN, RN');
    expect(draftFromPlan(plan, { name: 'S. Lilian Payne', credentials: '' }).supervisorCredentials).toBe('');
  });
});

describe('prefill text', () => {
  it('lists medications one per line the way the MAR prints them', () => {
    expect(medicationsText([
      { medName: 'Keppra', dose: '500', units: 'mg', route: 'PO', frequency: 'Twice daily (BID)' },
      { medName: 'Tylenol', dose: '', units: '', route: 'PO', frequency: 'Every 6 hours (Q6H) as needed (PRN)' },
    ])).toBe('Keppra, 500 mg, PO, Twice daily (BID)\nTylenol, PO, Every 6 hours (Q6H) as needed (PRN)');
  });

  it('turns care-plan tasks into service lines', () => {
    expect(servicesTextFromTasks([
      { name: 'G-tube feeding', frequency: 'Every shift', instructions: 'Flush 30 mL before and after' },
      { name: 'Range of motion' },
      { name: '' },
    ])).toBe('G-tube feeding (Every shift): Flush 30 mL before and after\nRange of motion');
  });

  it('labels the checked boxes the way the paper form reads', () => {
    expect(serviceTypesLabel(['nursing', 'companion-sitter'])).toBe('Companion/Sitter, Nursing');
    expect(specialDietLabel(['low-salt'], ' diabetic ')).toBe('Low salt, Other: diabetic');
    expect(specialDietLabel([], '')).toBe('');
  });
});

describe('caregiver signature block', () => {
  it('is optional, but a name needs a signature and a signature needs a name', () => {
    expect(validateServicePlan(complete)).toEqual({});
    expect(validateServicePlan({ ...complete, caregiverName: 'Jane Doe' }).caregiverSignature).toBeTruthy();
    expect(validateServicePlan({ ...complete, caregiverSignature: 'data:image/png;base64,x=' }).caregiverName).toBeTruthy();
    expect(validateServicePlan({ ...complete, caregiverName: 'Jane Doe', caregiverSignature: 'data:image/png;base64,x=' })).toEqual({});
  });

  it('is cleared on a revision, along with who the plan was developed with', () => {
    const plan = { ...complete, id: 'p', clientName: '', dob: '', signedDate: '', createdAt: null, createdBy: '', createdByName: '', documentId: '', reviews: [], caregiverName: 'Jane', caregiverSignature: 'data:image/png;base64,x=', developedWith: ['client' as const], developedWithNotes: 'Mom' } as ServicePlanRecord;
    const d = draftFromPlan(plan, { name: 'A', credentials: 'RN' });
    expect([d.caregiverName, d.caregiverSignature, d.developedWith, d.developedWithNotes]).toEqual(['', '', [], '']);
  });

  it('labels who the plan was developed with', () => {
    expect(developedWithLabel(['client', 'physician'], 'Dr. Patel by phone')).toBe('Client, Personal physician (Dr. Patel by phone)');
    expect(developedWithLabel([], '')).toBe('');
  });
});

describe('review clock', () => {
  it('counts from the newest of the signing and the reviews, 62 days out', () => {
    const r = (d: string) => ({ reviewedDate: d }) as never;
    expect(lastReviewedISO({ signedDate: '2026-07-01', reviews: [] })).toBe('2026-07-01');
    expect(lastReviewedISO({ signedDate: '2026-07-01', reviews: [r('2026-08-30'), r('2026-08-01')] })).toBe('2026-08-30');
    expect(SERVICE_PLAN_MAX_DAYS).toBe(62);
    expect(addDaysISO('2026-09-28', 62)).toBe('2026-11-29');
    expect(addDaysISO('2026-03-07', 1)).toBe('2026-03-08');
  });
});

describe('planDifferences', () => {
  const cur = { diagnosis: 'Seizure disorder', allergies: 'NKDA', diet: '', activeMeds: ['Keppra'], inactiveMeds: [], tasks: [] };
  const plan = { diagnosis: 'Seizure Disorder.', allergies: 'nkda', nutritionalNeeds: 'Pureed', medications: 'Keppra, 500 mg, PO, BID', descriptionOfServices: 'Vital signs (Every shift)' };

  it('finds nothing when only case and punctuation differ, and skips blank record fields', () => {
    expect(planDifferences(plan, cur)).toEqual([]);
  });

  it('names each real difference', () => {
    const diffs = planDifferences(plan, {
      ...cur,
      allergies: 'Penicillin',
      activeMeds: ['Keppra', 'Clonazepam'],
      inactiveMeds: ['Tylenol'],
      tasks: ['Vital signs', 'Tracheostomy site care'],
    });
    expect(diffs).toEqual([
      'Allergies: the client record now says "Penicillin".',
      'Medication on the MAR but not in the plan: Clonazepam.',
      'Care-plan task not in the description of services: Tracheostomy site care.',
    ]);
  });

  it('flags a medication in the plan that is no longer active, unless another order for it is', () => {
    const p = { ...plan, medications: 'Keppra 500 mg\nTylenol 500 mg PRN' };
    expect(planDifferences(p, { ...cur, inactiveMeds: ['Tylenol'] })).toEqual(['Medication in the plan but no longer active on the MAR: Tylenol.']);
    expect(planDifferences(p, { ...cur, activeMeds: ['Keppra', 'Tylenol'], inactiveMeds: ['Tylenol'] })).toEqual([]);
  });
});

describe('validateReview', () => {
  const ok = { ...EMPTY_REVIEW_INPUT, attested: true, reviewerName: 'K', reviewerCredentials: 'RN', signature: 'data:image/png;base64,x=' };
  it('needs the attestation, name, credentials and signature', () => {
    expect(validateReview(ok)).toEqual({});
    expect(Object.keys(validateReview(EMPTY_REVIEW_INPUT)).sort()).toEqual(['attested', 'reviewerCredentials', 'reviewerName', 'signature']);
  });
  it('needs an explanation when differences were shown', () => {
    const withDiffs = { ...ok, differencesAcknowledged: ['Allergies changed'] };
    expect(validateReview(withDiffs).note).toBeTruthy();
    expect(validateReview({ ...withDiffs, note: 'Penicillin was already known; no change.' })).toEqual({});
  });
  it('sanitizes the body', () => {
    expect(sanitizeReviewInput({ attested: 'true', note: 5, differencesAcknowledged: 'x' })).toEqual({ ...EMPTY_REVIEW_INPUT, note: '5' });
  });
});

describe('rev 2: the form in the policy manual', () => {
  const rev2: ServicePlanInput = {
    ...complete,
    formRev: 2,
    expectedTimesFrequency: '',
    cognitiveStatus: 'Alert and oriented.',
    startOfServiceDate: '2026-12-01',
    schedule: { ...emptySchedule(), mon: { in: '08:00', out: '16:00' }, wed: { in: '19:00', out: '07:00' } },
    visitLength: '8 to 12 hours per visit',
    shower: 'no',
    tasks: [{ name: 'Trach care', frequency: 'Every shift', instructions: '' }],
    descriptionOfServices: '',
    physicianName: 'Dr. Patel',
    physicianOrdersDate: '2026-11-20',
    goals: [{ goal: 'Skin stays intact', objective: 'Reposition every 2 hours', targetDate: '2027-02-01' }],
    developedWith: ['responsible-party'],
    developedWithNotes: 'Jane Doe, mother',
    developedDate: '2026-12-07',
    developedMethod: 'in-person',
    rightsExplained: true,
  };

  it('accepts a complete plan; the signed task list stands in for the narrative', () => {
    expect(validateServicePlan(rev2)).toEqual({});
    expect(validateServicePlan({ ...rev2, tasks: [] }).descriptionOfServices).toBeTruthy();
  });

  it('needs the schedule grid, time in the home, cognitive status and start date', () => {
    const e = validateServicePlan({ ...rev2, schedule: emptySchedule(), visitLength: '', cognitiveStatus: ' ', startOfServiceDate: '', shower: '' });
    expect(Object.keys(e).sort()).toEqual(['cognitiveStatus', 'schedule', 'shower', 'startOfServiceDate', 'visitLength']);
    expect(validateServicePlan({ ...rev2, schedule: { ...emptySchedule(), tue: { in: '08:00', out: '' } } }).schedule).toMatch(/Tuesday/);
  });

  it('asks for physician orders and goal target dates only when nursing is checked', () => {
    const bare = { ...rev2, physicianName: '', physicianOrdersDate: '', goals: [{ goal: 'Safe at home', objective: 'No falls' }] };
    expect(Object.keys(validateServicePlan(bare)).sort()).toEqual(['goals', 'physicianName', 'physicianOrdersDate']);
    expect(validateServicePlan({ ...bare, serviceTypes: ['companion-sitter'] })).toEqual({});
  });

  it('needs the Plan Development record, or the reason they declined', () => {
    const e = validateServicePlan({ ...rev2, developedWith: [], developedWithNotes: '', developedDate: '', developedMethod: '', rightsExplained: false });
    expect(Object.keys(e).sort()).toEqual(['developedDate', 'developedMethod', 'developedWith', 'developedWithNotes', 'rightsExplained']);
    const declined = { ...rev2, developedWith: [], developedWithNotes: '', developedDate: '', developedMethod: '' as const, rightsExplained: false, participationDeclined: true };
    expect(Object.keys(validateServicePlan(declined))).toEqual(['declinedReason']);
    expect(validateServicePlan({ ...declined, declinedReason: 'Guardian asked us to proceed.' })).toEqual({});
  });

  it('never asks for a client or guardian signature', () => {
    expect(validateServicePlan({ ...rev2, caregiverName: '', caregiverSignature: '' })).toEqual({});
  });

  it('adds up the schedule, overnight shifts included', () => {
    expect(dayHours({ in: '08:00', out: '16:30' })).toBe(8.5);
    expect(dayHours({ in: '19:00', out: '07:00' })).toBe(12);
    expect(dayHours({ in: '08:00', out: '' })).toBe(0);
    expect(weeklyHours(rev2.schedule)).toBe(20);
    expect(hoursLabel(7.3333)).toBe('7.33');
    expect(scheduleLines(rev2.schedule)).toEqual(['Monday: 8:00 a.m. to 4:00 p.m. (8 hours)', 'Wednesday: 7:00 p.m. to 7:00 a.m. (12 hours)']);
    expect(suggestedVisitLength(rev2.schedule)).toBe('8 to 12 hours per visit');
    expect(suggestedVisitLength(emptySchedule())).toBe('');
  });

  it('sanitizes the new fields and keeps an older plan on revision 1', () => {
    const s = sanitizeServicePlanInput({
      ...rev2,
      schedule: { mon: { in: '8am', out: '16:00' }, fri: { in: '09:00', out: '17:00' }, bogus: { in: '01:00', out: '02:00' } },
      tasks: [{ name: ' Trach care ', frequency: 3 }, { name: '' }, 'junk'],
      developedMethod: 'carrier-pigeon',
      startOfServiceDate: '12/01/2026',
      rightsExplained: 'yes',
      goals: [{ goal: 'g', objective: 'o', targetDate: 'soon' }],
    });
    expect(s.schedule.mon).toEqual({ in: '', out: '16:00' });
    expect(s.schedule.fri).toEqual({ in: '09:00', out: '17:00' });
    expect(Object.keys(s.schedule)).toHaveLength(7);
    expect(s.tasks).toEqual([{ name: 'Trach care', frequency: '3', instructions: '' }]);
    expect(s.developedMethod).toBe('');
    expect(s.startOfServiceDate).toBe('');
    expect(s.rightsExplained).toBe(false);
    expect(s.goals[0].targetDate).toBe('');
    expect(sanitizeServicePlanInput({ address: 'x' }).formRev).toBe(1);
    expect(sanitizeServicePlanInput({ formRev: 2 }).formRev).toBe(2);
  });

  it('starts a revision on the current form with Plan Development blank', () => {
    const old = { ...complete, id: 'old', clientName: 'c', dob: '', signedDate: '2026-09-28', createdAt: null, createdBy: 'u', createdByName: 'n', documentId: '', reviews: [] } as ServicePlanRecord;
    const d = draftFromPlan({ ...old, ...rev2, formRev: 1 }, { name: 'S', credentials: 'RN' });
    expect(d.formRev).toBe(2);
    expect([d.developedDate, d.developedMethod, d.rightsExplained, d.participationDeclined]).toEqual(['', '', false, false]);
    expect(planTypeLabel(d)).toBe('Revision');
    expect(planTypeLabel(rev2)).toBe('Initial');
  });

  it('compares the signed task list with the live one', () => {
    expect(taskListChanges(rev2, ['trach care.'])).toEqual({ added: [], removed: [] });
    expect(taskListChanges(rev2, ['Suctioning'])).toEqual({ added: ['Suctioning'], removed: ['Trach care'] });
    expect(taskListChanges(complete, ['Suctioning'])).toEqual({ added: [], removed: [] });
    const cur = { diagnosis: '', allergies: '', diet: '', activeMeds: [], inactiveMeds: [], tasks: ['Trach care'] };
    expect(planDifferences({ ...rev2, medications: 'None' }, cur)).toEqual([]);
    expect(planDifferences({ ...rev2, medications: 'None' }, { ...cur, tasks: [] })).toEqual(['Task in the plan but no longer on the approved task list: Trach care.']);
  });

  describe('GAPP nursing care plan (manual section 916)', () => {
    const SIG = 'data:image/png;base64,AAAA';
    const gapp: ServicePlanInput = { ...rev2, program: 'gapp', teachingPlan: 'Caregiver Skills Checklist dated 12/01/2026; teaching trach care.', caregiverSignerType: 'caregiver', caregiverName: 'Jane Doe', caregiverRelationship: 'Mother', caregiverSignature: SIG };

    it('applies only to GAPP clients on the current form', () => {
      expect(isGappPlan(gapp)).toBe(true);
      expect(isGappPlan({ ...gapp, program: 'now-comp' })).toBe(false);
      expect(isGappPlan({ ...gapp, formRev: 1 })).toBe(false);
      expect(isGappPlan({ program: '', formRev: 2 })).toBe(false);
      // Other programs sign without a caregiver, as before.
      expect(validateServicePlan({ ...rev2, program: 'now-comp' })).toEqual({});
    });

    it('requires the teaching plan and a labeled caregiver or DFCS signature', () => {
      expect(validateServicePlan(gapp)).toEqual({});
      const e = validateServicePlan({ ...rev2, program: 'gapp' });
      expect(Object.keys(e).sort()).toEqual(['caregiverName', 'caregiverRelationship', 'caregiverSignature', 'caregiverSignerType', 'teachingPlan']);
      expect(validateServicePlan({ ...gapp, caregiverSignature: '' }).caregiverSignature).toMatch(/GAPP requires the caregiver/);
      const dfcs = validateServicePlan({ ...gapp, caregiverSignerType: 'dfcs', caregiverSignature: '', caregiverRelationship: '' });
      expect(dfcs.caregiverSignature).toMatch(/DFCS representative/);
      expect(dfcs.caregiverRelationship).toMatch(/title and county/);
      expect(caregiverSignerLine({ caregiverSignerType: 'dfcs' })).toBe('DFCS Representative');
      expect(caregiverSignerLine({ caregiverSignerType: '' })).toBe('Caregiver');
    });

    it('asks for progress on the goals at a revision, and a whole approval period', () => {
      expect(validateServicePlan({ ...gapp, revisesPlanId: 'old' }).goalProgress).toBeTruthy();
      expect(validateServicePlan({ ...gapp, revisesPlanId: 'old', goalProgress: 'Goal 1 met.' })).toEqual({});
      expect(validateServicePlan({ ...gapp, gappPeriodStart: '2026-12-01' }).gappPeriodEnd).toBeTruthy();
      expect(validateServicePlan({ ...gapp, gappPeriodStart: '2026-12-01', gappPeriodEnd: '2026-11-01' }).gappPeriodEnd).toMatch(/ends before/);
      expect(validateServicePlan({ ...gapp, gappPeriodStart: '2026-12-01', gappPeriodEnd: '2027-05-31' })).toEqual({});
    });

    it('keeps the signer type through the sanitizer and starts a revision unsigned', () => {
      expect(sanitizeServicePlanInput({ ...gapp, caregiverSignerType: 'neighbor' }).caregiverSignerType).toBe('');
      expect(sanitizeServicePlanInput(gapp).program).toBe('gapp');
      const record = { ...gapp, goalProgress: 'Met.', id: 'p1', clientName: 'A', dob: '2015-01-01', signedDate: '2026-12-08', createdAt: null, createdBy: 'u', createdByName: 'S', documentId: '', reviews: [] };
      const draft = draftFromPlan(record, { name: 'S', credentials: 'RN' });
      expect(draft.caregiverSignature).toBe('');
      expect(draft.goalProgress).toBe('');
      expect(draft.teachingPlan).toBe(gapp.teachingPlan);
    });
  });

  describe('drafts: a nurse prepares, the supervisor signs', () => {
    it('never keeps a signature in a draft', () => {
      const d = draftInput({ ...rev2, signature: 'data:image/png;base64,AAAA', caregiverSignature: 'data:image/png;base64,BBBB' });
      expect(d.signature).toBe('');
      expect(d.caregiverSignature).toBe('');
      expect(d.cognitiveStatus).toBe(rev2.cognitiveStatus);
    });

    it('asks the drafter for everything except the signing lines', () => {
      const unsigned = { ...rev2, program: 'gapp', teachingPlan: '', supervisorName: '', supervisorCredentials: '', signature: '', caregiverName: '', caregiverSignature: '' };
      expect(validateDraftForSigning(unsigned)).toEqual({ teachingPlan: expect.any(String) });
      expect(validateDraftForSigning({ ...unsigned, teachingPlan: 'Checklist in the home.' })).toEqual({});
      // Signing itself still needs them.
      expect(validateServicePlan({ ...unsigned, teachingPlan: 'Checklist in the home.' }).signature).toBeTruthy();
    });

    it('lets tasks the drafter proposed stand in for the description of services', () => {
      const noTasks = { ...rev2, teachingPlan: 'Checklist in the home.', tasks: [], descriptionOfServices: '' };
      expect(validateDraftForSigning(noTasks).descriptionOfServices).toBeTruthy();
      expect(validateDraftForSigning(noTasks, { pendingTasks: 0 }).descriptionOfServices).toBeTruthy();
      expect(validateDraftForSigning(noTasks, { pendingTasks: 2 }).descriptionOfServices).toBeUndefined();
      // Signing itself never accepts pending tasks in place of the description.
      expect(validateServicePlan(noTasks).descriptionOfServices).toBeTruthy();
    });
  });

  describe('pendingTasksMessage', () => {
    it('names the count and where to approve them', () => {
      expect(pendingTasksMessage(1)).toBe('One task on the task list is waiting for approval. Approve it or remove it in the Tasks step, then sign.');
      expect(pendingTasksMessage(3)).toMatch(/^3 tasks .*Approve or remove them in the Tasks step, then sign\.$/);
    });
  });
});
