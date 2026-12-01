/**
 * Render tests for the RN Oversight Visit Note form: RN gating, the
 * oversight-model client filter, and the presence of every section.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const mockAuth = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));
vi.mock('@/components/AuthProvider', () => mockAuth);

const mockRouter = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const mockSearchParams = vi.hoisted(() => new URLSearchParams());
vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/lib/patients', () => ({
  getPatients: vi.fn().mockResolvedValue([
    { id: 'p1', name: 'Nate Example', dob: '1985-06-07', program: 'now-comp', serviceLevel: 'rn-oversight' },
    { id: 'p2', name: 'Ann Example', dob: '1981-07-04', program: 'now-comp', serviceLevel: 'rn-lpn-daily' },
    { id: 'p3', name: 'Nola Vance', dob: '2015-01-01', program: 'gapp', serviceLevel: 'skilled-nursing-shifts' },
  ]),
  getPatientClinical: vi.fn().mockResolvedValue(null),
}));

const mockSubmissions = vi.hoisted(() => ({
  saveSubmission: vi.fn().mockResolvedValue('note-id'),
  updateSubmission: vi.fn().mockResolvedValue(undefined),
  getSubmission: vi.fn().mockResolvedValue(null),
  findDuplicateSubmission: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/submissions', () => mockSubmissions);

const mockDrafts = vi.hoisted(() => ({
  saveOversightDraft: vi.fn().mockResolvedValue(undefined),
  loadOversightDraft: vi.fn().mockResolvedValue(null),
  clearOversightDraft: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/drafts', () => mockDrafts);

const mockAuthedFetch = vi.hoisted(() => ({
  authedFetch: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock('@/lib/authedFetch', () => mockAuthedFetch);
// The form files the submitted note into Documents via a server route; the
// module also initializes Firebase Storage, which the test env cannot.
const mockDocuments = vi.hoisted(() => ({ fileNoteDocument: vi.fn(async () => {}) }));
vi.mock('@/lib/patientDocuments', () => mockDocuments);

vi.mock('@/components/SignatureCanvas', () => ({
  __esModule: true,
  default: ({ onChange }: { onChange: (value: string) => void }) =>
    <button type="button" onClick={() => onChange('data:image/png;base64,sample')}>Draw signature</button>,
}));

import OversightNotePage from './page';
import { todayEasternISO } from '@/lib/documentDate';
import { formatDateUS } from '@/lib/dateFormat';

const rnProfile = { displayName: 'Souz Payne', credential: 'RN' };

beforeEach(() => {
  vi.clearAllMocks();
  mockSubmissions.getSubmission.mockResolvedValue(null);
  mockDrafts.loadOversightDraft.mockResolvedValue(null);
  for (const k of Array.from(mockSearchParams.keys())) mockSearchParams.delete(k);
  mockAuth.useAuth.mockReturnValue({
    user: { uid: 'rn-uid' },
    profile: rnProfile,
    role: 'nurse',
  });
});

describe('OversightNotePage', () => {
  it('renders every oversight section for an RN', async () => {
    render(<OversightNotePage />);
    for (const section of [
      'CLIENT & VISIT',
      '1. INDIVIDUAL STATUS AND OBSERVATIONS',
      '2. HEALTHCARE PLAN (HCP)',
      '3. PHYSICIAN ORDERS AND MEDICATIONS',
      '4. MEDICAL APPOINTMENTS AND FOLLOW-UP SINCE LAST VISIT',
      '5. HEALTH DATA AND TRACKING LOGS',
      '6. EDUCATION PROVIDED THIS VISIT',
      '7. CHOICE AND PERSON-CENTERED CARE',
      '8. GOAL PROGRESS',
      '9. RECOMMENDATIONS, FOLLOW-UP, AND COMMUNICATION',
      'RN SIGNATURE',
    ]) {
      expect(screen.getByText(section)).toBeInTheDocument();
    }
    // RN identity prefilled and locked for nurses.
    await waitFor(() => {
      expect(screen.getByLabelText(/RN name/i)).toHaveValue('Souz Payne');
    });
  });

  it('dates a late signature on the day it is drawn and preserves the earlier visit date', async () => {
    render(<OversightNotePage />);
    await screen.findByRole('option', { name: /Nate Example/ });
    const visitDate = screen.getByLabelText(/Date of visit/);
    fireEvent.change(visitDate, { target: { value: '2020-03-14' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draw signature' }));
    expect(screen.getByText('Date signed · ' + formatDateUS(todayEasternISO()))).toBeInTheDocument();
    expect(visitDate).toHaveValue('2020-03-14');
  });

  it('asks for vitals, the same block as the shift note', () => {
    render(<OversightNotePage />);
    for (const id of ['q16_temperature', 'q17_systolic', 'q17_diastolic', 'q18_pulse', 'q19_respiration', 'q20_oxygenSaturation', 'q16_vitalsNotObtainedReason']) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it('orders and MAR answers split "No" into discrepancies found and not reviewed', () => {
    render(<OversightNotePage />);
    expect(screen.getAllByLabelText('Reviewed, discrepancies found (list in notes)')).toHaveLength(2);
    expect(screen.getAllByLabelText('Not reviewed (explain in notes)')).toHaveLength(2);
    for (const name of ['ov_ordersVerified', 'ov_marReviewed']) {
      expect(document.querySelector(`input[name="${name}"][value="No"]`)).toBeNull();
    }
  });

  it('location is a dropdown; "Other" asks where', () => {
    render(<OversightNotePage />);
    const loc = screen.getByLabelText(/^Location/);
    expect(loc.tagName).toBe('SELECT');
    expect(screen.queryByLabelText('Where the visit took place')).toBeNull();
    fireEvent.change(loc, { target: { value: 'Other' } });
    expect(screen.getByLabelText('Where the visit took place')).toBeInTheDocument();
  });

  it('defaults the client list to every NOW/COMP client regardless of staffing model', async () => {
    render(<OversightNotePage />);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Nate Example/ })).toBeInTheDocument();
    });
    // Every NOW/COMP client receives monthly RN oversight — a daily-LPN
    // staffing model must not exclude anyone from this list.
    expect(screen.getByRole('option', { name: /Ann Example/ })).toBeInTheDocument();
    // Other programs stay hidden until the toggle is checked.
    expect(screen.queryByRole('option', { name: /Nola Vance/ })).toBeNull();
  });

  it('the toggle reveals clients from other programs, labeled with the program', async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    render(<OversightNotePage />);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Nate Example/ })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('checkbox', { name: /Show all clients/i }));
    expect(screen.getByRole('option', { name: /Nola Vance\s+\(GAPP\)/ })).toBeInTheDocument();
  });

  it('blocks nurses whose credential is not RN', () => {
    mockAuth.useAuth.mockReturnValue({
      user: { uid: 'lpn-uid' },
      profile: { displayName: 'Makador', credential: 'LPN' },
      role: 'nurse',
    });
    render(<OversightNotePage />);
    expect(screen.getByText(/limited to staff with an\s*RN credential/i)).toBeInTheDocument();
    expect(screen.queryByText('CLIENT & VISIT')).toBeNull();
  });

  it('allows admins through the gate', () => {
    mockAuth.useAuth.mockReturnValue({
      user: { uid: 'admin-uid' },
      profile: { displayName: 'Kaheem Freeman', credential: '' },
      role: 'admin',
    });
    render(<OversightNotePage />);
    expect(screen.getByText('CLIENT & VISIT')).toBeInTheDocument();
  });
});

describe('OversightNotePage — client details', () => {
  it('renders the date of birth in US format', async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    render(<OversightNotePage />);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Nate Example/ })).toBeInTheDocument();
    });
    // Select by role — "Individual" also labels an education-recipient checkbox.
    await user.selectOptions(document.getElementById('q3_clientName')!, 'p1');
    // Roster stores ISO (1985-06-07); nurses read US format.
    expect(screen.getByDisplayValue('06/07/1985')).toBeInTheDocument();
  });
});

describe('OversightNotePage — edit mode', () => {
  it('loads a stored oversight note and switches to Update', async () => {
    mockSubmissions.getSubmission.mockResolvedValue({
      noteType: 'rn-oversight-visit',
      q3_clientName: 'Nate Example',
      q6_dateofService: '2026-08-14',
      ov_location: "Individual's home",
      ov_generalCondition: 'Stable since last visit.',
      ov_visitType: 'Routine oversight',
      q1_formRev: '2',
      ov_ordersVerified: 'No',
    });
    mockSearchParams.set('edit', 'note-123');
    render(<OversightNotePage />);
    await waitFor(() => {
      expect(screen.getByDisplayValue('Stable since last visit.')).toBeInTheDocument();
    });
    // A free-text location from before the dropdown lands on its choice.
    expect(screen.getByLabelText(/^Location/)).toHaveValue("Client's Home");
    // A stored bare "No" from before the split stays visible and selected.
    await waitFor(() => {
      expect(document.querySelector('input[name="ov_ordersVerified"][value="No"]')).toBeChecked();
    });
    expect(document.querySelector('input[name="ov_marReviewed"][value="No"]')).toBeNull();
    expect(screen.getByRole('button', { name: /Update Oversight Note/i })).toBeInTheDocument();
    // Amending must never autosave over the nurse's draft.
    expect(mockDrafts.saveOversightDraft).not.toHaveBeenCalled();
  });

  it('refuses to edit a shift note opened on this route', async () => {
    mockSubmissions.getSubmission.mockResolvedValue({
      q3_clientName: 'Ann Example',
      q6_dateofService: '2026-08-14',
    });
    mockSearchParams.set('edit', 'shift-note');
    render(<OversightNotePage />);
    await waitFor(() => {
      expect(mockRouter.push).toHaveBeenCalledWith('/admin/submissions/shift-note');
    });
  });
});

describe('OversightNotePage — amend fidelity', () => {
  it('re-checks education topics whose values contain ", " and keeps the documenting RN', async () => {
    mockSubmissions.getSubmission.mockResolvedValue({
      noteType: 'rn-oversight-visit',
      q3_clientName: 'Nate Example',
      q11_nurseName: 'Angela Walker', // a DIFFERENT RN documented this visit
      q6_dateofService: '2026-08-14',
      ov_generalCondition: 'Stable.',
      // Both values contain ", " — a naive split shatters them.
      ov_educationTopics:
        'Maintaining personal health (diet, exercise, self-management), Abuse, neglect, and exploitation: prevention and reporting',
    });
    mockSearchParams.set('edit', 'note-abc');
    render(<OversightNotePage />);
    await waitFor(() => {
      expect(screen.getByDisplayValue('Stable.')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(
        screen.getByRole('checkbox', { name: /Maintaining personal health/i }),
      ).toBeChecked();
    });
    expect(screen.getByRole('checkbox', { name: /ANE prevention and reporting/i })).toBeChecked();
    // Unrelated topic stays unchecked.
    expect(screen.getByRole('checkbox', { name: /Rights and responsibilities/i })).not.toBeChecked();
    // The amender's name must not overwrite the RN who did the visit.
    expect(screen.getByLabelText(/RN name/i)).toHaveValue('Angela Walker');
  });
});

describe('OversightNotePage — autosave', () => {
  const typeInto = (label: RegExp, text: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  };

  it('saves once per burst of typing and never loops', async () => {
    render(<OversightNotePage />);
    // Autosave stays parked until the stored-draft lookup resolves.
    await waitFor(() => expect(mockDrafts.loadOversightDraft).toHaveBeenCalled());
    vi.useFakeTimers();

    typeInto(/General condition/i, 'Stable today.');
    typeInto(/Conversations, interactions/i, 'Chatted about her garden.');

    await vi.advanceTimersByTimeAsync(3000);
    expect(mockDrafts.saveOversightDraft).toHaveBeenCalledTimes(1);

    // No further input. The first build re-armed the timer on every render and
    // wrote to Firestore every 2.5s forever; this must stay at one call.
    await vi.advanceTimersByTimeAsync(20000);
    expect(mockDrafts.saveOversightDraft).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('does not autosave before the stored-draft lookup resolves', async () => {
    let resolveLookup: (v: unknown) => void = () => {};
    mockDrafts.loadOversightDraft.mockReturnValue(
      new Promise((res) => {
        resolveLookup = res;
      }),
    );
    render(<OversightNotePage />);
    vi.useFakeTimers();
    typeInto(/General condition/i, 'Typed while the lookup is in flight.');
    await vi.advanceTimersByTimeAsync(6000);
    // Saving now would clobber whatever the lookup is about to return.
    expect(mockDrafts.saveOversightDraft).not.toHaveBeenCalled();
    vi.useRealTimers();
    resolveLookup(null);
  });
});

describe('OversightNotePage — documented vs. billable time', () => {
  const allotment = (body: Record<string, unknown>) =>
    mockAuthedFetch.authedFetch.mockImplementation(async (url: string) =>
      String(url).startsWith('/api/oversight/allotment') ? { ok: true, json: async () => body } : { ok: true },
    );
  const pickClientAndDate = async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    render(<OversightNotePage />);
    await waitFor(() => expect(screen.getByRole('option', { name: /Nate Example/ })).toBeInTheDocument());
    await user.selectOptions(document.getElementById('q3_clientName')!, 'p1');
    fireEvent.change(document.getElementById('q6_dateofService')!, { target: { value: '2026-09-28' } });
    return user;
  };
  afterEach(() => {
    mockAuthedFetch.authedFetch.mockReset();
    mockAuthedFetch.authedFetch.mockResolvedValue({ ok: true });
  });

  it('never locks End time: the nurse records the real times, and the month bills at the authorization', async () => {
    allotment({ monthlyHours: 3, usedUnits: 0, remainingHours: 3, otherVisits: [] });
    await pickClientAndDate();
    expect(await screen.findByText(/September: this visit bills the month's 3 authorized RN hours\. Enter the actual times\./)).toBeInTheDocument();
    const out = document.getElementById('ov_timeOut') as HTMLInputElement;
    expect(out.readOnly).toBe(false);
    fireEvent.change(document.getElementById('ov_timeIn')!, { target: { value: '17:00' } });
    fireEvent.change(out, { target: { value: '19:30' } });
    expect(await screen.findByText(/September's 3 authorized RN hours bill with this visit\. The visit itself is documented as 2\.5 h\./)).toBeInTheDocument();
    // Typing a end time is never overwritten.
    expect(out.value).toBe('19:30');
  });

  it('says up front when the visit will be non-billable, naming the visit that used the hours', async () => {
    allotment({ monthlyHours: 3, usedUnits: 12, remainingHours: 0, otherVisits: [{ dateISO: '2026-09-22', billableHours: 3 }] });
    await pickClientAndDate();
    expect(await screen.findByText(/Non-billable visit: September's 3 RN hours already bill with the 09\/22\/2026 visit\. Enter the actual times\./)).toBeInTheDocument();
    expect((document.getElementById('ov_timeOut') as HTMLInputElement).readOnly).toBe(false);
  });

  it('tells a NOW/COMP visit with no authorization on file to go through the office', async () => {
    allotment({ monthlyHours: null, usedUnits: 0, remainingHours: null, otherVisits: [] });
    await pickClientAndDate();
    expect(await screen.findByText(/No RN oversight authorization is on file for September\. Ask the office/)).toBeInTheDocument();
  });
});
