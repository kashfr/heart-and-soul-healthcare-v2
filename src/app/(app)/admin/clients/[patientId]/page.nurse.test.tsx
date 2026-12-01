import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import ClientDashboardPage from './page';

const state = vi.hoisted(() => ({ nurse: 'assigned', patient: 'sample-chart' }));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ patientId: state.patient }), useRouter: () => ({}),
  usePathname: () => '/admin/clients/' + state.patient,
  useSearchParams: () => new URLSearchParams('tab=schedule'),
}));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: state.nurse }, profile: { role: 'nurse' } }),
  useEffectiveUser: () => ({ uid: state.nurse, role: 'nurse', isViewingAs: false }),
}));
vi.mock('@/components/AuthGuard', () => ({
  AuthGuard: ({ allow, children }: { allow: string[]; children: ReactNode }) => allow.includes('nurse') && children,
}));
vi.mock('@/components/AssistantAccessGate', () => ({
  AssistantAccessGate: ({ children }: { children: ReactNode }) => children,
  useAssistantGrant: () => ({ grant: null }),
}));
vi.mock('@/components/SettingsProvider', () => ({ useSettings: () => ({ settings: {} }) }));
vi.mock('@/lib/patients', () => ({
  getPatient: async (id: string) => ({ id, name: 'Sample Client', assignedNurseIds: ['assigned'] }),
  getPatientClinical: async () => null,
}));
vi.mock('@/lib/mar', () => ({ getMarOrders: async () => [], getAdministrationsForRange: async () => [] }));
vi.mock('@/lib/submissions', () => ({ getNotesForPatient: async () => [] }));
vi.mock('@/lib/patientDocuments', () => ({ getPatientDocuments: async () => [] }));
vi.mock('@/lib/patientVisits', () => ({ getVisitsForPatient: async () => [] }));
vi.mock('./VisitsSection', () => ({ default: () => null }));

afterEach(cleanup);

it('links an assigned nurse to the selected chart’s new note and nurse MAR', async () => {
  state.nurse = 'assigned';
  render(<ClientDashboardPage />);
  expect(await screen.findByRole('link', { name: 'New Progress Note' })).toHaveAttribute('href', '/progress-note?patient=sample-chart');
  expect(screen.getByRole('link', { name: 'Open MAR' })).toHaveAttribute('href', '/admin/mar/sample-chart');
  expect(screen.queryByRole('link', { name: 'Manage Record' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Edit Client' })).toBeNull();
});

it('withholds chart actions from a nurse outside the client’s care team', async () => {
  state.nurse = 'other';
  render(<ClientDashboardPage />);
  expect(await screen.findByText(/not on.*care team/i)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'New Progress Note' })).toBeNull();
});
