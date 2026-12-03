/**
 * The Hours tab for a granted assistant (October 2026): she adds and edits
 * authorization lines but never sees billing rates or dollars, and never
 * deletes. A View As preview of her is read-only.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const lib = vi.hoisted(() => ({
  getBillingRates: vi.fn(),
  setHoursAuthorizationArchived: vi.fn(),
  getHoursAuthorizationsForPatient: vi.fn(),
}));
vi.mock('@/lib/billingRates', () => ({ getBillingRates: lib.getBillingRates }));
vi.mock('@/lib/hoursAuthorizations', () => ({
  getHoursAuthorizationsForPatient: lib.getHoursAuthorizationsForPatient,
  setHoursAuthorizationArchived: lib.setHoursAuthorizationArchived,
  addHoursAuthorization: vi.fn(),
  updateHoursAuthorization: vi.fn(),
  deleteHoursAuthorization: vi.fn(),
}));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
import HoursSection from './HoursSection';

const line = {
  id: 'a1', patientId: 'kai', paNumber: '126999000101', kind: 'skilled', covers: 'shift', rateBasis: 'week', rateHours: 16,
  from: '2026-10-20', to: '2027-03-31', monthOverrides: { '2026-11': 69 }, totalUnits: null, serviceCode: '', note: '',
};
const props = { patientId: 'kai', patientName: 'Kai Example', program: 'gapp', notes: [], uid: 'rose', todayISO: '2026-10-28' };

beforeEach(() => {
  vi.clearAllMocks();
  lib.getBillingRates.mockResolvedValue([]);
  lib.getHoursAuthorizationsForPatient.mockResolvedValue([line]);
});

it('lets an assistant add and edit lines with no dollars and no delete', async () => {
  render(<HoursSection {...props} canSeeDollars={false} canDelete={false} />);
  expect((await screen.findAllByText(/PA 126999000101/)).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: /Add Authorization/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /\$ (On|Off)/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/billing rate/i)).not.toBeInTheDocument();
  expect(lib.getBillingRates).not.toHaveBeenCalled();
});

it('shows a View As preview with no Add, Edit, or Delete', async () => {
  render(<HoursSection {...props} canSeeDollars={false} canDelete={false} readOnly />);
  expect((await screen.findAllByText(/PA 126999000101/)).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: /Add Authorization|^Edit$|^Delete$|^Archive$|^Restore$/ })).not.toBeInTheDocument();
});

it('keeps the owner view unchanged', async () => {
  render(<HoursSection {...props} />);
  expect((await screen.findAllByText(/PA 126999000101/)).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /\$ Off/ })).toBeInTheDocument();
  expect(lib.getBillingRates).toHaveBeenCalled();
});

it('archives expired PAs while keeping coverage through today and future PAs visible', async () => {
  lib.getHoursAuthorizationsForPatient.mockResolvedValue([
    { ...line, id: 'old', paNumber: 'OLD', from: '2026-09-01', to: '2026-10-27' },
    { ...line, id: 'last-day', paNumber: 'LAST-DAY', to: props.todayISO },
    { ...line, id: 'next', paNumber: 'NEXT', from: '2026-10-29' },
  ]);
  render(<HoursSection {...props} />);
  const summary = await screen.findByText('Archived authorizations (1)');
  const archive = summary.closest('details')!;
  expect(archive.open).toBe(false);
  expect(archive).toHaveTextContent('PA OLD');
  expect(archive).not.toHaveTextContent(/PA LAST-DAY|PA NEXT/);
  expect(screen.getByText(/PA LAST-DAY · Skilled/)).toBeVisible();
  expect(screen.getByText(/PA NEXT · Skilled/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'September 2026' })).toBeVisible();
  summary.click();
  expect(archive.open).toBe(true);
  expect(screen.getByText(/PA OLD · Skilled/)).toBeVisible();
});

it('archives a current PA and restores an automatically archived expired PA', async () => {
  const expired = { ...line, id: 'old', paNumber: 'OLD', from: '2026-09-01', to: '2026-09-30' };
  lib.getHoursAuthorizationsForPatient.mockResolvedValue([line, expired]);
  lib.setHoursAuthorizationArchived.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  render(<HoursSection {...props} />);
  const summary = await screen.findByText('Archived authorizations (1)');
  fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
  await screen.findByText('Archived authorizations (2)');
  expect(lib.setHoursAuthorizationArchived).toHaveBeenCalledWith(line.id, true, props.todayISO, props.uid);
  summary.click();
  const oldCard = screen.getByText(/PA OLD · Skilled/).closest('div')!.parentElement!.parentElement!;
  fireEvent.click(within(oldCard).getByRole('button', { name: 'Restore' }));
  await screen.findByText('PA OLD restored to the main list.');
  expect(lib.setHoursAuthorizationArchived).toHaveBeenCalledWith('old', false, props.todayISO, props.uid);
  expect(screen.getByText(/PA OLD · Skilled/).closest('details')).toBeNull();
  expect(summary.closest('details')).toHaveTextContent(line.paNumber);
});

it('keeps the card in place when the archive write fails', async () => {
  lib.setHoursAuthorizationArchived.mockRejectedValueOnce(new Error('offline'));
  render(<HoursSection {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
  expect(await screen.findByText(/Could not move this authorization/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Archive' })).toBeEnabled();
  expect(screen.queryByText(/Archived authorizations/)).toBeNull();
});
