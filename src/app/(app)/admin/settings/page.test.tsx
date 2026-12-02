import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { authedFetch } from '@/lib/authedFetch';
import SettingsPage from './page';

vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/components/SettingsProvider', () => ({
  useSettings: () => ({ settings: DEFAULT_SETTINGS, ready: true, refresh: async () => {} }),
}));
vi.mock('@/lib/authedFetch', () => ({
  authedFetch: vi.fn(async () => ({ ok: true, json: async () => ({ users: [] }) })),
}));

it('reveals the invalid field across categories and keeps other draft edits for the eventual save', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByText('Submissions List'));
  fireEvent.change(screen.getByLabelText(/Rows per page/), { target: { value: '35' } });
  fireEvent.click(screen.getByRole('button', { name: 'Office & billing' }));
  fireEvent.click(screen.getByText('Branding & Emails'));
  const orgName = screen.getByLabelText(/^Organization name/i, { selector: 'input' });
  fireEvent.change(orgName, { target: { value: '' } });
  fireEvent.click(screen.getByText('Branding & Emails'));
  fireEvent.click(screen.getByRole('button', { name: 'Intake & access' }));
  // jsdom has no browser scrolling implementation.
  orgName.parentElement!.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(screen.getByRole('button', { name: 'Office & billing' })).toHaveAttribute('aria-pressed', 'true');
  expect(orgName).toBeVisible();
  expect(orgName).toHaveAttribute('aria-invalid', 'true');
  await waitFor(() => expect(orgName).toHaveFocus());
  expect(authedFetch).not.toHaveBeenCalledWith('/api/admin/settings', expect.anything());

  fireEvent.change(orgName, { target: { value: 'Test organization' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await screen.findByText('Settings saved');
  expect(authedFetch).toHaveBeenCalledWith('/api/admin/settings', expect.objectContaining({
    method: 'PUT',
    body: JSON.stringify({
      ...DEFAULT_SETTINGS,
      submissions: { ...DEFAULT_SETTINGS.submissions, pageSize: 35 },
      branding: { ...DEFAULT_SETTINGS.branding, orgName: 'Test organization' },
    }),
  }));
});
