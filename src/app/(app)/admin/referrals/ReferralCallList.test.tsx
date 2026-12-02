import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ReferralsPage from './page';
import { todayEasternISO } from '@/lib/documentDate';
import type { Referral, ReferralStage } from './types';

vi.mock('@/components/AuthProvider', () => ({
  useEffectiveUser: () => ({ uid: 'reviewer', role: 'admin' }),
}));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('@/lib/authedFetch', () => ({ authedFetch: vi.fn() }));
import { authedFetch } from '@/lib/authedFetch';

function referral(id: string, stage: ReferralStage, nextFollowUp: string | null): Referral {
  return {
    id, clientName: id, stage, nextFollowUp, status: 'new', source: 'phone', order: 0,
    clientEmail: '', clientPhone: '', county: '', program: '', details: [],
    statusUpdatedBy: null, statusUpdatedByName: null,
    submittedAt: null, updatedAt: null,
  };
}

it('keeps the sorted call list navigable when logging a contact moves a referral out of the due queue', async () => {
  const rows = [
    referral('Bravo', 'contacted', todayEasternISO()), { ...referral('Alpha', 'new', '2020-01-01'), assigneeUid: 'former-owner', assigneeName: 'Former Owner' },
    referral('Closed', 'closed', '2020-01-01'), referral('Future', 'new', '2099-01-01'),
  ];
  vi.mocked(authedFetch).mockImplementation(async (path, init) => {
    if (path === '/api/admin/referrals') return Response.json({ referrals: rows });
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      return Response.json({ entry: { id: 'event', byName: 'Staff', at: new Date().toISOString(), ...body } });
    }
    return Response.json({ users: [], documents: [], shares: [], activity: [] });
  });
  render(<ReferralsPage />);
  const button = (name: string) => screen.getByRole('button', { name });
  fireEvent.click(button('Table'));
  await screen.findByRole('table');
  expect(screen.queryByRole('columnheader', { name: 'Assigned' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: 'Filter by assignee' })).toBeNull();
  expect(vi.mocked(authedFetch).mock.calls.map(([url]) => url)).not.toContain('/api/admin/users');
  fireEvent.click(button('New referrals'));
  expect(button('Open referral from Alpha')).toBeInTheDocument();
  expect(screen.queryByText('Former Owner')).toBeNull();
  fireEvent.click(button('Due today or overdue'));
  expect(screen.getByText('2 referrals')).toBeInTheDocument();
  fireEvent.click(button('Name'));
  const table = within(screen.getByRole('table'));
  expect(table.getAllByRole('button', { name: /^Open referral/ }).map(b => b.textContent)).toEqual(['Alpha', 'Bravo']);
  fireEvent.click(button('Open referral from Alpha'));
  fireEvent.click(button('Log Contact'));
  fireEvent.input(screen.getByLabelText('Next follow-up (optional)'), { target: { value: '2099-02-01' } });
  fireEvent.change(screen.getByPlaceholderText('Log a call or outreach attempt…'), { target: { value: 'Left a message' } });
  fireEvent.click(button('Add'));
  await screen.findByText('Next follow-up 02/01/2099');
  expect(table.queryByRole('button', { name: 'Open referral from Alpha' })).toBeNull();
  expect(screen.getByText('1 of 2 in this list')).toBeInTheDocument();
  fireEvent.click(button('Next referral in this list'));
  await waitFor(() => expect(screen.getByText('2 of 2 in this list')).toBeInTheDocument());
});
