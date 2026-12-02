// Shared client-side types, labels, and helpers for the admin Referrals tab.
// The server source of truth lives in src/lib/referrals.ts; these mirror it for
// the client (which can't import the 'server-only' lib). The server validates
// every write, so this copy is purely for rendering.

import { serviceFromCareNeed } from '@/lib/georgia';
import { formatDateUS } from '@/lib/dateFormat';
import type { ServiceKey } from '@/lib/diagnosisCatalog';
import {
  matchAgencies, qualifiedMatches, summarizePartnerMatches, type MatchableAgency,
} from '@/lib/agencyMatch';
import { assessReferralFit } from '@/lib/referralFit';
import type { IntakeSettings } from '@/lib/settings';
import type { PhoneIntake } from '@/lib/phoneReferralShared';
import type { VisitAttribution } from '@/lib/visitAttribution';

export type ReferralSource = 'gapp-website' | 'hs-website' | 'phone';
export type ReferralStatus = 'new' | 'contacted' | 'archived';
export type ReferralStage =
  | 'new'
  | 'contacted'
  | 'assessment'
  | 'authorization'
  | 'active'
  | 'referred_out'
  | 'closed';
export type ReferralActivityType =
  | 'created'
  | 'stage_change'
  | 'assignment'
  | 'service_change'
  | 'note'
  | 'contact'
  | 'share';

export type ShareStatus = 'active' | 'viewed' | 'expired' | 'revoked';

/**
 * Per-referral roll-up of its agency shares, attached to each card by the board
 * GET endpoint. `live` = shares with a still-usable link; `status` is the
 * aggregate engagement signal. Absent/null when the referral has never been
 * shared (so the badge doesn't render). Mirrors the server type.
 */
export interface ReferralShareSummary {
  total: number;
  live: number;
  status: 'active' | 'viewed' | 'inactive';
  lastSharedAt: string | null;
}

export interface ReferralShare {
  id: string;
  referralId: string;
  partnerAgency: string;
  partnerEmail: string;
  /** True for a manual "referred out" record (captured, no link emailed). */
  manual?: boolean;
  createdByName: string;
  createdAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  status: ShareStatus;
  /** Raw token for re-copying the link; null for shares created before this feature. */
  token: string | null;
}

export interface ReferralDetail {
  label: string;
  value: string;
}

export interface Referral {
  id: string;
  source: ReferralSource;
  stage: ReferralStage;
  status: ReferralStatus;
  order: number;
  assigneeUid: string | null;
  assigneeName: string | null;
  statusUpdatedBy: string | null;
  statusUpdatedByName: string | null;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  county: string;
  program: string;
  referrerName?: string;
  /** Service line inferred at intake. Read it through serviceForReferral(),
   *  never directly — null means "unknown", not "no need". */
  service?: ServiceKey | null;
  details: ReferralDetail[];
  submittedAt: string | null;
  updatedAt: string | null;
  lastOutreachAt?: string | null;
  nextFollowUp?: string | null;
  /** Agency-share roll-up for the "Shared" badge; null when never shared. */
  shareSummary?: ReferralShareSummary | null;
  /** When the GAPP provider list (Appendix P) was sent to the family; null if never. */
  providerListSentAt?: string | null;
  /** Family email the list went to; empty string for the no-email-on-file path. */
  providerListSentTo?: string | null;
  /** The client record created from this referral, once there is one. */
  patientId?: string | null;
  convertedAt?: string | null;
  /** A phone referral's form answers, for Edit Details. */
  phoneIntake?: PhoneIntake | null;
  /** A website referral's answers as sent (from 10/2026), for screened edits. */
  intakeAnswers?: unknown;
  /** How the submitter reached the site (website referrals from 12/2026). */
  attribution?: VisitAttribution | null;
}

/**
 * The service line to judge a referral by — the single source the fit badge,
 * the partner badge, both filters, the share pickers, and the CSV export all
 * read. Everything used to call serviceFromCareNeed() on the "Primary care
 * need" row independently, which meant the board could only ever route on the
 * self-reported radio.
 *
 * Prefers the value inferred at intake from the family's full answers
 * (equipment, behaviour risk, diagnosis — see src/lib/diagnosisCatalog.ts), and
 * falls back to the care-need row for referrals submitted before the structured
 * form existed, or where the inference came up empty.
 */
export function serviceForReferral(
  referral: Pick<Referral, 'service' | 'details'>
): ServiceKey | null {
  return (
    referral.service ??
    serviceFromCareNeed(
      referral.details.find((d) => d.label === 'Primary care need')?.value
    )
  );
}

/** The {county, service} pair every matcher and fit check takes. */
export function matchInputFor(
  referral: Pick<Referral, 'county' | 'service' | 'details'>
): { county: string; service: ServiceKey | null } {
  return { county: referral.county, service: serviceForReferral(referral) };
}

export interface ReferralActivity {
  id: string;
  type: ReferralActivityType;
  text: string;
  byUid: string | null;
  byName: string;
  byRole: string | null;
  nextFollowUp?: string | null;
  at: string | null;
}

export interface StaffOption {
  uid: string;
  displayName: string;
  role: string;
  active: boolean;
}

export const REFERRAL_STAGES: ReferralStage[] = [
  'new',
  'contacted',
  'assessment',
  'authorization',
  'active',
  'referred_out',
  'closed',
];

export const STAGE_LABEL: Record<ReferralStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  assessment: 'Assessment',
  authorization: 'Authorization',
  active: 'Active',
  referred_out: 'Referred Out',
  closed: 'Closed',
};

export const STAGE_DESCRIPTION: Record<ReferralStage, string> = {
  new: 'Just arrived, not yet worked',
  contacted: 'Outreach made to the family',
  assessment: 'Eligibility / intake assessment',
  authorization: 'Authorization & paperwork pending',
  active: 'Enrolled and receiving services',
  referred_out: 'Handed off to a partner agency',
  closed: 'Closed out or not a fit',
};

export const STAGE_ACCENT: Record<ReferralStage, string> = {
  new: '#2563eb',
  contacted: '#7c3aed',
  assessment: '#d97706',
  authorization: '#0d9488',
  active: '#16a34a',
  referred_out: '#0891b2',
  closed: '#64748b',
};

export const SOURCE_LABEL: Record<ReferralSource, string> = {
  'gapp-website': 'GAPP Site',
  'hs-website': 'Heart & Soul Site',
  phone: 'Phone Call',
};

export function statusFromStage(stage: ReferralStage): ReferralStatus {
  // Both terminal stages collapse to the legacy "archived" status (see server).
  if (stage === 'closed' || stage === 'referred_out') return 'archived';
  if (stage === 'new') return 'new';
  return 'contacted';
}

export function stageFromStatus(status: string | undefined): ReferralStage {
  if (status === 'archived') return 'closed';
  if (status === 'contacted') return 'contacted';
  return 'new';
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Compact "2h ago" / "3d ago" style relative time for the activity feed. */
export function formatRelative(iso: string | null): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(iso);
}

/** Up-to-two-letter initials for an assignee avatar. */
export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Build the ordered field rows shown in both the detail view and the print sheet.
export function fieldRows(r: Referral): ReferralDetail[] {
  return [
    { label: 'Program', value: r.program },
    { label: 'County', value: r.county },
    ...(r.referrerName ? [{ label: 'Referred by', value: r.referrerName }] : []),
    ...r.details,
  ];
}

function csvEscape(value: string): string {
  const s = (value ?? '').toString();
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Inputs the triage columns are derived from — the org's own intake profile
 *  and the saved partner directory, exactly as the board badges use them. */
export interface CsvMatchContext {
  intake: IntakeSettings;
  agencies: MatchableAgency[];
}

export function downloadCsv(list: Referral[], context: CsvMatchContext) {
  // Triage columns are appended rather than slotted next to County so existing
  // saved spreadsheets keep their column positions.
  const headers = [
    'Name', 'Phone', 'Email', 'County', 'Program', 'Source', 'Stage',
    'Assigned To', 'Received', 'Referred By', 'Details',
    'Fit', 'Partner Matches', 'Matching Agencies', 'Last Outreach', 'Next Follow-up',
  ];
  const rows = list.map((r) => {
    const input = matchInputFor(r);
    const fit = assessReferralFit(input, context.intake);
    const partner = summarizePartnerMatches(input, context.agencies);
    // Every matching agency, not the top 3 the badge tooltip shows — a
    // spreadsheet is where you want the whole list to work from. Same
    // qualification rule as the badge, so the count column and this one agree.
    const matching =
      partner?.level === 'match'
        ? qualifiedMatches(matchAgencies(input, context.agencies)).map((m) => m.agency.name)
        : [];
    return [
      r.clientName,
      r.clientPhone,
      r.clientEmail,
      r.county,
      r.program,
      SOURCE_LABEL[r.source] ?? r.source,
      STAGE_LABEL[r.stage],
      r.assigneeName ?? '',
      r.submittedAt ? new Date(r.submittedAt).toLocaleString('en-US') : '',
      r.referrerName ?? '',
      r.details.map((d) => `${d.label}: ${formatDateUS(d.value)}`).join(' | '),
      fit?.label ?? '',
      // Blank (not 0) when there's no verdict, so "nothing matched" and
      // "couldn't be judged" stay distinguishable in the spreadsheet.
      partner ? String(partner.count) : '',
      matching.join(' | '),
      formatDateTime(r.lastOutreachAt ?? null),
      formatDateUS(r.nextFollowUp ?? ''),
    ]
      .map(csvEscape)
      .join(',');
  });
  // Prepend a BOM so Excel reads UTF-8 correctly.
  const csv = '﻿' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  // Local date parts, not toISOString(): an evening export must not carry
  // tomorrow's UTC date.
  const now = new Date();
  const stamp = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${now.getFullYear()}`;
  a.download = `referrals-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const ORDER_STEP = 1000;

/**
 * Pick a sort key that places a card between two neighbors in an ascending
 * column. `before` is the order of the card that will sit just above the drop
 * point; `after` the card just below. Either may be undefined at an edge.
 */
/**
 * Board order within a stage column: by order, then id, so cards with
 * (nearly) equal order after many midpoint reorders keep a stable position.
 * The drawer's Previous / Next walk this same order.
 */
export function compareInStage(a: Pick<Referral, 'order' | 'id'>, b: Pick<Referral, 'order' | 'id'>): number {
  return a.order - b.order || a.id.localeCompare(b.id);
}

export function orderBetween(
  before: number | undefined,
  after: number | undefined
): number {
  if (before === undefined && after === undefined) return 0;
  if (before === undefined) return (after as number) - ORDER_STEP;
  if (after === undefined) return before + ORDER_STEP;
  return (before + after) / 2;
}
