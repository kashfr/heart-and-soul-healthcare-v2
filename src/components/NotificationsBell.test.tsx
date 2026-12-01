import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import NotificationsBell from './NotificationsBell';
import * as notifications from '@/lib/notifications';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'admin' } }) }));
vi.mock('@/lib/notifications', () => ({
  subscribeNotifications: vi.fn(), markAllNotificationsRead: vi.fn(), markNotificationRead: vi.fn(),
  dismissNotification: vi.fn(), dismissReadNotifications: vi.fn(),
}));

const preview = {
  recipient: { id: 'rn', name: 'Test supervisor' },
  reminders: ['one', 'two'].map(id => ({ id, text: 'Reminder ' + id, href: '/admin/clients/' + id + '?tab=documents' })),
};

it('shows scoped reminders in the bell and keeps read, dismiss and clear actions in the preview', () => {
  render(<NotificationsBell preview={preview} />);
  const menu = within(screen.getByRole('menu', { name: 'Notifications' }));
  expect(menu.getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(menu.getAllByRole('button', { name: 'Dismiss notification' })[0]);
  fireEvent.click(menu.getByRole('button', { name: 'Mark All Read' }));
  fireEvent.click(menu.getByRole('button', { name: 'Clear Read' }));
  expect(menu.getByText('You’re all caught up.', { normalizer: text => text.replace(/'/g, '’') })).toBeInTheDocument();
  for (const fn of Object.values(notifications)) expect(fn).not.toHaveBeenCalled();
});

it('opens the correct document tab without marking a real notification as read', () => {
  const close = vi.fn();
  render(<NotificationsBell preview={preview} onEndPreview={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reminder two' }));
  expect(push).toHaveBeenCalledWith('/admin/clients/two?tab=documents');
  expect(close).toHaveBeenCalledOnce();
  expect(notifications.markNotificationRead).not.toHaveBeenCalled();
});
