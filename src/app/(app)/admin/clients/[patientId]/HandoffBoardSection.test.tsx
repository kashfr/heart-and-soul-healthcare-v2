import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Handoff } from '@/lib/handoffs';
import HandoffBoardSection from './HandoffBoardSection';

const mocks = vi.hoisted(() => ({
  listen: vi.fn(), stop: vi.fn(), acknowledge: vi.fn(),
}));
vi.mock('@/lib/handoffs', () => ({
  subscribeClientHandoffs: mocks.listen, acknowledgeHandoff: mocks.acknowledge, postHandoff: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ getUserProfile: vi.fn() }));
vi.mock('@/components/HandoffInbox', () => ({ fmtWhen: () => 'Today' }));
vi.mock('@/components/ImpersonationProvider', () => ({ useViewAsGuard: () => ({ blockWrite: () => false }) }));

const item: Handoff = {
  id: 'post', patientId: 'sample', patientName: 'Sample client', authorId: 'staff', authorName: 'Test administrator',
  authorCredential: '', text: 'Check the visit folder', urgent: false, source: 'board', shiftDate: '', sourceNoteId: '',
  recipientIds: ['a', 'b'], recipientNames: { a: 'Nurse A', b: 'Nurse B' }, pendingIds: ['b'], acks: { a: 1 },
};
const props = { patientId: 'sample', actor: { uid: 'a', name: 'Nurse A' }, canPost: false, onToast: vi.fn() };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('shows only pending work in the nurse summary and keeps acknowledged posts on the board', () => {
  mocks.listen.mockImplementation((_id, receive) => { receive([item]); return mocks.stop; });
  render(<HandoffBoardSection {...props} readerId="a" />);
  expect(screen.getByText('You have no unread handoffs.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'View all handoffs' }));
  expect(screen.getByText(item.text, { selector: 'summary span' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
});

it('updates the team summary when the final nurse acknowledges and releases the listener on leaving', () => {
  mocks.listen.mockReturnValue(mocks.stop);
  const { unmount } = render(<HandoffBoardSection {...props} />);
  const receive = mocks.listen.mock.calls[0][1];
  act(() => receive([item]));
  expect(screen.getByText('Unread team handoffs (1)')).toBeInTheDocument();
  act(() => receive([{ ...item, pendingIds: [], acks: { a: 1, b: 2 } }]));
  expect(screen.getByText('All team handoffs have been acknowledged.')).toBeInTheDocument();
  unmount();
  expect(mocks.stop).toHaveBeenCalledTimes(1);
});

it('shows a read error with retry when the board is unavailable', () => {
  mocks.listen.mockReturnValue(mocks.stop);
  vi.spyOn(console, 'error').mockImplementationOnce(() => {});
  render(<HandoffBoardSection {...props} />);
  act(() => mocks.listen.mock.calls[0][2](new Error('offline')));
  expect(screen.queryByText('All team handoffs have been acknowledged.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(mocks.listen).toHaveBeenCalledTimes(2);
});

it('keeps an urgent unread handoff in the preview and requires an explicit acknowledgment', async () => {
  const posts = Array.from({ length: 4 }, (_, i) => ({ ...item, id: String(i), urgent: i === 3 }));
  mocks.listen.mockImplementation((_id, receive) => { receive(posts); return mocks.stop; });
  const { container } = render(<HandoffBoardSection {...props} actor={{ uid: 'b', name: 'Nurse B' }} readerId="b" />);
  expect(container.querySelectorAll('details')).toHaveLength(3);
  const urgent = screen.getByText('Urgent').closest('details')!;
  expect(urgent).toBe(container.querySelector('details'));
  fireEvent.click(urgent.querySelector('summary')!);
  expect(urgent.open).toBe(true);
  expect(mocks.acknowledge).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(urgent.querySelector('button')!); });
  expect(mocks.acknowledge).toHaveBeenCalledWith('3', 'b');
  fireEvent.click(screen.getByRole('button', { name: 'Show All (4)' }));
  expect(container.querySelectorAll('details')).toHaveLength(4);
});
