// @vitest-environment node
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { PDFDocument } from 'pdf-lib';
import ServicePlanPDF from './ServicePlanPDF';
import ServicePlanReviewPDF from './ServicePlanReviewPDF';
import NursingCarePlanPDF from './NursingCarePlanPDF';
import { emptySchedule, type ServicePlanRecord } from '../servicePlanShared';

// A 1x1 transparent PNG, as the signature pad would produce.
const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const long = (n: number) => Array.from({ length: n }, (_, i) => `Sentence number ${i + 1} of the narrative, written out in full so the line wraps.`).join(' ');

const plan: ServicePlanRecord = {
  id: 'plan1',
  program: '',
  caregiverSignerType: '',
  teachingPlan: '',
  goalProgress: '',
  gappPeriodStart: '',
  gappPeriodEnd: '',
  formRev: 1,
  responsiblePartyName: '',
  responsiblePartyRelationship: '',
  cognitiveStatus: '',
  startOfServiceDate: '',
  schedule: emptySchedule(),
  scheduleNotes: '',
  visitLength: '',
  shower: '',
  tasks: [],
  physicianName: '',
  physicianOrdersDate: '',
  developedDate: '',
  developedMethod: '',
  rightsExplained: false,
  participationDeclined: false,
  declinedReason: '',
  clientPreferences: '',
  patientId: 'p1',
  clientName: 'ZZ Test Client',
  dob: '2010-01-01',
  address: '1372 Peachtree St NE, Atlanta, GA 30309',
  diagnosis: 'Cerebral palsy; seizure disorder',
  functionalLimitations: long(3),
  serviceTypes: ['personal-care-assistant', 'nursing'],
  nutritionalNeeds: 'Pureed diet, thickened liquids',
  allergies: 'Penicillin',
  expectedTimesFrequency: 'Monday through Friday, 8 AM to 4 PM',
  expectedDuration: 'Ongoing, reviewed every 12 months',
  descriptionOfServices: long(8),
  regularDiet: 'no',
  specialDiets: ['low-salt'],
  specialDietOther: 'Diabetic',
  specialTreatments: 'G-tube feeds',
  specialEquipment: 'Hoyer lift, wheelchair',
  behaviors: long(2),
  tubBath: 'no',
  bedBath: 'yes',
  lotionToBack: 'yes',
  goals: Array.from({ length: 6 }, (_, i) => ({ goal: `Goal ${i + 1}: ${long(1)}`, objective: `Objective ${i + 1}: ${long(1)}` })),
  medications: Array.from({ length: 10 }, (_, i) => `Medication ${i + 1}, 10 mg, PO, Twice daily (BID)`).join('\n'),
  dischargePlans: long(2),
  supervisorName: 'S. Lilian Payne',
  supervisorCredentials: 'MSN, RN',
  signature: SIG,
  revisesPlanId: '',
  caregiverName: '',
  caregiverRelationship: '',
  caregiverSignature: '',
  developedWith: [],
  developedWithNotes: '',
  reviews: [],
  signedDate: '2026-09-28',
  createdAt: null,
  createdBy: 'u1',
  createdByName: 'S. Lilian Payne',
  documentId: '',
};

describe('ServicePlanPDF', () => {
  it('renders a full plan across pages with the signature', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- react-pdf's renderToBuffer wants its own element type
    const el = React.createElement(ServicePlanPDF, { plan, dob: '01/01/2010', signedDate: '09/28/2026' }) as any;
    const pdf = await renderToBuffer(el);
    const pages = (await PDFDocument.load(pdf)).getPageCount();
    expect(pages).toBeGreaterThanOrEqual(2);
    expect(pages).toBeLessThanOrEqual(4);
  }, 60_000);

  it('renders a short plan without a signature image', async () => {
    const short = { ...plan, functionalLimitations: 'Short', descriptionOfServices: 'Short', behaviors: '', goals: [{ goal: 'G', objective: 'O' }], medications: 'None', signature: '' };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- react-pdf's renderToBuffer wants its own element type
    const el = React.createElement(ServicePlanPDF, { plan: short, dob: '01/01/2010', signedDate: '09/28/2026' }) as any;
    const pdf = await renderToBuffer(el);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeLessThanOrEqual(2);
  }, 60_000);
});

describe('ServicePlanPDF with reviews and a caregiver signature', () => {
  it('renders the caregiver block and the review log', async () => {
    const withAll = {
      ...plan,
      caregiverName: 'Jane Doe',
      caregiverRelationship: 'Mother',
      caregiverSignature: SIG,
      developedWith: ['client', 'responsible-party', 'physician'] as ServicePlanRecord['developedWith'],
      developedWithNotes: 'Mother in person; Dr. Patel by phone',
      reviews: [
        { id: 'r1', planId: 'plan1', patientId: 'p1', reviewedDate: '2026-11-20', reviewerUid: 'u1', reviewerName: 'S. Lilian Payne', reviewerCredentials: 'RN', signature: SIG, note: 'No change in condition.', differencesAcknowledged: [], documentId: '', createdAt: null },
      ],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- react-pdf's renderToBuffer wants its own element type
    const el = React.createElement(ServicePlanPDF, { plan: withAll, dob: '01/01/2010', signedDate: '09/28/2026' }) as any;
    const pdf = await renderToBuffer(el);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(2);
  }, 60_000);
});

describe('ServicePlanReviewPDF', () => {
  it('fits on one page, even with differences and a long note', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- react-pdf's renderToBuffer wants its own element type
    const el = React.createElement(ServicePlanReviewPDF, {
      clientName: 'ZZ Test Client',
      dob: '01/01/2010',
      planSignedDate: '09/28/2026',
      planSignedBy: 'Kaheem Freeman, RN',
      reviewedDate: '11/20/2026',
      reviewerName: 'S. Lilian Payne',
      reviewerCredentials: 'MSN, RN',
      signature: SIG,
      note: 'Reviewed with the mother in the home. '.repeat(6),
      differencesAcknowledged: ['Allergies: the client record now says "Penicillin".', 'Medication on the MAR but not in the plan: Clonazepam.'],
      nextDueDate: '01/21/2027',
    }) as any;
    const pdf = await renderToBuffer(el);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  }, 60_000);
});

describe('ServicePlanPDF rev 2 (the paper form in the policy manual)', () => {
  const rev2: ServicePlanRecord = {
    ...plan,
    formRev: 2,
    responsiblePartyName: 'Jane Doe',
    responsiblePartyRelationship: 'Mother',
    cognitiveStatus: 'Alert; nonverbal; makes needs known by gesture. Calm with familiar staff.',
    startOfServiceDate: '2026-12-01',
    schedule: { ...emptySchedule(), mon: { in: '08:00', out: '16:00' }, tue: { in: '08:00', out: '16:00' }, sat: { in: '19:00', out: '07:00' } },
    scheduleNotes: 'School days only',
    visitLength: '8 to 12 hours per visit',
    shower: 'no',
    tasks: Array.from({ length: 14 }, (_, i) => ({ name: `Task ${i + 1}`, frequency: 'Every shift', instructions: i % 3 === 0 ? long(1) : '' })),
    descriptionOfServices: 'Skilled nursing per physician orders.',
    physicianName: 'Dr. A. Patel',
    physicianOrdersDate: '2026-11-20',
    goals: plan.goals.map((g) => ({ ...g, targetDate: '2027-02-01' })),
    developedWith: ['responsible-party', 'physician'],
    developedWithNotes: 'Jane Doe, mother; Dr. Patel, physician',
    developedDate: '2026-12-07',
    developedMethod: 'in-person',
    rightsExplained: true,
    clientPreferences: 'Prefers morning baths.',
  };
  const render = async (p: ServicePlanRecord) => {
    const buf = await renderToBuffer(React.createElement(ServicePlanPDF, { plan: p, dob: '01/01/2010', signedDate: '12/08/2026' }) as never);
    return (await PDFDocument.load(buf)).getPageCount();
  };

  it('renders a full nursing plan with the schedule grid, tasks, target dates and Plan Development', async () => {
    expect(await render(rev2)).toBeGreaterThanOrEqual(2);
  });

  it('prints the Staff Review Log when there is one', async () => {
    const staffLog = Array.from({ length: 20 }, (_, i) => ({ name: `Nurse ${i + 1}`, credential: 'LPN', reviewedDate: '12/09/2026', note: i === 0 ? 'Wrote and signed the plan' : '' }));
    const buf = await renderToBuffer(React.createElement(ServicePlanPDF, { plan: rev2, dob: '01/01/2010', signedDate: '12/08/2026', staffLog }) as never);
    expect((await PDFDocument.load(buf)).getPageCount()).toBeGreaterThanOrEqual(await render(rev2));
  });

  it('renders a declined-participation, non-nursing plan with no tasks', async () => {
    expect(
      await render({ ...rev2, serviceTypes: ['companion-sitter'], tasks: [], participationDeclined: true, declinedReason: 'Guardian asked the agency to proceed without her.', developedWith: [], goals: [{ goal: 'Safe at home', objective: 'No falls' }] }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('renders the GAPP Nursing Care Plan, for a caregiver and for a DFCS representative', async () => {
    const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const gapp: ServicePlanRecord = { ...rev2, program: 'gapp', teachingPlan: long(2), goalProgress: long(2), caregiverSignerType: 'caregiver', caregiverName: 'Jane Doe', caregiverRelationship: 'Mother', caregiverSignature: SIG, signature: SIG, gappPeriodStart: '2026-12-01', gappPeriodEnd: '2027-05-31' };
    for (const p of [gapp, { ...gapp, caregiverSignerType: 'dfcs' as const, caregiverRelationship: 'Case Manager, Fulton County DFCS', gappPeriodStart: '', gappPeriodEnd: '', tasks: [] }]) {
      const buf = await renderToBuffer(React.createElement(NursingCarePlanPDF, { plan: p, dob: '01/01/2015', signedDate: '12/08/2026', medicaidId: '' }) as never);
      expect((await PDFDocument.load(buf)).getPageCount()).toBeGreaterThanOrEqual(1);
    }
  });
});
