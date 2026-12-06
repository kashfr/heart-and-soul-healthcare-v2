import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import TrainingChartPage from './page';
import { GET, PUT } from '@/app/api/training/discharge-summary/route';
import { authedFetch } from '@/lib/authedFetch';

vi.mock('@/lib/epicChart', () => ({ epicTrainingEnabled: true }));

const staff = vi.hoisted(() => ({ uid: 'nurse-one', role: 'nurse' }));
const copies = new Map<string, unknown>();
vi.mock('@/components/AuthProvider', () => ({ useEffectiveUser: () => staff }));
vi.mock('@/components/AuthGuard', () => ({ AuthGuard: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/lib/adminAuthGuard', () => {
  class AdminAuthError extends Error { status = 403; }
  return {
    AdminAuthError,
    requireRole: async (_request: Request, allow: string[]) => {
      if (!allow.includes(staff.role)) throw new AdminAuthError('Forbidden');
      return staff;
    },
  };
});
vi.mock('@/lib/firebaseAdmin', () => {
  function pathRef(path: string) {
    return {
      path,
      doc: (id: string) => pathRef(path + '/' + id),
      collection: (id: string) => pathRef(path + '/' + id),
      get: async () => ({ exists: copies.has(path), data: () => copies.get(path) }),
    };
  }
  const tx = {
    get: (ref: ReturnType<typeof pathRef>) => ref.get(),
    create: (ref: ReturnType<typeof pathRef>, data: unknown) => {
      if (copies.has(ref.path)) throw new Error('Already exists');
      copies.set(ref.path, data);
    },
  };
  return { adminDb: () => ({ collection: pathRef, runTransaction: (run: (t: typeof tx) => unknown) => run(tx) }) };
});
vi.mock('@/lib/authedFetch', () => ({
  authedFetch: vi.fn(async (url: string, init: RequestInit) => {
    const request = new Request('http://localhost' + url, init);
    return request.method === 'PUT' ? PUT(request) : GET(request);
  }),
}));

afterEach(() => { cleanup(); copies.clear(); staff.uid = 'nurse-one'; staff.role = 'nurse'; });

it('lets a nurse preview, cancel, file and reopen a personal training document', async () => {
  const page = render(<TrainingChartPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pull test discharge summary' }));
  expect(await screen.findByRole('article')).toHaveTextContent('Example Hospital (fictional)');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(copies.size).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Pull test discharge summary' }));
  const save = await screen.findByRole('button', { name: 'Save to training chart' });
  vi.mocked(authedFetch).mockResolvedValueOnce(Response.json({ error: 'Please retry.' }, { status: 503 }));
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('Please retry.');
  fireEvent.click(save);
  await screen.findByText('View saved discharge summary');
  expect([...copies.keys()]).toEqual(['dischargeTrainingCharts/nurse-one/documents/example-discharge-001']);

  const stored = [...copies.values()][0];
  await PUT(new Request('http://localhost/training', { method: 'PUT' }));
  expect([...copies.values()]).toEqual([stored]);
  page.unmount();
  const reopened = render(<TrainingChartPage />);
  fireEvent.click(await screen.findByText('View saved discharge summary'));
  expect(screen.getByRole('article')).toHaveTextContent('Hospital course');
  reopened.unmount();
  staff.uid = 'nurse-two';
  render(<TrainingChartPage />);
  expect(await screen.findByRole('button', { name: 'Pull test discharge summary' })).toBeVisible();
});

it('rejects requests outside clinical staff roles before touching training storage', async () => {
  staff.role = 'va';
  const request = new Request('http://localhost/training?source=hospital');
  expect((await GET(request)).status).toBe(403);
  expect((await PUT(request)).status).toBe(403);
  expect(copies.size).toBe(0);
});
