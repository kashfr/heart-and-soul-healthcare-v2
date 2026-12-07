import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFERRAL_EMAIL,
  canReceiveReferralEmails,
  normalizeEmailList,
  pickReferralRecipients,
} from './referralEmailRecipients';
import { mergeWithDefaults, validateSettings, SettingsValidationError } from './settings';

const access = { userUids: ['va1'] };
const staff = [
  { uid: 'va1', email: 'Va.One@example.com', role: 'va', active: true },
  { uid: 'as1', email: 'as.one@example.com', role: 'assistant', active: true },
  { uid: 'sup1', email: 'sup@example.com', role: 'supervisor', active: true },
];

describe('normalizeEmailList', () => {
  it('trims, lower-cases, de-duplicates, and drops non-addresses', () => {
    expect(normalizeEmailList([' Owner@Example.com ', 'owner@example.com', 'nope', 7, ''])).toEqual(['owner@example.com']);
  });
  it('treats a non-list as empty', () => {
    expect(normalizeEmailList('owner@example.com')).toEqual([]);
  });
});

describe('canReceiveReferralEmails', () => {
  it('needs an active assistant who holds Referrals Access', () => {
    expect(canReceiveReferralEmails(access, staff[0])).toBe(true);
    expect(canReceiveReferralEmails(access, staff[1])).toBe(false);
    expect(canReceiveReferralEmails(access, { ...staff[0], active: false })).toBe(false);
    expect(canReceiveReferralEmails({ userUids: ['sup1'] }, staff[2])).toBe(false);
  });
});

describe('pickReferralRecipients', () => {
  it('sends to the typed addresses', () => {
    expect(pickReferralRecipients({ emails: ['a@example.com', 'b@example.com'], userUids: [] }, access, staff))
      .toEqual(['a@example.com', 'b@example.com']);
  });
  it('adds a switched-on assistant who has Referrals Access', () => {
    expect(pickReferralRecipients({ emails: ['a@example.com'], userUids: ['va1'] }, access, staff))
      .toEqual(['a@example.com', 'va.one@example.com']);
  });
  it('skips a switched-on assistant without Referrals Access', () => {
    expect(pickReferralRecipients({ emails: ['a@example.com'], userUids: ['as1'] }, access, staff))
      .toEqual(['a@example.com']);
  });
  it('does not list one inbox twice', () => {
    expect(pickReferralRecipients({ emails: ['va.one@example.com'], userUids: ['va1'] }, access, staff))
      .toEqual(['va.one@example.com']);
  });
  it('falls back to the office inbox rather than sending to no one', () => {
    expect(pickReferralRecipients({ emails: [], userUids: ['as1'] }, access, staff)).toEqual([DEFAULT_REFERRAL_EMAIL]);
    expect(pickReferralRecipients(undefined, undefined, [])).toEqual([DEFAULT_REFERRAL_EMAIL]);
  });
});

describe('referralEmails settings', () => {
  it('defaults to the office inbox until saved', () => {
    expect(mergeWithDefaults(null).referralEmails).toEqual({ emails: [DEFAULT_REFERRAL_EMAIL], userUids: [] });
    expect(mergeWithDefaults({ referralEmails: { userUids: ['va1'] } }).referralEmails)
      .toEqual({ emails: [DEFAULT_REFERRAL_EMAIL], userUids: ['va1'] });
  });
  it('keeps a saved list', () => {
    expect(validateSettings({ referralEmails: { emails: ['Owner@Example.com', 'b@example.com'], userUids: ['va1'] } }).referralEmails)
      .toEqual({ emails: ['owner@example.com', 'b@example.com'], userUids: ['va1'] });
  });
  it('rejects an empty list and a bad address', () => {
    expect(() => validateSettings({ referralEmails: { emails: [] } })).toThrow(SettingsValidationError);
    expect(() => validateSettings({ referralEmails: { emails: ['owner@example.com', 'not-an-email'] } })).toThrow(/not a valid email/);
  });
});
