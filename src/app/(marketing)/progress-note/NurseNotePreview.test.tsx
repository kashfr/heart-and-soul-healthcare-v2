import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import NurseNotePreview from './NurseNotePreview';

const nurse = { uid: 'staff-1', displayName: 'Sample Nurse', role: 'nurse' as const, credential: 'RN' };
vi.mock('@/lib/patients', () => ({ getPatient: async (id: string) => ({
  id, name: 'Sample Client', dob: '1980-01-01', assignedNurseIds: ['staff-1'],
}) }));
vi.mock('@/lib/auth', () => ({ getUserProfile: async () => ({ role: 'nurse', active: true }) }));

it('opens the real first form page with the selected roster ID and nurse, read-only', async () => {
  const { container } = render(<NurseNotePreview patientId="sample-record" nurse={nurse} />);
  const name = await screen.findByRole('textbox', { name: /Client Name/ });
  expect(name).toHaveValue('Sample Client');
  expect(name).toBeDisabled();
  expect(container.querySelector('#patientId')).toHaveValue('sample-record');
  expect(container.querySelector('#q11_nurseName')).toHaveValue('Sample Nurse');
  expect(container.querySelector('#q12_credential')).toHaveValue('RN');
  expect(screen.queryByRole('button', { name: /submit|save/i })).toBeNull();
});

it('does not display client fields for an unassigned nurse', async () => {
  render(<NurseNotePreview patientId="sample-record" nurse={{ ...nurse, uid: 'other' }} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/);
  expect(screen.queryByLabelText(/Client Name/)).toBeNull();
});
