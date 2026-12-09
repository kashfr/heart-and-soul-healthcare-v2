import { describe, expect, it } from 'vitest';
import { oversightReminders, pendingReaders, type FollowUpPerson } from './supervisorFollowUp';

const lead = { id: 'lead', name: 'Supervisor', role: 'supervisor', credential: 'RN' };
const nurse = { id: 'rn', name: 'Assigned nurse', role: 'nurse', credential: 'RN' };
const lpn = { id: 'lpn', name: 'Other nurse', role: 'nurse', credential: 'LPN' };
const va = { id: 'va', name: 'Assistant', role: 'va', credential: '' };
const staff: FollowUpPerson[] = [lead, nurse, lpn, va];
const client = { id: 'c', name: 'Example', serviceLevel: 'rn-oversight', started: '2026-10-05', team: ['rn', 'lpn'] };
const rows = (today: string, dates = ['2026-10-26']) => oversightReminders(client, dates, [], staff, today);

describe('monthly RN oversight follow-up', () => {
  it('warns from the 21st and escalates in the final three days without marking today overdue', () => {
    expect(rows('2026-11-20')).toEqual([]);
    expect(rows('2026-11-21')[0].stage).toBe('upcoming');
    expect(rows('2026-11-28')[0].stage).toBe('urgent');
    expect(rows('2026-11-30')[0].item.status).toBe('Due today');
    expect(rows('2026-12-01')[0].item).toMatchObject({ status: 'Overdue', due: '2026-11-30' });
  });
  it('counts a visit in its own month, including a late filing, and excludes future dates', () => {
    expect(rows('2026-11-28', ['2026-10-03', '2026-11-29'])).toHaveLength(1);
    expect(rows('2026-12-01', ['2026-11-28'])).toEqual([]);
    expect(rows('2026-12-29', ['2026-12-02']).map(r => r.item.due)).toEqual(['2026-11-30']);
  });
  it('routes to the assigned RN, or active RN supervisors supplied by the directory for shared coverage', () => {
    expect(rows('2026-11-30')[0].recipients).toEqual([nurse]);
    expect(oversightReminders({ ...client, team: ['lpn'] }, ['2026-10-20'], [], staff, '2026-11-30')[0]).toMatchObject({ coverage: 'supervisors', recipients: [lead] });
  });
  it('uses earlier oversight evidence for legacy clients without a start date and avoids clients yet to start', () => {
    const old = { ...client, started: '' };
    expect(oversightReminders(old, ['2026-10-14'], [], staff, '2026-11-30')).toHaveLength(1);
    expect(oversightReminders(old, [], [], staff, '2026-11-30')).toEqual([]);
    expect(oversightReminders({ ...client, started: '2026-12-01' }, [], [], staff, '2026-11-30')).toEqual([]);
  });
  it('never reminds for a GAPP client, whatever service level was entered, unless oversight hours are authorized', () => {
    const gapp = { ...client, program: 'gapp', serviceLevel: 'rn-lpn-daily' };
    expect(oversightReminders(gapp, ['2026-10-14'], [], staff, '2026-11-30')).toEqual([]);
  });
  it('includes a NOW/COMP client whose staffing level has not yet been entered', () => {
    const unclassified = { ...client, program: 'now-comp', serviceLevel: '' };
    expect(oversightReminders(unclassified, ['2026-10-14'], [], staff, '2026-11-30')).toHaveLength(1);
  });
  it('handles leap months and explicit RN oversight authorizations for other staffing models', () => {
    const daily = { ...client, serviceLevel: 'skilled-nursing-shifts', started: '2028-01-01' };
    expect(oversightReminders(daily, [], [], staff, '2028-02-29')).toEqual([]);
    expect(oversightReminders(daily, [], [{ from: '2028-02-01', to: '2028-02-29' }], staff, '2028-03-01')[0].item.due).toBe('2028-02-29');
  });
});

it('lists only assigned clinical readers missing from the acknowledged version', () => {
  expect(pendingReaders(['rn', 'lpn', 'va'], staff, new Set(['rn']))).toEqual([lpn]);
});
