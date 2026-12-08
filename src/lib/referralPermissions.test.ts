import { describe, expect, it } from 'vitest';
import { canCreateClientFromReferral, canViewReferrals } from './referralPermissions';
import { mergeWithDefaults } from './settings';

describe('referral client creation permission', () => {
  const access = { userUids: ['v', 'kate'] };
  it('is off for everyone but admins by default', () => {
    const settings = mergeWithDefaults(null);
    expect(settings.referralConversion).toEqual({ userUids: [] });
    expect(canCreateClientFromReferral(settings.referralConversion, settings.referralAccess, 'a', 'admin')).toBe(true);
    expect(canCreateClientFromReferral(settings.referralConversion, access, 's', 'supervisor')).toBe(false);
    expect(canCreateClientFromReferral(settings.referralConversion, access, 'v', 'va')).toBe(false);
    expect(canCreateClientFromReferral(settings.referralConversion, access, 'kate', 'assistant')).toBe(false);
  });
  it('grants only the checked assistant and supports revocation', () => {
    expect(canCreateClientFromReferral({ userUids: ['v'] }, access, 'v', 'va')).toBe(true);
    expect(canCreateClientFromReferral({ userUids: ['kate'] }, access, 'kate', 'assistant')).toBe(true);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, access, 'kate', 'assistant')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: [] }, access, 'v', 'va')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, access, null, 'admin')).toBe(false);
  });
  it('needs Referrals Access as well as the check', () => {
    expect(canCreateClientFromReferral({ userUids: ['v'] }, { userUids: [] }, 'v', 'va')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, undefined, 'v', 'va')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: ['v'] }, { userUids: ['kate'] }, 'v', 'va')).toBe(false);
  });
  it('never opens to supervisors or nurses, who have no Referrals page', () => {
    expect(canCreateClientFromReferral({ userUids: ['s'] }, { userUids: ['s'] }, 's', 'supervisor')).toBe(false);
    expect(canCreateClientFromReferral({ userUids: ['n'] }, { userUids: ['n'] }, 'n', 'nurse')).toBe(false);
  });
  it('ignores the retired exclusion list and fails closed for malformed settings', () => {
    const merged = mergeWithDefaults({ referralConversion: { userUids: [' v ', 'v', 123], excludedUserUids: ['a'] } });
    expect(merged.referralConversion).toEqual({ userUids: ['v'] });
    expect(canCreateClientFromReferral(merged.referralConversion, access, 'a', 'admin')).toBe(true);
    expect(mergeWithDefaults({ referralConversion: { userUids: null } }).referralConversion.userUids).toEqual([]);
    expect(canCreateClientFromReferral(undefined, access, 'v', 'va')).toBe(false);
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
});
