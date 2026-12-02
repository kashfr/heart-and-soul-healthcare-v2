import { describe, expect, it } from 'vitest';
import { leadClickEvent } from './leadClicks';

const ORIGIN = 'https://www.heartandsoulhc.org';

describe('leadClickEvent', () => {
  it('counts links to the referral form', () => {
    expect(leadClickEvent('/referral', ORIGIN)).toBe('referral_click');
    expect(leadClickEvent('/referral/', ORIGIN)).toBe('referral_click');
    expect(leadClickEvent('/referral?utm_source=x', ORIGIN)).toBe('referral_click');
    expect(leadClickEvent(`${ORIGIN}/referral`, ORIGIN)).toBe('referral_click');
  });

  it('counts links to the contact page', () => {
    expect(leadClickEvent('/contact', ORIGIN)).toBe('contact_click');
    expect(leadClickEvent('/contact#form', ORIGIN)).toBe('contact_click');
  });

  it('counts taps on a phone number', () => {
    expect(leadClickEvent('tel:678-644-0337', ORIGIN)).toBe('phone_click');
    expect(leadClickEvent(' TEL:+16786440337', ORIGIN)).toBe('phone_click');
  });

  it('ignores every other link', () => {
    expect(leadClickEvent('/', ORIGIN)).toBeNull();
    expect(leadClickEvent('/about', ORIGIN)).toBeNull();
    expect(leadClickEvent('/referrals', ORIGIN)).toBeNull();
    expect(leadClickEvent('/contact-us', ORIGIN)).toBeNull();
    expect(leadClickEvent('/admin/referrals', ORIGIN)).toBeNull();
    expect(leadClickEvent('mailto:info@heartandsoulhc.org', ORIGIN)).toBeNull();
    expect(leadClickEvent('https://www.georgiapediatricprogram.health/referral', ORIGIN)).toBeNull();
    expect(leadClickEvent('', ORIGIN)).toBeNull();
    expect(leadClickEvent(null, ORIGIN)).toBeNull();
  });
});
