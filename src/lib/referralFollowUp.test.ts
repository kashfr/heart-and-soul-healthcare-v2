import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFERRAL_FOLLOW_UP as cfg, buildFollowUpDigest, businessDaysBetween, easternDateOf,
  followUpDigestBellText, followUpDigestEmailLines, mergeReferralFollowUp, referralFollowUpReason,
} from './referralFollowUp';

// 2026-12-07 is a Monday.
const MON = '2026-12-07';
const at = (ymd: string, time = '15:00:00Z') => `${ymd}T${time}`;

describe('businessDaysBetween', () => {
  it('counts weekdays after the start, through the end', () => {
    expect(businessDaysBetween('2026-12-04', MON)).toBe(1); // Fri to Mon
    expect(businessDaysBetween('2026-12-05', MON)).toBe(1); // Sat to Mon
    expect(businessDaysBetween('2026-12-07', '2026-12-11')).toBe(4);
    expect(businessDaysBetween('2026-12-04', '2026-12-18')).toBe(10);
    expect(businessDaysBetween('2026-12-04', '2026-12-06')).toBe(0); // Fri to Sun
  });
  it('is zero for the same day, a reversed range, or junk', () => {
    expect(businessDaysBetween(MON, MON)).toBe(0);
    expect(businessDaysBetween(MON, '2026-12-01')).toBe(0);
    expect(businessDaysBetween('', MON)).toBe(0);
  });
});

describe('easternDateOf', () => {
  it('uses the Eastern calendar date, not UTC', () => {
    expect(easternDateOf('2026-12-05T03:59:00Z')).toBe('2026-12-04'); // 10:59 PM Friday Eastern
    expect(easternDateOf(null)).toBe('');
    expect(easternDateOf('nonsense')).toBe('');
  });
});

describe('referralFollowUpReason', () => {
  it('flags a follow-up date that is today or past, in any stage but Closed', () => {
    expect(referralFollowUpReason({ stage: 'contacted', nextFollowUp: MON }, MON, cfg)).toBe('due');
    expect(referralFollowUpReason({ stage: 'active', nextFollowUp: '2026-12-01' }, MON, cfg)).toBe('due');
    expect(referralFollowUpReason({ stage: 'closed', nextFollowUp: '2026-12-01' }, MON, cfg)).toBeNull();
  });
  it('leaves a referral alone while its follow-up date is still ahead', () => {
    expect(referralFollowUpReason({ stage: 'new', submittedAt: at('2026-11-02'), nextFollowUp: '2026-12-08' }, MON, cfg)).toBeNull();
  });
  it('flags a New referral with no contact after the first-contact window', () => {
    // Arrived Friday night Eastern: one business day old on Monday, not on Saturday.
    const r = { stage: 'new', submittedAt: '2026-12-05T03:59:00Z' };
    expect(referralFollowUpReason(r, '2026-12-05', cfg)).toBeNull();
    expect(referralFollowUpReason(r, MON, cfg)).toBe('no-contact');
    expect(referralFollowUpReason({ stage: 'new', submittedAt: at(MON) }, MON, cfg)).toBeNull();
  });
  it('flags an open referral that has gone quiet since the last contact', () => {
    const r = { stage: 'contacted', submittedAt: at('2026-11-02'), lastOutreachAt: at('2026-12-04') };
    expect(referralFollowUpReason(r, MON, cfg)).toBeNull(); // one business day
    expect(referralFollowUpReason(r, '2026-12-08', cfg)).toBe('quiet');
    expect(referralFollowUpReason({ ...r, stage: 'authorization' }, '2026-12-08', cfg)).toBe('quiet');
  });
  it('measures a moved-on referral with no contact from its arrival', () => {
    expect(referralFollowUpReason({ stage: 'assessment', submittedAt: at('2026-12-01') }, MON, cfg)).toBe('quiet');
  });
  it('never flags Active, Referred Out or Closed without a date', () => {
    for (const stage of ['active', 'referred_out', 'closed']) {
      expect(referralFollowUpReason({ stage, submittedAt: at('2026-06-01'), lastOutreachAt: at('2026-06-02') }, MON, cfg)).toBeNull();
    }
  });
  it('follows the configured windows', () => {
    const slow = { digest: true, firstContactDays: 3, quietDays: 5 };
    expect(referralFollowUpReason({ stage: 'new', submittedAt: at('2026-12-03') }, MON, slow)).toBeNull();
    expect(referralFollowUpReason({ stage: 'new', submittedAt: at('2026-12-02') }, MON, slow)).toBe('no-contact');
  });
});

describe('digest', () => {
  const rows = [
    { clientName: 'Ada', stage: 'contacted', nextFollowUp: MON },
    { clientName: 'Ben', stage: 'new', submittedAt: at('2026-12-01') },
    { clientName: '', stage: 'contacted', submittedAt: at('2026-11-01'), lastOutreachAt: at('2026-12-01') },
    { clientName: 'Later', stage: 'new', submittedAt: at('2026-11-01'), nextFollowUp: '2026-12-20' },
  ];
  const d = buildFollowUpDigest(rows, MON, cfg);
  it('groups names by reason', () => {
    expect(d).toEqual({ due: ['Ada'], noContact: ['Ben'], quiet: ['Unknown name'], total: 3 });
  });
  it('names referrals in the bell and only counts them in the email', () => {
    expect(followUpDigestBellText(d)).toBe('3 referrals need follow-up today: 1 with a follow-up due (Ada); 1 new with no contact logged (Ben); 1 gone quiet (Unknown name).');
    const email = followUpDigestEmailLines(d).join(' ');
    expect(email).not.toMatch(/Ada|Ben/);
    expect(followUpDigestEmailLines(d)).toHaveLength(3);
  });
  it('shortens a long list of names', () => {
    const many = buildFollowUpDigest(['A', 'B', 'C', 'D', 'E', 'F'].map((clientName) => ({ clientName, stage: 'new', nextFollowUp: MON })), MON, cfg);
    expect(followUpDigestBellText(many)).toContain('(A, B, C, D and 2 more)');
  });
  it('is empty when nothing needs chasing', () => {
    expect(buildFollowUpDigest([rows[3]], MON, cfg).total).toBe(0);
  });
});

describe('mergeReferralFollowUp', () => {
  it('defaults to a one-day first contact, a two-day quiet window and the digest on', () => {
    expect(mergeReferralFollowUp(undefined)).toEqual({ digest: true, firstContactDays: 1, quietDays: 2 });
  });
  it('keeps saved values and repairs bad ones', () => {
    expect(mergeReferralFollowUp({ digest: false, firstContactDays: 2, quietDays: 4 })).toEqual({ digest: false, firstContactDays: 2, quietDays: 4 });
    expect(mergeReferralFollowUp({ firstContactDays: 0, quietDays: 99 })).toEqual({ digest: true, firstContactDays: 1, quietDays: 2 });
  });
});
