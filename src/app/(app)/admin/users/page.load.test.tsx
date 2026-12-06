import { fireEvent, render, screen, within } from '@testing-library/react';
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

it('opens details independently of Edit and keeps View As specific to eligible staff', async () => {
  request.mockResolvedValueOnce(Response.json({ users: [
    { uid: 'nurse', displayName: 'Example Nurse', role: 'nurse', credential: 'LPN', phone: '(555) 010-1234', active: true, hasSignedIn: true },
    { uid: 'admin', displayName: 'Example Admin', role: 'admin', active: true, hasSignedIn: true },
  ] }));
  render(<AdminUsersPage />);
  const details = await screen.findByRole('button', { name: 'Show details for Example Nurse' });
  fireEvent.click(details);
  expect(details).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByRole('heading', { name: 'Edit Staff' })).toBeNull();
  const row = within(screen.getByRole('row', { name: /Example Nurse/ }));
  expect(row.getByText('Nurse · LPN')).toBeInTheDocument();
  expect(row.getByRole('link')).toHaveAttribute('href', 'tel:5550101234');
  expect(row.getByRole('button', { name: 'View As' })).toBeInTheDocument();
  expect(within(screen.getByRole('row', { name: /Example Admin/ })).queryByRole('button', { name: 'View As' })).toBeNull();
  fireEvent.click(row.getByRole('button', { name: 'Edit Example Nurse' }));
  expect(screen.getByRole('heading', { name: 'Edit Staff' })).toBeInTheDocument();
});

it('collapses deactivated staff on arrival and reveals matching staff during search', async () => {
  request.mockResolvedValueOnce(Response.json({ users: [
    { uid: 'active', displayName: 'Active Nurse', role: 'nurse', active: true },
    { uid: 'retired', displayName: 'Former Nurse', role: 'nurse', active: false },
  ] }));
  render(<AdminUsersPage />);
  const summary = await screen.findByText('Deactivated staff (1)');
  expect(summary.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(summary);
  expect(screen.getByRole('button', { name: 'Edit Former Nurse' })).toBeVisible();
  expect(within(screen.getByRole('row', { name: /Active Nurse/ })).getByText('1.')).toBeVisible();
  expect(within(screen.getByRole('row', { name: /Former Nurse/ })).getByText('2.')).toBeVisible();
  const search = screen.getByRole('searchbox', { name: 'Search staff' });
  fireEvent.change(search, { target: { value: 'Former' } });
  expect(screen.getByText('Deactivated staff (1)').closest('details')).toHaveAttribute('open');
  expect(within(screen.getByRole('row', { name: /Former Nurse/ })).getByText('1.')).toBeVisible();
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.getByText('Deactivated staff (1)').closest('details')).not.toHaveAttribute('open');
});
