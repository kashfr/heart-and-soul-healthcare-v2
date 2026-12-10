'use client';

import { isAssistantRole } from '@/lib/roles';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { useEffect, useMemo, useRef, useState } from 'react';
import { btn, btnPrimary, btnSm } from '@/components/buttons';
import styles from './ClientDashboard.module.css';
import Link from 'next/link';
import { ClientPhones } from './ClientPhones';
import dynamic from 'next/dynamic';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ChevronRight,
  MapPin,
  Pencil,
  MessagesSquare,
  Pill,
  FileText,
  ClipboardList,
  Copy,
  Activity,
  AlertTriangle,
  CalendarClock,
  FolderOpen,
  ListChecks,
  Clock,
  Stethoscope,
  TrendingUp,
} from 'lucide-react';
import { AuthGuard } from '@/components/AuthGuard';
import { ClientActivityLog } from '@/components/ClientActivityLog';
import { AssistantAccessGate, useAssistantGrant } from '@/components/AssistantAccessGate';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { getPatient, getPatientClinical, type Patient, type PatientClinical } from '@/lib/patients';
import { describeBaselines } from '@/lib/vitalsBaselines';
import { formatUSFaxNumber } from '@/lib/verbalOrderShared';
import { getMarOrders, getAdministrationsForRange, type MarOrder, type MarAdministration } from '@/lib/mar';
import { getNotesForPatient } from '@/lib/submissions';
import { getPatientDocuments, type PatientDocument } from '@/lib/patientDocuments';
import { getVisitsForPatient, type PatientVisit } from '@/lib/patientVisits';
import { epicTrainingEnabled } from '@/lib/epicChart';
import EpicChartRecords from './EpicChartRecords';
import DocumentsSection from './DocumentsSection';
import VisitsSection from './VisitsSection';
import QuickNotesSection from './QuickNotesSection';
import HandoffBoardSection from './HandoffBoardSection';
import VerbalOrdersSection from './VerbalOrdersSection';
import MedErrorsSection from './MedErrorsSection';
import SeizureLogSection from './SeizureLogSection';
import CarePlanSection from './CarePlanSection';
import HoursSection from './HoursSection';
import CareContacts from './CareContacts';
import AssignedNursePreview from './AssignedNursePreview';
import { PLAN_OF_TREATMENT_MAX_DAYS, PLAN_OF_TREATMENT_SOON_DAYS, RN_OVERSIGHT_DAYS, planOfTreatmentExpected, rnOversightExpected, supervisoryRule } from '@/lib/programVisitRules';
import ServicePlanSection from './ServicePlanSection';
import CommunicationsLog from '@/components/CommunicationsLog';
import { SERVICE_PLAN_DOC_CATEGORY, SERVICE_PLAN_MAX_DAYS } from '@/lib/servicePlanShared';
import { monthLabel } from '@/lib/shiftHours';
import { physicianAttributionPending, physicianOrderStale } from '@/lib/marShared';
import {
  adverseEvents,
  ageYears,
  bestCurrency,
  careTeamFromNotes,
  currentAdmins,
  dateCurrency,
  documentCurrency,
  planOfTreatmentCurrency,
  largestGapDays,
  latestCompletedVisitISO,
  lastDocumentedVisit,
  marComplianceStats,
  notesInWindow,
  overdueVisits,
  shiftISO,
  timelinessStats,
  upcomingVisits,
  type DashboardNote,
  outOfWindowDoseCount,
} from '@/lib/clientDashboardShared';

// The dashboard grew to seven full sections; tabs keep each audience's view
// to one screen. The identity header stays above the tabs (context never
// scrolls away); Overview is the triage view — alerts, stat tiles, the next
// visits, and recent activity. The active tab lives in the URL (?tab=) so
// views are shareable/deep-linkable.
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'trends', label: 'Trends' },
  { key: 'readiness', label: 'Survey Readiness' },
  { key: 'documents', label: 'Documents' },
  { key: 'serviceplan', label: 'Service Plan' },
  { key: 'communications', label: 'Communications' }, // staff-only
  // Staff-only: the care-task editor that used to be the Care Plans sidebar
  // tab (nav consolidation, Aug 2026). Hidden from nurses at render time and
  // guarded in the tab resolver below.
  { key: 'careplan', label: 'Care Plan' },
  // Owner-only: authorized hours vs documented shift hours (billing + the
  // parent's "how many hours are left"). Hidden from every other role and
  // while an admin previews a nurse's view; guarded in the resolver below.
  { key: 'hours', label: 'Hours' },
  { key: 'activity', label: 'Activity Log' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

function isTabKey(v: string | null): v is TabKey {
  return TABS.some((t) => t.key === v);
}

// Charts are heavy (recharts) and browser-only; load them after the shell so
// the dashboard paints fast and SSR never touches the chart lib.
const ClientCharts = dynamic(() => import('./ClientCharts'), {
  ssr: false,
  loading: () => <PortalLoadingPanel label="Loading charts…" compact />,
});

// Survey-readiness clocks. Supervisory visits and RN oversight follow the
// client's program (programVisitRules.ts): the interval differs by program,
// and RN oversight applies to NOW/COMP, not to GAPP shift nursing. The
// physician plan of treatment is checked for GAPP only.
const RN_OVERSIGHT_MAX_DAYS = RN_OVERSIGHT_DAYS;

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(iso: string): string {
  if (!iso) return '';
  return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtTime(hhmm?: string): string {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function initialsOf(name: string): string {
  return (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

type Signal = 'good' | 'warn' | 'bad' | 'none';

interface ActivityItem {
  when: Date;
  text: string;
  kind: 'note' | 'med' | 'dose';
  /** Where the entry came from, so the row opens the actual record. */
  href?: string;
  /** Tooltip on the link ("Open this progress note"). */
  hint?: string;
}

function tsToDate(v: unknown): Date | null {
  return v && typeof (v as { toDate?: () => Date }).toDate === 'function'
    ? (v as { toDate: () => Date }).toDate()
    : null;
}

/**
 * Per-client dashboard: identity + clinical header, stat tiles, the compliance
 * nurse's survey-readiness baseline, and a recent-activity feed. Everything
 * renders from data the care team can already read (notes, MAR, patient
 * profile) — no new permissions. Charts (phase 2), documents (phase 3), and
 * scheduled visits (phase 4) extend this page.
 */
function ClientDashboardInner() {
  const params = useParams();
  const patientId = String(params.patientId);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const { uid, role, isViewingAs } = useEffectiveUser();
  const isNurse = role === 'nurse';
  // Writes (upload/archive) always act as the REAL signed-in user — the
  // Firestore create rule pins uploadedBy to auth.uid, so a view-as session
  // can't forge authorship.
  const { user, profile } = useAuth();
  const realRole = profile?.role || '';
  // Core staff (admin, supervisor) do everything, including clinical work and
  // deletes. A virtual assistant the owner granted client access (Settings >
  // Assistant Client Access) maintains the record like staff; the rules stop
  // her short of deleting, and clinical charting stays with clinicians.
  const { grant: assistantGrant } = useAssistantGrant();
  const canEditClient = role === 'admin' || role === 'supervisor' || (isAssistantRole(role) && !!assistantGrant?.editInfo);
  const coreStaff = realRole === 'admin' || realRole === 'supervisor';
  const realStaff = coreStaff || (isAssistantRole(realRole) && !!assistantGrant?.editInfo);
  // Hours: the owner and a granted assistant (who transcribes the letters);
  // dollars inside stay owner-only. The Activity Log (audit + undo) is the
  // owner's alone. Both hide while previewing another user's view.
  // Previewing a granted assistant shows her Hours tab as she sees it (no
  // dollars; Add and Edit visible, with the save itself blocked by View As).
  const showHoursTab = (realRole === 'admin' && !isViewingAs) || (isAssistantRole(role) && !!assistantGrant);
  const hoursOwnerView = realRole === 'admin' && !isViewingAs;
  const hoursReadOnly = isAssistantRole(realRole) && !assistantGrant?.editInfo;
  const showActivityTab = realRole === 'admin' && !isViewingAs;
  // Care plan is a staff surface; a nurse deep-linking ?tab=careplan lands on
  // Overview instead of an editor she isn't meant to drive.
  const tab: TabKey =
    isTabKey(tabParam) && !((tabParam === 'careplan' || tabParam === 'communications') && isNurse) && !(tabParam === 'hours' && !showHoursTab) && !(tabParam === 'activity' && !showActivityTab)
      ? tabParam
      : 'overview';
  const setTab = (next: TabKey) => {
    router.replace(next === 'overview' ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  };
  const { settings } = useSettings();

  const [patient, setPatient] = useState<Patient | null>(null);
  const [clinical, setClinical] = useState<PatientClinical | null>(null);
  const [orders, setOrders] = useState<MarOrder[]>([]);
  const [admins, setAdmins] = useState<MarAdministration[]>([]);
  const [notes, setNotes] = useState<DashboardNote[]>([]);
  const [documents, setDocuments] = useState<PatientDocument[]>([]);
  const [visits, setVisits] = useState<PatientVisit[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Phone: the tab strip scrolls sideways. Keep the active tab in view and
  // show a fade on the right edge while more tabs are hidden past it.
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const [tabsMore, setTabsMore] = useState(false);
  // Tracks the patient currently on screen so a slow refetch for a previous
  // client can never land its documents under this one's URL.
  const patientIdRef = useRef(patientId);

  const showToast = (msg: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  };

  useEffect(() => {
    const bar = tabBarRef.current;
    if (!bar) return;
    const update = () => setTabsMore(bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1);
    update();
    bar.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(bar);
    return () => {
      bar.removeEventListener('scroll', update);
      ro?.disconnect();
    };
    // The bar only exists once the client has loaded.
  }, [loading, patient]);

  useEffect(() => {
    // Scroll the strip (never the page) so the active tab is visible and
    // clear of the right-edge fade, with the next tab peeking past it.
    const bar = tabBarRef.current;
    const active = bar?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!bar || !active) return;
    const left = active.offsetLeft - bar.offsetLeft;
    const right = left + active.offsetWidth;
    if (left < bar.scrollLeft) bar.scrollLeft = Math.max(0, left - 12);
    else if (right > bar.scrollLeft + bar.clientWidth - 48) bar.scrollLeft = right - bar.clientWidth + 48;
  }, [tab, loading, patient]);

  const today = todayISO();
  const start90 = shiftISO(today, -89);
  const start30 = shiftISO(today, -29);

  useEffect(() => {
    let cancelled = false;
    patientIdRef.current = patientId;
    // Reset before fetching so navigating between clients can't show client
    // A's PHI under client B's URL while B's data loads.
    setLoading(true);
    setPatient(null);
    setClinical(null);
    setOrders([]);
    setAdmins([]);
    setNotes([]);
    setDocuments([]);
    setVisits([]);
    (async () => {
      const [p, c, o, a, n, docs, vis] = await Promise.all([
        getPatient(patientId),
        getPatientClinical(patientId),
        getMarOrders(patientId),
        getAdministrationsForRange(patientId, start90, today),
        getNotesForPatient(patientId),
        getPatientDocuments(patientId),
        getVisitsForPatient(patientId),
      ]);
      if (cancelled) return;
      setPatient(p);
      setClinical(c);
      setOrders(o);
      setAdmins(a);
      setNotes(n);
      setDocuments(docs);
      setVisits(vis);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // start90/today are derived from the clock; patientId is the real key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  const notes90 = useMemo(() => notesInWindow(notes, start90, today), [notes, start90, today]);

  const lastVisit = notes.find((n) => n.dateISO && n.dateISO <= today)?.dateISO || '';
  const daysSinceVisit = lastVisit ? Math.max(0, Math.round((new Date(today + 'T12:00:00').getTime() - new Date(lastVisit + 'T12:00:00').getTime()) / 86400000)) : null;
  const visitsThisMonth = notes.filter((n) => n.dateISO.startsWith(today.slice(0, 7))).length;
  const activeOrders = orders.filter((o) => o.status === 'active');
  const prnCount = activeOrders.filter((o) => o.isPRN).length;
  // DBHDD D.1: every administered med needs a current signed physician order.
  // Orders whose author flagged the physician unknown (or legacy junk values
  // like "N/A") stay counted here until someone fills the real name in.
  const physicianPendingCount = activeOrders.filter((o) => physicianAttributionPending(o)).length;
  // D.1 second half: the signed order itself must be dated within 12 months.
  const staleOrderCount = activeOrders.filter((o) => physicianOrderStale(o, today)).length;
  // Verbal orders whose signed copy hasn't come back: no signed order behind
  // the med yet, whatever its start date says. Counted separately so the
  // tile can say "awaiting signature" rather than "older than 12 months".
  const pendingVerbalCount = activeOrders.filter((o) => o.verbalOrderPending === true).length;

  const mar30 = useMemo(
    () => marComplianceStats(orders, admins, start30, today, today),
    [orders, admins, start30, today],
  );
  const timeliness = useMemo(() => timelinessStats(notes90), [notes90]);
  const gap = useMemo(() => largestGapDays(notes, start90, today), [notes, start90, today]);
  const adverse = useMemo(() => adverseEvents(notes90), [notes90]);
  const team = useMemo(() => careTeamFromNotes(notes), [notes]);

  // Currency tiles (baseline intervals; tune with the compliance nurse).
  // Supervisory currency counts BOTH evidence sources: uploaded visit forms
  // (docDate) and visits marked completed on the schedule — whichever is
  // fresher wins.
  const supRule = supervisoryRule(patient?.program, patient?.serviceLevel);
  const SUPERVISORY_MAX_DAYS = supRule.days;
  const supCurrency = useMemo(
    () =>
      bestCurrency(
        documentCurrency(documents, 'Supervisory Visit', SUPERVISORY_MAX_DAYS, today),
        dateCurrency(latestCompletedVisitISO(visits, 'supervisory', today), SUPERVISORY_MAX_DAYS, today),
      ),
    [documents, visits, today, SUPERVISORY_MAX_DAYS],
  );
  // Monthly RN oversight is a NOW/COMP (DBHDD) requirement. For a client it
  // does not apply to, the card says so and nothing is flagged.
  const rnExpected = rnOversightExpected({ program: patient?.program, serviceLevel: patient?.serviceLevel });
  // RN oversight is document-only evidence: unlike supervisory visits there is
  // no 'rn-oversight' visit type on the schedule to cross-check against, so the
  // uploaded form is the sole source.
  const rnCurrency = useMemo(
    () => documentCurrency(documents, 'RN Oversight', RN_OVERSIGHT_MAX_DAYS, today),
    [documents, today],
  );
  const pocCurrency = useMemo(
    () => planOfTreatmentCurrency(documents, PLAN_OF_TREATMENT_MAX_DAYS, PLAN_OF_TREATMENT_SOON_DAYS, today),
    [documents, today],
  );
  // Only GAPP has a physician plan of treatment the portal can date; the
  // card and its alerts are left off for every other program.
  const pocExpected = planOfTreatmentExpected(patient?.program);
  // The agency's own Service Plan: signing a plan or a "no changes" review
  // files a PDF under this category, dated that day, so the newest one is the
  // last review. 111-8-65-.11(2): nursing plans every 62 days.
  const servicePlanCurrency = useMemo(
    () => documentCurrency(documents, SERVICE_PLAN_DOC_CATEGORY, SERVICE_PLAN_MAX_DAYS, today),
    [documents, today],
  );

  // Upload rights: staff, or a nurse on THIS client's care team (real user —
  // the create rules verify the same thing server-side).
  const canUploadDocs =
    realStaff ||
    (realRole === 'nurse' && !!user?.uid && (patient?.assignedNurseIds || []).includes(user.uid));

  const address = useMemo(() => {
    const fromProfile = [patient?.street, patient?.city, patient?.state, patient?.zip].filter(Boolean).join(', ');
    if (fromProfile) return fromProfile;
    const n = notes.find((x) => x.addrLine1);
    return n ? [n.addrLine1, n.city, n.state, n.postal].filter(Boolean).join(', ') : '';
  }, [patient, notes]);

  // Declared before the activity memo below, which links medication and
  // dose entries into the MAR.
  const marHref = isNurse ? `/admin/mar/${patientId}` : `/admin/records/${patientId}/mar`;

  const activity = useMemo<ActivityItem[]>(() => {
    const items: ActivityItem[] = [];
    // Rank note candidates by WHEN THEY WERE SUBMITTED, not date of service —
    // a backdated note submitted today belongs at the top of recent activity.
    const bySubmitted = notes
      .filter((n) => n.submittedAt)
      .sort((a, b) => (b.submittedAt?.getTime() || 0) - (a.submittedAt?.getTime() || 0))
      .slice(0, 15);
    for (const n of bySubmitted) {
      items.push({
        when: n.submittedAt as Date,
        kind: 'note',
        text: `${n.noteType === 'rn-oversight-visit' ? 'RN oversight visit' : n.noteType === 'home-supervisory-visit' ? 'Home supervisory visit' : 'Progress note'} for ${fmtDate(n.dateISO)} by ${n.nurseName || 'a nurse'}${n.credential ? `, ${n.credential}` : ''}`,
        href: `/admin/submissions/${n.id}`,
        hint: 'Open this note',
      });
    }
    // Medication entries open the MAR on the month the change was made, so a
    // med added in July doesn't land on the current month's grid.
    const marMonthHref = (d: Date) =>
      `${marHref}?month=${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    for (const o of orders) {
      const created = tsToDate(o.createdAt);
      if (created) {
        items.push({
          when: created,
          kind: 'med',
          text: `Medication added: ${o.medName} ${o.dose}${o.units ? ` ${o.units}` : ''}${o.createdByName ? ` (by ${o.createdByName})` : ''}`,
          href: marMonthHref(created),
          hint: `Open the MAR for ${o.medName}`,
        });
      }
      const dced = tsToDate(o.discontinuedAt);
      if (dced) {
        items.push({
          when: dced,
          kind: 'med',
          text: `Medication discontinued: ${o.medName}${o.discontinuedByName ? ` (by ${o.discontinuedByName})` : ''}`,
          href: marMonthHref(dced),
          hint: `Open the MAR for ${o.medName}`,
        });
      }
    }
    // Amendment-resolved, so a corrected record never shows beside its correction.
    for (const a of currentAdmins(admins)) {
      if (a.status === 'held' || a.status === 'refused') {
        const when = tsToDate(a.at);
        if (when) {
          // The dose's own date drives the month (a late entry for the 30th
          // charted on the 1st belongs to the month it was given in).
          const month = /^\d{4}-\d{2}/.test(a.date) ? a.date.slice(0, 7) : null;
          items.push({
            when,
            kind: 'dose',
            text: `Dose ${a.status}: ${a.medNameSnapshot} on ${fmtDate(a.date)}${a.reason ? ` (${a.reason})` : ''}`,
            href: month ? `${marHref}?month=${month}` : marHref,
            hint: `Open the MAR for ${fmtDate(a.date)}`,
          });
        }
      }
    }
    return items.sort((x, y) => y.when.getTime() - x.when.getTime()).slice(0, 10);
  }, [notes, orders, admins, marHref]);

  const age = patient?.dob ? ageYears(patient.dob, today) : null;

  // Survey-readiness signals (baseline thresholds; tune with the compliance nurse).
  const timelinessSignal: Signal =
    timeliness.pctSameDay === null ? 'none' : timeliness.pctSameDay >= 90 ? 'good' : timeliness.pctSameDay >= 75 ? 'warn' : 'bad';
  const gapSignal: Signal = gap === null ? 'none' : gap <= 7 ? 'good' : gap <= 14 ? 'warn' : 'bad';
  const prnSignal: Signal = mar30.prnGiven === 0 ? 'none' : mar30.prnPendingResult === 0 ? 'good' : 'warn';
  const doseSignal: Signal = mar30.expected === 0 ? 'none' : mar30.undocumented === 0 ? 'good' : 'bad';
  const adverseSignal: Signal =
    adverse.length === 0 ? 'good' : adverse.every((e) => e.physNotified === 'Yes') ? 'warn' : 'bad';
  const physicianSignal: Signal =
    activeOrders.length === 0 ? 'none' : physicianPendingCount === 0 ? 'good' : 'bad';
  // Nurse-given doses charted at times outside the documenting nurse's own
  // shift window (60-minute grace) — supervisor review queue, warn tier:
  // prevention now lives at capture, and legacy entries need amendment
  // conversations (usually to family-given), not a red alarm.
  const outOfWindow30 = useMemo(
    () => outOfWindowDoseCount(admins, notes, start30, today),
    [admins, notes, start30, today],
  );
  // Gate on ALL charted given doses — scheduled AND PRN/one-off — or a
  // client whose only doses are PRN would show 'No doses charted' while an
  // out-of-window PRN dose hides behind it.
  const given30 = mar30.given + mar30.prnGiven;
  const shiftIntegritySignal: Signal =
    outOfWindow30 > 0 ? 'warn' : given30 === 0 ? 'none' : 'good';
  const orderCurrencySignal: Signal =
    activeOrders.length === 0 ? 'none' : staleOrderCount > 0 ? 'bad' : pendingVerbalCount > 0 ? 'warn' : 'good';
  // Warn (not bad): the attestation checkbox is new, so historical refusals
  // all read as un-notified; treat as follow-up work, not a red alarm.
  const notifySignal: Signal =
    mar30.refusedTotal === 0 ? 'none' : mar30.refusedNoNotify === 0 ? 'good' : 'warn';

  // Cards with nothing to check for this client are left off the Survey
  // Readiness tab (and named in one quiet line under it) rather than shown
  // as grey "none" tiles: the medication cards when the MAR has nothing in
  // that window, and RN oversight when the program does not call for it.
  const medCardSignals: Array<[string, Signal]> = [
    ['Scheduled Doses', doseSignal],
    ['PRN Follow-Up', prnSignal],
    ['Physician Attribution', physicianSignal],
    ['Physician Order Currency', orderCurrencySignal],
    ['Prescriber Notification', notifySignal],
    ['Shift-Window Integrity', shiftIntegritySignal],
  ];
  const medCardsShown = medCardSignals.filter(([, sig]) => sig !== 'none').length;
  const hiddenReadiness = [
    ...medCardSignals.filter(([, sig]) => sig === 'none').map(([name]) => name),
    ...(rnExpected ? [] : ['RN Oversight']),
    ...(pocExpected ? [] : ['Physician Plan of Treatment']),
  ];

  // Overview tab derivations: the alert strip surfaces every red condition
  // from anywhere on the dashboard with a jump to where it lives, and the
  // Survey-readiness tab label wears the count of red signals so problems
  // are visible from every tab.
  const overdueList = useMemo(() => overdueVisits(visits, today), [visits, today]);
  const nextVisit = useMemo(() => upcomingVisits(visits, today, 1)[0], [visits, today]);
  const documentedVisit = useMemo(() => lastDocumentedVisit(notes, visits, today), [notes, visits, today]);
  // Each row opens one destination. Keep every finding visible, including
  // distinct issues that happen to share the same destination.
  const marFindings: string[] = [];
  const scheduleFindings: string[] = [];
  const documentFindings: string[] = [];
  const servicePlanFindings: string[] = [];
  if (mar30.undocumented > 0) {
    marFindings.push(`${mar30.undocumented} scheduled dose${mar30.undocumented === 1 ? '' : 's'} undocumented in the past 30 days`);
  }
  if (mar30.prnPendingResult > 0) {
    marFindings.push(`${mar30.prnPendingResult} PRN result${mar30.prnPendingResult === 1 ? '' : 's'} pending`);
  }
  if (physicianPendingCount > 0) {
    marFindings.push(`${physicianPendingCount} medication order${physicianPendingCount === 1 ? '' : 's'} missing an ordering physician`);
  }
  if (staleOrderCount > 0) {
    marFindings.push(`${staleOrderCount} medication order${staleOrderCount === 1 ? '' : 's'} older than 12 months (renewal needed)`);
  }
  if (overdueList.length > 0) {
    scheduleFindings.push(`${overdueList.length} visit${overdueList.length === 1 ? '' : 's'} past due without a completion record`);
  }
  if (supCurrency.status === 'bad') scheduleFindings.push('Supervisory visit overdue');
  if (supCurrency.status === 'none') scheduleFindings.push('No supervisory visit on record');
  if (rnExpected && rnCurrency.status === 'bad') documentFindings.push('RN oversight overdue');
  if (rnExpected && rnCurrency.status === 'none') documentFindings.push('No RN oversight on file');
  if (pocExpected && pocCurrency.status === 'bad') documentFindings.push('Physician plan of treatment over 6 months old');
  if (pocExpected && pocCurrency.status === 'none') documentFindings.push('No physician plan of treatment on file');
  if (servicePlanCurrency.status === 'bad') servicePlanFindings.push('Service plan review overdue');
  if (servicePlanCurrency.status === 'none') servicePlanFindings.push('No service plan on file');

  const followUps = [
    { label: 'Survey readiness', findings: adverseSignal === 'bad' ? ['Adverse reaction without documented physician notification'] : [], go: () => setTab('readiness') },
    { label: 'Medication record', findings: marFindings, go: () => router.push(marHref) },
    { label: 'Verbal orders', findings: pendingVerbalCount ? [`${pendingVerbalCount} verbal order${pendingVerbalCount === 1 ? '' : 's'} awaiting the physician’s signature`] : [], go: () => router.push('/admin/verbal-orders') },
    { label: 'Schedule', findings: scheduleFindings, go: () => setTab('schedule') },
    { label: 'Documents', findings: documentFindings, go: () => setTab('documents') },
    { label: 'Service plan', findings: servicePlanFindings, go: () => setTab('serviceplan') },
  ].filter(group => group.findings.length > 0);
  const readinessBadge = [
    timelinessSignal,
    gapSignal,
    doseSignal,
    prnSignal,
    physicianSignal,
    orderCurrencySignal,
    adverseSignal,
    supCurrency.status,
    rnExpected ? rnCurrency.status : 'none',
    pocExpected ? pocCurrency.status : 'none',
    servicePlanCurrency.status,
  ].filter((s) => s === 'bad').length;

  return (
    <div className={`portal-page-width ${styles.page}`}>
      <div style={{ marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Link href="/admin/clients" style={backLinkStyle}>
          <ArrowLeft size={14} /> Back to Clients
        </Link>
        {patient && !loading && realRole === 'admin' && !isViewingAs &&
          <AssignedNursePreview key={patientId} assignedIds={patient.assignedNurseIds} />}
      </div>

      {loading ? (
        <PortalLoadingPanel label="Loading dashboard…" />
      ) : !patient ? (
        <div style={emptyCardStyle}>Client not found.</div>
      ) : isNurse && !(patient.assignedNurseIds || []).includes(uid || '') ? (
        // Not on this client's care team: her data reads would all be denied by
        // Firestore rules and return empty, which would render as affirmative
        // "all clear" compliance cards — misinformation, not privacy. Say the
        // truth instead.
        <div style={emptyCardStyle}>
          You&apos;re not on {patient.name ? `${patient.name}'s` : 'this client&apos;s'} care team, so their
          record isn&apos;t available to you. If this client was recently assigned to you, ask your
          supervisor to add you to the care team.
        </div>
      ) : (
        <>
          {/* Identity header */}
          <header>
            <div className={styles.identity}>
              <div className={styles.avatar} aria-hidden="true">{initialsOf(patient.name)}</div>
              <div className={styles.identityText}>
                <h1>{patient.name}</h1>
                <div style={identityLineStyle}>
                  {age !== null ? `${age} yrs · ` : ''}
                  {patient.dob ? `DOB ${fmtDate(patient.dob)}` : ''}
                  {patient.mrn ? ` · Record #${patient.mrn}` : ''}
                  {clinical?.sex ? ` · ${clinical.sex}` : ''}
                </div>
                <ClientPhones primary={patient.primaryPhone} secondary={patient.secondaryPhone} />
              </div>
              <div className={styles.actions}>
                <Link href={`/progress-note?patient=${patientId}`} className={`${btnPrimary} ${styles.newNote}`}>
                  <FileText size={15} /> New Progress Note
                </Link>
                <Link href={marHref} className={btn}>
                  <Pill size={15} /> Open MAR
                </Link>
                {!isNurse && (
                  <Link href={`/admin/records/${patientId}`} className={btn}>
                    <ClipboardList size={15} /> Manage Record
                  </Link>
                )}
                {canEditClient && (
                  <Link
                    href={{ pathname: '/admin/clients', query: {
                      edit: patientId, from: 'dashboard', ...(tab === 'overview' ? {} : { tab }),
                    } }}
                    replace
                    prefetch={false}
                    className={btn}
                  >
                    <Pencil size={15} /> Edit Client
                  </Link>
                )}
              </div>
            </div>
            <div className={styles.allergies}><strong>Allergies</strong>
              <span>{clinical ? clinical.allergies?.trim() || 'Not documented' : 'Record unavailable'}</span>
            </div>
            <details key={patientId} className={styles.profileDetails}>
              <summary>
                <span>Clinical profile, care team &amp; contacts</span>
                <ChevronRight size={16} aria-hidden="true" />
              </summary>
              {/* Read from the existing protected clinical profile, never the
                  broadly readable client directory. Hide in VA previews too. */}
              {clinical && !isAssistantRole(role) && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8, fontSize: 14 }}>
                  <span style={{ color: '#64748b' }}>Medicaid ID:</span>
                  <strong style={{ color: NAVY, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                    {clinical.medicaidId?.trim() || 'Not on file'}
                  </strong>
                  {clinical.medicaidId?.trim() && (
                    <button
                      type="button"
                      aria-label="Copy Medicaid ID"
                      title="Copy Medicaid ID"
                      className={`${btn} ${btnSm}`}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(clinical.medicaidId!.trim());
                          showToast('Medicaid ID copied');
                        } catch {
                          showToast('Could not copy. Select the Medicaid ID and copy it manually.');
                        }
                      }}
                    >
                      <Copy size={13} aria-hidden="true" /> Copy
                    </button>
                  )}
                </div>
              )}
              {address && (
                <div style={addressLineStyle}>
                  <MapPin size={13} style={{ flexShrink: 0, marginTop: 2 }} /> {address}
                </div>
              )}
              <div style={headerGridStyle}>
                <HeaderField label="Diagnosis" value={patient.diagnosis} />
                <HeaderField
                  label="Attending physician"
                  value={[clinical?.physicianName, clinical?.physicianPhone, clinical?.physicianFax ? `fax ${formatUSFaxNumber(clinical.physicianFax)}` : ''].filter(Boolean).join(' · ')}
                />
                <HeaderField label="Diet / special instructions" value={clinical?.diet} />
                <HeaderField
                  label="Vitals baselines"
                  value={
                    clinical?.vitalsBaselines && describeBaselines(clinical.vitalsBaselines)
                      ? `${describeBaselines(clinical.vitalsBaselines)}${clinical.vitalsBaselinesNote ? ` (${clinical.vitalsBaselinesNote})` : ''}`
                      : 'None set; age-based ranges apply'
                  }
                />
              </div>
              {team.length > 0 && (
                <div style={teamRowStyle}>
                  <span style={teamLabelStyle}>Care team:</span>
                  {team.map((m) => (
                    <span key={m.uid} style={teamChipStyle} title={m.name}>
                      <span style={teamInitialsStyle}>{initialsOf(m.name)}</span>
                      {m.name}
                      {m.credential ? `, ${m.credential}` : ''}
                    </span>
                  ))}
                </div>
              )}
              <CareContacts key={patientId} patientId={patientId} canEdit={realStaff && !isNurse}
                actorName={profile?.displayName || user?.email || ''} onToast={showToast} />
            </details>
          </header>

          {/* Tab bar */}
          <div className={styles.tabsWrap} data-more={tabsMore ? 'true' : 'false'}>
          <div ref={tabBarRef} className={styles.tabs} role="tablist" aria-label="Dashboard sections">
            {TABS.filter((t) => ((t.key !== 'careplan' && t.key !== 'communications') || !isNurse) && (t.key !== 'hours' || showHoursTab) && (t.key !== 'activity' || showActivityTab)).map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
              >
                {t.label}
                {t.key === 'readiness' && readinessBadge > 0 && <span style={tabBadgeStyle}>{readinessBadge}</span>}
              </button>
            ))}
          </div>
          <div className={styles.tabsFade} aria-hidden="true" />
          </div>

          {tab === 'overview' && (
            <>
              <div className={styles.overviewLayout}>
                <section className={styles.attention} aria-labelledby="needs-attention">
                  <h2 id="needs-attention">Needs attention</h2>
                  <div className={styles.visitPair}>
                    <div><h3>Last documented visit</h3>
                      {documentedVisit ? <>
                        <strong>{fmtDate(documentedVisit.date)} {fmtTime(documentedVisit.time)}</strong>
                        <span>{documentedVisit.nurse}</span>
                        {documentedVisit.noteId ? !isAssistantRole(role) && <Link href={`/admin/submissions/${documentedVisit.noteId}`}>Open visit note →</Link>
                          : <button onClick={() => setTab('schedule')}>View schedule →</button>}
                      </> : <span>No visit documented in this record.</span>}
                    </div>
                    <div><h3>Next scheduled visit</h3>
                      {nextVisit ? <><strong>{fmtDate(nextVisit.date)} {fmtTime(nextVisit.startTime)}</strong>
                        <span>{[nextVisit.type === 'supervisory' ? 'Supervisory visit' : 'Shift', nextVisit.nurseName].filter(Boolean).join(' · ')}</span></> :
                        <span>No upcoming visit on file.</span>}
                      <button onClick={() => setTab('schedule')}>View schedule →</button>
                    </div>
                  </div>
                  {followUps.length > 0 && (
                    <section className={styles.followUps} aria-labelledby="follow-up-heading">
                      <h3 id="follow-up-heading"><AlertTriangle size={14} aria-hidden="true" /> Follow-up needed</h3>
                      <ul>
                        {followUps.map(({ label, findings, go }) => (
                          <li key={label}>
                            <button type="button" onClick={go}>
                              <strong>{label}</strong>
                              <span className={styles.findings}>{findings.map(finding => <span key={finding}>{finding}</span>)}</span>
                              <ChevronRight size={16} aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <HandoffBoardSection
                    key={`ho-${patientId}`}
                    patientId={patientId}
                    actor={{ uid: user?.uid || '', name: profile?.displayName || user?.email || '' }}
                    recipientPickerTeam={coreStaff && !isViewingAs ? patient?.assignedNurseIds : undefined}
                    readerId={isNurse ? uid || '' : undefined}
                    canPost={coreStaff || (realRole === 'nurse' && canUploadDocs)}
                    onToast={showToast}
                  />
                </section>

                <aside className={styles.recordOverview} aria-labelledby="record-overview">
                  <h2 id="record-overview">Record overview</h2>
                  <div>
                    <StatTile label="Visits This Month" value={String(visitsThisMonth)} sub={monthLabel(today.slice(0, 7))} />
                    <StatTile
                      label="Active Medications"
                      value={String(activeOrders.length)}
                      sub={prnCount > 0 ? `${prnCount} PRN` : activeOrders.length > 0 ? 'All scheduled' : 'None on file'}
                    />
                    <StatTile
                      label="MAR Compliance (30d)"
                      value={mar30.pctGiven === null ? '—' : `${mar30.pctGiven}%`}
                      sub={mar30.expected === 0 ? 'No scheduled doses due' : `${mar30.given}/${mar30.expected} scheduled doses given`}
                    />
                  </div>
                  <button className={styles.documentLink} type="button" onClick={() => setTab('documents')}>
                    <FolderOpen size={15} /> View documents
                  </button>
                </aside>
              </div>

              {/* Quick notes — the lightweight jot-it-down sibling of the
                  progress note (author/time auto-captured, immutable). Keyed
                  by patient so NOTHING (esp. an open modal with typed text)
                  survives a navigation to a different client's chart. */}
              <QuickNotesSection
                key={patientId}
                patientId={patientId}
                actor={{ uid: user?.uid || '', name: profile?.displayName || user?.email || '' }}
                onToast={showToast}
              />
              {/* Verbal orders: telephone orders and their signature status. Taking
                  one needs an RN/LPN credential (the form and API both re-check). */}
              <VerbalOrdersSection key={`vo-${patientId}`} patientId={patientId} canTake={coreStaff || ['RN', 'LPN'].includes(profile?.credential || '')} />
              {/* Medication error reports: anyone with a clinical credential (or core staff) can file. */}
              <MedErrorsSection key={`me-${patientId}`} patientId={patientId} canFile={coreStaff || !!profile?.credential} />
              {/* Seizure log: only for clients flagged hasSeizureDisorder. */}
              {patient?.hasSeizureDisorder && (
                <SeizureLogSection key={`sz-${patientId}`} patientId={patientId} patientName={patient.name} patientDob={patient.dob || ''} />
              )}
            </>
          )}

          {tab === 'activity' && showActivityTab && <ClientActivityLog key={patientId} patientId={patientId} onUndone={() => {
            void Promise.all([getPatient(patientId), getPatientClinical(patientId), getPatientDocuments(patientId)]).then(([nextPatient, nextClinical, nextDocuments]) => {
              setPatient(nextPatient); setClinical(nextClinical); setDocuments(nextDocuments);
            });
          }} />}

          {tab === 'schedule' && (
          <section style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <CalendarClock size={16} /> Schedule
            </div>
            <VisitsSection
              patientId={patientId}
              visits={visits}
              isStaff={realStaff}
              actor={{ uid: user?.uid || '', name: profile?.displayName || user?.email || '' }}
              careTeam={team}
              onChanged={() => {
                void getVisitsForPatient(patientId).then((vis) => {
                  if (patientIdRef.current === patientId) setVisits(vis);
                });
              }}
              onToast={showToast}
            />
          </section>
          )}

          {/* Trends & charts (recharts chunk loads only when this tab opens) */}
          {tab === 'trends' && (
          <section style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <TrendingUp size={16} /> Trends
            </div>
            <ClientCharts
              notes={notes}
              admins={admins}
              dob={patient.dob}
              vitalsOverride={settings.vitals.rangesByAgeGroup}
              baselines={clinical?.vitalsBaselines}
            />
          </section>
          )}

          {/* Survey readiness */}
          {tab === 'readiness' && (
          <section style={sectionCardStyle}>
            <div style={sectionTitleStyle}>
              <Activity size={16} /> Survey Readiness · Baseline
            </div>
            <p style={sectionSubStyle}>
              Signals a surveyor checks first, computed from the last 90 days (medication window: 30 days).
              Thresholds are a starting point — adjust with your compliance nurse.
            </p>
            <div style={readinessGroupStyle}>Notes and Care</div>
            <div style={readinessGridStyle}>
                <ReadinessCard
                  signal={timelinessSignal}
                  title="Documentation Timeliness"
                  value={timeliness.pctSameDay === null ? 'No notes in window' : `${timeliness.pctSameDay}% same-day`}
                  detail={timeliness.late > 0 ? `${timeliness.late} late ${timeliness.late === 1 ? 'entry' : 'entries'}` : 'No late entries'}
                />
                <ReadinessCard
                  signal={gapSignal}
                  title="Continuity of Care"
                  value={gap === null ? 'No visits in window' : `Largest gap: ${gap}d`}
                  detail={daysSinceVisit !== null ? `${daysSinceVisit}d since last visit` : 'No visits yet'}
                />
                <ReadinessCard
                  signal={adverseSignal}
                  title="Adverse Reactions (90d)"
                  value={adverse.length === 0 ? 'None reported' : `${adverse.length} reported`}
                  detail={
                    adverse.length === 0
                      ? ''
                      : adverse.every((e) => e.physNotified === 'Yes')
                        ? 'Physician notified on all'
                        : 'Physician notification incomplete'
                  }
                />
            </div>
            {medCardsShown > 0 && (
            <>
            <div style={readinessGroupStyle}>Medication Record</div>
            <div style={readinessGridStyle}>
                {doseSignal !== 'none' && (
                  <ReadinessCard
                    signal={doseSignal}
                    title="Scheduled Doses (30d)"
                    value={mar30.expected === 0 ? 'None due' : mar30.undocumented === 0 ? 'All documented' : `${mar30.undocumented} undocumented`}
                    detail={`${mar30.given} given · ${mar30.held} held · ${mar30.refused} refused`}
                  />
                )}
                {prnSignal !== 'none' && (
                  <ReadinessCard
                    signal={prnSignal}
                    title="PRN Follow-Up (30d)"
                    value={mar30.prnGiven === 0 ? 'No PRN doses' : mar30.prnPendingResult === 0 ? 'All results recorded' : `${mar30.prnPendingResult} result${mar30.prnPendingResult === 1 ? '' : 's'} pending`}
                    detail={mar30.prnGiven > 0 ? `${mar30.prnGiven} PRN dose${mar30.prnGiven === 1 ? '' : 's'} given` : 'Nothing to follow up'}
                    href={mar30.prnPendingResult > 0 ? marHref : undefined}
                  />
                )}
                {physicianSignal !== 'none' && (
                  <ReadinessCard
                    signal={physicianSignal}
                    title="Physician Attribution"
                    value={
                      activeOrders.length === 0
                        ? 'No active medications'
                        : physicianPendingCount === 0
                          ? 'All orders attributed'
                          : `${physicianPendingCount} order${physicianPendingCount === 1 ? '' : 's'} missing physician`
                    }
                    detail={
                      physicianPendingCount > 0
                        ? 'Edit each flagged order to add the ordering physician (DBHDD D.1: every med needs a current physician order)'
                        : activeOrders.length > 0
                          ? 'Every active order names its ordering physician'
                          : ''
                    }
                    href={physicianPendingCount > 0 ? marHref : undefined}
                  />
                )}
                {orderCurrencySignal !== 'none' && (
                  <ReadinessCard
                    signal={orderCurrencySignal}
                    title="Physician Order Currency"
                    value={
                      activeOrders.length === 0
                        ? 'No active medications'
                        : staleOrderCount > 0
                          ? `${staleOrderCount} order${staleOrderCount === 1 ? '' : 's'} need renewal`
                          : pendingVerbalCount > 0
                            ? `${pendingVerbalCount} verbal order${pendingVerbalCount === 1 ? '' : 's'} awaiting signature`
                            : 'All orders within 12 months'
                    }
                    detail={
                      staleOrderCount > 0
                        ? 'DBHDD D.1: a signed physician order dated within the past year must back every med. Get the renewal, then update "Physician order signed on" for each flagged med.'
                        : pendingVerbalCount > 0
                          ? 'A telephone order is on the MAR but the physician has not returned the signed authentication yet. Track it under Verbal orders.'
                        : activeOrders.length > 0
                          ? 'Every active order has a signed date within the past year'
                          : ''
                    }
                    href={staleOrderCount > 0 ? marHref : undefined}
                  />
                )}
                {notifySignal !== 'none' && (
                  <ReadinessCard
                    signal={notifySignal}
                    title="Prescriber Notification (30d)"
                    value={
                      mar30.refusedTotal === 0
                        ? 'No refused doses'
                        : mar30.refusedNoNotify === 0
                          ? 'Prescriber notified on all refusals'
                          : `${mar30.refusedNoNotify} refusal${mar30.refusedNoNotify === 1 ? '' : 's'} without notification`
                    }
                    detail={
                      mar30.refusedNoNotify > 0
                        ? 'DBHDD D.4.d: the prescriber must be told about refused doses. Nurses attest via the checkbox when documenting, or add it later with a correction.'
                        : mar30.refusedTotal > 0
                          ? 'Every refusal documents that the prescriber was told'
                          : 'Nothing to report'
                    }
                    href={mar30.refusedNoNotify > 0 ? marHref : undefined}
                  />
                )}
                {shiftIntegritySignal !== 'none' && (
                  <ReadinessCard
                    signal={shiftIntegritySignal}
                    title="Shift-Window Integrity (30d)"
                    value={
                      outOfWindow30 > 0
                        ? `${outOfWindow30} dose${outOfWindow30 === 1 ? '' : 's'} outside the nurse's shift`
                        : given30 === 0
                          ? 'No doses charted'
                          : 'All nurse-given doses within shifts'
                    }
                    detail={
                      outOfWindow30 > 0
                        ? 'Doses attested as nurse-given at times outside the documenting nurse\'s own shift window (60-minute grace). Review with the nurse: correct each dose from the MAR day view — a dose actually given by family is amended to family-given via "Administered by" (starred on the MAR); a wrong time is amended to the true time.'
                        : given30 > 0
                          ? 'Every nurse-given dose falls inside the shift its nurse documented'
                          : ''
                    }
                    href={outOfWindow30 > 0 ? marHref : undefined}
                  />
                )}
            </div>
            </>
            )}
            <div style={readinessGroupStyle}>Visits and Plans</div>
            <div style={readinessGridStyle}>
                <ReadinessCard
                  signal={supCurrency.status}
                  title="Supervisory Visits"
                  value={
                    supCurrency.status === 'none'
                      ? 'No visit form on file'
                      : `Last visit ${supCurrency.daysSince}d ago`
                  }
                  detail={
                    supCurrency.status === 'none'
                      ? `Schedule and complete visits, or upload visit forms, to track. Due every ${SUPERVISORY_MAX_DAYS} days (${supRule.basis}).`
                      : `${fmtDate(supCurrency.newestDateISO)} · due every ${SUPERVISORY_MAX_DAYS}d (${supRule.basis})`
                  }
                  icon={<CalendarClock size={14} />}
                />
                {rnExpected && (
                  <ReadinessCard
                    signal={rnCurrency.status}
                    title="RN Oversight"
                    value={
                      rnCurrency.status === 'none'
                        ? 'No oversight form on file'
                        : `Last oversight ${rnCurrency.daysSince}d ago`
                    }
                    detail={
                      rnCurrency.status === 'none'
                        ? `Upload the RN oversight form to track (${RN_OVERSIGHT_MAX_DAYS}-day baseline)`
                        : `${fmtDate(rnCurrency.newestDateISO)} · due every ${RN_OVERSIGHT_MAX_DAYS}d (baseline)`
                    }
                    icon={<Stethoscope size={14} />}
                  />
                )}
                {pocExpected && (
                  <ReadinessCard
                    signal={pocCurrency.status}
                    title="Physician Plan of Treatment"
                    value={
                      pocCurrency.status === 'none'
                        ? 'No plan of treatment on file'
                        : `Signed plan ${pocCurrency.daysSince}d old`
                    }
                    detail={
                      pocCurrency.status === 'none'
                        ? 'File the signed Appendix T under ISP / Plan of Treatment to track (GAPP manual 913)'
                        : `${fmtDate(pocCurrency.newestDateISO)} · renewed at each recertification, at least every 6 months (GAPP manual 805, 913)`
                    }
                    icon={<FolderOpen size={14} />}
                  />
                )}
                <ReadinessCard
                  signal={servicePlanCurrency.status}
                  title="Service Plan"
                  value={
                    servicePlanCurrency.status === 'none'
                      ? 'No service plan on file'
                      : `Last signed or reviewed ${servicePlanCurrency.daysSince}d ago`
                  }
                  detail={
                    servicePlanCurrency.status === 'none'
                      ? 'Write and sign the service plan on the Service plan tab'
                      : `${fmtDate(servicePlanCurrency.newestDateISO)} · reviewed at least every ${SERVICE_PLAN_MAX_DAYS}d (111-8-65-.11)`
                  }
                  icon={<ClipboardList size={14} />}
                />
            </div>
            {hiddenReadiness.length > 0 && (
              <p style={readinessHiddenStyle}>
                Not shown for this client (does not apply, or nothing to check): {hiddenReadiness.join(', ')}.
              </p>
            )}
          </section>
          )}

          {/* Documents */}
          {tab === 'documents' && (
          <section style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <FolderOpen size={16} /> Documents
            </div>
            {epicTrainingEnabled && !isViewingAs && (role === 'admin' || role === 'supervisor' || isNurse) && (
              <EpicChartRecords key={patientId} chartId={patientId} canImport={role === 'admin'} />
            )}
            <DocumentsSection
              patientId={patientId}
              documents={documents}
              canUpload={canUploadDocs}
              isStaff={realStaff}
              isAdmin={realRole === 'admin'}
              uploader={{
                uid: user?.uid || '',
                name: profile?.displayName || user?.email || '',
                role: realRole,
              }}
              onChanged={() => {
                void getPatientDocuments(patientId).then((docs) => {
                  if (patientIdRef.current === patientId) setDocuments(docs);
                });
              }}
              onToast={showToast}
            />
          </section>
          )}

          {/* Service plan: the agency's signed Service Plan form, one per
              revision, written by supervisors and read by the care team. */}
          {tab === 'serviceplan' && (
          <section style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <ClipboardList size={16} /> Service Plan
            </div>
            <ServicePlanSection key={`sp-${patientId}`} patientId={patientId} canAuthor={coreStaff} canDraft={realRole === 'nurse' && !isViewingAs && (patient?.assignedNurseIds || []).includes(uid || '')} />
          </section>
          )}

          {/* The task list, under the plan it belongs to. One list: the same
              editor as the Care Plan tab, so nobody leaves this tab to change
              a task. The signed plan keeps a dated copy of it. */}
          {tab === 'serviceplan' && !isNurse && (
          <section id="tasks" style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 4 }}>
              <ListChecks size={16} /> Tasks
            </div>
            <p style={{ fontSize: 12.5, color: '#7f8c8d', margin: '0 0 12px', lineHeight: 1.5 }}>
              The specific tasks staff perform for this client. Approved tasks appear on every progress note and print on the Service Plan when it is signed. After changing a task, revise the Service Plan so the signed plan matches.
            </p>
            <CarePlanSection key={`sp-tasks-${patientId}`} patientId={patientId} />
          </section>
          )}

          {/* Communications (staff-only): notices sent to staff about this
              client, word for word, plus messages logged by hand. */}
          {tab === 'communications' && !isNurse && (
          <section style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <MessagesSquare size={16} /> Communications
            </div>
            <CommunicationsLog key={`comm-${patientId}`} patientId={patientId} onToast={showToast} />
          </section>
          )}

          {/* Care plan (staff-only tab; the old /admin/care-plan editor) */}
          {tab === 'careplan' && !isNurse && (
          <section style={sectionCardStyle}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <ListChecks size={16} /> Care Plan
            </div>
            <CarePlanSection patientId={patientId} />
          </section>
          )}

          {/* Hours (owner, plus a granted assistant without the dollar side) */}
          {tab === 'hours' && showHoursTab && user && (
          <section style={{ ...sectionCardStyle, background: 'transparent', border: 'none', padding: 0 }}>
            <div style={{ ...sectionTitleStyle, marginBottom: 12 }}>
              <Clock size={16} /> Hours
            </div>
            <HoursSection patientId={patientId} patientName={patient.name} program={patient.program || ''} notes={notes} uid={user.uid} todayISO={today} canSeeDollars={hoursOwnerView} canDelete={hoursOwnerView} readOnly={hoursReadOnly} />
          </section>
          )}

          {/* Recent activity (Overview: renders below Next visits) */}
          {tab === 'overview' && (
          <section style={sectionCardStyle}>
            <div style={sectionTitleStyle}>
              <ClipboardList size={16} /> Recent Activity
            </div>
            {activity.length === 0 ? (
              <div style={emptyInlineStyle}>Nothing documented yet for this client.</div>
            ) : (
              <ul style={activityListStyle}>
                {activity.map((a, i) => {
                  const body = (
                    <>
                      <span style={activityIconStyle(a.kind)}>
                        {a.kind === 'note' ? <FileText size={13} /> : a.kind === 'med' ? <Pill size={13} /> : <AlertTriangle size={13} />}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>{a.text}</span>
                      <span style={activityWhenStyle}>
                        {a.when.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </span>
                    </>
                  );
                  return (
                    <li key={i}>
                      {a.href ? (
                        // The whole row is the link: click anything in it to
                        // open the note or the MAR month it came from.
                        <Link
                          href={a.href}
                          title={a.hint}
                          style={activityLinkStyle}
                          onMouseEnter={(e) => { e.currentTarget.style.background = '#f1f5f9'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          {body}
                        </Link>
                      ) : (
                        <span style={activityRowStyle}>{body}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          )}
        </>
      )}

      {toast && <div style={toastStyle}>{toast}</div>}
    </div>
  );
}

export default function ClientDashboardPage() {
  // An assistant reaches the same dashboard as staff once the owner grants
  // her client access; the gate explains the closed door otherwise.
  return (
    <AuthGuard allow={['admin', 'supervisor', 'nurse', 'va', 'assistant']}>
      <AssistantAccessGate><ClientDashboardInner /></AssistantAccessGate>
    </AuthGuard>
  );
}

function HeaderField({ label, value, highlight }: { label: string; value?: string | null; highlight?: boolean }) {
  return (
    <div>
      <div style={headerFieldLabelStyle}>{label}</div>
      <div style={{ ...headerFieldValueStyle, color: highlight && value ? '#b3261e' : '#2c3e50' }}>{value || '—'}</div>
    </div>
  );
}

function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={styles.metric}>
      <div className={styles.metricLabel}>{label}</div>
      <div className={styles.metricValue}>{value}</div>
      {sub && <div className={styles.metricDetail}>{sub}</div>}
    </div>
  );
}

const SIGNAL_COLORS: Record<Signal, { bg: string; border: string; fg: string }> = {
  good: { bg: '#e8f4e8', border: '#bfe3bf', fg: '#1e5c1e' },
  warn: { bg: '#fff7e6', border: '#f5d9a8', fg: '#8a5a0d' },
  bad: { bg: '#fdeaea', border: '#f3c1bd', fg: '#b3261e' },
  none: { bg: '#f8fafc', border: '#e5e7eb', fg: '#64748b' },
};

function ReadinessCard({
  signal,
  title,
  value,
  detail,
  href,
  icon,
}: {
  signal: Signal;
  title: string;
  value: string;
  detail?: string;
  href?: string;
  icon?: React.ReactNode;
}) {
  const c = SIGNAL_COLORS[signal];
  const body = (
    <div style={{ ...readinessCardStyle, background: c.bg, borderColor: c.border }}>
      <div style={{ ...readinessTitleStyle, color: c.fg }}>
        {icon} {title}
      </div>
      <div style={{ ...readinessValueStyle, color: signal === 'none' ? '#64748b' : '#1f2937' }}>{value}</div>
      {detail ? <div style={readinessDetailStyle}>{detail}</div> : null}
    </div>
  );
  return href ? (
    <Link href={href} style={{ textDecoration: 'none' }}>
      {body}
    </Link>
  ) : (
    body
  );
}

const NAVY = '#1a3a5c';
const backLinkStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, color: '#185487', fontSize: 13.5, fontWeight: 600, textDecoration: 'none' };
const emptyCardStyle: React.CSSProperties = { padding: '32px 16px', textAlign: 'center', color: '#7f8c8d', fontSize: 14, background: 'white', border: '1px solid #e5e7eb', borderRadius: 12 };
const identityLineStyle: React.CSSProperties = { fontSize: 13.5, color: '#5c6b7a', marginTop: 4, overflowWrap: 'anywhere' };
const addressLineStyle: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 5, fontSize: 13, color: '#5c6b7a', marginTop: 4, overflowWrap: 'anywhere' };
const headerGridStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 12, marginTop: 14, paddingTop: 14, borderTop: '1px solid #f1f3f5' };
const headerFieldLabelStyle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#8a949e', textTransform: 'uppercase', letterSpacing: 0.4 };
const headerFieldValueStyle: React.CSSProperties = { fontSize: 13.5, marginTop: 3, lineHeight: 1.4, overflowWrap: 'anywhere' };
const teamRowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 14, paddingTop: 12, borderTop: '1px solid #f1f3f5' };
const teamLabelStyle: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: '#8a949e', textTransform: 'uppercase', letterSpacing: 0.4 };
const teamChipStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', overflowWrap: 'anywhere', background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 999, padding: '3px 10px 3px 4px', fontSize: 12.5, color: '#2c3e50', fontWeight: 600 };
const teamInitialsStyle: React.CSSProperties = { width: 22, height: 22, borderRadius: 999, background: '#e8eef4', color: NAVY, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 800 };
const sectionCardStyle: React.CSSProperties = { background: 'white', border: '1px solid #e5e7eb', borderRadius: 12, padding: 18, marginBottom: 14 };
const tabBadgeStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 17, height: 17, padding: '0 4px', borderRadius: 999, background: '#b3261e', color: 'white', fontSize: 10.5, fontWeight: 700 };
const sectionTitleStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700, color: NAVY };
const sectionSubStyle: React.CSSProperties = { fontSize: 12.5, color: '#7f8c8d', margin: '6px 0 12px', lineHeight: 1.5 };
const readinessGroupStyle: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#6b7480', margin: '18px 0 8px' };
const readinessHiddenStyle: React.CSSProperties = { fontSize: 12, color: '#7a828c', margin: '16px 0 0', lineHeight: 1.5 };
const readinessGridStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: 10 };
const readinessCardStyle: React.CSSProperties = { border: '1px solid', borderRadius: 10, padding: '12px 14px', height: '100%' };
const readinessTitleStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 };
const readinessValueStyle: React.CSSProperties = { fontSize: 15.5, fontWeight: 700, marginTop: 6 };
const readinessDetailStyle: React.CSSProperties = { fontSize: 12.5, color: '#64748b', marginTop: 3 };
const emptyInlineStyle: React.CSSProperties = { padding: '18px 0 6px', color: '#7f8c8d', fontSize: 13.5 };
const activityListStyle: React.CSSProperties = { listStyle: 'none', margin: '12px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 };
const activityRowStyle: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13.5, color: '#2c3e50', lineHeight: 1.4, padding: '4px 6px' };
// Same row, as a link: no underline (the icon + hover tint carry the
// affordance), and the hit area covers the whole row.
const activityLinkStyle: React.CSSProperties = { ...activityRowStyle, textDecoration: 'none', borderRadius: 6, transition: 'background 120ms', cursor: 'pointer' };
const activityWhenStyle: React.CSSProperties = { fontSize: 12, color: '#8a949e', whiteSpace: 'nowrap' };
const toastStyle: React.CSSProperties = {
  position: 'fixed',
  bottom: 24,
  left: '50%',
  transform: 'translateX(-50%)',
  background: '#1f2937',
  color: 'white',
  padding: '10px 18px',
  borderRadius: 8,
  fontSize: 13.5,
  fontWeight: 600,
  boxShadow: '0 6px 24px rgba(0,0,0,0.25)',
  zIndex: 3300,
  maxWidth: 'calc(100vw - 24px)',
  boxSizing: 'border-box',
};

function activityIconStyle(kind: 'note' | 'med' | 'dose'): React.CSSProperties {
  const palette =
    kind === 'note'
      ? { bg: '#e8eef4', fg: NAVY }
      : kind === 'med'
        ? { bg: '#e8f4e8', fg: '#1e5c1e' }
        : { bg: '#fff7e6', fg: '#8a5a0d' };
  return {
    width: 24,
    height: 24,
    borderRadius: 8,
    background: palette.bg,
    color: palette.fg,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  };
}
