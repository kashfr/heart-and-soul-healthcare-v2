import { describe, expect, it } from 'vitest';
import {
  buildSpReviewMeta,
  needsServicePlanReview,
  parseSpReviewMeta,
  servicePlanUnreviewedOnNote,
  spReviewLine,
  staffLogRows,
  type ServicePlanReader,
  type ServicePlanReviewStatus,
} from './servicePlanStaffReview';

const status: ServicePlanReviewStatus = { planId: 'p1', signedDate: '2026-12-08', supervisorName: 'S. Lilian Payne', isAuthor: false, openedAt: '', reviewedAt: '', previousReviewedAt: '' };

describe('service plan staff review', () => {
  it('asks a staff member who has not confirmed, and never the author', () => {
    expect(needsServicePlanReview(status)).toBe(true);
    expect(needsServicePlanReview({ ...status, reviewedAt: '2026-12-09T15:00:00.000Z' })).toBe(false);
    expect(needsServicePlanReview({ ...status, isAuthor: true })).toBe(false);
    expect(needsServicePlanReview(null)).toBe(false);
  });

  it('holds the note only while the snapshot names an unconfirmed plan', () => {
    expect(servicePlanUnreviewedOnNote({ spReviewMeta: buildSpReviewMeta(status) })).toBe(true);
    expect(servicePlanUnreviewedOnNote({ spReviewMeta: buildSpReviewMeta({ ...status, reviewedAt: '2026-12-09T15:00:00.000Z' }) })).toBe(false);
    expect(servicePlanUnreviewedOnNote({ spReviewMeta: buildSpReviewMeta({ ...status, isAuthor: true }) })).toBe(false);
    // No plan on file, or the plan could not be loaded: the gate fails open.
    expect(buildSpReviewMeta(null)).toBe('');
    expect(servicePlanUnreviewedOnNote({ spReviewMeta: '' })).toBe(false);
    expect(servicePlanUnreviewedOnNote({})).toBe(false);
    expect(servicePlanUnreviewedOnNote({ spReviewMeta: '{broken' })).toBe(false);
  });

  it('parses only a well-formed snapshot', () => {
    expect(parseSpReviewMeta('[]')).toBeNull();
    expect(parseSpReviewMeta('{"planId":""}')).toBeNull();
    expect(parseSpReviewMeta('{"planId":"p1","signedDate":5}')).toEqual({ planId: 'p1', signedDate: '', reviewedAt: '' });
  });

  it('prints one line on the note', () => {
    expect(spReviewLine({ spReviewMeta: buildSpReviewMeta({ ...status, reviewedAt: '2026-12-09T15:00:00.000Z' }) })).toBe('Service Plan dated 12/08/2026: reviewed 12/09/2026');
    expect(spReviewLine({ spReviewMeta: buildSpReviewMeta(status) })).toBe('Service Plan dated 12/08/2026: not reviewed');
    expect(spReviewLine({})).toBe('');
  });

  it('builds the printed log from those who confirmed, oldest first', () => {
    const r = (name: string, reviewedAt: string, isAuthor = false): ServicePlanReader => ({ uid: name, name, credential: 'RN', onCareTeam: true, isAuthor, reviewedAt });
    expect(staffLogRows([r('B', '2026-12-10T15:00:00.000Z'), r('C', ''), r('A', '2026-12-08T15:00:00.000Z', true)])).toEqual([
      { name: 'A', credential: 'RN', reviewedDate: '12/08/2026', note: 'Wrote and signed the plan' },
      { name: 'B', credential: 'RN', reviewedDate: '12/10/2026', note: '' },
    ]);
  });
});
