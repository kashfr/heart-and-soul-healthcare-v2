import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ReferralDetail from './ReferralDetail';
import type { Referral } from './types';

vi.mock('@/components/AuthProvider', () => ({
  useEffectiveUser: () => ({ uid: 'reviewer', role: 'admin' }),
}));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('@/lib/authedFetch', () => ({ authedFetch: async () => Response.json({}) }));

it('keeps a draft through layout changes and clears it when navigating to a different referral', async () => {
  const referral: Referral = {
    id: 'first', source: 'phone', stage: 'new', status: 'new', order: 0,
    assigneeUid: null, assigneeName: null, statusUpdatedBy: null, statusUpdatedByName: null,
    clientName: 'Sample One', clientEmail: '', clientPhone: '', county: '', program: '',
    details: [], submittedAt: null, updatedAt: null,
  };
  const props = {
    referral, staff: [], busy: false, canDelete: false, onClose: vi.fn(), onStageChange: vi.fn(),
    onAssign: vi.fn(), onServiceChange: vi.fn(), onPrint: vi.fn(), onDelete: vi.fn(),
  };
  const { rerender } = render(<ReferralDetail {...props} />);
  await screen.findByText('No activity yet.');
  const note = () => screen.getByPlaceholderText('Add a note about this referral…');
  fireEvent.change(note(), { target: { value: 'Draft for the first referral' } });
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  fireEvent.click(screen.getByRole('button', { name: 'Return to drawer' }));
  expect(note()).toHaveValue('Draft for the first referral');
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  rerender(<ReferralDetail {...props} referral={{ ...referral, id: 'second', clientName: 'Sample Two' }} />);
  await screen.findByText('No activity yet.');
  expect(note()).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Return to drawer' })).toBeInTheDocument();
});
