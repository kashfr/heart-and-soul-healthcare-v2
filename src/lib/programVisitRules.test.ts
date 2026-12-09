import { describe, expect, it } from 'vitest';
import { planOfTreatmentExpected, rnOversightExpected, supervisoryIntervalDays, supervisoryRule } from './programVisitRules';

describe('program visit rules', () => {
  it('uses each program\'s own supervisory interval', () => {
    expect(supervisoryIntervalDays('gapp')).toBe(30);
    expect(supervisoryIntervalDays('now-comp')).toBe(92);
    expect(supervisoryIntervalDays('icwp')).toBe(90);
    expect(supervisoryIntervalDays('edwp')).toBe(62);
    // GAPP personal support is supervised every two weeks; other programs keep their own interval.
    expect(supervisoryIntervalDays('gapp', 'personal-support')).toBe(14);
    expect(supervisoryIntervalDays('gapp', 'skilled-nursing-shifts')).toBe(30);
    expect(supervisoryIntervalDays('icwp', 'personal-support')).toBe(90);
    expect(rnOversightExpected({ program: 'edwp', serviceLevel: 'personal-support' })).toBe(false);
    expect(rnOversightExpected({ program: 'icwp', serviceLevel: 'skilled-nursing-visits' })).toBe(false);
  });

  it('keeps the 30-day baseline for a client with no program', () => {
    expect(supervisoryIntervalDays('')).toBe(30);
    expect(supervisoryIntervalDays(undefined)).toBe(30);
    expect(supervisoryIntervalDays('something-new')).toBe(30);
    expect(supervisoryRule('now-comp').basis).toMatch(/111-8-65/);
  });

  it('expects RN oversight for NOW/COMP and oversight service levels, not for GAPP shift nursing', () => {
    expect(rnOversightExpected({ program: 'now-comp', serviceLevel: '' })).toBe(true);
    expect(rnOversightExpected({ program: 'gapp', serviceLevel: 'skilled-nursing-shifts' })).toBe(false);
    expect(rnOversightExpected({ program: 'gapp', serviceLevel: '' })).toBe(false);
    expect(rnOversightExpected({ program: 'gapp', serviceLevel: 'rn-lpn-daily' })).toBe(false);
    expect(rnOversightExpected({ program: 'icwp', serviceLevel: 'rn-oversight' })).toBe(true);
    expect(rnOversightExpected({ program: 'gapp', serviceLevel: 'skilled-nursing-shifts', hasOversightAuthorization: true })).toBe(true);
    expect(rnOversightExpected({})).toBe(false);
  });

  it('checks the physician plan of treatment for GAPP only', () => {
    expect(planOfTreatmentExpected('gapp')).toBe(true);
    for (const p of ['now-comp', 'edwp', 'icwp', '', undefined]) expect(planOfTreatmentExpected(p)).toBe(false);
  });
});
