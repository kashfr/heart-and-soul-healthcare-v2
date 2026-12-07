import { describe, expect, it } from 'vitest';
import { canCreateClientFromReferral, canViewReferrals } from './referralPermissions';
import { mergeWithDefaults } from './settings';

describe('referral client creation permission', () => {
  it('preserves staff access but denies VAs by default', () => {
    const settings = mergeWithDefaults(null).referralConversion;
    expect(canCreateClientFromReferral(settings, 'a', 'admin')).toBe(true);
    expect(canCreateClientFromReferral(settings, 's', 'supervisor')).toBe(true);
    expect(canCreateClientFromReferral(settings, 'v', 'va')).toBe(false);
  });
  it('grants only the selected VA and supports revocation', () => {
    expect(canCreateClientFromReferral({ userUids: ['v'] }, 'v', 'va')).toBe(true);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, 'other', 'va')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: [] }, 'v', 'va')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, 'v', 'nurse')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, null, 'admin')).toBe(false);
  });
  it('allows individual revocation and restoration for admins and supervisors', () => {
    for (const role of ['admin', 'supervisor'] as const) {
      expect(canCreateClientFromReferral({ userUids: ['staff'], excludedUserUids: ['staff'] }, 'staff', role)).toBe(false);
      expect(canCreateClientFromReferral({ userUids: [], excludedUserUids: [] }, 'staff', role)).toBe(true);
    }
    expect(canCreateClientFromReferral({ userUids: ['v'], excludedUserUids: ['v'] }, 'v', 'va')).toBe(false);
  });
  it('fails closed for old or malformed persisted settings', () => {
    expect(mergeWithDefaults({ referralConversion: { userUids: null } }).referralConversion.userUids).toEqual([]);
    expect(mergeWithDefaults({ referralConversion: { userUids: [' v ', 'v', 123] } }).referralConversion.userUids).toEqual(['v']);
    expect(canCreateClientFromReferral(undefined, 'v', 'va')).toBe(false);
  });
});

describe('referrals access', () => {
  it('gives nobody but admins access by default, virtual assistants included', () => {
    const settings = mergeWithDefaults(null).referralAccess;
    expect(settings).toEqual({ userUids: [] });
    expect(canViewReferrals(settings, 'a', 'admin')).toBe(true);
    expect(canViewReferrals(settings, 'rosita', 'va')).toBe(false);
    expect(canViewReferrals(settings, 'kate', 'assistant')).toBe(false);
    expect(canViewReferrals(undefined, 'rosita', 'va')).toBe(false);
    expect(canViewReferrals(undefined, 'kate', 'assistant')).toBe(false);
    // A list stored as null by the first version of this setting is empty too.
    expect(canViewReferrals({ userUids: null } as never, 'rosita', 'va')).toBe(false);
    expect(mergeWithDefaults({ referralAccess: { userUids: null } }).referralAccess.userUids).toEqual([]);
  });
  it('follows the saved list exactly for both assistant roles', () => {
    expect(canViewReferrals({ userUids: ['kate'] }, 'kate', 'assistant')).toBe(true);
    expect(canViewReferrals({ userUids: ['kate'] }, 'rosita', 'va')).toBe(false);
    expect(canViewReferrals({ userUids: [] }, 'rosita', 'va')).toBe(false);
    expect(canViewReferrals({ userUids: [] }, 'a', 'admin')).toBe(true);
  });
  it('never opens referrals to supervisors, nurses, or a missing caller', () => {
    expect(canViewReferrals({ userUids: ['s'] }, 's', 'supervisor')).toBe(false);
    expect(canViewReferrals({ userUids: ['n'] }, 'n', 'nurse')).toBe(false);
    expect(canViewReferrals({ userUids: ['kate'] }, null, 'assistant')).toBe(false);
    expect(canViewReferrals({ userUids: ['kate'] }, 'kate', null)).toBe(false);
  });
  it('cleans a malformed saved list and treats a non-list as empty', () => {
    expect(mergeWithDefaults({ referralAccess: { userUids: [' kate ', 'kate', 5] } }).referralAccess.userUids).toEqual(['kate']);
    expect(mergeWithDefaults({ referralAccess: { userUids: 'kate' } }).referralAccess.userUids).toEqual([]);
  });
  it('lets a granted assistant create client records only when individually checked', () => {
    expect(canCreateClientFromReferral({ userUids: ['kate'] }, 'kate', 'assistant')).toBe(true);
    expect(canCreateClientFromReferral({ userUids: [] }, 'kate', 'assistant')).toBe(false);
  });
});
