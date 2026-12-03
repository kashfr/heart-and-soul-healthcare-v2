import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { getAdministrationsForDayStrict, getMarOrdersStrict, type MarAdministration, type MarOrder } from '@/lib/mar';
import NewMedErrorPage from './page';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('patient=sample') }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'staff' } }),
  useEffectiveUser: () => ({ role: 'supervisor' }),
}));
vi.mock('@/components/SignatureCanvas', () => ({ default: () => null }));
vi.mock('@/lib/patients', () => ({ getPatients: async () => [{ id: 'sample', name: 'Sample client' }] }));
vi.mock('@/lib/submissions', () => ({ getNotesForPatient: async () => [] }));
vi.mock('@/lib/medErrors', () => ({ postMedError: vi.fn() }));
vi.mock('@/lib/mar', () => ({ getMarOrdersStrict: vi.fn(), getAdministrationsForDayStrict: vi.fn() }));

it('shows pending and failed chart reads separately from a confirmed empty MAR', async () => {
  let resolveOrders!: (rows: MarOrder[]) => void;
  let resolveFirstDay!: (rows: MarAdministration[]) => void;
  vi.mocked(getMarOrdersStrict).mockReturnValue(new Promise(resolve => { resolveOrders = resolve; }));
  vi.mocked(getAdministrationsForDayStrict)
    .mockReturnValueOnce(new Promise(resolve => { resolveFirstDay = resolve; }))
    .mockRejectedValueOnce(new Error('Offline'));

  render(<NewMedErrorPage />);
  expect(screen.getByText('Loading medication orders…')).toBeVisible();
  expect(screen.queryByText('No Active Orders on This MAR')).toBeNull();
  await act(async () => resolveOrders([{ id: 'order', medName: 'Sample order', status: 'active' } as MarOrder]));
  fireEvent.change(screen.getByLabelText('Medication order'), { target: { value: 'order' } });
  expect(screen.getByText('Loading charted doses…')).toBeVisible();
  expect(screen.queryByText('No Doses Charted for This Medication on That Date')).toBeNull();

  fireEvent.change(screen.getByLabelText('When the error occurred (if known)'), { target: { value: '2020-01-01T08:00' } });
  expect(await screen.findByText('Charted doses could not be loaded.')).toBeVisible();
  await act(async () => resolveFirstDay([]));
  expect(screen.getByText('Charted doses could not be loaded.')).toBeVisible();
  expect(screen.queryByText('No Doses Charted for This Medication on That Date')).toBeNull();
});
