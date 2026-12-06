import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EpicNotesViewer } from './EpicNotesViewer';
import { authedFetch } from '@/lib/authedFetch';

vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'staff' } }) }));
vi.mock('@/lib/authedFetch', () => ({ authedFetch: vi.fn() }));
const open = () => render(<EpicNotesViewer clientId="test" redirectUri="http://localhost:3000/admin/epic-notes" />);
afterEach(() => { cleanup(); vi.clearAllMocks(); sessionStorage.clear(); history.replaceState(null, '', '/'); });

it('opens each saved CAR-T document under its verified title', () => {
  open();
  expect(screen.getByText(/Saved sample/)).toBeInTheDocument();
  expect(within(screen.getByRole('article')).getByText(/Northwind Health Plan/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'CAR-T consent form' }));
  expect(screen.getByText(/Patient signature: _+/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'CAR-T progress note' }));
  expect(screen.getByText(/Plan: apheresis next week/)).toBeVisible();
});

it('opens the live response as text and consumes the login transaction once', async () => {
  sessionStorage.setItem('epic-camila-pkce', JSON.stringify({ uid: 'staff', state: 'match', verifier: 'verifier', created: Date.now() }));
  history.replaceState(null, '', '/admin/epic-notes?code=test-code&state=match');
  vi.mocked(authedFetch).mockResolvedValueOnce(Response.json({ notes: [
    { id: 'letter', title: 'CAR-T medical necessity letter', html: '<p>Live &amp; readable</p><script>ignore()</script><img src="/unused">' },
  ] }));
  open();
  expect(await screen.findByText('Live & readable')).toBeVisible();
  expect(screen.queryByText(/ignore\(\)/)).toBeNull();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByText(/Retrieved from Epic/)).toBeVisible();
  expect(sessionStorage.getItem('epic-camila-pkce')).toBeNull();
  expect(location.search).toBe('');
});

it('rejects a callback with no matching login transaction', async () => {
  history.replaceState(null, '', '/admin/epic-notes?code=test-code&state=unknown');
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('did not match');
  expect(authedFetch).not.toHaveBeenCalled();
});
