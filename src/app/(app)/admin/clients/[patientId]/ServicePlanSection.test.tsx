import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { emptySchedule, type ServicePlanRecord } from '@/lib/servicePlanShared';

const store: { plans: ServicePlanRecord[] } = { plans: [] };
const review: { listing: unknown; acked: string[]; draft: unknown } = { listing: { plan: null }, acked: [], draft: null };
vi.mock('@/lib/servicePlans', () => ({
  getServicePlans: vi.fn(async () => store.plans),
  fetchServicePlanDraft: vi.fn(async () => review.draft),
  fetchServicePlanReview: vi.fn(async () => review.listing),
  acknowledgeServicePlan: vi.fn(async (id: string) => { review.acked.push(id); return '2026-12-09T15:00:00.000Z'; }),
  servicePlanPdfUrl: (id: string) => `/api/service-plans/${id}/pdf`,
  servicePlanReviewPdfUrl: (id: string, r: string) => `/api/service-plans/${id}/reviews/${r}/pdf`,
}));
const live: { names: string[] } = { names: [] };
vi.mock('@/lib/careTasks', () => ({
  getCareTasks: vi.fn(async () => live.names.map((name) => ({ name, status: 'active', approvedAt: 'x' }))),
}));
vi.mock('@/components/PdfPreviewModal', () => ({
  default: ({ title }: { title: string }) => <div data-testid="pdf-preview">{title}</div>,
}));

import ServicePlanSection from './ServicePlanSection';

const base: ServicePlanRecord = {
  id: 'new',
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
  address: '1 Main St',
  diagnosis: 'Cerebral palsy',
  functionalLimitations: 'Total assist',
  serviceTypes: ['nursing'],
  nutritionalNeeds: 'Pureed',
  allergies: 'NKA',
  expectedTimesFrequency: 'Weekdays',
  expectedDuration: 'Ongoing',
  descriptionOfServices: 'Skilled nursing',
  regularDiet: 'no',
  specialDiets: [],
  specialDietOther: '',
  specialTreatments: '',
  specialEquipment: '',
  behaviors: '',
  tubBath: 'no',
  bedBath: 'yes',
  lotionToBack: 'yes',
  goals: [{ goal: 'Skin intact', objective: 'Turn q2h' }],
  medications: 'Keppra',
  dischargePlans: 'Family',
  supervisorName: 'S. Lilian Payne',
  supervisorCredentials: 'RN',
  signature: '',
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
  documentId: 'd1',
};

beforeEach(() => {
  store.plans = [];
  live.names = [];
  review.listing = { plan: null };
  review.acked = [];
  review.draft = null;
});

describe('ServicePlanSection', () => {
  it('shows the empty state, with the write button only for an author', async () => {
    const { unmount } = render(<ServicePlanSection patientId="p1" canAuthor={false} />);
    expect(await screen.findByText(/No service plan on file/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /write service plan/i })).toBeNull();
    unmount();
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByRole('link', { name: /write service plan/i })).toHaveAttribute('href', '/admin/clients/p1/service-plan/new');
  });

  it('shows the newest plan as current, lets an earlier one be opened, and previews the PDF', async () => {
    store.plans = [base, { ...base, id: 'old', signedDate: '2025-06-01', diagnosis: 'Older diagnosis', revisesPlanId: '' }];
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByText('Cerebral palsy')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /revise service plan/i })).toBeInTheDocument();
    expect(screen.getByText('Skin intact')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '06/01/2025' }));
    expect(await screen.findByText('Older diagnosis')).toBeInTheDocument();
    expect(screen.getByText(/superseded/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /revise from this plan/i })).toHaveAttribute('href', '/admin/clients/p1/service-plan/new?from=old');

    fireEvent.click(screen.getByRole('button', { name: /view pdf/i }));
    expect(await screen.findByTestId('pdf-preview')).toHaveTextContent('Service Plan, signed 06/01/2025');
  });

  it('shows reviews, the next due date, and both actions on the current plan', async () => {
    store.plans = [{
      ...base,
      signedDate: '2026-07-01',
      reviews: [{ id: 'r1', planId: 'new', patientId: 'p1', reviewedDate: '2026-08-30', reviewerUid: 'u', reviewerName: 'S. Lilian Payne', reviewerCredentials: 'RN', signature: '', note: 'No change in condition.', differencesAcknowledged: [], documentId: '', createdAt: null }],
    }];
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByText(/last reviewed 08\/30\/2026/)).toBeInTheDocument();
    // 08/30/2026 + 62 days
    expect(screen.getByText(/10\/31\/2026/)).toBeInTheDocument();
    expect(screen.getByText('No change in condition.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /review, no changes/i })).toHaveAttribute('href', '/admin/clients/p1/service-plan/review');
    expect(screen.getByRole('link', { name: /revise service plan/i })).toHaveAttribute('href', '/admin/clients/p1/service-plan/new');
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(await screen.findByTestId('pdf-preview')).toHaveTextContent('Service Plan Review, 08/30/2026');
  });

  it('offers no actions to a nurse', async () => {
    store.plans = [base];
    render(<ServicePlanSection patientId="p1" canAuthor={false} />);
    expect(await screen.findByText('Cerebral palsy')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /review, no changes/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /revise/i })).toBeNull();
  });
});

describe('ServicePlanSection task list', () => {
  const rev2: ServicePlanRecord = { ...base, formRev: 2, tasks: [{ name: 'Trach care', frequency: 'Every shift', instructions: '' }, { name: 'G-tube feeding', frequency: '', instructions: '' }] };

  it('prints the signed tasks and says nothing while the live list matches', async () => {
    store.plans = [rev2];
    live.names = ['Trach care', 'G-tube feeding'];
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByText('Trach care (Every shift)')).toBeTruthy();
    expect(screen.queryByText(/task list has changed/i)).toBeNull();
  });

  it('tells an author when tasks were added or removed after signing', async () => {
    store.plans = [rev2];
    live.names = ['Trach care', 'Oxygen saturation check'];
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByText(/task list has changed since this plan was signed/i)).toBeTruthy();
    expect(screen.getByText('Added: Oxygen saturation check')).toBeTruthy();
    expect(screen.getByText('No longer on the list: G-tube feeding')).toBeTruthy();
  });

  it('does not check the task list for a nurse, or for a plan signed before tasks were recorded', async () => {
    store.plans = [rev2];
    live.names = ['Something else'];
    const { unmount } = render(<ServicePlanSection patientId="p1" canAuthor={false} />);
    await screen.findByText('Trach care (Every shift)');
    expect(screen.queryByText(/task list has changed/i)).toBeNull();
    unmount();
    store.plans = [base];
    render(<ServicePlanSection patientId="p1" canAuthor />);
    await screen.findAllByText(/Signed 09\/28\/2026/);
    expect(screen.queryByText(/task list has changed/i)).toBeNull();
  });
});

describe('ServicePlanSection staff review', () => {
  const mine = { planId: 'new', signedDate: '2026-09-28', supervisorName: 'S. Lilian Payne', isAuthor: false, openedAt: '', reviewedAt: '', previousReviewedAt: '' };

  it('asks a nurse to read the plan, and enables the confirmation once she has opened it', async () => {
    store.plans = [base];
    review.listing = { plan: mine };
    const { unmount } = render(<ServicePlanSection patientId="p1" canAuthor={false} />);
    const button = (await screen.findByRole('button', { name: 'I Have Read This Plan' })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.queryByText('Staff Review Log')).toBeNull();
    unmount();
    review.listing = { plan: { ...mine, openedAt: '2026-12-09T14:00:00.000Z' } };
    render(<ServicePlanSection patientId="p1" canAuthor={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'I Have Read This Plan' }));
    await screen.findByText(/have not confirmed/i);
    expect(review.acked).toEqual(['new']);
  });

  it('shows a supervisor the log, with who has not confirmed', async () => {
    store.plans = [base];
    review.listing = {
      plan: { ...mine, isAuthor: true, reviewedAt: '2026-09-28T16:00:00.000Z' },
      readers: [
        { uid: 'u1', name: 'S. Lilian Payne', credential: 'RN', onCareTeam: false, isAuthor: true, reviewedAt: '2026-09-28T16:00:00.000Z' },
        { uid: 'u2', name: 'Nurse One', credential: 'LPN', onCareTeam: true, isAuthor: false, reviewedAt: '2026-10-01T16:00:00.000Z' },
        { uid: 'u3', name: 'Nurse Two', credential: 'LPN', onCareTeam: true, isAuthor: false, reviewedAt: '' },
      ],
    };
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByText('Staff Review Log')).toBeTruthy();
    expect(screen.getByText('Nurse One, LPN')).toBeTruthy();
    expect(screen.getByText('Not yet')).toBeTruthy();
    expect(screen.getByText(/1 on the care team has not confirmed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I Have Read This Plan' })).toBeNull();
  });
});

describe('ServicePlanSection drafts', () => {
  const draft = { patientId: 'p1', input: {}, status: 'ready', startedByUid: 'n1', startedByName: 'Nurse One', updatedByName: 'Nurse One', updatedAt: '2026-12-09T15:00:00.000Z' };

  it('offers a care-team nurse the draft, never the signing buttons', async () => {
    store.plans = [base];
    render(<ServicePlanSection patientId="p1" canAuthor={false} canDraft />);
    expect(await screen.findByRole('link', { name: /Draft a Revision/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Review, No Changes/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Revise Service Plan/ })).toBeNull();
  });

  it('tells the supervisor a draft is waiting to be signed', async () => {
    store.plans = [base];
    review.draft = draft;
    render(<ServicePlanSection patientId="p1" canAuthor />);
    expect(await screen.findByText(/ready for supervisor signature/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Review and Sign Draft/ })).toBeTruthy();
  });

  it('hides the draft from a nurse who is not on the care team', async () => {
    store.plans = [base];
    review.draft = draft;
    render(<ServicePlanSection patientId="p1" canAuthor={false} />);
    await screen.findAllByText(/Service Plan/);
    expect(screen.queryByText(/ready for supervisor signature/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Draft/ })).toBeNull();
  });
});
