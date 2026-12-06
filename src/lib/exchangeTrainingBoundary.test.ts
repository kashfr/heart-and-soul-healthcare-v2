// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { GET as readSummary, PUT as saveSummary } from '@/app/api/training/discharge-summary/route';
import { GET as readNotes } from '@/app/api/admin/clients/[id]/epic-notes/route';
import { POST as connect } from '@/app/api/admin/epic-notes/route';
import { requireRole } from './adminAuthGuard';

vi.mock('./epicChart', () => ({ epicTrainingEnabled: false }));
vi.mock('./adminAuthGuard', () => ({ requireRole: vi.fn(), AdminAuthError: Error }));
vi.mock('./firebaseAdmin', () => ({ adminDb: vi.fn() }));
vi.mock('server-only', () => ({}));

it('keeps the training exchange and practice summary endpoints closed outside training', async () => {
  const request = new Request('https://portal.example.test');
  const responses = await Promise.all([
    readSummary(request), saveSummary(request), connect(request),
    readNotes(request, { params: Promise.resolve({ id: 'example' }) }),
  ]);
  expect(responses.map(response => response.status)).toEqual([404, 404, 404, 404]);
  expect(requireRole).not.toHaveBeenCalled();
});
