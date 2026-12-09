import { describe, expect, it } from 'vitest';
import { rnOversightExpected, supervisoryIntervalDays, supervisoryRule } from './programVisitRules';

describe('program visit rules', () => {
  it('uses each program\'s own supervisory interval', () => {
    expect(supervisoryIntervalDays('gapp')).toBe(30);
    expect(supervisoryIntervalDays('now-comp')).toBe(92);
    expect(supervisoryIntervalDays('icwp')).toBe(90);
    expect(supervisoryIntervalDays('edwp')).toBe(62);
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
});
