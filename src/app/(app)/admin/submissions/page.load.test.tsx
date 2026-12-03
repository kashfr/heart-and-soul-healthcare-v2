import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { useSettings } from '@/components/SettingsProvider';
import { getEditHistory } from '@/lib/submissions';
import SubmissionsPage from './page';
import SubmissionDetailPage from './[id]/page';

const { fetchPage, navigation } = vi.hoisted(() => ({ fetchPage: vi.fn(), navigation: { qs: '' } }));
vi.mock('@/lib/authedFetch', () => ({ authedFetch: fetchPage }));

const user = { uid: 'reviewer' };
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user, role: 'supervisor', loading: false }),
  useEffectiveUser: () => ({ uid: user.uid, role: 'supervisor' }),
}));
vi.mock('@/components/SettingsProvider', () => ({ useSettings: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.qs),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('@/lib/drafts', () => ({ loadDraft: async () => null }));
vi.mock('@/lib/submissions', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/submissions')>(),
  getSubmission: async () => ({
    clarification: { status: 'open', message: 'Example clarification message', flaggedByRole: 'supervisor' },
  }),
  getEditHistory: vi.fn(),
}));

const settings = { settings: DEFAULT_SETTINGS, ready: false, refresh: async () => {} };

it('queries the list once as the portal settings arrive', async () => {
  const ids = Array.from({ length: 7 }, (_, i) => String(i));
  const index = { ids, activeCount: 7, archivedCount: 0, teamCount: 0, hoursStats: null,
    nurseOptions: [], clientOptions: [], crossScopeCounts: { total: 7, archived: 0, active: 7 }, billing: null };
  const row = (id: string) => ({ id, clientName: `Test client ${id}`, credential: '', dateOfService: '', status: 'submitted' });
  fetchPage.mockResolvedValueOnce(Response.json({ index, pageSize: 5, rows: ids.slice(0, 5).map(row) }))
    .mockResolvedValueOnce(Response.json({ rows: ids.slice(5).map(row) }));
  vi.mocked(useSettings).mockReturnValue(settings);
  const view = render(<SubmissionsPage />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading submissions…');
  expect(screen.getByRole('tab', { name: 'Active —' })).toBeVisible();
  expect(fetchPage).not.toHaveBeenCalled();
  vi.mocked(useSettings).mockReturnValue({ ...settings, ready: true });
  view.rerender(<SubmissionsPage />);
  expect(await screen.findByText('Test client 0')).toBeVisible();
  expect(screen.queryByText('Loading submissions…')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Active 7' })).toBeVisible();
  expect(screen.queryByText('Test client 6')).toBeNull();
  vi.mocked(useSettings).mockReturnValue({ ...settings, ready: true, settings: structuredClone(DEFAULT_SETTINGS) });
  view.rerender(<SubmissionsPage />);
  expect(fetchPage).toHaveBeenCalledTimes(1);
  navigation.qs = 'p=2';
  view.rerender(<SubmissionsPage />);
  expect(await screen.findByText('Test client 6')).toBeVisible();
  expect(JSON.parse(fetchPage.mock.lastCall![1].body)).toEqual({ ids: ['5', '6'] });
  expect(screen.queryByText('Test client 0')).toBeNull();
  navigation.qs = '';
});

it('shows clarification messages while history is pending and keeps them visible if history fails', async () => {
  vi.mocked(useSettings).mockReturnValue(settings);
  let rejectHistory!: (error: Error) => void;
  vi.mocked(getEditHistory).mockReturnValue(new Promise((_, reject) => { rejectHistory = reject; }));
  const params = Promise.resolve({ id: 'sample' });
  await act(async () => { render(<SubmissionDetailPage params={params} />); });
  expect(await screen.findByText('Example clarification message')).toBeVisible();
  expect(screen.getByText('Loading amendment history…')).toBeVisible();
  await act(async () => { rejectHistory(new Error('Offline')); });
  expect(screen.getByText('Amendment history unavailable.')).toBeVisible();
  expect(screen.getByText('Example clarification message')).toBeVisible();
});
