import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { useSettings } from '@/components/SettingsProvider';
import { getEditHistory, getSubmissionListRows } from '@/lib/submissions';
import SubmissionsPage from './page';
import SubmissionDetailPage from './[id]/page';

const user = { uid: 'reviewer' };
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user, role: 'supervisor', loading: false }),
  useEffectiveUser: () => ({ uid: user.uid, role: 'supervisor' }),
}));
vi.mock('@/components/SettingsProvider', () => ({ useSettings: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('@/lib/drafts', () => ({ loadDraft: async () => null }));
vi.mock('@/lib/submissions', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/submissions')>(),
  getSubmissionListRows: vi.fn(async () => []),
  getSubmission: async () => ({
    clarification: { status: 'open', message: 'Example clarification message', flaggedByRole: 'supervisor' },
  }),
  getEditHistory: vi.fn(),
}));

const settings = { settings: DEFAULT_SETTINGS, ready: false, refresh: async () => {} };

it('queries the list once as the portal settings arrive', async () => {
  vi.mocked(useSettings).mockReturnValue(settings);
  const view = render(<SubmissionsPage />);
  await act(async () => {});
  vi.mocked(useSettings).mockReturnValue({ ...settings, ready: true, settings: structuredClone(DEFAULT_SETTINGS) });
  view.rerender(<SubmissionsPage />);
  expect(getSubmissionListRows).toHaveBeenCalledTimes(1);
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
