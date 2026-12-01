import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AdminUsersPage from './page';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/authedFetch', () => ({ authedFetch: request }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'admin' } }),
  useEffectiveUser: () => ({ role: 'admin' }),
}));

it('only reports an empty directory after a successful load, and can retry a failure', async () => {
  request.mockResolvedValueOnce(Response.json({ error: 'Directory unavailable.' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ users: [] }));
  render(<AdminUsersPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Staff directory unavailable');
  expect(screen.queryByText(/No active staff/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/No active staff/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows unavailable sign-in history separately from a confirmed first sign-in still pending', async () => {
  request.mockResolvedValueOnce(Response.json({ users: [
    { uid: 'unknown', active: true, hasSignedIn: null, displayName: 'Unknown history' },
    { uid: 'invited', active: true, hasSignedIn: false, displayName: 'New nurse' },
  ] }));
  render(<AdminUsersPage />);
  expect(await screen.findByTitle('Sign-in history could not be verified.')).toHaveTextContent('Unavailable');
  expect(screen.getByTitle('This staff member has never signed in.')).toHaveTextContent('Pending');
});
