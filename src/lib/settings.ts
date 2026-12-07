import { isAssistantClientGrant, mergeAssistantClients, type AssistantClientsSettings } from './assistantClientAccess';
import { DEFAULT_REFERRAL_EMAIL, MAX_REFERRAL_EMAILS, isValidEmailAddress, normalizeEmailList } from './referralEmailRecipients';
import { DEFAULT_REFERRAL_FOLLOW_UP, REFERRAL_FOLLOW_UP_MAX_DAYS, mergeReferralFollowUp, type ReferralFollowUpSettings } from './referralFollowUp';
/**
 * Org-wide settings stored in a single Firestore document at
 * `settings/global`. Edited via /admin/settings (admin-only) and read
 * everywhere via the SettingsProvider context (one fetch per session).
 *
 * Design intent: a single doc keeps reads cheap, writes atomic, and
 * the schema scannable. New tunable values get added here + to the
 * admin form + (where needed) wired into the consumer page. The
 * pattern is the architecture; the current fields are just the first
 * batch — more come as needs surface.
 *
 * Important: this module has NO Firebase imports so it stays unit-
 * testable. The actual Firestore read/write lives in server routes
 * and client hooks that import these types + defaults.
 */

/**
 * sessionStorage key the Submissions page uses to remember it has already
 * auto-applied the "Needs co-signature" view once this session (so an RN who
 * clears the filter isn't forced back to it on every navigation). The Settings
 * page clears this key on save so a freshly-changed setting takes effect on the
 * next Submissions visit — no new session/sign-in required.
 */
export const RN_COSIGN_SESSION_KEY = 'rn-cosign-default-applied';

// georgia.ts is pure data (no Firebase), so importing it preserves this
// module's unit-testability.
import { validPpotSchedule } from './ppotSchedule';
import { normalizeCounty, SERVICE_KEYS, type GappServiceKey } from './georgia';

/**
 * Heart & Soul's OWN intake profile: the counties and GAPP services the agency
 * itself accepts. Drives the per-referral fit indicator on the Referrals board
 * (good fit / possible fit / not a fit) — the first rung of the triage ladder
 * before partner smart-match and the Appendix P handoff. Editable in
 * /admin/settings; services are the same three GAPP lines partner agencies use.
 */
export interface IntakeSettings {
  counties: string[];
  services: GappServiceKey[];
}

export type SubmissionsSortKey =
  | 'submittedAt'
  | 'dateOfService'
  | 'clientName'
  | 'nurseName';
export type SubmissionsSortDir = 'asc' | 'desc';
export type SubmissionsScope = 'active' | 'archived' | 'all' | 'team';

export interface SubmissionsSettings {
  /** Sort column the Submissions list lands on with no URL params. */
  defaultSort: SubmissionsSortKey;
  /** Sort direction the Submissions list lands on with no URL params. */
  defaultDir: SubmissionsSortDir;
  /** Scope tab the Submissions list lands on with no URL params. */
  defaultScope: SubmissionsScope;
  /** Rows per page in the Submissions list. Clamped to [5, 100]. */
  pageSize: number;
  /**
   * When an RN signs in and lands on /admin/submissions with no
   * filters, auto-apply the Needs co-signature filter. Set to false
   * to let RNs see the full Active list by default.
   */
  rnDefaultsToNeedsCosign: boolean;
}

/**
 * Clinical credentials that require an RN co-sign on every note. RN
 * itself can never appear here (RNs can't co-sign their own work, and
 * an RN co-signing another RN is clinically meaningless). Admin can
 * narrow or expand the list — common case is regulatory shifts or a
 * new credential type joining the staff (e.g. Medical Assistant).
 */
export type CosignableCredential = 'HHA' | 'CNA' | 'LPN';
export const ALL_COSIGNABLE_CREDENTIALS: readonly CosignableCredential[] = ['HHA', 'CNA', 'LPN'];

export interface CosignSettings {
  /** Which credentials require an RN co-sign on every submitted note. */
  requiredCredentials: CosignableCredential[];
}

export interface PatientSettings {
  /**
   * Whether nurses can type a free-form client name on the progress
   * note form, or must select an existing patient from the roster.
   * When false, the form blocks submission until patientId is set.
   * Keep true if you sometimes onboard new patients faster than admin
   * can add them to the roster.
   */
  allowFreeText: boolean;
}

/**
 * Age groups used by the vital-range editor. Mirrors the AgeGroup
 * union in vitalRanges.ts. Kept loose (plain strings) here so the
 * settings module stays dependency-free.
 */
export type VitalAgeGroupKey =
  | 'newborn'
  | 'infant'
  | 'toddler'
  | 'preschool'
  | 'schoolAge'
  | 'adolescent'
  | 'adult'
  | 'elderly';

export const ALL_VITAL_AGE_GROUPS: readonly VitalAgeGroupKey[] = [
  'newborn',
  'infant',
  'toddler',
  'preschool',
  'schoolAge',
  'adolescent',
  'adult',
  'elderly',
];

export type VitalRangeKey =
  | 'temperature'
  | 'systolic'
  | 'diastolic'
  | 'pulse'
  | 'respiration'
  | 'oxygenSaturation';

export const ALL_VITAL_RANGE_KEYS: readonly VitalRangeKey[] = [
  'temperature',
  'systolic',
  'diastolic',
  'pulse',
  'respiration',
  'oxygenSaturation',
];

/** A single { low, high } pair. */
export interface VitalRangePair {
  low: number;
  high: number;
}

/**
 * Per-age-group overrides for the hard-coded ranges in vitalRanges.ts.
 * Nested-partial on purpose: an admin might want to bump a single
 * threshold (e.g. preschool temperature floor) without redefining
 * every age group from scratch. Any leaf the override doesn't supply
 * falls back to the hard-coded value.
 */
export type VitalRangesOverride = {
  [G in VitalAgeGroupKey]?: {
    [V in VitalRangeKey]?: VitalRangePair;
  };
};

export interface VitalsSettings {
  /**
   * Sparse overrides for the default age-aware vital ranges. Empty
   * object means "use all hard-coded defaults." Used by every place
   * the app evaluates whether a vital is abnormal — dashboard pill,
   * form-time real-time alerts, detail view banner, PDF banner.
   */
  rangesByAgeGroup: VitalRangesOverride;
}

/**
 * Org-identity strings shown to users in the staff portal, on PDFs,
 * and as the human-readable part of outbound email From lines. The
 * actual from-email *address* stays in code/env (changing it requires
 * DNS/SPF/DKIM updates that a settings toggle can't perform), but the
 * display name and the other strings here are safe to make editable.
 *
 * Marketing-site Footer is intentionally NOT driven by this — the
 * marketing layout doesn't mount SettingsProvider, and these strings
 * are SEO-relevant where static is fine. If you ever need the public
 * site to match, do it as a code edit alongside the settings change.
 */
export interface BrandingSettings {
  /** Used in the AppShell sidebar, PDF header, detail-view header, and email bodies. */
  orgName: string;
  /** Subtitle under orgName on PDFs + the Submissions detail header. */
  tagline: string;
  /**
   * Human-readable part of the From line on outgoing emails — the
   * text before `<notifications@…>`. Empty string is treated as
   * "fall back to orgName" so admin can leave this blank and rely on
   * the main name.
   */
  fromEmailDisplay: string;
}

/**
 * Subject lines for outbound transactional emails sent via Resend.
 * Password-reset emails are sent by Firebase Auth itself (configurable
 * in Firebase Console → Authentication → Templates) — those aren't
 * controlled here and shouldn't try to be.
 */
export interface EmailsSubjects {
  /** Initial staff invitation email when a new user is added. */
  staffInviteWelcome: string;
  /** "Send a fresh reset link" email for an existing staff user. */
  staffInviteResend: string;
  /** Security notice to the OLD email address when admin changes a staff email. */
  emailChanged: string;
}

/**
 * Editable copy for the family-facing "GAPP provider list" email — the last
 * rung of the refer-out ladder, sent when no partner agency can take a
 * referral. Admin-editable because it goes out under the org's name and the
 * wording is a judgement call, not a technical detail.
 *
 * Two placeholders are substituted at send time: `{{childName}}` (falls back to
 * "your child") and `{{phone}}` (the callback number below). Blank lines split
 * the long fields into separate paragraphs. Everything is HTML-escaped, so copy
 * can never inject markup.
 *
 * The greeting is deliberately NOT editable: it needs fallback logic
 * ("Hi <first name>," vs "Hello," when no contact name is on file) that a
 * free-text field can't carry.
 */
export interface ProviderListEmailSettings {
  subject: string;
  /** Callback number families are told to call; also fills `{{phone}}`. */
  phone: string;
  /** Opening paragraph(s), before the provider-list button. */
  intro: string;
  /** Paragraph(s) introducing the list, immediately above the button. */
  explainer: string;
  /** Text on the button that links the hosted Appendix P PDF. */
  ctaLabel: string;
  /** Paragraph(s) after the button. */
  closing: string;
  /** Sign-off line under the body. */
  signOff: string;
}

export interface EmailsSettings {
  subjects: EmailsSubjects;
  providerList: ProviderListEmailSettings;
}

export interface CriticalVitalsSettings {
  /**
   * When true (default), submitting a note whose vitals cross a
   * provider-notification threshold prompts the nurse to document escalation
   * or acknowledge why none was needed. Admin safety valve to switch the prompt
   * off if it proves too noisy before the thresholds are tuned.
   */
  enabled: boolean;
}

export interface CorrectionsSettings {
  /**
   * Default for the "block new notes until amended" checkbox when a reviewer
   * flags a CORRECTION. The reviewer can uncheck per flag; this only sets the
   * starting position.
   */
  blockByDefault: boolean;
  /**
   * The corrections reviewer (normally the RN supervisor). uid drives the
   * server-side notifications when a nurse amends a blocked note; name and
   * phone are DENORMALIZED display copies shown to blocked nurses on the gate
   * ("Questions? Call …") — nurses can't read staff user docs, so the
   * contact info must live in settings, which every signed-in user can read.
   */
  reviewerUid: string;
  reviewerName: string;
  reviewerPhone: string;
}

export interface ShiftChangeAlertsSettings {
  /**
   * Who is alerted (email + bell, plus a PHI-free text when they have a phone
   * on file) when a nurse answers Yes to any "since your last shift" question
   * on a progress note: hospital admission, urgent care / ER visit, or a
   * medication started / changed / stopped. Staff uids. When EMPTY the alert
   * falls back to the corrections reviewer, so it works before anyone has
   * opened this section of Settings.
   */
  recipientUids: string[];
}

/**
 * Verbal (telephone) physician orders. An order the physician has not signed
 * shows as overdue on the queue after overdueDays and rings the admin bell
 * after escalateDays; the cron re-faxes once at overdueDays. returnFax is
 * the number printed on the authentication form for the physician to fax
 * the signed copy back to (the SRFax number the portal polls); blank falls
 * back to the SRFAX_FAX_NUMBER env var.
 */
export interface VerbalOrdersSettings {
  overdueDays: number;
  escalateDays: number;
  returnFax: string;
}

/**
 * Fax Center (/admin/fax): send any PDF to a fax number through SRFax, with a
 * cover sheet, and track delivery. Off until an admin turns it on. Admins can
 * always use it once it is on; anyone else needs to be on userUids (the
 * picker offers supervisors and the virtual assistant). Every fax route
 * checks this server-side (src/lib/faxAccess.ts); hiding the nav item is
 * only the convenience half.
 */
export interface FaxSettings {
  enabled: boolean;
  userUids: string[];
  /** GAPP clients whose authorization ends within this many days, with no
   *  PPOT request sent yet this cycle, are flagged for recertification and
   *  everyone with Fax Center access is notified. */
  recertLeadDays: number;
  /** Independent PPOT follow-up thresholds. Legacy settings inherit Verbal Orders until saved. */
  ppotOverdueDays?: number;
  /** Sorted calendar-day offsets. Empty disables automatic follow-up faxes. */
  ppotFollowupDays?: number[];
  ppotEscalateDays?: number;
  /** Print the member's name and Medicaid ID (when on file) on the Appendix T
   *  identity line. Off by default: the GAPP manual (913.3) says providers
   *  cannot complete the PPOT, so turn this on only once DCH / the GAPP
   *  program confirms identity fields are acceptable. Never anything else. */
  ppotPrefillIdentity: boolean;
}

/**
 * PandaDoc tracking (webhook only; see src/lib/pandadocShared.ts). A PandaDoc
 * document is tracked when its document or template name contains one of
 * these words. Start of care packets carry client information and PandaDoc has
 * no BAA with the agency yet, so they are deliberately not tracked by default.
 */
export interface EsignSettings {
  trackKeywords: string[];
}

/**
 * EDWP Consents (/admin/edwp-consents): who besides admins may read signed
 * EDWP consent forms (client names, contact details, signatures) and email
 * the form to clients. null means "not set yet", which keeps the original
 * rule of every virtual assistant; the first save from Settings turns it into
 * an explicit list. Checked server-side on every route (edwpAccessServer.ts).
 */
export interface EdwpSettings {
  userUids: string[] | null;
}

/**
 * Support coordination agencies (NOW/COMP SC / ISC providers and case
 * management agencies). The Agency field on a client's Support coordinator
 * card picks from this list, so an agency is typed once, spelled the same
 * everywhere, and its office address comes along. Managed in Settings.
 */
export interface SupportCoordinationAgency {
  id: string;
  name: string;
  address: string;
  /** Main office line, (XXX) XXX-XXXX or blank. */
  phone: string;
  fax: string;
  /** After-hours / emergency line, e.g. a pager. */
  afterHours: string;
  notes: string;
  /** DBHDD regions (1-6) the agency serves, ascending. Empty = not recorded. */
  regions: number[];
}

/** Georgia DBHDD field office regions. */
export const DBHDD_REGIONS = [1, 2, 3, 4, 5, 6] as const;

/** "Regions 1, 3, 5, 6", "Region 1", "All regions", or '' when none are recorded. */
export function formatRegions(regions: readonly number[] | undefined): string {
  const r = (regions || []).filter((n) => (DBHDD_REGIONS as readonly number[]).includes(n));
  if (r.length === 0) return '';
  if (r.length === DBHDD_REGIONS.length) return 'All regions';
  return `${r.length === 1 ? 'Region' : 'Regions'} ${r.join(', ')}`;
}

export interface SupportCoordinationSettings {
  agencies: SupportCoordinationAgency[];
}

/**
 * Referrals and Agencies (/admin/referrals, /admin/agencies): which office
 * assistants (either role) may open them. Admins always may. Nobody else has
 * access until an admin checks them in Settings: a missing or unsaved list is
 * an empty list. Checked server-side on every referral and agency route
 * (referralAccessServer.ts).
 */
export interface ReferralAccessSettings {
  userUids: string[];
}

/**
 * Who receives the "new referral" email (website and GAPP-site referrals).
 * `emails` are typed addresses; `userUids` are office assistants switched on
 * to receive it too, at their portal sign-in address, and only while they
 * hold Referrals Access (referralEmailRecipients.ts). Before this setting
 * existed every referral went to the office inbox, which stays the default.
 */
export interface ReferralEmailsSettings {
  emails: string[];
  userUids: string[];
}

export interface ReferralConversionSettings {
  /** Individual VAs permitted to create client records from referrals. */
  userUids: string[];
  /** Explicit revocations override role-based access and VA grants. */
  excludedUserUids?: string[];
}

export interface AppSettings {
  assistantClients: AssistantClientsSettings;
  referralAccess: ReferralAccessSettings;
  referralEmails: ReferralEmailsSettings;
  /** How soon a referral with no contact counts as needing follow-up, and
   *  whether the weekday digest goes out (referralFollowUp.ts). */
  referralFollowUp: ReferralFollowUpSettings;
  referralConversion: ReferralConversionSettings;
  supportCoordination: SupportCoordinationSettings;
  verbalOrders: VerbalOrdersSettings;
  fax: FaxSettings;
  edwp: EdwpSettings;
  esign: EsignSettings;
  submissions: SubmissionsSettings;
  cosign: CosignSettings;
  patient: PatientSettings;
  vitals: VitalsSettings;
  criticalVitals: CriticalVitalsSettings;
  corrections: CorrectionsSettings;
  shiftChangeAlerts: ShiftChangeAlertsSettings;
  branding: BrandingSettings;
  emails: EmailsSettings;
  intake: IntakeSettings;
}

/**
 * Hard-coded fallbacks used whenever the Firestore doc is missing
 * (fresh install, first load) or a field is absent from it. Match the
 * values we used to hardcode at the call sites before this module
 * existed, so adopting the settings system is a behavior-preserving
 * refactor for anyone who hasn't customized.
 */
export const DEFAULT_SETTINGS: AppSettings = {
  assistantClients: { grants: [] },
  referralAccess: { userUids: [] },
  referralEmails: { emails: [DEFAULT_REFERRAL_EMAIL], userUids: [] },
  referralFollowUp: { ...DEFAULT_REFERRAL_FOLLOW_UP },
  referralConversion: { userUids: [], excludedUserUids: [] },
  supportCoordination: { agencies: [] },
  verbalOrders: { overdueDays: 14, escalateDays: 30, returnFax: '' },
  fax: { enabled: false, userUids: [], recertLeadDays: 45, ppotPrefillIdentity: false, ppotOverdueDays: 14, ppotEscalateDays: 30 },
  edwp: { userUids: null },
  esign: { trackKeywords: ['onboarding'] },
  submissions: {
    defaultSort: 'dateOfService',
    defaultDir: 'desc',
    defaultScope: 'active',
    pageSize: 25,
    rnDefaultsToNeedsCosign: true,
  },
  cosign: {
    requiredCredentials: ['HHA', 'CNA', 'LPN'],
  },
  patient: {
    allowFreeText: true,
  },
  vitals: {
    // Empty override map → use all hard-coded defaults in vitalRanges.ts.
    rangesByAgeGroup: {},
  },
  criticalVitals: {
    enabled: true,
  },
  corrections: {
    blockByDefault: true,
    reviewerUid: '',
    reviewerName: '',
    reviewerPhone: '',
  },
  shiftChangeAlerts: {
    recipientUids: [],
  },
  branding: {
    orgName: 'Heart and Soul Healthcare',
    tagline: 'Compassionate Care, Professional Excellence',
    fromEmailDisplay: 'Heart and Soul Healthcare',
  },
  emails: {
    subjects: {
      staffInviteWelcome: 'Welcome to Heart and Soul Healthcare: Set Up Your Account',
      staffInviteResend: 'Your Heart and Soul Healthcare Password Reset Link',
      emailChanged: 'Your Heart and Soul Healthcare Account Email Was Changed',
    },
    // The copy that shipped in PR #108, moved here verbatim so switching to
    // settings-driven copy changes nothing about what families receive. NOTE:
    // no em or en dashes in any of this — it goes out under the org's name, and
    // providerListContent.test.ts fails the build if one appears.
    providerList: {
      subject: 'A List of GAPP Providers for Your Family',
      phone: '(470) 635-5774',
      intro:
        'Thank you for reaching out to Heart & Soul Healthcare about {{childName}}. After reviewing your referral, we are not able to take it on at this time.',
      explainer:
        "We do not want that to slow down your search for care. Georgia Medicaid publishes an official list of approved GAPP providers, with each provider's address and phone number. You can view and download it here:",
      ctaLabel: 'View the GAPP provider list (PDF)',
      closing:
        'Coverage areas change often, so we recommend calling a few providers directly to confirm they serve your county and are accepting new clients.\n\nIf your situation changes or you have any questions, reply to this email or call us at {{phone}}. We are sorry we could not help this time, and we wish your family the very best.',
      signOff: 'Heart & Soul Healthcare',
    },
  },
  intake: {
    // H&S's service area as of July 2026 — the same 20 counties the public
    // referral form advertises (primary + extended). Skilled nursing only for
    // now; more services get checked on in /admin/settings when offered.
    counties: [
      'Barrow', 'Bartow', 'Carroll', 'Cherokee', 'Clayton', 'Cobb', 'Coweta',
      'DeKalb', 'Douglas', 'Fayette', 'Forsyth', 'Fulton', 'Gilmer', 'Gwinnett',
      'Henry', 'Newton', 'Paulding', 'Pickens', 'Rockdale', 'Spalding',
    ],
    services: ['nursing'],
  },
};

/**
 * Merge a partial settings doc (whatever's in Firestore) with the
 * hard-coded defaults. Per-leaf merge so a doc that omits a single
 * field doesn't blow away its default. Used by both the GET API and
 * the client hook.
 */
export function mergeWithDefaults(partial: unknown): AppSettings {
  const p = (partial ?? {}) as Partial<AppSettings>;
  const sub = (p.submissions ?? {}) as Partial<SubmissionsSettings>;
  const cos = (p.cosign ?? {}) as Partial<CosignSettings>;
  const pat = (p.patient ?? {}) as Partial<PatientSettings>;
  const vit = (p.vitals ?? {}) as Partial<VitalsSettings>;
  return {
    submissions: {
      defaultSort: sub.defaultSort ?? DEFAULT_SETTINGS.submissions.defaultSort,
      defaultDir: sub.defaultDir ?? DEFAULT_SETTINGS.submissions.defaultDir,
      defaultScope: sub.defaultScope ?? DEFAULT_SETTINGS.submissions.defaultScope,
      pageSize: clampPageSize(sub.pageSize ?? DEFAULT_SETTINGS.submissions.pageSize),
      rnDefaultsToNeedsCosign:
        typeof sub.rnDefaultsToNeedsCosign === 'boolean'
          ? sub.rnDefaultsToNeedsCosign
          : DEFAULT_SETTINGS.submissions.rnDefaultsToNeedsCosign,
    },
    cosign: {
      // Dedupe + filter to known credentials. An admin who somehow
      // sneaks RN in (e.g. via direct console edit) gets it stripped
      // rather than breaking the cosign logic.
      requiredCredentials: Array.isArray(cos.requiredCredentials)
        ? Array.from(
            new Set(
              cos.requiredCredentials.filter((c): c is CosignableCredential =>
                ALL_COSIGNABLE_CREDENTIALS.includes(c as CosignableCredential),
              ),
            ),
          )
        : [...DEFAULT_SETTINGS.cosign.requiredCredentials],
    },
    patient: {
      allowFreeText:
        typeof pat.allowFreeText === 'boolean'
          ? pat.allowFreeText
          : DEFAULT_SETTINGS.patient.allowFreeText,
    },
    vitals: {
      rangesByAgeGroup: sanitizeVitalOverrides(vit.rangesByAgeGroup),
    },
    criticalVitals: {
      enabled:
        typeof (p.criticalVitals as Partial<CriticalVitalsSettings> | undefined)?.enabled === 'boolean'
          ? (p.criticalVitals as CriticalVitalsSettings).enabled
          : DEFAULT_SETTINGS.criticalVitals.enabled,
    },
    corrections: mergeCorrections(p.corrections),
    shiftChangeAlerts: mergeShiftChangeAlerts(p.shiftChangeAlerts),
    verbalOrders: mergeVerbalOrders(p.verbalOrders),
    fax: mergeFax(p.fax, mergeVerbalOrders(p.verbalOrders)),
    edwp: mergeEdwp(p.edwp),
    assistantClients: mergeAssistantClients(p.assistantClients),
    referralAccess: { userUids: mergeEdwp(p.referralAccess).userUids ?? [] },
    referralEmails: mergeReferralEmails(p.referralEmails),
    referralFollowUp: mergeReferralFollowUp(p.referralFollowUp),
    referralConversion: {
      userUids: mergeEdwp(p.referralConversion).userUids ?? [],
      excludedUserUids: mergeEdwp({ userUids: (p.referralConversion as Partial<ReferralConversionSettings> | undefined)?.excludedUserUids }).userUids ?? [],
    },
    esign: mergeEsign(p.esign),
    supportCoordination: mergeSupportCoordination(p.supportCoordination),
    branding: mergeBranding(p.branding),
    emails: mergeEmails(p.emails),
    intake: mergeIntake(p.intake),
  };
}

function mergeCorrections(input: unknown): CorrectionsSettings {
  const src = (input ?? {}) as Partial<CorrectionsSettings>;
  return {
    blockByDefault:
      typeof src.blockByDefault === 'boolean'
        ? src.blockByDefault
        : DEFAULT_SETTINGS.corrections.blockByDefault,
    reviewerUid: typeof src.reviewerUid === 'string' ? src.reviewerUid.trim() : '',
    reviewerName: typeof src.reviewerName === 'string' ? src.reviewerName.trim() : '',
    reviewerPhone: typeof src.reviewerPhone === 'string' ? src.reviewerPhone.trim() : '',
  };
}

function mergeVerbalOrders(input: unknown): VerbalOrdersSettings {
  const src = (input ?? {}) as Partial<VerbalOrdersSettings>;
  const d = DEFAULT_SETTINGS.verbalOrders;
  const clampDays = (v: unknown, fallback: number) => {
    const n = typeof v === 'number' ? Math.round(v) : Number.NaN;
    return Number.isFinite(n) && n >= 1 && n <= 365 ? n : fallback;
  };
  const overdueDays = clampDays(src.overdueDays, d.overdueDays);
  const escalateDays = Math.max(overdueDays, clampDays(src.escalateDays, d.escalateDays));
  const returnFax = typeof src.returnFax === 'string' ? src.returnFax.replace(/\D/g, '').slice(-10) : '';
  return { overdueDays, escalateDays, returnFax: returnFax.length === 10 ? returnFax : '' };
}

const SC_AGENCY_MAX = 40;
const SC_TEXT_MAX: Record<Exclude<keyof SupportCoordinationAgency, 'id' | 'regions'>, number> = { name: 120, address: 200, phone: 40, fax: 40, afterHours: 60, notes: 500 };

function mergeSupportCoordination(input: unknown): SupportCoordinationSettings {
  const src = (input ?? {}) as Partial<SupportCoordinationSettings>;
  if (!Array.isArray(src.agencies)) return { agencies: [] };
  const seen = new Set<string>();
  const agencies: SupportCoordinationAgency[] = [];
  for (const raw of src.agencies) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<SupportCoordinationAgency>;
    const text = (k: keyof typeof SC_TEXT_MAX) => (typeof r[k] === 'string' ? (r[k] as string).trim().slice(0, SC_TEXT_MAX[k]) : '');
    const name = text('name');
    // Blank rows (an "Add agency" never filled in) and duplicate names drop out.
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const id = typeof r.id === 'string' && /^[a-z0-9-]{1,40}$/.test(r.id) ? r.id : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'agency';
    const regions = Array.isArray(r.regions)
      ? Array.from(new Set(r.regions.filter((n): n is number => (DBHDD_REGIONS as readonly number[]).includes(n as number)))).sort((a, b) => a - b)
      : [];
    agencies.push({ id, name, address: text('address'), phone: text('phone'), fax: text('fax'), afterHours: text('afterHours'), notes: text('notes'), regions });
    if (agencies.length >= SC_AGENCY_MAX) break;
  }
  agencies.sort((a, b) => a.name.localeCompare(b.name));
  return { agencies };
}

function mergeEsign(input: unknown): EsignSettings {
  const src = (input ?? {}) as Partial<EsignSettings>;
  if (!Array.isArray(src.trackKeywords)) return { trackKeywords: [...DEFAULT_SETTINGS.esign.trackKeywords] };
  const words = src.trackKeywords
    .filter((w): w is string => typeof w === 'string')
    .map((w) => w.trim().slice(0, 60))
    .filter(Boolean);
  return { trackKeywords: Array.from(new Set(words.map((w) => w.toLowerCase()))).slice(0, 20) };
}

function mergeReferralEmails(input: unknown): ReferralEmailsSettings {
  const src = (input ?? {}) as Partial<ReferralEmailsSettings>;
  // Not saved yet: the office inbox, as before the setting existed.
  const emails = Array.isArray(src.emails) ? normalizeEmailList(src.emails) : [DEFAULT_REFERRAL_EMAIL];
  return {
    emails: emails.length > 0 ? emails : [DEFAULT_REFERRAL_EMAIL],
    userUids: mergeEdwp({ userUids: src.userUids }).userUids ?? [],
  };
}

function mergeEdwp(input: unknown): EdwpSettings {
  const src = (input ?? {}) as Partial<EdwpSettings>;
  if (!Array.isArray(src.userUids)) return { userUids: null };
  const uids = src.userUids.filter((u): u is string => typeof u === 'string').map((u) => u.trim()).filter(Boolean);
  return { userUids: Array.from(new Set(uids)) };
}

function mergeFax(input: unknown, legacy: VerbalOrdersSettings): FaxSettings {
  const src = (input ?? {}) as Partial<FaxSettings>;
  const uids = Array.isArray(src.userUids)
    ? src.userUids.filter((u): u is string => typeof u === 'string').map((u) => u.trim()).filter(Boolean)
    : [];
  const lead = typeof src.recertLeadDays === 'number' ? Math.round(src.recertLeadDays) : Number.NaN;
  return {
    enabled: src.enabled === true,
    userUids: Array.from(new Set(uids)),
    recertLeadDays: Number.isFinite(lead) && lead >= 7 && lead <= 180 ? lead : DEFAULT_SETTINGS.fax.recertLeadDays,
    ppotPrefillIdentity: src.ppotPrefillIdentity === true,
    ...(validPpotSchedule(src.ppotFollowupDays) ? { ppotFollowupDays: src.ppotFollowupDays } : {}),
    ppotOverdueDays: Number.isInteger(src.ppotOverdueDays) && src.ppotOverdueDays! >= 1 && src.ppotOverdueDays! <= 365 ? src.ppotOverdueDays : legacy.overdueDays,
    ppotEscalateDays: Number.isInteger(src.ppotEscalateDays) && src.ppotEscalateDays! >= 1 && src.ppotEscalateDays! <= 365 ? src.ppotEscalateDays : legacy.escalateDays,
  };
}

function mergeShiftChangeAlerts(input: unknown): ShiftChangeAlertsSettings {
  const src = (input ?? {}) as Partial<ShiftChangeAlertsSettings>;
  const uids = Array.isArray(src.recipientUids)
    ? src.recipientUids.filter((u): u is string => typeof u === 'string').map((u) => u.trim()).filter(Boolean)
    : [];
  return { recipientUids: Array.from(new Set(uids)) };
}

function mergeIntake(input: unknown): IntakeSettings {
  const src = (input ?? {}) as Partial<IntakeSettings>;
  // An explicitly-saved empty array is respected (it means "nothing right
  // now"); a missing field falls back to the defaults. Entries are normalized
  // against the canonical lists so garbage can't reach the fit logic.
  const counties = Array.isArray(src.counties)
    ? [...new Set(src.counties.map((c) => normalizeCounty(c)).filter((c): c is string => c !== null))].sort()
    : [...DEFAULT_SETTINGS.intake.counties];
  const services = Array.isArray(src.services)
    ? SERVICE_KEYS.filter((k) => (src.services as string[]).includes(k))
    : [...DEFAULT_SETTINGS.intake.services];
  return { counties, services };
}

function mergeBranding(input: unknown): BrandingSettings {
  const src = (input ?? {}) as Partial<BrandingSettings>;
  return {
    orgName:
      typeof src.orgName === 'string' && src.orgName.trim()
        ? src.orgName.trim()
        : DEFAULT_SETTINGS.branding.orgName,
    tagline:
      typeof src.tagline === 'string' ? src.tagline : DEFAULT_SETTINGS.branding.tagline,
    fromEmailDisplay:
      typeof src.fromEmailDisplay === 'string'
        ? src.fromEmailDisplay
        : DEFAULT_SETTINGS.branding.fromEmailDisplay,
  };
}

function mergeEmails(input: unknown): EmailsSettings {
  const src = (input ?? {}) as Partial<EmailsSettings>;
  const subs = (src.subjects ?? {}) as Partial<EmailsSubjects>;
  return {
    subjects: {
      staffInviteWelcome:
        typeof subs.staffInviteWelcome === 'string' && subs.staffInviteWelcome.trim()
          ? subs.staffInviteWelcome.trim()
          : DEFAULT_SETTINGS.emails.subjects.staffInviteWelcome,
      staffInviteResend:
        typeof subs.staffInviteResend === 'string' && subs.staffInviteResend.trim()
          ? subs.staffInviteResend.trim()
          : DEFAULT_SETTINGS.emails.subjects.staffInviteResend,
      emailChanged:
        typeof subs.emailChanged === 'string' && subs.emailChanged.trim()
          ? subs.emailChanged.trim()
          : DEFAULT_SETTINGS.emails.subjects.emailChanged,
    },
    providerList: mergeProviderListEmail(src.providerList),
  };
}

/** Field-by-field fallback so a partially-saved doc can't blank out the email. */
function mergeProviderListEmail(input: unknown): ProviderListEmailSettings {
  const src = (input ?? {}) as Partial<ProviderListEmailSettings>;
  const def = DEFAULT_SETTINGS.emails.providerList;
  const pick = (key: keyof ProviderListEmailSettings): string => {
    const v = src[key];
    return typeof v === 'string' && v.trim() ? v : def[key];
  };
  return {
    subject: pick('subject'),
    phone: pick('phone'),
    intro: pick('intro'),
    explainer: pick('explainer'),
    ctaLabel: pick('ctaLabel'),
    closing: pick('closing'),
    signOff: pick('signOff'),
  };
}

/**
 * Sanitize the vital-range overrides coming out of Firestore. Drops
 * unknown age groups, unknown vital keys, and any pair where low/high
 * isn't a finite number or low > high. Defensive — we'd rather use
 * the hard-coded default than feed garbage into the form's real-time
 * alerts.
 */
function sanitizeVitalOverrides(input: unknown): VitalRangesOverride {
  if (!input || typeof input !== 'object') return {};
  const src = input as Record<string, unknown>;
  const out: VitalRangesOverride = {};
  for (const group of ALL_VITAL_AGE_GROUPS) {
    const groupSrc = src[group];
    if (!groupSrc || typeof groupSrc !== 'object') continue;
    const groupMap = groupSrc as Record<string, unknown>;
    const cleanedGroup: { [V in VitalRangeKey]?: VitalRangePair } = {};
    let hasAny = false;
    for (const vital of ALL_VITAL_RANGE_KEYS) {
      const pair = groupMap[vital];
      if (!pair || typeof pair !== 'object') continue;
      const p = pair as { low?: unknown; high?: unknown };
      if (
        typeof p.low === 'number' &&
        typeof p.high === 'number' &&
        Number.isFinite(p.low) &&
        Number.isFinite(p.high) &&
        p.low <= p.high
      ) {
        cleanedGroup[vital] = { low: p.low, high: p.high };
        hasAny = true;
      }
    }
    if (hasAny) out[group] = cleanedGroup;
  }
  return out;
}

const VALID_SORT_KEYS: readonly SubmissionsSortKey[] = [
  'submittedAt',
  'dateOfService',
  'clientName',
  'nurseName',
];
const VALID_SORT_DIRS: readonly SubmissionsSortDir[] = ['asc', 'desc'];
const VALID_SCOPES: readonly SubmissionsScope[] = ['active', 'archived', 'all', 'team'];

/**
 * Validate a settings payload coming from the admin form / API body.
 * Returns the cleaned-and-merged shape or throws a SettingsValidationError
 * with the first offending field. Server-side guard so a malformed PUT
 * can't corrupt the doc.
 */
export class SettingsValidationError extends Error {
  constructor(public field: string, message: string) {
    super(message);
    this.name = 'SettingsValidationError';
  }
}

export function validateSettings(payload: unknown): AppSettings {
  const p = (payload ?? {}) as Partial<AppSettings>;
  const sub = (p.submissions ?? {}) as Partial<SubmissionsSettings>;
  const cos = (p.cosign ?? {}) as Partial<CosignSettings>;
  const pat = (p.patient ?? {}) as Partial<PatientSettings>;
  const vit = (p.vitals ?? {}) as Partial<VitalsSettings>;
  const sca = (p.shiftChangeAlerts ?? {}) as Partial<ShiftChangeAlertsSettings>;
  const fax = (p.fax ?? {}) as Partial<FaxSettings>;
  const esign = (p.esign ?? {}) as Partial<EsignSettings>;
  const scs = (p.supportCoordination ?? {}) as Partial<SupportCoordinationSettings>;
  if (scs.agencies !== undefined) {
    if (!Array.isArray(scs.agencies)) throw new SettingsValidationError('supportCoordination.agencies', 'Agencies must be a list.');
    const names = new Set<string>();
    scs.agencies.forEach((raw, i) => {
      const r = (raw ?? {}) as Partial<SupportCoordinationAgency>;
      const name = typeof r.name === 'string' ? r.name.trim() : '';
      const hasOther = ['address', 'phone', 'fax', 'afterHours', 'notes'].some((k) => typeof (r as Record<string, unknown>)[k] === 'string' && ((r as Record<string, string>)[k]).trim());
      if (!name && hasOther) throw new SettingsValidationError(`supportCoordination.agencies.${i}.name`, 'Enter the agency name, or remove this row.');
      if (name && names.has(name.toLowerCase())) throw new SettingsValidationError(`supportCoordination.agencies.${i}.name`, 'This agency is already on the list.');
      if (name) names.add(name.toLowerCase());
      if (r.regions !== undefined && (!Array.isArray(r.regions) || r.regions.some((n) => !(DBHDD_REGIONS as readonly number[]).includes(n as number)))) {
        throw new SettingsValidationError(`supportCoordination.agencies.${i}.regions`, 'Regions must be numbers 1 through 6.');
      }
    });
  }
  if (
    esign.trackKeywords !== undefined &&
    (!Array.isArray(esign.trackKeywords) || esign.trackKeywords.some((w) => typeof w !== 'string'))
  ) {
    throw new SettingsValidationError('esign.trackKeywords', 'trackKeywords must be a list of words.');
  }

  if (p.assistantClients !== undefined) {
    const grants = (p.assistantClients as Partial<AssistantClientsSettings> | null)?.grants;
    if (!Array.isArray(grants) || !grants.every(isAssistantClientGrant)
        || new Set(grants.map((g) => g.uid.trim())).size !== grants.length) {
      throw new SettingsValidationError('assistantClients.grants', 'Choose a valid, unique assistant and client scope for each grant.');
    }
  }

  const referralConversion = (p.referralConversion ?? {}) as Partial<ReferralConversionSettings>;
  if (referralConversion.excludedUserUids !== undefined &&
      (!Array.isArray(referralConversion.excludedUserUids) || referralConversion.excludedUserUids.some((u) => typeof u !== 'string'))) {
    throw new SettingsValidationError('referralConversion.excludedUserUids', 'Choose staff members for referral client creation.');
  }
  if (referralConversion.userUids !== undefined &&
      (!Array.isArray(referralConversion.userUids) || referralConversion.userUids.some((u) => typeof u !== 'string'))) {
    throw new SettingsValidationError('referralConversion.userUids', 'Choose staff members for referral client creation.');
  }

  const referralAccess = (p.referralAccess ?? {}) as Partial<ReferralAccessSettings>;
  if (
    referralAccess.userUids !== undefined &&
    referralAccess.userUids !== null &&
    (!Array.isArray(referralAccess.userUids) || referralAccess.userUids.some((u) => typeof u !== 'string'))
  ) {
    throw new SettingsValidationError('referralAccess.userUids', 'Choose staff members for referrals access.');
  }

  const referralEmails = (p.referralEmails ?? {}) as Partial<ReferralEmailsSettings>;
  if (referralEmails.emails !== undefined) {
    const list = referralEmails.emails;
    if (!Array.isArray(list) || list.length === 0) {
      throw new SettingsValidationError('referralEmails.emails', 'Add at least one email address for new referrals.');
    }
    if (list.length > MAX_REFERRAL_EMAILS) {
      throw new SettingsValidationError('referralEmails.emails', `Keep the list to ${MAX_REFERRAL_EMAILS} email addresses or fewer.`);
    }
    const bad = list.find((e) => !isValidEmailAddress(e));
    if (bad !== undefined) {
      throw new SettingsValidationError('referralEmails.emails', `"${String(bad)}" is not a valid email address.`);
    }
  }
  if (
    referralEmails.userUids !== undefined &&
    (!Array.isArray(referralEmails.userUids) || referralEmails.userUids.some((u) => typeof u !== 'string'))
  ) {
    throw new SettingsValidationError('referralEmails.userUids', 'Choose staff members for referral emails.');
  }

  const referralFollowUp = (p.referralFollowUp ?? {}) as Partial<ReferralFollowUpSettings>;
  for (const field of ['firstContactDays', 'quietDays'] as const) {
    const v = referralFollowUp[field];
    if (v !== undefined && !(Number.isInteger(v) && v >= 1 && v <= REFERRAL_FOLLOW_UP_MAX_DAYS)) {
      throw new SettingsValidationError(`referralFollowUp.${field}`, `Enter a whole number of business days from 1 to ${REFERRAL_FOLLOW_UP_MAX_DAYS}.`);
    }
  }
  if (referralFollowUp.digest !== undefined && typeof referralFollowUp.digest !== 'boolean') {
    throw new SettingsValidationError('referralFollowUp.digest', 'Choose whether the daily follow-up digest is on.');
  }

  const edwp = (p.edwp ?? {}) as Partial<EdwpSettings>;
  if (
    edwp.userUids !== undefined &&
    edwp.userUids !== null &&
    (!Array.isArray(edwp.userUids) || edwp.userUids.some((u) => typeof u !== 'string'))
  ) {
    throw new SettingsValidationError('edwp.userUids', 'edwp.userUids must be a list of staff uids.');
  }

  if (fax.ppotFollowupDays !== undefined && !validPpotSchedule(fax.ppotFollowupDays)) throw new SettingsValidationError('fax.ppotFollowupDays', 'Enter up to 12 unique days in increasing order, from 1 to 365.');
  for (const field of ['ppotOverdueDays', 'ppotEscalateDays'] as const) {
    const value = fax[field];
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 365)) throw new SettingsValidationError(`fax.${field}`, 'Enter a whole number of days from 1 to 365.');
  }
  if (fax.ppotFollowupDays === undefined && fax.ppotOverdueDays !== undefined && fax.ppotEscalateDays !== undefined && fax.ppotEscalateDays < fax.ppotOverdueDays) throw new SettingsValidationError('fax.ppotEscalateDays', 'Escalation must come at or after the PPOT follow-up.');
  if (fax.ppotPrefillIdentity !== undefined && typeof fax.ppotPrefillIdentity !== 'boolean') {
    throw new SettingsValidationError('fax.ppotPrefillIdentity', 'fax.ppotPrefillIdentity must be true or false.');
  }
  if (fax.enabled !== undefined && typeof fax.enabled !== 'boolean') {
    throw new SettingsValidationError('fax.enabled', 'fax.enabled must be true or false.');
  }
  if (
    fax.userUids !== undefined &&
    (!Array.isArray(fax.userUids) || fax.userUids.some((u) => typeof u !== 'string'))
  ) {
    throw new SettingsValidationError('fax.userUids', 'fax.userUids must be an array of staff uids.');
  }
  if (
    fax.recertLeadDays !== undefined &&
    (typeof fax.recertLeadDays !== 'number' || !Number.isFinite(fax.recertLeadDays) || fax.recertLeadDays < 7 || fax.recertLeadDays > 180)
  ) {
    throw new SettingsValidationError('fax.recertLeadDays', 'Enter a whole number of days from 7 to 180.');
  }

  if (
    sca.recipientUids !== undefined &&
    (!Array.isArray(sca.recipientUids) || sca.recipientUids.some((u) => typeof u !== 'string'))
  ) {
    throw new SettingsValidationError(
      'shiftChangeAlerts.recipientUids',
      'recipientUids must be an array of staff uids.',
    );
  }

  if (sub.defaultSort !== undefined && !VALID_SORT_KEYS.includes(sub.defaultSort)) {
    throw new SettingsValidationError('submissions.defaultSort', 'Invalid sort key.');
  }
  if (sub.defaultDir !== undefined && !VALID_SORT_DIRS.includes(sub.defaultDir)) {
    throw new SettingsValidationError('submissions.defaultDir', 'Invalid sort direction.');
  }
  if (sub.defaultScope !== undefined && !VALID_SCOPES.includes(sub.defaultScope)) {
    throw new SettingsValidationError('submissions.defaultScope', 'Invalid scope.');
  }
  if (sub.pageSize !== undefined && (typeof sub.pageSize !== 'number' || !Number.isFinite(sub.pageSize))) {
    throw new SettingsValidationError('submissions.pageSize', 'pageSize must be a number.');
  }
  if (
    sub.rnDefaultsToNeedsCosign !== undefined &&
    typeof sub.rnDefaultsToNeedsCosign !== 'boolean'
  ) {
    throw new SettingsValidationError(
      'submissions.rnDefaultsToNeedsCosign',
      'rnDefaultsToNeedsCosign must be true or false.',
    );
  }

  if (cos.requiredCredentials !== undefined) {
    if (!Array.isArray(cos.requiredCredentials)) {
      throw new SettingsValidationError(
        'cosign.requiredCredentials',
        'requiredCredentials must be an array.',
      );
    }
    for (const c of cos.requiredCredentials) {
      if (!ALL_COSIGNABLE_CREDENTIALS.includes(c as CosignableCredential)) {
        throw new SettingsValidationError(
          'cosign.requiredCredentials',
          `Invalid credential "${String(c)}". Allowed: ${ALL_COSIGNABLE_CREDENTIALS.join(', ')}.`,
        );
      }
    }
  }

  if (pat.allowFreeText !== undefined && typeof pat.allowFreeText !== 'boolean') {
    throw new SettingsValidationError(
      'patient.allowFreeText',
      'allowFreeText must be true or false.',
    );
  }

  if (vit.rangesByAgeGroup !== undefined) {
    if (typeof vit.rangesByAgeGroup !== 'object' || vit.rangesByAgeGroup === null) {
      throw new SettingsValidationError(
        'vitals.rangesByAgeGroup',
        'rangesByAgeGroup must be an object.',
      );
    }
    // Per-leaf checks: every supplied low/high must be a finite number
    // with low ≤ high. sanitizeVitalOverrides will silently drop bad
    // pairs from Firestore data, but explicit PUTs should fail loudly
    // so the admin notices their typo.
    for (const [groupKey, groupVal] of Object.entries(vit.rangesByAgeGroup)) {
      if (!ALL_VITAL_AGE_GROUPS.includes(groupKey as VitalAgeGroupKey)) {
        throw new SettingsValidationError(
          `vitals.rangesByAgeGroup.${groupKey}`,
          `Unknown age group "${groupKey}".`,
        );
      }
      if (!groupVal || typeof groupVal !== 'object') {
        throw new SettingsValidationError(
          `vitals.rangesByAgeGroup.${groupKey}`,
          'Age group entry must be an object.',
        );
      }
      for (const [vitalKey, pair] of Object.entries(groupVal as Record<string, unknown>)) {
        if (!ALL_VITAL_RANGE_KEYS.includes(vitalKey as VitalRangeKey)) {
          throw new SettingsValidationError(
            `vitals.rangesByAgeGroup.${groupKey}.${vitalKey}`,
            `Unknown vital "${vitalKey}".`,
          );
        }
        if (!pair || typeof pair !== 'object') {
          throw new SettingsValidationError(
            `vitals.rangesByAgeGroup.${groupKey}.${vitalKey}`,
            'Range must be { low, high }.',
          );
        }
        const p = pair as { low?: unknown; high?: unknown };
        if (
          typeof p.low !== 'number' ||
          typeof p.high !== 'number' ||
          !Number.isFinite(p.low) ||
          !Number.isFinite(p.high)
        ) {
          throw new SettingsValidationError(
            `vitals.rangesByAgeGroup.${groupKey}.${vitalKey}`,
            'low and high must both be finite numbers.',
          );
        }
        if (p.low > p.high) {
          throw new SettingsValidationError(
            `vitals.rangesByAgeGroup.${groupKey}.${vitalKey}`,
            `low (${p.low}) cannot exceed high (${p.high}).`,
          );
        }
      }
    }
  }

  if (p.branding !== undefined) {
    const b = p.branding as Partial<BrandingSettings>;
    if (b.orgName !== undefined) {
      if (typeof b.orgName !== 'string') {
        throw new SettingsValidationError('branding.orgName', 'orgName must be a string.');
      }
      if (b.orgName.trim() === '') {
        throw new SettingsValidationError('branding.orgName', 'orgName cannot be empty.');
      }
      if (b.orgName.length > 80) {
        throw new SettingsValidationError('branding.orgName', 'orgName is too long (max 80 chars).');
      }
    }
    if (b.tagline !== undefined && typeof b.tagline !== 'string') {
      throw new SettingsValidationError('branding.tagline', 'tagline must be a string.');
    }
    if (b.tagline !== undefined && b.tagline.length > 120) {
      throw new SettingsValidationError('branding.tagline', 'tagline is too long (max 120 chars).');
    }
    if (b.fromEmailDisplay !== undefined && typeof b.fromEmailDisplay !== 'string') {
      throw new SettingsValidationError(
        'branding.fromEmailDisplay',
        'fromEmailDisplay must be a string.',
      );
    }
    if (b.fromEmailDisplay !== undefined && b.fromEmailDisplay.length > 80) {
      throw new SettingsValidationError(
        'branding.fromEmailDisplay',
        'fromEmailDisplay is too long (max 80 chars).',
      );
    }
  }

  if (p.intake !== undefined) {
    const i = p.intake as Partial<IntakeSettings>;
    if (i.counties !== undefined) {
      if (!Array.isArray(i.counties)) {
        throw new SettingsValidationError('intake.counties', 'counties must be an array.');
      }
      for (const c of i.counties) {
        if (typeof c !== 'string' || normalizeCounty(c) === null) {
          throw new SettingsValidationError(
            'intake.counties',
            `"${String(c)}" is not a Georgia county.`,
          );
        }
      }
    }
    if (i.services !== undefined) {
      if (!Array.isArray(i.services)) {
        throw new SettingsValidationError('intake.services', 'services must be an array.');
      }
      for (const s of i.services) {
        if (!SERVICE_KEYS.includes(s as GappServiceKey)) {
          throw new SettingsValidationError(
            'intake.services',
            `Invalid service "${String(s)}". Allowed: ${SERVICE_KEYS.join(', ')}.`,
          );
        }
      }
    }
  }

  if (p.emails !== undefined) {
    const e = p.emails as Partial<EmailsSettings>;
    if (e.subjects !== undefined) {
      const subs = e.subjects as Partial<EmailsSubjects>;
      for (const key of ['staffInviteWelcome', 'staffInviteResend', 'emailChanged'] as const) {
        const v = subs[key];
        if (v !== undefined) {
          if (typeof v !== 'string') {
            throw new SettingsValidationError(`emails.subjects.${key}`, `${key} must be a string.`);
          }
          if (v.trim() === '') {
            throw new SettingsValidationError(`emails.subjects.${key}`, `${key} cannot be empty.`);
          }
          if (v.length > 200) {
            throw new SettingsValidationError(
              `emails.subjects.${key}`,
              `${key} is too long (max 200 chars).`,
            );
          }
        }
      }
    }
    if (e.providerList !== undefined) {
      const pl = e.providerList as Partial<ProviderListEmailSettings>;
      // Generous caps: this is prose an admin writes, and the only real risk is
      // an accidental paste of something enormous.
      const LIMITS: Record<keyof ProviderListEmailSettings, number> = {
        subject: 200, phone: 40, ctaLabel: 80, signOff: 120,
        intro: 2000, explainer: 2000, closing: 2000,
      };
      for (const key of Object.keys(LIMITS) as (keyof ProviderListEmailSettings)[]) {
        const v = pl[key];
        if (v === undefined) continue;
        if (typeof v !== 'string') {
          throw new SettingsValidationError(`emails.providerList.${key}`, `${key} must be a string.`);
        }
        if (v.trim() === '') {
          throw new SettingsValidationError(`emails.providerList.${key}`, `${key} cannot be empty.`);
        }
        if (v.length > LIMITS[key]) {
          throw new SettingsValidationError(
            `emails.providerList.${key}`,
            `${key} is too long (max ${LIMITS[key]} chars).`,
          );
        }
      }
      // Subject lines travel unencrypted through mail servers and show up in
      // notification previews, so the child's name must never go there.
      if (typeof pl.subject === 'string' && /\{\{\s*childName\s*\}\}/.test(pl.subject)) {
        throw new SettingsValidationError(
          'emails.providerList.subject',
          'The subject cannot include {{childName}} — subject lines must stay free of client names.',
        );
      }
    }
  }

  return mergeWithDefaults(p);
}

function clampPageSize(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.submissions.pageSize;
  return Math.max(5, Math.min(100, Math.round(n)));
}
