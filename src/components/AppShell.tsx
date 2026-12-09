'use client';

import { isAssistantRole } from '@/lib/roles';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  HeartPulse,
  ClipboardList,
  FileClock,
  UserCog,
  FileSignature,
  MessagesSquare,
  FileText,
  Settings,
  Megaphone,
  Handshake,
  ArrowLeftRight,
  PhoneCall,
  ShieldAlert,
  Printer,
  PenLine,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
} from 'lucide-react';
import { useEffectiveUser } from './AuthProvider';
import { useViewAs } from './ImpersonationProvider';
import { useSettings } from './SettingsProvider';
import UserMenu from './UserMenu';
import NotificationsBell from './NotificationsBell';
import { OpenOversightBellPreview, type OversightBellPreview } from './OversightBellPreview';
import ClarificationGate from './ClarificationGate';
import CorrectionsBlockGate from './CorrectionsBlockGate';
import AnnouncementGate from './AnnouncementGate';
import type { Role } from '@/lib/auth';
import { canUseFax } from '@/lib/faxShared';
import { canUseEdwp } from '@/lib/edwpAccess';
import { canViewReferrals } from '@/lib/referralPermissions';
import { getAssistantClientGrant } from '@/lib/assistantClientAccess';
import { subscribePendingDupCount } from '@/lib/drafts';
import { subscribeMyOpenClarifications, subscribeOpenFlagsAwaitingReviewer } from '@/lib/clarifications';
import { subscribePendingHandoffs } from '@/lib/handoffs';

import { epicTrainingEnabled } from '@/lib/epicChart';

const COLLAPSE_KEY = 'app-shell-collapsed';

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  allow?: Role[];
  /** Also needs the Fax Center grant from Settings (see faxShared.canUseFax). */
  requiresFax?: boolean;
  /** Also needs the EDWP Consents grant from Settings (see edwpAccess.canUseEdwp). */
  requiresEdwp?: boolean;
  /** Also needs the Referrals Access grant from Settings (see referralPermissions.canViewReferrals). */
  requiresReferrals?: boolean;
  disabled?: boolean;
}

const NAV: NavItem[] = [
  { href: '/admin', label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
  // THE client entry point (nav consolidation, Aug 2026): one role-scoped
  // roster — staff get the full table with the add/edit modal and record
  // checks, a nurse gets her assigned clients — and every row opens the
  // client dashboard at /admin/clients/[id]. MAR/TAR grids hang off each row
  // as quick-open pills, the care-plan editor is a dashboard tab, and the
  // med order book is the dashboard's "Manage record". The old Medications /
  // Treatments / Patients / Care Plans tabs redirect here (their per-patient
  // grid routes survive for nurse access + old bookmarks).
  { href: '/admin/clients', label: 'Clients', icon: <HeartPulse size={18} />, allow: ['admin', 'supervisor', 'nurse', 'va', 'assistant'] },
  { href: '/admin/activity', label: 'Activity Log', icon: <FileClock size={18} />, allow: ['admin'] },
  // Notes are PHI and the VA role has no business need, so Submissions is
  // gated to the clinical roles (and enforced by the route's own AuthGuard,
  // not just hidden here). Revisit if a VA ever needs note access.
  { href: '/admin/submissions', label: 'Submissions', icon: <ClipboardList size={18} />, allow: ['admin', 'supervisor', 'nurse'] },
  // Nurse-to-nurse cross communication: a nurse's inbox of unacknowledged
  // posts (badge = how many are waiting on her); staff see every post with
  // its acknowledgment status.
  { href: '/admin/handoffs', label: 'Handoffs', icon: <ArrowLeftRight size={18} />, allow: ['admin', 'supervisor', 'nurse'] },
  // Telephone physician orders: a nurse takes one, the physician is faxed
  // the authentication form, the office tracks it until the signed copy is
  // on file.
  { href: '/admin/verbal-orders', label: 'Verbal Orders', icon: <PhoneCall size={18} />, allow: ['admin', 'supervisor', 'nurse'] },
  // Medication error reports: filed by any clinical credential, reviewed by
  // the RN supervisor; the DBHDD incident-report flag lives here.
  { href: '/admin/med-errors', label: 'Med Errors', icon: <ShieldAlert size={18} />, allow: ['admin', 'supervisor', 'nurse'] },
  // What the portal told staff (visit notices and reminders, word for word,
  // with delivery status) plus messages logged by hand.
  { href: '/admin/communications', label: 'Communications', icon: <MessagesSquare size={18} />, allow: ['admin', 'supervisor'] },
  { href: '/admin/in-progress', label: 'In Progress', icon: <FileClock size={18} />, allow: ['admin', 'supervisor'] },
  { href: '/admin/users', label: 'Staff & Roles', icon: <UserCog size={18} />, allow: ['admin', 'supervisor'] },
  { href: '/admin/settings', label: 'Settings', icon: <Settings size={18} />, allow: ['admin'] },
  { href: '/admin/epic-notes', label: 'Epic clinical notes', icon: <FileText size={18} />, allow: ['admin'] },
  // "What's new" announcements: publish to a role audience, see who clicked through.
  { href: '/admin/announcements', label: 'Announcements', icon: <Megaphone size={18} />, allow: ['admin'] },
  { href: '/admin/referrals', label: 'Referrals', icon: <FileText size={18} />, allow: ['admin', 'va', 'assistant'], requiresReferrals: true },
  { href: '/admin/agencies', label: 'Agencies', icon: <Handshake size={18} />, allow: ['admin', 'va', 'assistant'], requiresReferrals: true },
  // Signed EDWP consents (client PHI). Admins, plus the supervisors and VAs
  // an admin checks in Settings (every VA until that list is first saved).
  { href: '/admin/edwp-consents', label: 'EDWP Consents', icon: <FileSignature size={18} />, allow: ['admin', 'supervisor', 'va', 'assistant'], requiresEdwp: true },
  // Send a PDF to a physician's office (or anyone) through SRFax with a cover
  // sheet, and track delivery. Shown only to people an admin granted in
  // Settings; the /api/fax routes enforce the same rule.
  { href: '/admin/fax', label: 'Fax Center', icon: <Printer size={18} />, allow: ['admin', 'supervisor', 'va', 'assistant'], requiresFax: true },
  // PandaDoc packets (onboarding by default) and where each stands, kept
  // current by a PandaDoc webhook. Same access as the Fax Center.
  { href: '/admin/esign', label: 'E-Signatures', icon: <PenLine size={18} />, allow: ['admin', 'supervisor', 'va', 'assistant'], requiresFax: true },
];

// Group the existing links after their individual permission checks. A group
// never grants access, and disappears when none of its links are available.
const NAV_GROUPS = [
  {
    id: 'clinical', label: 'Clinical Work', icon: <ClipboardList size={18} />,
    hrefs: ['/admin/submissions', '/admin/in-progress', '/admin/handoffs', '/admin/verbal-orders', '/admin/med-errors'],
  },
  {
    id: 'intake', label: 'Referrals & Intake', icon: <FileText size={18} />,
    hrefs: ['/admin/referrals', '/admin/agencies', '/admin/edwp-consents'],
  },
  {
    id: 'office', label: 'Office Tools', icon: <MessagesSquare size={18} />,
    hrefs: ['/admin/communications', '/admin/fax', '/admin/esign', '/admin/announcements'],
  },
  {
    id: 'administration', label: 'Administration', icon: <Settings size={18} />,
    hrefs: ['/admin/activity', '/admin/users', '/admin/settings', '/admin/epic-notes'],
  },
];

function readOpenGroups(key: string | null): string[] {
  if (!key) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === 'string' && NAV_GROUPS.some((group) => group.id === id))
      : [];
  } catch {
    return [];
  }
}

function saveOpenGroups(key: string | null, groups: string[]) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(groups));
  } catch {
    // Navigation remains usable when browser storage is unavailable.
  }
}

const VIEW_AS_ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  supervisor: 'Supervisor',
  nurse: 'Nurse',
  va: 'Virtual Assistant',
  assistant: 'Assistant',
};

const viewAsBannerStyle: React.CSSProperties = {
  position: 'sticky',
  top: 0,
  // Must sit ABOVE the blocking clarification gate (z-index 9999) so an admin
  // previewing a nurse who has an open gate can always reach "Exit view-as".
  zIndex: 10000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 14,
  background: '#3f6f8f',
  color: '#fff',
  fontSize: 13,
  fontWeight: 600,
  padding: '7px 14px',
};
const viewAsExitBtnStyle: React.CSSProperties = {
  background: 'rgba(255,255,255,0.18)',
  color: '#fff',
  border: '1px solid rgba(255,255,255,0.4)',
  borderRadius: 6,
  padding: '3px 12px',
  fontSize: 12.5,
  fontWeight: 700,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

export function AppShell({ children }: { children: ReactNode }) {
  // Effective identity: the impersonated nurse when an admin is "viewing as".
  // Nav role-gating + the nurse clarification badge use this so the admin's
  // view-as mirrors the nurse. The view-as banner + exit use the impersonation
  // context directly.
  const { uid: effectiveUid, role, isViewingAs } = useEffectiveUser();
  const { viewingAs, stopViewAs } = useViewAs();
  const { settings: appSettings } = useSettings();
  const pathname = usePathname();
  const router = useRouter();
  const [bellPreview, setBellPreview] = useState<OversightBellPreview | null>(null);
  const canPreviewBell = pathname === '/admin' && (role === 'admin' || role === 'supervisor');
  const activePreview = canPreviewBell ? bellPreview : null;
  useEffect(() => setBellPreview(null), [pathname, effectiveUid]);
  const [mobileOpen, setMobileOpen] = useState(false);
  // Read preferences after hydration so server and client markup agree.
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === '1');
    } catch {
      // Browser storage may be unavailable.
    }
  }, []);

  const changeCollapsed = (next: boolean) => {
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
    } catch {
      // Navigation remains usable without persistence.
    }
  };

  // Live count of pending duplicate-note approval requests, shown as a badge
  // on the In Progress nav item. Only admins + supervisors can act on these.
  const [pendingDup, setPendingDup] = useState(0);
  useEffect(() => {
    // Only admins + supervisors can act on these; others never subscribe so the
    // count stays at its initial 0.
    if (role !== 'admin' && role !== 'supervisor') return;
    const unsub = subscribePendingDupCount(setPendingDup);
    return () => {
      unsub();
      setPendingDup(0);
    };
  }, [role]);

  // Live count of the signed-in nurse's OPEN clarification requests, shown as a
  // badge on her Submissions nav item (and enforced by the blocking gate).
  const [openClarifications, setOpenClarifications] = useState(0);
  useEffect(() => {
    if (role !== 'nurse' || !effectiveUid) {
      setOpenClarifications(0);
      return;
    }
    const unsub = subscribeMyOpenClarifications(effectiveUid, (items) =>
      setOpenClarifications(items.filter((i) => i.awaitsNurse).length),
    );
    return () => unsub();
  }, [role, effectiveUid]);

  // Live count of OPEN flags waiting on a reviewer (the author replied or
  // amended), shown on the Submissions nav item for admins + supervisors —
  // the mirror image of the nurse's badge above. Reset in the cleanup so a
  // supervisor previewing as a nurse (view-as) doesn't keep a stale count.
  const [awaitingReview, setAwaitingReview] = useState(0);
  useEffect(() => {
    if (role !== 'admin' && role !== 'supervisor') return;
    const unsub = subscribeOpenFlagsAwaitingReviewer(setAwaitingReview);
    return () => {
      unsub();
      setAwaitingReview(0);
    };
  }, [role]);

  // Live count of handoffs still waiting on the signed-in nurse (badge on
  // the Handoffs nav item). Nurses only: staff are never recipients.
  const [pendingHandoffs, setPendingHandoffs] = useState(0);
  useEffect(() => {
    if (role !== 'nurse' || !effectiveUid) return;
    const unsub = subscribePendingHandoffs(effectiveUid, (items) => setPendingHandoffs(items.length));
    return () => {
      unsub();
      setPendingHandoffs(0);
    };
  }, [role, effectiveUid]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Prevent background scroll while the mobile drawer is open.
  useEffect(() => {
    if (mobileOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [mobileOpen]);

  const visibleNav = NAV.filter(
    (item) =>
      (item.href !== '/admin/epic-notes' || epicTrainingEnabled) &&
      (!item.allow || (role && item.allow.includes(role))) &&
      (item.href !== '/admin/clients' || !isAssistantRole(role) || !!getAssistantClientGrant(appSettings.assistantClients, effectiveUid, role)) &&
      (!item.requiresFax || canUseFax(appSettings.fax, effectiveUid, role)) &&
      (!item.requiresEdwp || canUseEdwp(appSettings.edwp, effectiveUid, role)) &&
      (!item.requiresReferrals || canViewReferrals(appSettings.referralAccess, effectiveUid, role)),
  );

  // Client-scoped surfaces that lost their own sidebar slot in the nav
  // consolidation still highlight the Clients item (and give the topbar a
  // real title): the MAR/TAR grids, the med order book, and the legacy
  // redirect stubs.
  const CLIENT_SCOPED_PREFIXES = [
    '/admin/clients',
    '/admin/mar',
    '/admin/treatments',
    '/admin/records',
    '/admin/care-plan',
    '/admin/patients',
  ];
  const isActive = (href: string) => {
    if (!pathname) return false;
    if (href === '/admin') return pathname === '/admin';
    if (href === '/admin/clients') {
      return CLIENT_SCOPED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const currentTitle =
    [...visibleNav].reverse().find((item) => isActive(item.href))?.label ?? 'Admin';

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.hrefs.flatMap((href) => visibleNav.filter((item) => item.href === href)),
  })).filter((group) => group.items.length > 0);
  const activeGroupId = visibleGroups.find((group) => group.items.some((item) => isActive(item.href)))?.id;
  // View-as previews have separate preferences, so they cannot overwrite a
  // staff member's own saved navigation choices on a shared browser.
  const groupsStorageKey = effectiveUid && role
    ? `app-shell-open-groups:${isViewingAs ? 'preview' : 'user'}:${effectiveUid}:${role}`
    : null;
  useEffect(() => {
    const saved = readOpenGroups(groupsStorageKey);
    const next = activeGroupId && !saved.includes(activeGroupId) ? [...saved, activeGroupId] : saved;
    setOpenGroups(next);
    saveOpenGroups(groupsStorageKey, next);
    // Only navigation/identity changes open a group automatically. Badge and
    // settings rerenders must not override a person's manual collapse.
  }, [groupsStorageKey, pathname, activeGroupId]);

  const toggleGroup = (id: string) => {
    // Clicking an icon in the narrow desktop rail reveals its links. Mobile
    // uses the full drawer even when a desktop collapse preference is saved.
    const revealRail = collapsed && !mobileOpen;
    if (revealRail) changeCollapsed(false);
    const next = revealRail
      ? Array.from(new Set([...openGroups, id]))
      : openGroups.includes(id) ? openGroups.filter((group) => group !== id) : [...openGroups, id];
    setOpenGroups(next);
    saveOpenGroups(groupsStorageKey, next);
  };

  const badgeCountFor = (item: NavItem) =>
      item.href === '/admin/handoffs'
        ? pendingHandoffs
        : item.href === '/admin/in-progress'
        ? pendingDup
        : item.href === '/admin/submissions'
          ? role === 'nurse'
            ? openClarifications
            : awaitingReview
          : 0;

  const renderNavItem = (item: NavItem) => {
    const active = isActive(item.href);
    const classes = [
      'app-shell-nav-item',
      active ? 'app-shell-nav-item--active' : '',
      item.disabled ? 'app-shell-nav-item--disabled' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const badgeCount = badgeCountFor(item);
    const badgeTitle =
      item.href === '/admin/handoffs'
        ? `${badgeCount} handoff${badgeCount === 1 ? '' : 's'} waiting for your acknowledgment`
        : item.href === '/admin/in-progress'
        ? `${badgeCount} duplicate-note request${badgeCount === 1 ? '' : 's'} awaiting approval`
        : role === 'nurse'
          ? `${badgeCount} note${badgeCount === 1 ? '' : 's'} needing your clarification`
          : `${badgeCount} flagged note${badgeCount === 1 ? '' : 's'} with a nurse reply or amendment awaiting review`;
    // Where a click on the count itself lands: the Submissions list with
    // the Flagged filter on, which shows every open flag (both sides of
    // the thread) with a per-row hint of whose turn it is.
    const badgeHref = item.href === '/admin/submissions' ? '/admin/submissions?flag=1' : '';
    const inner = (
      <>
        <span className="app-shell-nav-icon" aria-hidden="true">{item.icon}</span>
        <span className="app-shell-nav-label">{item.label}</span>
        {item.disabled && <span className="app-shell-coming-soon">Soon</span>}
        {badgeCount > 0 && (
          <span
            className={badgeHref ? 'app-shell-nav-badge app-shell-nav-badge--link' : 'app-shell-nav-badge'}
            title={badgeHref ? `${badgeTitle}. Click to list them.` : badgeTitle}
            onClick={
              badgeHref
                ? (e) => {
                    // The badge sits inside the nav Link. Swallow the click
                    // so the Link doesn't also navigate to the bare list,
                    // then go straight to the pre-filtered view the count
                    // refers to.
                    e.preventDefault();
                    e.stopPropagation();
                    setMobileOpen(false);
                    router.push(badgeHref);
                  }
                : undefined
            }
          >
            {badgeCount}
          </span>
        )}
      </>
    );
    if (item.disabled) {
      return (
        <div key={item.href} className={classes} title={collapsed ? item.label : undefined}>
          {inner}
        </div>
      );
    }
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? 'page' : undefined}
        onClick={() => setMobileOpen(false)}
        className={classes}
        title={collapsed ? item.label : undefined}
      >
        {inner}
      </Link>
    );
  };

  return (
    <div className="app-shell">
      {/* View-as banner: pinned when an admin is impersonating a nurse (read-only). */}
      {isViewingAs && viewingAs && (
        <div style={viewAsBannerStyle} className="no-print">
          <span>
            👁 Viewing as <strong>{viewingAs.displayName}</strong>
            {/* Role always, credential when they have one, so an RN supervisor
                preview ("Supervisor · RN") can't be mistaken for an RN nurse's
                ("Nurse · RN"). */}
            {` · ${VIEW_AS_ROLE_LABELS[viewingAs.role] ?? viewingAs.role}`}
            {viewingAs.credential ? ` · ${viewingAs.credential}` : ''} (preview: saves are blocked)
          </span>
          <button
            type="button"
            onClick={() => { stopViewAs(); window.location.href = '/admin/users'; }}
            style={viewAsExitBtnStyle}
          >
            Exit View-As
          </button>
        </div>
      )}
      {/* Blocking gate: a nurse with open clarification requests must respond
          to each before she can use the portal. Renders nothing for non-nurses
          or when there's nothing awaiting a response. */}
      <ClarificationGate />
      {/* Corrections hard stop, portal-wide: a nurse with a note flagged
          "must be corrected" sees this the moment she signs in — not only if
          she happens to open the note form. Suppresses itself on the blocked
          notes' own pages so she can review and amend them. Suspense: the
          gate reads useSearchParams. */}
      <Suspense fallback={null}>
        <CorrectionsBlockGate />
      </Suspense>
      {/* "What's new": one-time read-and-acknowledge modal per announcement.
          Below the two hard stops in z-order so a blocked nurse still sees
          the block first. */}
      <AnnouncementGate />
      <div className="app-shell-body">
      <aside
        className={`app-shell-sidebar${mobileOpen ? ' app-shell-sidebar--open' : ''}${
          collapsed ? ' app-shell-sidebar--collapsed' : ''
        }`}
      >
        <div className="app-shell-sidebar-header">
          <Link href="/admin" className="app-shell-brand" onClick={() => setMobileOpen(false)}>
            <div className="app-shell-brand-text">
              <div style={{ fontWeight: 700, color: '#f5f7fa', fontSize: 14, lineHeight: 1.2 }}>
                {appSettings.branding.orgName}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.2 }}>
                Staff Portal
              </div>
            </div>
          </Link>
          <button
            onClick={() => changeCollapsed(!collapsed)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="app-shell-icon-btn app-shell-collapse-btn"
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <button
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
            className="app-shell-icon-btn app-shell-mobile-close"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="app-shell-nav" aria-label="Main navigation">
          {visibleNav.filter((item) => item.href === '/admin' || item.href === '/admin/clients').map(renderNavItem)}
          {visibleGroups.map((group) => {
            const open = openGroups.includes(group.id);
            const active = group.items.some((item) => isActive(item.href));
            const badgeCount = group.items.reduce((sum, item) => sum + badgeCountFor(item), 0);
            const pendingSummary = group.items
              .filter((item) => badgeCountFor(item) > 0)
              .map((item) => `${item.label}: ${badgeCountFor(item)}`)
              .join('; ');
            return (
              <div className="app-shell-nav-group" key={group.id}>
                <button
                  type="button"
                  className={`app-shell-nav-item app-shell-nav-group-toggle${active ? ' app-shell-nav-item--active' : ''}`}
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={open && (!collapsed || mobileOpen)}
                  aria-controls={`sidebar-group-${group.id}`}
                  aria-label={`${group.label}${badgeCount > 0 ? `, ${badgeCount} pending items` : ''}`}
                  title={pendingSummary ? `${group.label} — ${pendingSummary}` : group.label}
                >
                  <span className="app-shell-nav-icon" aria-hidden="true">{group.icon}</span>
                  <span className="app-shell-nav-label">{group.label}</span>
                  {badgeCount > 0 && (
                    <span className="app-shell-nav-badge" title={pendingSummary} aria-hidden="true">{badgeCount}</span>
                  )}
                  <ChevronDown size={16} aria-hidden="true" className={`app-shell-group-chevron${open ? ' app-shell-group-chevron--open' : ''}`} />
                </button>
                <div id={`sidebar-group-${group.id}`} className="app-shell-nav-children" hidden={!open}>
                  {group.items.map(renderNavItem)}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="app-shell-sidebar-footer">
          <Link
            href="/"
            className="app-shell-footer-link"
            onClick={() => setMobileOpen(false)}
            title={collapsed ? 'Back to Public Site' : undefined}
          >
            <span aria-hidden="true">←</span>
            <span className="app-shell-nav-label"> Back to Public Site</span>
          </Link>
        </div>
      </aside>

      <div
        className={`app-shell-backdrop${mobileOpen ? ' app-shell-backdrop--visible' : ''}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <div className="app-shell-main">
        <header className="app-shell-topbar">
          <button
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            className="app-shell-icon-btn app-shell-mobile-open"
          >
            <Menu size={20} />
          </button>
          <div className="app-shell-title">{currentTitle}</div>
          <div style={{ flex: 1 }} />
          <NotificationsBell key={activePreview ? 'preview-' + activePreview.recipient.id : 'live'}
            preview={activePreview || undefined} onEndPreview={() => setBellPreview(null)} />
          <UserMenu />
        </header>

        <main className="app-shell-content">
          <OpenOversightBellPreview.Provider value={canPreviewBell ? setBellPreview : null}>
            {children}
          </OpenOversightBellPreview.Provider>
        </main>
      </div>
      </div>

      <style>{`
        .app-shell {
          display: flex;
          flex-direction: column;
          min-height: 100vh;
          background: #f5f7fa;
        }
        .app-shell-body {
          display: flex;
          flex: 1;
          min-height: 0;
        }
        .app-shell-sidebar {
          width: 240px;
          flex-shrink: 0;
          background: #1f2937;
          color: #e5e7eb;
          display: flex;
          flex-direction: column;
          position: sticky;
          top: 0;
          align-self: flex-start;
          height: 100vh;
          /* Fit the visible viewport so the sticky rail can stay at the top
             at the end of the page, even with tablet browser controls open. */
          height: 100dvh;
          /* Desktop: above the page (topbar 40, sticky bars 50) but below
             every pop-up, so a modal's backdrop always covers the rail. The
             mobile drawer raises this to sit over its own backdrop. */
          z-index: 55;
          transition: width 0.18s ease;
        }
        .app-shell-sidebar-header {
          padding: 16px 18px;
          border-bottom: 1px solid #334155;
          display: flex;
          align-items: center;
          gap: 10px;
          justify-content: space-between;
        }
        .app-shell-brand {
          display: flex;
          align-items: center;
          gap: 10px;
          text-decoration: none;
          color: inherit;
          flex: 1;
        }
        .app-shell-nav {
          flex: 1;
          padding: 10px;
          display: flex;
          flex-direction: column;
          gap: 2px;
          overflow-y: auto;
        }
        .app-shell-nav-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 9px 12px;
          border-radius: 6px;
          font-size: 14px;
          color: #cbd5e1;
          text-decoration: none;
          font-weight: 500;
        }
        .app-shell-nav-group-toggle {
          width: 100%;
          border: 0;
          background: transparent;
          font-family: inherit;
          text-align: left;
          cursor: pointer;
        }
        .app-shell-nav-group-toggle.app-shell-nav-item--active {
          background: #374151;
        }
        .app-shell-nav-item:focus-visible {
          outline: 2px solid #93c5fd;
          outline-offset: -2px;
        }
        .app-shell-nav-label {
          flex: 1;
        }
        .app-shell-group-chevron {
          flex-shrink: 0;
          transform: rotate(-90deg);
          transition: transform 0.18s ease;
        }
        .app-shell-group-chevron--open {
          transform: rotate(0);
        }
        .app-shell-nav-children {
          margin: 3px 0 7px 20px;
          padding-left: 5px;
          border-left: 1px solid #475569;
        }
        .app-shell-nav-children .app-shell-nav-item {
          font-size: 13px;
          padding: 8px;
          gap: 8px;
        }
        .app-shell-nav-item:hover:not(.app-shell-nav-item--disabled) {
          background: rgba(255,255,255,0.04);
          color: white;
        }
        .app-shell-nav-item--active {
          background: #374151;
          color: white;
          font-weight: 600;
        }
        .app-shell-nav-item--disabled {
          color: #64748b;
          cursor: not-allowed;
        }
        .app-shell-nav-icon {
          display: inline-flex;
          align-items: center;
          flex-shrink: 0;
        }
        .app-shell-coming-soon {
          margin-left: auto;
          font-size: 10px;
          padding: 2px 6px;
          border-radius: 999px;
          background: #334155;
          color: #94a3b8;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          font-weight: 700;
        }
        .app-shell-nav-badge {
          margin-left: auto;
          min-width: 18px;
          height: 18px;
          padding: 0 5px;
          border-radius: 999px;
          background: #f59e0b;
          color: #1f2937;
          font-size: 11px;
          font-weight: 800;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          line-height: 1;
        }
        .app-shell-nav-badge--link {
          cursor: pointer;
        }
        .app-shell-nav-badge--link:hover {
          background: #fbbf24;
        }
        .app-shell-sidebar-footer {
          padding: 12px 16px;
          border-top: 1px solid #334155;
        }
        .app-shell-footer-link {
          color: #94a3b8;
          font-size: 12px;
          text-decoration: none;
        }
        .app-shell-main {
          flex: 1;
          display: flex;
          flex-direction: column;
          min-width: 0;
        }
        .app-shell-topbar {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 10px var(--portal-gutter);
          background: white;
          border-bottom: 1px solid #e5e7eb;
          position: sticky;
          top: 0;
          z-index: 40;
        }
        .app-shell-title {
          font-weight: 700;
          color: #2c3e50;
          font-size: 15px;
        }
        .app-shell-content {
          flex: 1;
          padding: 0;
        }
        .app-shell-content .portal-page-width {
          box-sizing: border-box;
          width: calc(100% - 2 * var(--portal-gutter));
          min-width: 0;
          margin-inline: auto;
        }
        .app-shell-icon-btn {
          background: transparent;
          border: none;
          color: #94a3b8;
          cursor: pointer;
          padding: 6px;
          border-radius: 6px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .app-shell-icon-btn.app-shell-mobile-open {
          color: #2c3e50;
        }
        .app-shell-backdrop {
          display: none;
        }
        /* Collapse toggle: only meaningful on desktop, hidden on mobile
           (mobile uses the hamburger/drawer instead). */
        .app-shell-collapse-btn {
          display: none;
        }

        /* Desktop: sidebar sticks, hamburger + close buttons hidden */
        @media (min-width: 1024px) {
          .app-shell-mobile-open,
          .app-shell-mobile-close {
            display: none;
          }
          .app-shell-collapse-btn {
            display: inline-flex;
          }

        /* In the collapsed rail the label is hidden; pin the badge to the
           icon's corner so the count still shows. */
        .app-shell-sidebar--collapsed .app-shell-nav-badge {
          position: absolute;
          top: 4px;
          right: 10px;
          margin-left: 0;
        }
        .app-shell-sidebar--collapsed .app-shell-nav-item {
          position: relative;
        }
          .app-shell-sidebar--collapsed .app-shell-nav-children,
          .app-shell-sidebar--collapsed .app-shell-group-chevron {
            display: none;
          }
          /* Collapsed rail: icon-only, labels + brand text hidden.
             Compound selector (two classes) outranks the base
             .app-shell-sidebar width; min/max pin it so the flex row
             can't stretch it back. */
          .app-shell-sidebar.app-shell-sidebar--collapsed {
            width: 68px;
            min-width: 68px;
            max-width: 68px;
          }
          .app-shell-sidebar--collapsed .app-shell-brand,
          .app-shell-sidebar--collapsed .app-shell-nav-label,
          .app-shell-sidebar--collapsed .app-shell-coming-soon {
            display: none;
          }
          .app-shell-sidebar--collapsed .app-shell-sidebar-header {
            justify-content: center;
            padding: 16px 0;
          }
          .app-shell-sidebar--collapsed .app-shell-nav-item {
            justify-content: center;
            gap: 0;
            padding: 9px 0;
          }
          .app-shell-sidebar--collapsed .app-shell-sidebar-footer {
            display: flex;
            justify-content: center;
            padding: 12px 0;
          }
        }

        @media (max-width: 480px) {
          .app-shell-topbar { gap: 8px; }
          .app-shell-topbar .user-menu-name { display: none; }
        }
        /* Below 1024px (phones, tablets, narrow windows): the sidebar becomes an
           overlay drawer sliding in from the left, so the page keeps the full width */
        @media (max-width: 1023px) {
          .app-shell-sidebar {
            z-index: 70;
            position: fixed;
            top: 0;
            left: 0;
            bottom: 0;
            transform: translateX(-100%);
            transition: transform 0.22s ease;
          }
          /* Shadow only while open. The closed drawer is merely translated
             off-screen, so a shadow on the base class bleeds its blur back
             into the left edge of the viewport — and onto every page of a
             PDF printout, since letter width falls under this breakpoint. */
          .app-shell-sidebar--open {
            transform: translateX(0);
            box-shadow: 4px 0 24px rgba(0,0,0,0.3);
          }
          .app-shell-backdrop {
            display: block;
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0);
            pointer-events: none;
            transition: background 0.22s ease;
            z-index: 60;
          }
          .app-shell-backdrop--visible {
            background: rgba(0,0,0,0.45);
            pointer-events: auto;
          }
        }
      `}</style>
    </div>
  );
}

export default AppShell;
