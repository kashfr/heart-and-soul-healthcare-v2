'use client';

import { isAssistantRole, roleLabel } from '@/lib/roles';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { AssistantClientAccessSettings } from '@/components/AssistantClientAccessSettings';
import { canCreateClientFromReferral, canViewReferrals } from '@/lib/referralPermissions';
import { canReceiveReferralEmails, isValidEmailAddress, MAX_REFERRAL_EMAILS } from '@/lib/referralEmailRecipients';
import { REFERRAL_FOLLOW_UP_MAX_DAYS } from '@/lib/referralFollowUp';
import type { Role } from '@/lib/auth';
import { validPpotSchedule } from '@/lib/ppotSchedule';
import { useEffect, useState } from 'react';
import { btn, btnDanger, btnPrimary, btnSm } from '@/components/buttons';
import Link from 'next/link';
import layout from '../Worklist.module.css';
import styles from './Settings.module.css';
import { ArrowRight, ChevronDown, Save, RotateCcw, Plus, X, Eye, Send } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { authedFetch } from '@/lib/authedFetch';
import { formatUSPhone, formatUSPhoneExt } from '@/lib/phone';
import { escortToField, FieldError, firstErrorKey, FIELD_ERROR_STYLE } from '@/lib/formEscort';
import {
  DEFAULT_SETTINGS,
  ALL_COSIGNABLE_CREDENTIALS,
  ALL_VITAL_AGE_GROUPS,
  ALL_VITAL_RANGE_KEYS,
  RN_COSIGN_SESSION_KEY,
  DBHDD_REGIONS,
  type AppSettings,
  type SubmissionsSortKey,
  type SubmissionsSortDir,
  type SubmissionsScope,
  type CosignableCredential,
  type VitalAgeGroupKey,
  type VitalRangeKey,
  type VitalRangePair,
  type ProviderListEmailSettings,
} from '@/lib/settings';
import { buildProviderListEmail, findDashFields } from '@/lib/emails/providerListContent';
import { getDefaultVitalRange } from '@/lib/vitalRanges';
import { GA_COUNTIES, GAPP_SERVICES, normalizeCounty, type GappServiceKey } from '@/lib/georgia';

const SETTINGS_GROUPS = ['Clinical work', 'Intake & access', 'Office & billing'] as const;
type SettingsGroup = typeof SETTINGS_GROUPS[number];

/** Dotted settings path -> DOM id for the escort. */
const settingsFieldId = (key: string) => `settings-${key.replace(/[^A-Za-z0-9]+/g, '-')}`;

const isWholeNumberBetween = (n: unknown, lo: number, hi: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

/**
 * Client-side mirror of validateSettings (src/lib/settings.ts) for the rules an
 * admin can actually trip from this page, keyed by the same dotted field paths
 * the server returns in its { error, field } response. Built in page order so
 * the first key is the topmost problem.
 */
function validateSettingsDraft(d: AppSettings): Record<string, string> {
  const errs: Record<string, string> = {};
  if (d.assistantClients.grants.some((g) => g.scope !== 'all' && g.programs.length === 0)) {
    errs['assistantClients.grants'] = 'Choose All Clients or at least one client group for each assistant with client access.';
  }
  if (d.referralEmails.emails.length === 0) {
    errs['referralEmails.emails'] = 'Add at least one email address for new referrals.';
  }
  for (const key of ['firstContactDays', 'quietDays'] as const) {
    if (!isWholeNumberBetween(d.referralFollowUp[key], 1, REFERRAL_FOLLOW_UP_MAX_DAYS)) errs[`referralFollowUp.${key}`] = `Enter a whole number of business days from 1 to ${REFERRAL_FOLLOW_UP_MAX_DAYS}.`;
  }
  if (!isWholeNumberBetween(d.submissions.pageSize, 5, 100)) {
    errs['submissions.pageSize'] = 'Enter a whole number of rows between 5 and 100.';
  }
  for (const key of ['ppotOverdueDays', 'ppotEscalateDays'] as const) {
    if (!isWholeNumberBetween(d.fax[key] ?? d.verbalOrders[key === 'ppotOverdueDays' ? 'overdueDays' : 'escalateDays'], 1, 365)) errs[`fax.${key}`] = 'Enter a whole number of days from 1 to 365.';
  }
  if (d.fax.ppotFollowupDays !== undefined && !validPpotSchedule(d.fax.ppotFollowupDays)) errs['fax.ppotFollowupDays'] = 'Enter up to 12 unique days in increasing order, from 1 to 365.';
  if (d.fax.ppotFollowupDays === undefined && (d.fax.ppotEscalateDays ?? d.verbalOrders.escalateDays) < (d.fax.ppotOverdueDays ?? d.verbalOrders.overdueDays)) errs['fax.ppotEscalateDays'] = 'Escalation must come at or after the PPOT follow-up.';
  const vo = d.verbalOrders;
  if (!isWholeNumberBetween(vo.overdueDays, 1, 365)) {
    errs['verbalOrders.overdueDays'] = 'Enter a whole number of days from 1 to 365.';
  }
  if (!isWholeNumberBetween(vo.escalateDays, 1, 365)) {
    errs['verbalOrders.escalateDays'] = 'Enter a whole number of days from 1 to 365.';
  } else if (isWholeNumberBetween(vo.overdueDays, 1, 365) && vo.escalateDays < vo.overdueDays) {
    errs['verbalOrders.escalateDays'] = `Escalation must come at or after the overdue mark (${vo.overdueDays} days).`;
  }
  if (!isWholeNumberBetween(d.fax.recertLeadDays, 7, 180)) {
    errs['fax.recertLeadDays'] = 'Enter a whole number of days from 7 to 180.';
  }
  if (vo.returnFax && !/^\d{10}$/.test(vo.returnFax)) {
    errs['verbalOrders.returnFax'] = 'Enter a 10-digit fax number, or leave it blank to use the portal\'s SRFax number.';
  }
  for (const group of ALL_VITAL_AGE_GROUPS) {
    const overrides = d.vitals.rangesByAgeGroup[group];
    if (!overrides) continue;
    for (const vital of ALL_VITAL_RANGE_KEYS) {
      const pair = overrides[vital];
      if (!pair) continue;
      const key = `vitals.rangesByAgeGroup.${group}.${vital}`;
      if (!Number.isFinite(pair.low) || !Number.isFinite(pair.high)) {
        errs[key] = `Enter both a low and a high number for ${VITAL_LABELS[vital]}.`;
      } else if (pair.low > pair.high) {
        errs[key] = `The ${VITAL_LABELS[vital]} low (${pair.low}) cannot be higher than the high (${pair.high}).`;
      }
    }
  }
  if (!d.branding.orgName.trim()) errs['branding.orgName'] = 'Enter the organization name. It appears on every PDF and email.';
  else if (d.branding.orgName.length > 80) errs['branding.orgName'] = 'Keep the organization name to 80 characters.';
  if (d.branding.tagline.length > 120) errs['branding.tagline'] = 'Keep the tagline to 120 characters.';
  if (d.branding.fromEmailDisplay.length > 80) errs['branding.fromEmailDisplay'] = 'Keep the from-email display name to 80 characters.';
  const SUBJECT_LABELS: Record<keyof AppSettings['emails']['subjects'], string> = {
    staffInviteWelcome: 'staff invite (welcome)',
    staffInviteResend: 'staff invite (resend)',
    emailChanged: 'email-changed notice',
  };
  for (const key of Object.keys(SUBJECT_LABELS) as (keyof AppSettings['emails']['subjects'])[]) {
    const v = d.emails.subjects[key];
    if (!v.trim()) errs[`emails.subjects.${key}`] = `Enter a subject line for the ${SUBJECT_LABELS[key]} email.`;
    else if (v.length > 200) errs[`emails.subjects.${key}`] = 'Keep the subject line to 200 characters.';
  }
  const PL_LABELS: Record<keyof ProviderListEmailSettings, string> = {
    subject: 'subject', phone: 'callback number', intro: 'opening', explainer: 'list introduction',
    ctaLabel: 'button label', closing: 'closing', signOff: 'sign-off',
  };
  const PL_LIMITS: Record<keyof ProviderListEmailSettings, number> = {
    subject: 200, phone: 40, ctaLabel: 80, signOff: 120, intro: 2000, explainer: 2000, closing: 2000,
  };
  for (const key of ['subject', 'phone', 'intro', 'explainer', 'ctaLabel', 'closing', 'signOff'] as (keyof ProviderListEmailSettings)[]) {
    const v = d.emails.providerList[key];
    const path = `emails.providerList.${key}`;
    if (!v.trim()) errs[path] = `Enter the ${PL_LABELS[key]}. This email cannot go out with it blank.`;
    else if (v.length > PL_LIMITS[key]) errs[path] = `Keep the ${PL_LABELS[key]} to ${PL_LIMITS[key]} characters.`;
    else if (key === 'subject' && /\{\{\s*childName\s*\}\}/.test(v)) errs[path] = 'The subject cannot include {{childName}}. Subject lines must stay free of client names.';
  }
  return errs;
}

function formatPpotDays(fax: AppSettings['fax']) {
  return (fax.ppotFollowupDays ?? [fax.ppotOverdueDays ?? 14]).join(', ');
}

export default function AdminSettingsPage() {
  const { role, loading: authLoading } = useAuth();
  const { settings, ready, refresh } = useSettings();

  const [draft, setDraft] = useState<AppSettings>(settings);
  const [ppotScheduleText, setPpotScheduleText] = useState(formatPpotDays(settings.fax));
  const [saving, setSaving] = useState(false);
  // Staff list for the corrections-reviewer picker (a dropdown, deliberately
  // NOT a raw uid input — a mistyped uid would silently break notifications).
  const [reviewerOptions, setReviewerOptions] = useState<
    Array<{ uid: string; displayName: string; role: string; credential: string; phone: string }>
  >([]);
  const [activeGroup, setActiveGroup] = useState<SettingsGroup>('Clinical work');
  const inGroup = (group: SettingsGroup) => ({ group, hidden: group !== activeGroup });
  const [referralOptions, setReferralOptions] = useState<Array<{ uid: string; displayName: string; role: Role }>>([]);
  // Fax Center has its own role policy; keep its picker separate.
  const [faxOptions, setFaxOptions] = useState<Array<{ uid: string; displayName: string; role: string }>>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await authedFetch('/api/admin/users');
        if (!res.ok) return;
        const data = (await res.json()) as {
          users?: Array<{ uid: string; displayName?: string; role?: string; credential?: string; phone?: string; active?: boolean }>;
        };
        if (cancelled || !Array.isArray(data.users)) return;
        // Reviewer population = who may flag/resolve corrections: admins,
        // supervisors, and RNs. Active accounts only.
        const opts = data.users
          .filter((u) => u.active !== false)
          .filter((u) => u.role === 'admin' || u.role === 'supervisor' || u.credential === 'RN')
          .map((u) => ({
            uid: u.uid,
            displayName: u.displayName || '(no name)',
            role: u.role || '',
            credential: u.credential || '',
            phone: u.phone || '',
          }))
          .sort((a, b) => a.displayName.localeCompare(b.displayName));
        setReviewerOptions(opts);
        setReferralOptions(
          data.users
            .filter((u) => u.active !== false && ['admin', 'supervisor', 'va', 'assistant'].includes(u.role || ''))
            .map((u) => ({ uid: u.uid, displayName: u.displayName || '(no name)', role: u.role as Role }))
            .sort((a, b) => a.displayName.localeCompare(b.displayName)),
        );
        setFaxOptions(
          data.users
            .filter((u) => u.active !== false && (u.role === 'supervisor' || isAssistantRole(u.role)))
            .map((u) => ({ uid: u.uid, displayName: u.displayName || '(no name)', role: u.role || '' }))
            .sort((a, b) => a.displayName.localeCompare(b.displayName)),
        );
      } catch {
        // Picker degrades to a read-only summary; the saved value is untouched.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  // Staging input for the intake service-area county picker.
  const [countyInput, setCountyInput] = useState('');
  // Staging input for the Referral Emails address list.
  const [referralEmailInput, setReferralEmailInput] = useState('');
  // Provider-list email: preview visibility + test-send state.
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Keep the draft in sync with the live settings until the user
  // starts editing. Once they make a change, the dirty draft "wins"
  // and we don't clobber their input on a background refresh.
  const [dirty, setDirty] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    if (!dirty) { setDraft(settings); setPpotScheduleText(formatPpotDays(settings.fax)); }
  }, [settings, dirty]);

  // Wait for the SAVED settings before showing the form. SettingsProvider
  // serves DEFAULT_SETTINGS until the GET resolves; rendering the form against
  // those defaults shows values that aren't actually saved (e.g. the cosign
  // auto-apply toggle defaults to ON), with the button reading "Saved" — which
  // misleads the admin about the current config and risks saving defaults over
  // real values. Hold until `ready` so the form always reflects what's stored.
  if (authLoading || !ready) {
    return (
      <div className={`${layout.page} ${styles.settings}`}>
        <div className="portal-page-width">
          <PortalLoadingPanel label="Loading settings…" />
        </div>
      </div>
    );
  }
  if (role !== 'admin') {
    return (
      <div className={`${layout.page} ${styles.settings}`}>
        <div className="portal-page-width">
          <p style={{ color: '#7f8c8d' }}>Admin only.</p>
        </div>
      </div>
    );
  }

  const clearFieldError = (key: string) => {
    if (fieldErrors[key]) setFieldErrors((prev) => ({ ...prev, [key]: '' }));
  };
  const clearFieldErrorsUnder = (prefix: string) => {
    if (Object.keys(fieldErrors).some((k) => k.startsWith(prefix) && fieldErrors[k])) {
      setFieldErrors((prev) => Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, k.startsWith(prefix) ? '' : v])));
    }
  };
  /** Red outline for a field the last save rejected. */
  const hi = (key: string): React.CSSProperties | undefined => (fieldErrors[key] ? FIELD_ERROR_STYLE : undefined);

  /** Store the errors, open the collapsed section if needed, and escort to the first one. */
  const showFieldErrors = (errs: Record<string, string>): boolean => {
    setFieldErrors(errs);
    const first = firstErrorKey<string>([], errs);
    if (!first) return true;
    // A server `field` the page has no input for (list-type settings such as
    // intake counties) would otherwise point at nothing: show its message.
    const field = document.getElementById(settingsFieldId(first));
    if (!field) {
      setFieldErrors({});
      setSaveError(errs[first]);
      return false;
    }
    const count = Object.values(errs).filter(Boolean).length;
    setSaveError(count === 1 ? 'Fix the highlighted field below, then save again.' : `Fix the ${count} highlighted fields below, then save again.`);
    const section = field.closest<HTMLDetailsElement>('details[data-settings-group]');
    if (section) {
      const group = SETTINGS_GROUPS.find((name) => name === section.dataset.settingsGroup);
      if (group) setActiveGroup(group);
      section.open = true;
    }
    requestAnimationFrame(() => escortToField(settingsFieldId(first)));
    return false;
  };

  const updateSubmissions = <K extends keyof AppSettings['submissions']>(
    key: K,
    value: AppSettings['submissions'][K],
  ) => {
    setDirty(true);
    clearFieldError(`submissions.${key}`);
    setDraft((prev) => ({
      ...prev,
      submissions: { ...prev.submissions, [key]: value },
    }));
  };

  const toggleCosignCredential = (cred: CosignableCredential) => {
    setDirty(true);
    setDraft((prev) => {
      const set = new Set(prev.cosign.requiredCredentials);
      if (set.has(cred)) set.delete(cred);
      else set.add(cred);
      // Preserve canonical order so the saved doc stays diff-friendly.
      const ordered = ALL_COSIGNABLE_CREDENTIALS.filter((c) => set.has(c));
      return { ...prev, cosign: { requiredCredentials: ordered } };
    });
  };

  const togglePatientFreeText = (allowed: boolean) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, patient: { allowFreeText: allowed } }));
  };

  const toggleCriticalVitals = (enabled: boolean) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, criticalVitals: { enabled } }));
  };

  const updateCorrections = (
    field: 'blockByDefault' | 'reviewerUid' | 'reviewerName' | 'reviewerPhone',
    value: boolean | string,
  ) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, corrections: { ...prev.corrections, [field]: value } }));
  };

  const toggleShiftChangeRecipient = (uid: string, on: boolean) => {
    setDirty(true);
    setDraft((prev) => {
      const cur = prev.shiftChangeAlerts.recipientUids;
      const next = on ? Array.from(new Set([...cur, uid])) : cur.filter((u) => u !== uid);
      return { ...prev, shiftChangeAlerts: { recipientUids: next } };
    });
  };

  // EDWP Consents grant. null = not set yet (every VA), so the first change
  // starts from exactly who has access today.
  const toggleEdwpUser = (uid: string, on: boolean) => {
    setDirty(true);
    setDraft((prev) => {
      const cur = prev.edwp.userUids ?? faxOptions.filter((o) => o.role === 'va').map((o) => o.uid);
      const next = on ? Array.from(new Set([...cur, uid])) : cur.filter((u) => u !== uid);
      return { ...prev, edwp: { userUids: next } };
    });
  };

  // Assistants of either role; the Referrals Access picker lists only them
  // (admins always have access, supervisors and nurses never do).
  const assistantOptions = referralOptions.filter((o) => isAssistantRole(o.role));
  const toggleReferralAccessUser = (uid: string, on: boolean) => {
    setDirty(true);
    setDraft((prev) => {
      const cur = prev.referralAccess.userUids;
      const next = on ? Array.from(new Set([...cur, uid])) : cur.filter((u) => u !== uid);
      return { ...prev, referralAccess: { userUids: next } };
    });
  };

  const addReferralEmail = () => {
    const email = referralEmailInput.trim().toLowerCase();
    const fail = (message: string) => setFieldErrors((prev) => ({ ...prev, 'referralEmails.emails': message }));
    if (!email) return fail('Type an email address, then choose Add.');
    if (!isValidEmailAddress(email)) return fail(`"${referralEmailInput.trim()}" is not a valid email address.`);
    if (draft.referralEmails.emails.includes(email)) return fail('That address is already on the list.');
    if (draft.referralEmails.emails.length >= MAX_REFERRAL_EMAILS) return fail(`Keep the list to ${MAX_REFERRAL_EMAILS} email addresses or fewer.`);
    clearFieldError('referralEmails.emails');
    setDirty(true);
    setDraft((prev) => ({ ...prev, referralEmails: { ...prev.referralEmails, emails: [...prev.referralEmails.emails, email] } }));
    setReferralEmailInput('');
  };
  const removeReferralEmail = (email: string) => {
    clearFieldError('referralEmails.emails');
    setDirty(true);
    setDraft((prev) => ({ ...prev, referralEmails: { ...prev.referralEmails, emails: prev.referralEmails.emails.filter((e) => e !== email) } }));
  };
  const toggleReferralEmailUser = (uid: string, on: boolean) => {
    setDirty(true);
    setDraft((prev) => {
      const cur = prev.referralEmails.userUids;
      const next = on ? Array.from(new Set([...cur, uid])) : cur.filter((u) => u !== uid);
      return { ...prev, referralEmails: { ...prev.referralEmails, userUids: next } };
    });
  };

  const toggleFaxUser = (uid: string, on: boolean) => {
    setDirty(true);
    setDraft((prev) => {
      const cur = prev.fax.userUids;
      const next = on ? Array.from(new Set([...cur, uid])) : cur.filter((u) => u !== uid);
      return { ...prev, fax: { ...prev.fax, userUids: next } };
    });
  };

  const updateVitalRange = (
    group: VitalAgeGroupKey,
    vital: VitalRangeKey,
    field: keyof VitalRangePair,
    value: number,
  ) => {
    setDirty(true);
    clearFieldError(`vitals.rangesByAgeGroup.${group}.${vital}`);
    setDraft((prev) => {
      const existingGroup = prev.vitals.rangesByAgeGroup[group] ?? {};
      const existingPair = existingGroup[vital] ?? { low: 0, high: 0 };
      return {
        ...prev,
        vitals: {
          rangesByAgeGroup: {
            ...prev.vitals.rangesByAgeGroup,
            [group]: {
              ...existingGroup,
              [vital]: { ...existingPair, [field]: value },
            },
          },
        },
      };
    });
  };

  const clearVitalOverridesForGroup = (group: VitalAgeGroupKey) => {
    setDirty(true);
    clearFieldErrorsUnder(`vitals.rangesByAgeGroup.${group}.`);
    setDraft((prev) => {
      const next = { ...prev.vitals.rangesByAgeGroup };
      delete next[group];
      return { ...prev, vitals: { rangesByAgeGroup: next } };
    });
  };

  const updateBranding = <K extends keyof AppSettings['branding']>(
    key: K,
    value: AppSettings['branding'][K],
  ) => {
    setDirty(true);
    clearFieldError(`branding.${key}`);
    setDraft((prev) => ({
      ...prev,
      branding: { ...prev.branding, [key]: value },
    }));
  };

  const updateEmailSubject = <K extends keyof AppSettings['emails']['subjects']>(
    key: K,
    value: string,
  ) => {
    setDirty(true);
    clearFieldError(`emails.subjects.${key}`);
    setDraft((prev) => ({
      ...prev,
      emails: {
        ...prev.emails,
        subjects: { ...prev.emails.subjects, [key]: value },
      },
    }));
  };

  const updateProviderListCopy = <K extends keyof ProviderListEmailSettings>(
    key: K,
    value: string,
  ) => {
    setDirty(true);
    clearFieldError(`emails.providerList.${key}`);
    setDraft((prev) => ({
      ...prev,
      emails: {
        ...prev.emails,
        providerList: { ...prev.emails.providerList, [key]: value },
      },
    }));
  };

  const resetProviderListCopy = () => {
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      emails: { ...prev.emails, providerList: { ...DEFAULT_SETTINGS.emails.providerList } },
    }));
  };

  // Test send goes to the signed-in admin's own address — the server takes the
  // recipient from the session, never from this request — and carries the
  // unsaved draft so wording can be checked before committing it.
  const sendProviderListTest = async () => {
    setSendingTest(true);
    setTestResult(null);
    try {
      const res = await authedFetch('/api/admin/emails/provider-list/test', {
        method: 'POST',
        body: JSON.stringify({ copy: draft.emails.providerList }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      setTestResult({ kind: 'ok', text: `Test sent to ${data.sentTo}.` });
    } catch (err) {
      setTestResult({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not send the test email.',
      });
    } finally {
      setSendingTest(false);
    }
  };

  // Live preview built from the DRAFT, so edits render as you type without a
  // save or a round-trip (the builder is pure and client-safe).
  const emailPreview = buildProviderListEmail(
    { familyName: 'Danielle Carter', childName: 'Amaya' },
    draft.emails.providerList
  );
  const dashFields = findDashFields(draft.emails.providerList).map(
    (k) => PROVIDER_LIST_FIELD_LABELS[k]
  );

  const toggleIntakeService = (key: GappServiceKey) => {
    setDirty(true);
    setDraft((prev) => {
      const set = new Set(prev.intake.services);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      // Preserve canonical order so the saved doc stays diff-friendly.
      const ordered = GAPP_SERVICES.map((s) => s.key).filter((k) => set.has(k));
      return { ...prev, intake: { ...prev.intake, services: ordered } };
    });
  };

  const addIntakeCounty = () => {
    const c = normalizeCounty(countyInput);
    if (!c) {
      if (countyInput.trim()) showToast('err', `"${countyInput.trim()}" isn't a Georgia county.`);
      return;
    }
    setDirty(true);
    setDraft((prev) =>
      prev.intake.counties.includes(c)
        ? prev
        : { ...prev, intake: { ...prev.intake, counties: [...prev.intake.counties, c].sort() } }
    );
    setCountyInput('');
  };

  const removeIntakeCounty = (c: string) => {
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      intake: { ...prev.intake, counties: prev.intake.counties.filter((x) => x !== c) },
    }));
  };

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3000);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaveError(null);
    if (!dirty) {
      setSaveError('Nothing has changed since the last save.');
      return;
    }
    if (!showFieldErrors(validateSettingsDraft(draft))) return;
    setSaving(true);
    try {
      const res = await authedFetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
        const message = err.error || `The server rejected the save (${res.status}).`;
        if (err.field) showFieldErrors({ [err.field]: message });
        else setSaveError(message);
        return;
      }
      await refresh();
      // Let settings changes take effect THIS session without a re-login. The
      // Submissions "Needs co-signature" auto-apply only runs once per session
      // (tracked by this key); clearing it means the next Submissions visit
      // re-evaluates against the value just saved.
      try {
        sessionStorage.removeItem(RN_COSIGN_SESSION_KEY);
      } catch {
        /* sessionStorage unavailable — non-fatal */
      }
      setDirty(false);
      setFieldErrors({});
      showToast('ok', 'Settings saved');
    } catch {
      setSaveError('The save did not reach the server. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefaults = () => {
    setDirty(true);
    setFieldErrors({});
    setSaveError(null);
    setDraft(DEFAULT_SETTINGS);
    setPpotScheduleText(formatPpotDays(DEFAULT_SETTINGS.fax));
  };

  return (
    <div className={`portal-page-width ${layout.page} ${styles.settings}`}>
      <header className={layout.header}>
        <div>
          <h1>Settings</h1>
          <p>Saved changes apply to all staff the next time they load a page.</p>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            onClick={handleResetToDefaults}
            className={btn}
            disabled={saving}
            title="Restore defaults in every category. Save changes to apply them."
          >
            <RotateCcw size={14} /> Reset All Defaults
          </button>
          <button
            type="button"
            onClick={handleSave}
            className={btnPrimary}
            disabled={saving}
          >
            <Save size={14} /> {saving ? 'Saving…' : dirty ? 'Save Changes' : 'Saved'}
          </button>
        </div>
      </header>

      {saveError && (
        <div role="alert" style={saveErrorBannerStyle}>
          {saveError}
        </div>
      )}

      <div className={styles.groups} role="group" aria-label="Settings categories">
        {SETTINGS_GROUPS.map((group) => (
          <button key={group} type="button" aria-pressed={activeGroup === group}
            aria-controls="settings-directory" onClick={() => setActiveGroup(group)}>
            {group}
          </button>
        ))}
      </div>

      <div id="settings-directory" className={styles.directory}>
        {/* --- Submissions list defaults --- */}
        <SettingsSection title="Submissions List" {...inGroup('Clinical work')} status={`${draft.submissions.pageSize} rows per page`}>
          <p style={sectionSubStyle}>
            Choose the starting view for Submissions. Staff can change their own filters and sort order.
          </p>

          <div style={fieldGridStyle}>
            <Field label="Default sort column">
              <select
                value={draft.submissions.defaultSort}
                onChange={(e) =>
                  updateSubmissions('defaultSort', e.target.value as SubmissionsSortKey)
                }
                style={selectStyle}
              >
                <option value="dateOfService">Date of Service</option>
                <option value="submittedAt">Submitted At</option>
                <option value="clientName">Client Name</option>
                <option value="nurseName">Nurse Name</option>
              </select>
            </Field>

            <Field label="Default sort direction">
              <select
                value={draft.submissions.defaultDir}
                onChange={(e) =>
                  updateSubmissions('defaultDir', e.target.value as SubmissionsSortDir)
                }
                style={selectStyle}
              >
                <option value="desc">Newest First (Descending)</option>
                <option value="asc">Oldest First (Ascending)</option>
              </select>
            </Field>

            <Field label="Default scope tab">
              <select
                value={draft.submissions.defaultScope}
                onChange={(e) =>
                  updateSubmissions('defaultScope', e.target.value as SubmissionsScope)
                }
                style={selectStyle}
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="all">All</option>
                <option value="team">Care Team</option>
              </select>
            </Field>

            <Field
              label="Rows per page"
              hint="Choose 5 to 100 rows."
              id={settingsFieldId('submissions.pageSize')}
              error={fieldErrors['submissions.pageSize']}
            >
              <input
                type="number"
                min={5}
                max={100}
                step={1}
                value={draft.submissions.pageSize}
                onChange={(e) => {
                  const n = parseInt(e.target.value, 10);
                  if (Number.isFinite(n)) updateSubmissions('pageSize', n);
                }}
                style={{ ...inputStyle, ...hi('submissions.pageSize') }}
                aria-invalid={!!fieldErrors['submissions.pageSize']}
              />
            </Field>
          </div>

          <div style={{ marginTop: 14 }}>
            <Toggle
              label="Auto-apply &quot;Needs co-signature&quot; filter for RNs"
              checked={draft.submissions.rnDefaultsToNeedsCosign}
              onChange={(checked) => updateSubmissions('rnDefaultsToNeedsCosign', checked)}
              hint="Starts RNs on this view once per session when no other filters are set. They can clear it at any time."
            />
          </div>
        </SettingsSection>

        {/* --- Co-signature requirements --- */}
        <SettingsSection title="Co-Signature Requirements" {...inGroup('Clinical work')} status={draft.cosign.requiredCredentials.join(', ') || 'None required'}>
          <p style={sectionSubStyle}>
            Which clinical credentials require an RN to co-sign every submitted note. RN
            isn&apos;t in this list — RNs can&apos;t co-sign their own work, and an RN co-
            signing another RN doesn&apos;t add clinical value. Notes that are already
            co-signed stay co-signed regardless of changes here.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ALL_COSIGNABLE_CREDENTIALS.map((cred) => (
              <Toggle
                key={cred}
                label={`Require RN co-sign on ${cred} notes`}
                checked={draft.cosign.requiredCredentials.includes(cred)}
                onChange={() => toggleCosignCredential(cred)}
              />
            ))}
          </div>

          {draft.cosign.requiredCredentials.length === 0 && (
            <div style={{ ...infoBannerStyle, marginTop: 14 }}>
              All credentials are unchecked. No notes will be flagged as needing co-
              signature. Existing pending co-signs will disappear from the queue and
              filter — use this if you genuinely have no RN to co-sign work.
            </div>
          )}
        </SettingsSection>

        {/* --- Patient roster enforcement --- */}
        <SettingsSection title="Patient Roster" {...inGroup('Clinical work')} status={draft.patient.allowFreeText ? 'Free-text names allowed' : 'Roster selection required'}>
          <p style={sectionSubStyle}>
            Choose whether nurses must select a patient from the roster or may enter a name for a patient who has yet to be added.
          </p>

          <Toggle
            label="Allow free-text patient names on the progress-note form"
            checked={draft.patient.allowFreeText}
            onChange={togglePatientFreeText}
            hint="When OFF, nurses can't submit the form unless they pick a patient from the roster. If a nurse has a new patient who isn't in the roster yet, an admin must add them first. (Admins themselves bypass this lock so they can still submit notes for not-yet-rostered patients.)"
          />
        </SettingsSection>

        {/* --- Critical-vitals escalation gate --- */}
        <SettingsSection title="Critical-Vitals Escalation Prompt" {...inGroup('Clinical work')} status={draft.criticalVitals.enabled ? 'On' : 'Off'}>
          <p style={sectionSubStyle}>
            When a nurse submits a note with a vital that crosses a provider-notification
            (critical) threshold, the form prompts them to record the escalation they made —
            or to acknowledge why none was needed. Thresholds are age-based draft values
            pending clinical sign-off. Turn this off if the prompt proves too noisy before
            the thresholds are tuned.
          </p>

          <Toggle
            label="Prompt to document escalation on critical vitals"
            checked={draft.criticalVitals.enabled}
            onChange={toggleCriticalVitals}
            hint="When ON, submitting a note whose heart rate, respiratory rate, SpO₂, systolic BP, or temperature crosses the age-based critical threshold asks the nurse to document who they notified, or to record that no escalation was needed and why. When OFF, no prompt appears."
          />
        </SettingsSection>

        {/* --- Note corrections & the new-notes block --- */}
        <SettingsSection title="Note Corrections" {...inGroup('Clinical work')}>
          <p style={sectionSubStyle}>
            When a reviewer flags a note for CORRECTION, the flag can block its author from
            starting or submitting any new progress notes. The block is lifted only by a
            person, who verifies the fix actually addresses the flag, then removes the block
            or resolves the correction from the note&apos;s panel. The nurse&apos;s block
            screen tells her to call the reviewer after saving her correction. Admins can
            also block or unblock a nurse manually from Staff &amp; Roles.
          </p>
          <p style={sectionSubStyle}>
            Whenever a nurse amends or replies on ANY flagged note (correction or
            clarification, blocking or not), the person who raised the flag, the reviewer
            below, and every admin are notified by email and portal bell. The flagger and the
            reviewer also get a text message.
          </p>

          <Toggle
            label="New corrections block the nurse by default"
            checked={draft.corrections.blockByDefault}
            onChange={(v) => updateCorrections('blockByDefault', v)}
            hint="Sets the starting position of the 'block new notes until amended' checkbox on the Flag-a-correction form. The reviewer can always uncheck it for advisory corrections."
          />

          <div style={{ ...fieldGridStyle, marginTop: 14 }}>
            <Field
              label="Corrections reviewer"
              hint="The staff member (normally the RN supervisor) notified by email, text, and portal bell whenever a nurse amends or replies on a flagged note, in addition to whoever raised the flag. Also the person the blocked nurse is told to call. Picking someone fills in the display name and phone below."
            >
              {reviewerOptions.length > 0 ? (
                <select
                  value={draft.corrections.reviewerUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    const picked = reviewerOptions.find((o) => o.uid === uid);
                    setDirty(true);
                    setDraft((prev) => ({
                      ...prev,
                      corrections: {
                        ...prev.corrections,
                        reviewerUid: uid,
                        ...(picked
                          ? {
                              reviewerName: picked.credential
                                ? `${picked.displayName}, ${picked.credential}`
                                : picked.displayName,
                              reviewerPhone: picked.phone,
                            }
                          : {}),
                      },
                    }));
                  }}
                  style={selectStyle}
                >
                  <option value="">Not Set — Only the Flagger and Admins Are Notified</option>
                  {reviewerOptions.map((o) => (
                    <option key={o.uid} value={o.uid}>
                      {o.displayName}
                      {o.credential ? ` (${o.credential}` : ` (`}
                      {o.credential && o.role ? ', ' : ''}
                      {o.role}
                      {')'}
                    </option>
                  ))}
                  {/* Keep a saved reviewer selectable even if they're missing
                      from the fetched list (e.g. deactivated) so opening this
                      page never silently clears the setting. */}
                  {draft.corrections.reviewerUid &&
                    !reviewerOptions.some((o) => o.uid === draft.corrections.reviewerUid) && (
                      <option value={draft.corrections.reviewerUid}>
                        {draft.corrections.reviewerName || 'Current Reviewer'}
                      </option>
                    )}
                </select>
              ) : (
                <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
                  {draft.corrections.reviewerName
                    ? `Currently: ${draft.corrections.reviewerName}`
                    : 'Not set.'}{' '}
                  (Staff list unavailable right now — reload to change the reviewer.)
                </div>
              )}
            </Field>
            <Field
              label="Reviewer display name"
              hint="Shown to a blocked nurse on the gate ('Questions? Call …')."
            >
              <input
                type="text"
                value={draft.corrections.reviewerName}
                onChange={(e) => updateCorrections('reviewerName', e.target.value)}
                maxLength={80}
                style={inputStyle}
              />
            </Field>
            <Field
              label="Reviewer phone"
              hint="Displayed as a tap-to-call link on the block screen so a nurse can discuss the correction."
            >
              <input
                type="tel"
                value={draft.corrections.reviewerPhone}
                onChange={(e) => updateCorrections('reviewerPhone', formatUSPhone(e.target.value))}
                maxLength={20}
                style={inputStyle}
              />
            </Field>
          </div>
        </SettingsSection>

        {/* --- Shift-change alerts ("Since your last shift" on Page 2) --- */}
        <SettingsSection title="Shift-Change Alerts" {...inGroup('Clinical work')}>
          <p style={sectionSubStyle}>
            Every progress note starts with three required questions about the time since the
            nurse&apos;s last shift: any hospital admission, any urgent care or ER visit, and any
            medication started, changed, or stopped. When a nurse answers Yes to any of them, the
            people checked below are alerted by email and portal bell (naming the client, the
            answers, and the nurse&apos;s details) and by a text message if they have a phone on
            file. If no one is checked, the alert goes to the Corrections reviewer above.
          </p>
          {reviewerOptions.length > 0 ? (
            <div className={styles.staffList}>
              {reviewerOptions.map((o) => {
                const checked = draft.shiftChangeAlerts.recipientUids.includes(o.uid);
                return (
                  <label key={o.uid}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => toggleShiftChangeRecipient(o.uid, e.target.checked)}
                    />
                    <span style={{ fontWeight: 600 }}>{o.displayName}</span>
                    <span style={{ color: '#5c6b7a', fontSize: 12.5 }}>
                      {o.credential ? `${o.credential}, ` : ''}{o.role}
                      {o.phone ? ` · ${o.phone}` : ' · no phone on file (email + bell only)'}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
              Staff list unavailable right now — reload to change the recipients.
            </div>
          )}
          {draft.shiftChangeAlerts.recipientUids.length === 0 && (
            <p style={{ ...sectionSubStyle, marginTop: 10, marginBottom: 0 }}>
              Currently falling back to the Corrections reviewer
              {draft.corrections.reviewerName ? ` (${draft.corrections.reviewerName})` : ''}.
            </p>
          )}
        </SettingsSection>

        {/* --- Support coordination agencies --- */}
        <SettingsSection title="Support Coordination Agencies" {...inGroup('Intake & access')}>
          <p style={sectionSubStyle}>
            The agencies that provide support coordination (SC / ISC) or case management for our clients. The Agency
            field on each client&apos;s Support Coordinator card picks from this list and fills in the office address,
            so every client shows the agency spelled the same way.
          </p>
          {draft.supportCoordination.agencies.length === 0 && (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '4px 0 10px' }}>No agencies yet.</div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {draft.supportCoordination.agencies.map((a, i) => {
              const key = (f: string) => `supportCoordination.agencies.${i}.${f}`;
              const update = (f: keyof typeof a, v: string) => {
                clearFieldError(key(f));
                setDirty(true);
                setDraft((prev) => ({
                  ...prev,
                  supportCoordination: {
                    agencies: prev.supportCoordination.agencies.map((x, j) => (j === i ? { ...x, [f]: v } : x)),
                  },
                }));
              };
              return (
                <div key={a.id || i} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, background: '#fbfcfd' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 10 }}>
                    <Field label="Agency name" id={settingsFieldId(key('name'))} error={fieldErrors[key('name')]}>
                      <input type="text" value={a.name} style={{ ...inputStyle, ...hi(key('name')) }} placeholder="e.g. Creative Consulting Services" onChange={(e) => update('name', e.target.value)} />
                    </Field>
                    <Field label="Office address" id={settingsFieldId(key('address'))}>
                      <input type="text" value={a.address} style={inputStyle} onChange={(e) => update('address', e.target.value)} />
                    </Field>
                    <Field label="Main phone" id={settingsFieldId(key('phone'))}>
                      <input type="tel" value={a.phone} style={inputStyle} onChange={(e) => update('phone', formatUSPhoneExt(e.target.value))} />
                    </Field>
                    <Field label="Fax" id={settingsFieldId(key('fax'))}>
                      <input type="tel" value={a.fax} style={inputStyle} onChange={(e) => update('fax', formatUSPhone(e.target.value))} />
                    </Field>
                    <Field label="After-hours line" id={settingsFieldId(key('afterHours'))}>
                      <input type="tel" value={a.afterHours} style={inputStyle} placeholder="Emergency pager" onChange={(e) => update('afterHours', formatUSPhone(e.target.value))} />
                    </Field>
                    <Field label="Notes" id={settingsFieldId(key('notes'))}>
                      <input type="text" value={a.notes} style={inputStyle} onChange={(e) => update('notes', e.target.value)} />
                    </Field>
                  </div>
                  <fieldset id={settingsFieldId(key('regions'))} style={{ border: 'none', padding: 0, margin: '10px 0 0' }}>
                    <legend style={{ fontSize: 12.5, fontWeight: 600, color: '#2c3e50', marginBottom: 6, padding: 0 }}>DBHDD regions served</legend>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {DBHDD_REGIONS.map((n) => {
                        const on = (a.regions || []).includes(n);
                        return (
                          <label
                            key={n}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer',
                              padding: '5px 10px', borderRadius: 6,
                              border: `1px solid ${on ? '#1a3a5c' : '#d1d5db'}`,
                              background: on ? '#e8eef5' : '#fff',
                              color: '#2c3e50',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={() => {
                                clearFieldError(key('regions'));
                                setDirty(true);
                                setDraft((prev) => ({
                                  ...prev,
                                  supportCoordination: {
                                    agencies: prev.supportCoordination.agencies.map((x, j) => {
                                      if (j !== i) return x;
                                      const cur = x.regions || [];
                                      const next = cur.includes(n) ? cur.filter((r) => r !== n) : [...cur, n].sort((p, q) => p - q);
                                      return { ...x, regions: next };
                                    }),
                                  },
                                }));
                              }}
                            />
                            Region {n}
                          </label>
                        );
                      })}
                    </div>
                    <FieldError message={fieldErrors[key('regions')]} />
                  </fieldset>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                    <button
                      type="button"
                      className={`${btnDanger} ${btnSm}`}
                      onClick={() => {
                        clearFieldErrorsUnder('supportCoordination.agencies');
                        setDirty(true);
                        setDraft((prev) => ({ ...prev, supportCoordination: { agencies: prev.supportCoordination.agencies.filter((_, j) => j !== i) } }));
                      }}
                    >
                      <X size={12} /> Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className={btn}
            style={{ marginTop: 10 }}
            onClick={() => {
              setDirty(true);
              setDraft((prev) => ({
                ...prev,
                supportCoordination: {
                  agencies: [...prev.supportCoordination.agencies, { id: `new-${Date.now().toString(36)}`, name: '', address: '', phone: '', fax: '', afterHours: '', notes: '', regions: [] }],
                },
              }));
            }}
          >
            <Plus size={14} /> Add Agency
          </button>
        </SettingsSection>

        {/* --- Verbal orders --- */}
        <SettingsSection title="Verbal Orders" {...inGroup('Clinical work')}>
          <p style={sectionSubStyle}>
            When a nurse takes a telephone order, the physician is faxed an authentication form to sign and
            return. An order still unsigned after the first number of days is marked overdue on the queue and
            re-faxed once; after the second it rings the admin bell. The return fax number is printed on the
            form; leave it blank to use the portal&apos;s SRFax number.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
            <Field label="Overdue after (days)" id={settingsFieldId('verbalOrders.overdueDays')} error={fieldErrors['verbalOrders.overdueDays']}>
              <input type="number" min={1} max={365} value={draft.verbalOrders.overdueDays} style={{ ...inputStyle, ...hi('verbalOrders.overdueDays') }} aria-invalid={!!fieldErrors['verbalOrders.overdueDays']}
                onChange={(e) => {
                  clearFieldError('verbalOrders.overdueDays');
                  clearFieldError('verbalOrders.escalateDays');
                  setDraft((prev) => ({ ...prev, verbalOrders: { ...prev.verbalOrders, overdueDays: Number(e.target.value) || 1 } }));
                  setDirty(true);
                }} />
            </Field>
            <Field label="Escalate after (days)" id={settingsFieldId('verbalOrders.escalateDays')} error={fieldErrors['verbalOrders.escalateDays']}>
              <input type="number" min={1} max={365} value={draft.verbalOrders.escalateDays} style={{ ...inputStyle, ...hi('verbalOrders.escalateDays') }} aria-invalid={!!fieldErrors['verbalOrders.escalateDays']}
                onChange={(e) => {
                  clearFieldError('verbalOrders.escalateDays');
                  setDraft((prev) => ({ ...prev, verbalOrders: { ...prev.verbalOrders, escalateDays: Number(e.target.value) || 1 } }));
                  setDirty(true);
                }} />
            </Field>
            <Field label="Return fax number (optional)" id={settingsFieldId('verbalOrders.returnFax')} error={fieldErrors['verbalOrders.returnFax']}>
              <input type="tel" placeholder="(470) 235-1891" value={formatUSPhone(draft.verbalOrders.returnFax)} style={{ ...inputStyle, ...hi('verbalOrders.returnFax') }} aria-invalid={!!fieldErrors['verbalOrders.returnFax']}
                onChange={(e) => {
                  clearFieldError('verbalOrders.returnFax');
                  setDraft((prev) => ({ ...prev, verbalOrders: { ...prev.verbalOrders, returnFax: e.target.value.replace(/\D/g, '').slice(0, 10) } }));
                  setDirty(true);
                }} />
            </Field>
          </div>
        </SettingsSection>

        {/* --- Fax Center --- */}
        <SettingsSection title="Fax Center" {...inGroup('Office & billing')} status={draft.fax.enabled ? 'On' : 'Off'}>
          <p style={sectionSubStyle}>
            The Fax Center sends a PDF to any fax number through the portal&apos;s SRFax line, with a cover
            sheet, and tracks whether it went through. When it is on, every admin can use it. Check the
            supervisors and virtual assistants who should have it too. Anyone you check can see every fax in
            the outbox, which may include client information.
          </p>
          <label
            style={{
              display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 12,
              background: draft.fax.enabled ? '#eef4fb' : '#f8fafc', border: '1px solid #e5e7eb',
              borderRadius: 6, cursor: 'pointer', fontSize: 14, color: '#2c3e50', fontWeight: 600,
            }}
          >
            <input
              type="checkbox"
              checked={draft.fax.enabled}
              onChange={(e) => {
                const enabled = e.target.checked;
                setDirty(true);
                setDraft((prev) => ({ ...prev, fax: { ...prev.fax, enabled } }));
              }}
            />
            Turn on the Fax Center
          </label>
          <label
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', marginBottom: 12,
              background: draft.fax.ppotPrefillIdentity ? '#eef4fb' : '#f8fafc', border: '1px solid #e5e7eb',
              borderRadius: 6, cursor: 'pointer', fontSize: 13.5, color: '#2c3e50',
            }}
          >
            <input
              type="checkbox"
              style={{ marginTop: 3 }}
              checked={draft.fax.ppotPrefillIdentity}
              onChange={(e) => {
                const ppotPrefillIdentity = e.target.checked;
                setDirty(true);
                setDraft((prev) => ({ ...prev, fax: { ...prev.fax, ppotPrefillIdentity } }));
              }}
            />
            <span>
              <strong>Print name and Medicaid ID on the Appendix T</strong>
              <span style={{ display: 'block', color: '#5c6b7a', fontSize: 12.5, marginTop: 2 }}>
                When on, PPOT requests print the member&apos;s name and Medicaid ID (when we have it) on the form&apos;s
                Member Name and Member Medicaid Number lines. Everything else stays blank for the physician. The GAPP
                manual (913.3) says providers cannot complete the PPOT, so turn this on only after DCH or your GAPP
                contact confirms identity fields are acceptable. When off, they appear on the cover sheet only.
              </span>
            </span>
          </label>
          <div style={{ maxWidth: 320, marginBottom: 12 }}>
            <Field
              label="Recertification reminder (days before the authorization ends)"
              id={settingsFieldId('fax.recertLeadDays')}
              error={fieldErrors['fax.recertLeadDays']}
            >
              <input
                type="number"
                min={7}
                max={180}
                value={draft.fax.recertLeadDays}
                style={{ ...inputStyle, ...hi('fax.recertLeadDays') }}
                aria-invalid={!!fieldErrors['fax.recertLeadDays']}
                onChange={(e) => {
                  clearFieldError('fax.recertLeadDays');
                  const recertLeadDays = Number(e.target.value) || 7;
                  setDirty(true);
                  setDraft((prev) => ({ ...prev, fax: { ...prev.fax, recertLeadDays } }));
                }}
              />
            </Field>
          </div>
          <p style={sectionSubStyle}>Automatic PPOT faxes go out on the selected calendar days after the original request, during weekday office hours. Signed or cancelled requests stop. Missed milestones produce only one catch-up fax. A manual follow-up covers milestones through that day; later reminders stay scheduled. Changes also apply to outstanding requests.</p>
          <Field label="PPOT automatic follow-up days" id={settingsFieldId('fax.ppotFollowupDays')} error={fieldErrors['fax.ppotFollowupDays']}>
            <input value={ppotScheduleText} placeholder="3, 7, 10" style={inputStyle} onChange={(e) => {
              const text = e.target.value; setPpotScheduleText(text); clearFieldError('fax.ppotFollowupDays'); setDirty(true);
              const days = text.trim() ? text.split(',').map((part) => part.trim() ? Number(part.trim()) : Number.NaN) : [];
              setDraft((prev) => ({ ...prev, fax: { ...prev.fax, ppotFollowupDays: days } }));
            }} />
            <p style={sectionSubStyle}>Enter increasing days separated by commas, for example 3, 7, 10. Leave blank to disable automatic follow-up faxes. Manual sends and staff escalation remain available.</p>
            <button type="button" className={btn} onClick={() => { setPpotScheduleText('3, 7, 10'); clearFieldError('fax.ppotFollowupDays'); setDirty(true); setDraft((prev) => ({ ...prev, fax: { ...prev.fax, ppotFollowupDays: [3, 7, 10] } })); }}>Use days 3, 7, 10</button>
          </Field>
          <Field label="PPOT staff escalation after (days)" id={settingsFieldId('fax.ppotEscalateDays')} error={fieldErrors['fax.ppotEscalateDays']}>
            <input type="number" min={1} max={365} step={1} value={draft.fax.ppotEscalateDays ?? draft.verbalOrders.escalateDays} style={inputStyle} onChange={(e) => {
              clearFieldError('fax.ppotEscalateDays'); setDirty(true);
              setDraft((prev) => ({ ...prev, fax: { ...prev.fax, ppotEscalateDays: Number(e.target.value) } }));
            }} />
            <p style={sectionSubStyle}>Notify staff once to call the office. This does not stop later scheduled faxes.</p>
          </Field>
          {faxOptions.length > 0 ? (
            <div className={styles.staffList} style={{ opacity: draft.fax.enabled ? 1 : 0.6 }}>
              {faxOptions.map((o) => {
                const checked = draft.fax.userUids.includes(o.uid);
                return (
                  <label key={o.uid}>
                    <input type="checkbox" checked={checked} onChange={(e) => toggleFaxUser(o.uid, e.target.checked)} />
                    <span style={{ fontWeight: 600 }}>{o.displayName}</span>
                    <span style={{ color: '#5c6b7a', fontSize: 12.5 }}>{roleLabel(o.role)}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
              No active supervisors or assistants to list (or the staff list is unavailable right now).
            </div>
          )}
        </SettingsSection>

        <SettingsSection title="Referrals Access" {...inGroup('Intake & access')}>
          <p style={sectionSubStyle}>
            Referrals and Agencies show every referral (names, contact details, health information, and documents)
            and the partner agencies they are shared with. Admins always have access. Nobody else has it by
            default: check each assistant or virtual assistant who should, then save. Anyone unchecked does not
            see either page, and the portal refuses their data.
          </p>
          {assistantOptions.length > 0 ? (
            <div className={styles.staffList}>
              {assistantOptions.map((o) => (
                <label key={o.uid}>
                  <input
                    type="checkbox"
                    checked={canViewReferrals(draft.referralAccess, o.uid, o.role)}
                    onChange={(e) => toggleReferralAccessUser(o.uid, e.target.checked)}
                  />
                  <span style={{ fontWeight: 600 }}>{o.displayName}</span>
                  <span style={{ color: '#5c6b7a', fontSize: 12.5 }}>{roleLabel(o.role)}</span>
                </label>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
              No active assistants to list (or the staff list is unavailable right now).
            </div>
          )}
        </SettingsSection>

        <SettingsSection title="Referral Emails" {...inGroup('Intake & access')}>
          <p style={sectionSubStyle}>
            Every new referral from the Heart &amp; Soul website or the Georgia Pediatric Program website is
            emailed to the addresses below. Add or remove addresses, then save. The email includes the
            client&apos;s name, contact details, and health information, so list only inboxes that should
            receive it. Contact form messages and EDWP consents are not affected.
          </p>
          <Field label="Send new referrals to" id={settingsFieldId('referralEmails.emails')} error={fieldErrors['referralEmails.emails']}>
            <div style={{ display: 'flex', gap: 8, maxWidth: 460 }}>
              <input
                type="email"
                value={referralEmailInput}
                onChange={(e) => { setReferralEmailInput(e.target.value); clearFieldError('referralEmails.emails'); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addReferralEmail(); } }}
                placeholder="name@example.com"
                style={{ ...inputStyle, flex: 1, ...hi('referralEmails.emails') }}
                aria-invalid={!!fieldErrors['referralEmails.emails']}
                autoComplete="off"
              />
              <button type="button" onClick={addReferralEmail} className={btn}>
                <Plus size={14} /> Add
              </button>
            </div>
          </Field>
          {draft.referralEmails.emails.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0 4px' }}>
              {draft.referralEmails.emails.map((email) => (
                <span
                  key={email}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5, background: '#eef5ff',
                    color: '#1a3a5c', border: '1px solid #d6e4f7', borderRadius: 999,
                    padding: '3px 6px 3px 10px', fontSize: 12.5, fontWeight: 600,
                  }}
                >
                  {email}
                  <button
                    type="button"
                    onClick={() => removeReferralEmail(email)}
                    style={{ display: 'inline-flex', background: 'transparent', border: 'none', color: '#5c7aa3', cursor: 'pointer', padding: 0 }}
                    aria-label={`Remove ${email}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <h3 style={{ fontSize: 14, color: '#2c3e50', margin: '16px 0 4px' }}>Also Send to Assistants</h3>
          <p style={sectionSubStyle}>
            Check an assistant or virtual assistant to send her every new referral too, at the email she signs
            in with. Only someone with Referrals Access above can be checked, and removing that access stops
            her emails.
          </p>
          {assistantOptions.length > 0 ? (
            <div className={styles.staffList}>
              {assistantOptions.map((o) => {
                const eligible = canReceiveReferralEmails(draft.referralAccess, o);
                return (
                  <label key={o.uid} style={eligible ? undefined : { opacity: 0.6 }}>
                    <input
                      type="checkbox"
                      disabled={!eligible}
                      checked={eligible && draft.referralEmails.userUids.includes(o.uid)}
                      onChange={(e) => toggleReferralEmailUser(o.uid, e.target.checked)}
                    />
                    <span style={{ fontWeight: 600 }}>{o.displayName}</span>
                    <span style={{ color: '#5c6b7a', fontSize: 12.5 }}>
                      {roleLabel(o.role)}{eligible ? '' : ' · Needs Referrals Access'}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
              No active assistants to list (or the staff list is unavailable right now).
            </div>
          )}
        </SettingsSection>

        <SettingsSection title="Referral Follow-Up" {...inGroup('Intake & access')}>
          <p style={sectionSubStyle}>
            How long a referral may wait before it shows under Needs Follow-Up on the Referrals table. Days are
            business days (Monday to Friday). A referral with a follow-up date still ahead of it is left alone
            until that date.
          </p>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: '#2c3e50', margin: '4px 0 10px' }}>
            <input
              type="checkbox"
              checked={draft.referralFollowUp.digest}
              onChange={(e) => {
                const digest = e.target.checked;
                setDirty(true);
                setDraft((prev) => ({ ...prev, referralFollowUp: { ...prev.referralFollowUp, digest } }));
              }}
            />
            Send the weekday follow-up digest
          </label>
          <p style={sectionSubStyle}>
            Each weekday at 8 AM, everyone with Referrals Access gets a portal notification naming the referrals
            that need outreach, and the Referral Emails list gets an email with the counts only (no names).
            Nothing is sent on a day with nothing to chase.
          </p>
          <Field label="First contact within (business days)" hint="A new referral with no logged contact is flagged after this many business days." id={settingsFieldId('referralFollowUp.firstContactDays')} error={fieldErrors['referralFollowUp.firstContactDays']}>
            <input type="number" min={1} max={REFERRAL_FOLLOW_UP_MAX_DAYS} step={1} value={draft.referralFollowUp.firstContactDays} style={{ ...inputStyle, ...hi('referralFollowUp.firstContactDays') }} onChange={(e) => {
              clearFieldError('referralFollowUp.firstContactDays'); setDirty(true);
              setDraft((prev) => ({ ...prev, referralFollowUp: { ...prev.referralFollowUp, firstContactDays: Number(e.target.value) } }));
            }} />
          </Field>
          <Field label="Follow up again after (business days)" hint="An open referral (New through Authorization) with no follow-up date is flagged this many business days after the last logged contact." id={settingsFieldId('referralFollowUp.quietDays')} error={fieldErrors['referralFollowUp.quietDays']}>
            <input type="number" min={1} max={REFERRAL_FOLLOW_UP_MAX_DAYS} step={1} value={draft.referralFollowUp.quietDays} style={{ ...inputStyle, ...hi('referralFollowUp.quietDays') }} onChange={(e) => {
              clearFieldError('referralFollowUp.quietDays'); setDirty(true);
              setDraft((prev) => ({ ...prev, referralFollowUp: { ...prev.referralFollowUp, quietDays: Number(e.target.value) } }));
            }} />
          </Field>
        </SettingsSection>

        <SettingsSection title="Create Client Records from Referrals" {...inGroup('Intake & access')}>
          <p style={sectionSubStyle}>
            Creating a client record copies the referral&apos;s details and documents into a new client record and
            moves the referral to Active. Admins can always do this. Nobody else can by default: check each
            assistant or virtual assistant who should, then save. Only someone with Referrals Access above can be
            checked, because she cannot open a referral without it, and removing that access removes this too.
            It does not grant access to clinical profiles or permission to manage existing client records.
          </p>
          {assistantOptions.length > 0 ? (
            <div className={styles.staffList}>
              {assistantOptions.map((o) => {
                const eligible = canViewReferrals(draft.referralAccess, o.uid, o.role);
                return (
                  <label key={o.uid} style={eligible ? undefined : { opacity: 0.6 }}>
                    <input
                      type="checkbox"
                      disabled={!eligible}
                      checked={canCreateClientFromReferral(draft.referralConversion, draft.referralAccess, o.uid, o.role)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setDirty(true);
                        setDraft((prev) => ({ ...prev, referralConversion: {
                          userUids: checked
                            ? Array.from(new Set([...prev.referralConversion.userUids, o.uid]))
                            : prev.referralConversion.userUids.filter((uid) => uid !== o.uid),
                        } }));
                      }}
                    />
                    <span style={{ fontWeight: 600 }}>{o.displayName}</span>
                    <span style={{ color: '#5c6b7a', fontSize: 12.5 }}>
                      {roleLabel(o.role)}{eligible ? '' : ' · Needs Referrals Access'}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
              No active assistants to list (or the staff list is unavailable right now).
            </div>
          )}
        </SettingsSection>

        <SettingsSection title="Assistant Client Access" {...inGroup('Intake & access')}>
          <AssistantClientAccessSettings
            value={draft.assistantClients}
            staff={referralOptions}
            fieldId={settingsFieldId('assistantClients.grants')}
            error={fieldErrors['assistantClients.grants']}
            onChange={(assistantClients) => {
              clearFieldError('assistantClients.grants');
              setDirty(true);
              setDraft((prev) => ({ ...prev, assistantClients }));
            }}
          />
        </SettingsSection>

        {/* --- EDWP Consents access --- */}
        <SettingsSection title="EDWP Consents Access" {...inGroup('Intake & access')}>
          <p style={sectionSubStyle}>
            EDWP Consents shows every signed EDWP consent form (client names, contact details, and signatures) and
            emails the form to clients. Admins always have access. Check the supervisors and virtual assistants who
            should have it too; everyone else no longer sees the page, and the portal refuses its data.
          </p>
          {draft.edwp.userUids === null && (
            <div style={{ fontSize: 13, color: '#5c6b7a', background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: '8px 12px', marginBottom: 8 }}>
              Not set yet: every virtual assistant has access. Checking or unchecking anyone saves an exact list.
            </div>
          )}
          {faxOptions.length > 0 ? (
            <div className={styles.staffList}>
              {faxOptions.map((o) => {
                const checked = draft.edwp.userUids === null ? o.role === 'va' : draft.edwp.userUids.includes(o.uid);
                return (
                  <label key={o.uid}>
                    <input type="checkbox" checked={checked} onChange={(e) => toggleEdwpUser(o.uid, e.target.checked)} />
                    <span style={{ fontWeight: 600 }}>{o.displayName}</span>
                    <span style={{ color: '#5c6b7a', fontSize: 12.5 }}>{roleLabel(o.role)}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 13.5, color: '#5c6b7a', padding: '9px 0' }}>
              No active supervisors or assistants to list (or the staff list is unavailable right now).
            </div>
          )}
        </SettingsSection>

        {/* --- E-signature tracking (PandaDoc webhook) --- */}
        <SettingsSection title="E-Signature Tracking (PandaDoc)" {...inGroup('Office & billing')}>
          <p style={sectionSubStyle}>
            Packets are still sent from PandaDoc. A PandaDoc webhook tells the portal each time one is viewed, signed,
            or completed, and the E-Signatures page shows where each stands (same people as the Fax Center). A PandaDoc
            document is tracked when its document or template name contains one of these words. Start of care packets
            carry client information, so leave them out until PandaDoc has signed a BAA with the agency.
          </p>
          <Field label="Track documents whose name contains (comma separated)" id={settingsFieldId('esign.trackKeywords')} error={fieldErrors['esign.trackKeywords']}>
            <input
              type="text"
              value={draft.esign.trackKeywords.join(', ')}
              style={{ ...inputStyle, ...hi('esign.trackKeywords') }}
              placeholder="onboarding"
              onChange={(e) => {
                clearFieldError('esign.trackKeywords');
                const trackKeywords = e.target.value.split(',').map((w) => w.trimStart());
                setDirty(true);
                setDraft((prev) => ({ ...prev, esign: { trackKeywords } }));
              }}
            />
          </Field>
          <details style={{ marginTop: 10, fontSize: 13, color: '#5c6b7a' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#2c3e50' }}>How to Connect the Webhook</summary>
            <ol style={{ margin: '8px 0 0', paddingLeft: 20, lineHeight: 1.6 }}>
              <li>In PandaDoc, open Dev Center, Configuration, then Create webhook.</li>
              <li>URL: <code>https://www.heartandsoulhc.org/api/pandadoc/webhook</code></li>
              <li>Events: Document state changed, Recipient completed, and Document deleted. Leave payload options at their defaults.</li>
              <li>Save, then copy the webhook&apos;s shared key and give it to whoever manages the portal&apos;s Cloud Run secrets (it becomes PANDADOC_WEBHOOK_KEY).</li>
            </ol>
          </details>
        </SettingsSection>

        {/* --- Pediatric vital ranges (collapsed by default: the per-age-group
            grid is by far the longest block on this page) --- */}
        <SettingsSection title="Vital Sign Ranges" {...inGroup('Clinical work')}>
          <p style={sectionSubStyle}>
            Per-age-group thresholds for what counts as an abnormal vital. The greyed-out
            number in each field is the current default — leave a cell blank to keep it, or
            type a value to override. Set both low and high to override a vital.
            Changes apply to the dashboard &quot;Abnormal vitals&quot; pill, the detail
            view banner, and downloaded PDFs. The progress-note form&apos;s real-time
            colour highlighting continues to use the hard-coded defaults — fine for the
            nurse&apos;s rough guide, since the dashboard and PDF will re-evaluate with
            your thresholds.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {ALL_VITAL_AGE_GROUPS.map((group) => {
              const groupOverrides = draft.vitals.rangesByAgeGroup[group] ?? {};
              const hasAnyOverride = Object.keys(groupOverrides).length > 0;
              return (
                <div
                  key={group}
                  style={{
                    border: '1px solid #e5e7eb',
                    borderRadius: 8,
                    padding: 14,
                    background: '#fafbfc',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 8,
                    }}
                  >
                    <strong style={{ color: '#2c3e50', fontSize: 14 }}>
                      {AGE_GROUP_LABELS[group]}
                    </strong>
                    {hasAnyOverride && (
                      <button
                        type="button"
                        onClick={() => clearVitalOverridesForGroup(group)}
                        className={`${btnDanger} ${btnSm}`}
                      >
                        Reset {AGE_GROUP_LABELS[group]} to Defaults
                      </button>
                    )}
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
                      gap: 10,
                    }}
                  >
                    {ALL_VITAL_RANGE_KEYS.map((vital) => {
                      const pair = groupOverrides[vital];
                      const def = getDefaultVitalRange(group, vital);
                      const vitalKey = `vitals.rangesByAgeGroup.${group}.${vital}`;
                      return (
                        <div
                          key={vital}
                          id={settingsFieldId(vitalKey)}
                          style={{
                            border: '1px solid #e5e7eb',
                            borderRadius: 6,
                            padding: '8px 10px',
                            background: 'white',
                            ...hi(vitalKey),
                          }}
                        >
                          <div
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: '#5c6b7a',
                              textTransform: 'uppercase',
                              letterSpacing: 0.4,
                              marginBottom: 4,
                            }}
                          >
                            {VITAL_LABELS[vital]}
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <input
                              type="number"
                              step="any"
                              aria-label={`${AGE_GROUP_LABELS[group]} ${VITAL_LABELS[vital]} low`}
                              placeholder={String(def.low)}
                              value={pair?.low ?? ''}
                              onChange={(e) => {
                                const n = parseFloat(e.target.value);
                                if (Number.isFinite(n)) updateVitalRange(group, vital, 'low', n);
                              }}
                              style={smallNumberInputStyle}
                            />
                            <span style={{ color: '#7f8c8d' }}>–</span>
                            <input
                              type="number"
                              step="any"
                              aria-label={`${AGE_GROUP_LABELS[group]} ${VITAL_LABELS[vital]} high`}
                              placeholder={String(def.high)}
                              value={pair?.high ?? ''}
                              onChange={(e) => {
                                const n = parseFloat(e.target.value);
                                if (Number.isFinite(n)) updateVitalRange(group, vital, 'high', n);
                              }}
                              style={smallNumberInputStyle}
                            />
                          </div>
                          <FieldError message={fieldErrors[vitalKey]} />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </SettingsSection>

        {/* --- Branding & emails --- */}
        <SettingsSection title="Branding &amp; Emails" {...inGroup('Office & billing')} status={draft.branding.orgName}>
          <p style={sectionSubStyle}>
            Org-identity strings shown in the staff portal sidebar, on PDFs, and as the
            human-readable part of outbound email From lines. Changes apply on the next
            page load. The actual from-email <em>address</em> stays env-pinned because
            changing it requires DNS / SPF / DKIM updates; only the display name (the
            text before <code>&lt;notifications@…&gt;</code>) is editable here. The
            public marketing site footer is not affected — that&apos;s a separate code
            edit.
          </p>

          <div style={fieldGridStyle}>
            <Field
              label="Organization name"
              hint="Used in the sidebar, PDF header, detail-view header, and email bodies."
              id={settingsFieldId('branding.orgName')}
              error={fieldErrors['branding.orgName']}
            >
              <input
                type="text"
                value={draft.branding.orgName}
                onChange={(e) => updateBranding('orgName', e.target.value)}
                maxLength={80}
                style={{ ...inputStyle, ...hi('branding.orgName') }}
                aria-invalid={!!fieldErrors['branding.orgName']}
              />
            </Field>
            <Field
              label="Tagline"
              hint="Subtitle under the org name on PDFs and the detail-view header."
              id={settingsFieldId('branding.tagline')}
              error={fieldErrors['branding.tagline']}
            >
              <input
                type="text"
                value={draft.branding.tagline}
                onChange={(e) => updateBranding('tagline', e.target.value)}
                maxLength={120}
                style={{ ...inputStyle, ...hi('branding.tagline') }}
                aria-invalid={!!fieldErrors['branding.tagline']}
              />
            </Field>
            <Field
              label="From-email display name"
              hint="Shown to recipients before the email address. Leave blank to fall back to the organization name."
              id={settingsFieldId('branding.fromEmailDisplay')}
              error={fieldErrors['branding.fromEmailDisplay']}
            >
              <input
                type="text"
                value={draft.branding.fromEmailDisplay}
                onChange={(e) => updateBranding('fromEmailDisplay', e.target.value)}
                maxLength={80}
                style={{ ...inputStyle, ...hi('branding.fromEmailDisplay') }}
                aria-invalid={!!fieldErrors['branding.fromEmailDisplay']}
              />
            </Field>
          </div>

          <h3 style={{ fontSize: 14, color: '#2c3e50', margin: '20px 0 6px' }}>
            Email Subject Lines
          </h3>
          <p style={{ ...sectionSubStyle, marginTop: 0, marginBottom: 12 }}>
            Password-reset emails are sent by Firebase Auth, not this app — those are
            configured separately in Firebase Console → Authentication → Templates.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label="Staff invite (welcome)" id={settingsFieldId('emails.subjects.staffInviteWelcome')} error={fieldErrors['emails.subjects.staffInviteWelcome']}>
              <input
                type="text"
                value={draft.emails.subjects.staffInviteWelcome}
                onChange={(e) => updateEmailSubject('staffInviteWelcome', e.target.value)}
                maxLength={200}
                style={{ ...inputStyle, ...hi('emails.subjects.staffInviteWelcome') }}
                aria-invalid={!!fieldErrors['emails.subjects.staffInviteWelcome']}
              />
            </Field>
            <Field label="Staff invite (resend / fresh link)" id={settingsFieldId('emails.subjects.staffInviteResend')} error={fieldErrors['emails.subjects.staffInviteResend']}>
              <input
                type="text"
                value={draft.emails.subjects.staffInviteResend}
                onChange={(e) => updateEmailSubject('staffInviteResend', e.target.value)}
                maxLength={200}
                style={{ ...inputStyle, ...hi('emails.subjects.staffInviteResend') }}
                aria-invalid={!!fieldErrors['emails.subjects.staffInviteResend']}
              />
            </Field>
            <Field
              label="Email-changed security notice"
              hint="Sent to the OLD address when admin changes a staff member's email."
              id={settingsFieldId('emails.subjects.emailChanged')}
              error={fieldErrors['emails.subjects.emailChanged']}
            >
              <input
                type="text"
                value={draft.emails.subjects.emailChanged}
                onChange={(e) => updateEmailSubject('emailChanged', e.target.value)}
                maxLength={200}
                style={{ ...inputStyle, ...hi('emails.subjects.emailChanged') }}
                aria-invalid={!!fieldErrors['emails.subjects.emailChanged']}
              />
            </Field>
          </div>
        </SettingsSection>

        <SettingsSection title="Referral Intake" {...inGroup('Intake & access')} status={`${draft.intake.counties.length} counties`}>
          <p style={sectionSubStyle}>
            What Heart &amp; Soul itself accepts: the GAPP services you offer and the
            Georgia counties you serve. Every card on the Referrals board is judged
            against this profile (Good Fit / Possible Fit / Not a Fit), which drives
            the fit filter and, later, the refer-out workflow. Update it here whenever
            you add a service line or expand coverage.
          </p>

          <h3 style={{ fontSize: 14, color: '#2c3e50', margin: '14px 0 6px' }}>Services You Offer</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            {GAPP_SERVICES.map((s) => (
              <label
                key={s.key}
                style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, color: '#374151', cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={draft.intake.services.includes(s.key)}
                  onChange={() => toggleIntakeService(s.key)}
                />
                {s.label}
              </label>
            ))}
          </div>

          <h3 style={{ fontSize: 14, color: '#2c3e50', margin: '18px 0 6px' }}>
            Counties You Serve ({draft.intake.counties.length})
          </h3>
          {draft.intake.counties.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {draft.intake.counties.map((c) => (
                <span
                  key={c}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5, background: '#eef5ff',
                    color: '#1a3a5c', border: '1px solid #d6e4f7', borderRadius: 999,
                    padding: '3px 6px 3px 10px', fontSize: 12.5, fontWeight: 600,
                  }}
                >
                  {c}
                  <button
                    type="button"
                    onClick={() => removeIntakeCounty(c)}
                    style={{ display: 'inline-flex', background: 'transparent', border: 'none', color: '#5c7aa3', cursor: 'pointer', padding: 0 }}
                    aria-label={`Remove ${c}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, maxWidth: 420 }}>
            <input
              value={countyInput}
              onChange={(e) => setCountyInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addIntakeCounty(); } }}
              placeholder="Add a county, e.g. Cherokee"
              style={{ ...inputStyle, flex: 1 }}
              list="intake-county-options"
              autoComplete="off"
            />
            <datalist id="intake-county-options">
              {GA_COUNTIES.filter((c) => !draft.intake.counties.includes(c)).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <button
              type="button"
              onClick={addIntakeCounty}
              className={btn}
            >
              <Plus size={14} /> Add
            </button>
          </div>
        </SettingsSection>

        <SettingsSection title="Provider List Email (to Families)" {...inGroup('Office & billing')}>
          <p style={sectionSubStyle}>
            Sent to a family when no partner agency can take their referral, with a link
            to Georgia Medicaid&apos;s official list of approved GAPP providers. This is the
            last step of the refer-out workflow, so it goes out under your name to
            someone you could not help. Edit the wording here, preview it, and send
            yourself a test before it reaches anyone.
          </p>

          <div style={placeholderNoteStyle}>
            Use <code style={codeStyle}>{'{{childName}}'}</code> for the child&apos;s name
            (becomes &ldquo;your child&rdquo; when none is on file) and{' '}
            <code style={codeStyle}>{'{{phone}}'}</code> for the callback number below.
            Leave a blank line to start a new paragraph. The greeting is automatic:
            &ldquo;Hi Danielle,&rdquo; when a contact name is on file, otherwise
            &ldquo;Hello,&rdquo;.
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
            <Field
              label="Subject"
              hint="Client names are not allowed here: subject lines are visible in notification previews."
              id={settingsFieldId('emails.providerList.subject')}
              error={fieldErrors['emails.providerList.subject']}
            >
              <input
                type="text"
                value={draft.emails.providerList.subject}
                onChange={(e) => updateProviderListCopy('subject', e.target.value)}
                maxLength={200}
                style={{ ...inputStyle, ...hi('emails.providerList.subject') }}
                aria-invalid={!!fieldErrors['emails.providerList.subject']}
              />
            </Field>
            <Field label="Callback number" hint="Shown in the body and used for {{phone}}." id={settingsFieldId('emails.providerList.phone')} error={fieldErrors['emails.providerList.phone']}>
              <input
                type="tel"
                value={draft.emails.providerList.phone}
                onChange={(e) => updateProviderListCopy('phone', formatUSPhone(e.target.value))}
                maxLength={40}
                style={{ ...inputStyle, maxWidth: 220, ...hi('emails.providerList.phone') }}
                aria-invalid={!!fieldErrors['emails.providerList.phone']}
              />
            </Field>
            <Field label="Opening" hint="First thing they read, above the list link." id={settingsFieldId('emails.providerList.intro')} error={fieldErrors['emails.providerList.intro']}>
              <textarea
                value={draft.emails.providerList.intro}
                onChange={(e) => updateProviderListCopy('intro', e.target.value)}
                maxLength={2000}
                rows={3}
                style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.5, ...hi('emails.providerList.intro') }}
                aria-invalid={!!fieldErrors['emails.providerList.intro']}
              />
            </Field>
            <Field label="Introducing the list" hint="Sits directly above the button." id={settingsFieldId('emails.providerList.explainer')} error={fieldErrors['emails.providerList.explainer']}>
              <textarea
                value={draft.emails.providerList.explainer}
                onChange={(e) => updateProviderListCopy('explainer', e.target.value)}
                maxLength={2000}
                rows={3}
                style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.5, ...hi('emails.providerList.explainer') }}
                aria-invalid={!!fieldErrors['emails.providerList.explainer']}
              />
            </Field>
            <Field label="Button label" id={settingsFieldId('emails.providerList.ctaLabel')} error={fieldErrors['emails.providerList.ctaLabel']}>
              <input
                type="text"
                value={draft.emails.providerList.ctaLabel}
                onChange={(e) => updateProviderListCopy('ctaLabel', e.target.value)}
                maxLength={80}
                style={{ ...inputStyle, maxWidth: 340, ...hi('emails.providerList.ctaLabel') }}
                aria-invalid={!!fieldErrors['emails.providerList.ctaLabel']}
              />
            </Field>
            <Field label="Closing" hint="Everything after the button." id={settingsFieldId('emails.providerList.closing')} error={fieldErrors['emails.providerList.closing']}>
              <textarea
                value={draft.emails.providerList.closing}
                onChange={(e) => updateProviderListCopy('closing', e.target.value)}
                maxLength={2000}
                rows={4}
                style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.5, ...hi('emails.providerList.closing') }}
                aria-invalid={!!fieldErrors['emails.providerList.closing']}
              />
            </Field>
            <Field label="Sign-off" id={settingsFieldId('emails.providerList.signOff')} error={fieldErrors['emails.providerList.signOff']}>
              <input
                type="text"
                value={draft.emails.providerList.signOff}
                onChange={(e) => updateProviderListCopy('signOff', e.target.value)}
                maxLength={120}
                style={{ ...inputStyle, maxWidth: 340, ...hi('emails.providerList.signOff') }}
                aria-invalid={!!fieldErrors['emails.providerList.signOff']}
              />
            </Field>
          </div>

          {dashFields.length > 0 && (
            <div style={dashWarnStyle}>
              <strong>Heads up:</strong> {dashFields.join(', ')}{' '}
              {dashFields.length === 1 ? 'contains' : 'contain'} a long dash. Families read
              these as machine-written, so a period, comma, or parentheses reads better.
              Saving is still allowed.
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 14 }}>
            <button
              type="button"
              onClick={() => setShowEmailPreview((v) => !v)}
              className={btn}
            >
              <Eye size={14} /> {showEmailPreview ? 'Hide Preview' : 'Preview Email'}
            </button>
            <button
              type="button"
              onClick={sendProviderListTest}
              disabled={sendingTest}
              className={btn}
              title="Sends to your own account email, never to a family"
            >
              <Send size={14} /> {sendingTest ? 'Sending…' : 'Send Test to Myself'}
            </button>
            <button type="button" onClick={resetProviderListCopy} className={btn}>
              <RotateCcw size={14} /> Restore Default Wording
            </button>
          </div>
          {testResult && (
            <div
              style={{
                marginTop: 10, fontSize: 13,
                color: testResult.kind === 'ok' ? '#1e7a3d' : '#b3261e',
              }}
              role="status"
            >
              {testResult.text}
            </div>
          )}

          {showEmailPreview && (
            <div style={{ marginTop: 14 }}>
              <div style={previewMetaStyle}>
                <div><strong>Subject:</strong> {emailPreview.subject}</div>
                <div style={{ color: '#7f8c8d', marginTop: 2 }}>
                  Sample data: contact &ldquo;Danielle Carter&rdquo;, child &ldquo;Amaya&rdquo;.
                  Unsaved edits included.
                </div>
              </div>
              <iframe
                title="Provider list email preview"
                srcDoc={emailPreview.html}
                style={previewFrameStyle}
              />
            </div>
          )}
        </SettingsSection>

        <Link href="/admin/settings/billing-rates" className={styles.billing} hidden={activeGroup !== 'Office & billing'}>
          <strong>Billing Rates</strong><ArrowRight size={16} aria-hidden />
        </Link>
      </div>

      {toast && (
        <div
          style={toast.kind === 'ok' ? toastOkStyle : toastErrStyle}
          role="status"
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

/** Field keys as they're labelled in the form, for the long-dash warning. */
const PROVIDER_LIST_FIELD_LABELS: Record<keyof ProviderListEmailSettings, string> = {
  subject: 'Subject',
  phone: 'Callback number',
  intro: 'Opening',
  explainer: 'Introducing the list',
  ctaLabel: 'Button label',
  closing: 'Closing',
  signOff: 'Sign-off',
};

// --- Small composition helpers used inside the page only ---

function SettingsSection({ title, group, hidden, status, children }: {
  title: string;
  group: SettingsGroup;
  hidden: boolean;
  status?: string;
  children: React.ReactNode;
}) {
  return (
    <details className={styles.item} data-settings-group={group} hidden={hidden}>
      <summary>
        <h2>{title}</h2>
        {status && <small>{status}</small>}
        <ChevronDown size={16} aria-hidden />
      </summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}

function Field({
  label,
  hint,
  children,
  id,
  error,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  id?: string;
  error?: string;
}) {
  return (
    <label id={id} className={styles.field}>
      <span>{label}</span>
      {children}
      <FieldError message={error} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}) {
  return (
    <label className={styles.toggle}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    </label>
  );
}

// --- Styles (match Patients / Users page conventions) ---

const infoBannerStyle: React.CSSProperties = {
  background: '#fff4e5',
  border: '1px solid #f5c98a',
  color: '#7c3a00',
  padding: '8px 12px',
  borderRadius: 6,
  fontSize: 13,
  marginBottom: 16,
};
const sectionSubStyle: React.CSSProperties = {
  fontSize: 13,
  color: '#506477',
  margin: '0 0 12px',
  lineHeight: 1.5,
};
const fieldGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))',
  gap: 12,
};
const inputStyle: React.CSSProperties = {
  padding: '5px 9px',
  border: '1px solid #d0d7de',
  borderRadius: 6,
  fontSize: 'var(--field-font)',
  fontFamily: 'inherit',
};
const placeholderNoteStyle: React.CSSProperties = {
  background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6,
  padding: '10px 12px', fontSize: 12.5, color: '#475569', lineHeight: 1.6,
};
const codeStyle: React.CSSProperties = {
  background: '#eef5ff', color: '#1a3a5c', borderRadius: 4,
  padding: '1px 5px', fontSize: 12, fontWeight: 600,
};
const dashWarnStyle: React.CSSProperties = {
  marginTop: 12, background: '#fef6e7', border: '1px solid #f5e3c0',
  borderRadius: 6, padding: '10px 12px', fontSize: 12.5, color: '#9a6400',
  lineHeight: 1.55,
};
const previewMetaStyle: React.CSSProperties = {
  border: '1px solid #e5e7eb', borderBottom: 'none',
  borderRadius: '8px 8px 0 0', background: '#f8fafc',
  padding: '10px 12px', fontSize: 13, color: '#374151',
};
const previewFrameStyle: React.CSSProperties = {
  display: 'block', width: '100%', height: 520,
  border: '1px solid #e5e7eb', borderRadius: '0 0 8px 8px', background: '#fff',
};
const selectStyle: React.CSSProperties = {
  ...inputStyle,
  appearance: 'none',
  WebkitAppearance: 'none',
  MozAppearance: 'none',
  paddingRight: 36,
  background:
    "white url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23555' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\") no-repeat right 12px center",
  backgroundSize: '14px',
  cursor: 'pointer',
};
const toastOkStyle: React.CSSProperties = {
  position: 'fixed',
  bottom: 20,
  right: 20,
  background: '#0e7c4a',
  color: 'white',
  padding: '10px 16px',
  borderRadius: 8,
  fontSize: 13,
  boxShadow: '0 8px 20px rgba(0,0,0,0.2)',
  zIndex: 1100,
};
const toastErrStyle: React.CSSProperties = {
  ...toastOkStyle,
  background: '#c62828',
};
const saveErrorBannerStyle: React.CSSProperties = {
  margin: '0 0 16px',
  padding: '10px 14px',
  borderRadius: 8,
  background: '#fdecea',
  border: '1px solid #f3b6b0',
  color: '#b3261e',
  fontSize: 13,
  fontWeight: 600,
};
const smallNumberInputStyle: React.CSSProperties = {
  width: '100%',
  minWidth: 0,
  padding: '6px 8px',
  border: '1px solid #d0d7de',
  borderRadius: 4,
  fontSize: 'var(--field-font)',
  fontFamily: 'inherit',
  textAlign: 'center',
};

// Human-readable labels for the vital-range editor — mirror the
// strings already shown elsewhere in the app (the "Ranges based on
// age group" banner on the detail view + PDF).
const AGE_GROUP_LABELS: Record<VitalAgeGroupKey, string> = {
  newborn: 'Newborn (0-28 days)',
  infant: 'Infant (1-12 months)',
  toddler: 'Toddler (1-3 years)',
  preschool: 'Preschool (4-5 years)',
  schoolAge: 'School Age (6-12 years)',
  adolescent: 'Adolescent (13-17 years)',
  adult: 'Adult (18-64 years)',
  elderly: 'Elderly (65+ years)',
};
const VITAL_LABELS: Record<VitalRangeKey, string> = {
  temperature: 'Temperature (°F)',
  systolic: 'Systolic BP (mmHg)',
  diastolic: 'Diastolic BP (mmHg)',
  pulse: 'Pulse (bpm)',
  respiration: 'Respirations (/min)',
  oxygenSaturation: 'O2 Saturation (%)',
};
