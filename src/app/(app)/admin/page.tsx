'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Users, ClipboardList, UserCog, FileText, FilePlus, FileEdit, ShieldAlert, MessageCircleQuestion, Stethoscope, PhoneCall, HomeIcon } from 'lucide-react';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import { loadDraft, subscribePendingDupCount, type NoteDraft } from '@/lib/drafts';
import { subscribeMyOpenClarifications } from '@/lib/clarifications';
import type { Role } from '@/lib/auth';
import { canAuthorSupervisoryVisit } from '@/lib/supervisoryVisit';
import SupervisorFollowUp from '@/components/SupervisorFollowUp';
import HandoffInbox, { HandoffInboxTitle } from '@/components/HandoffInbox';

interface Card {
  href: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  allow: Role[];
  disabled?: boolean;
}

// The "Submit a progress note" card is built dynamically below so the
// title/description/href can swap when the caller has an unfinished draft.
const CARDS: Card[] = [
  {
    href: '/admin/submissions',
    icon: <ClipboardList size={22} />,
    title: 'My Notes',
    description: 'View and amend your submitted progress notes.',
    allow: ['nurse'],
  },
  // One card for everything client-scoped (nav consolidation, Aug 2026): the
  // roster opens each client's dashboard, with MAR/TAR pills per row; the
  // add/edit modal and the med order book hang off it for staff.
  {
    href: '/admin/clients',
    icon: <Users size={22} />,
    title: 'Clients',
    description: 'Open a client’s dashboard and jump to their MAR or TAR. Staff manage the roster here too.',
    allow: ['admin', 'supervisor', 'nurse'],
  },
  {
    href: '/admin/submissions',
    icon: <ClipboardList size={22} />,
    title: 'Progress Note Submissions',
    description: 'View and manage all submitted progress notes across staff.',
    allow: ['admin', 'supervisor'],
  },
  {
    href: '/admin/users',
    icon: <UserCog size={22} />,
    title: 'Staff & Roles',
    description: 'Invite nurses and supervisors, manage roles and access.',
    allow: ['admin', 'supervisor'],
  },
  {
    href: '/admin/referrals',
    icon: <FileText size={22} />,
    title: 'Referrals',
    description: 'Track incoming referral submissions from the websites.',
    allow: ['admin', 'va'],
  },
];

const ROLE_KICKER: Record<Role, string> = {
  admin: 'Admin',
  supervisor: 'Supervisor',
  nurse: 'Nurse',
  va: 'Virtual Assistant',
};

export default function AdminDashboardPage() {
  const { user, profile } = useAuth();
  // Effective identity: the impersonated nurse when an admin is "viewing as",
  // else the real user. The dashboard cards, kicker, and clarification banner
  // render for the effective role so an admin previews the nurse dashboard.
  const { uid: effectiveUid, role, credential: effectiveCredential, isViewingAs } = useEffectiveUser();
  const [myDraft, setMyDraft] = useState<NoteDraft | null>(null);
  const [pendingDup, setPendingDup] = useState(0);
  const [openClarifications, setOpenClarifications] = useState(0);
  const [pendingHandoffs, setPendingHandoffs] = useState(0);

  // Pending duplicate-note approvals. Keyed to the EFFECTIVE role: a
  // supervisor preview shows the banner the supervisor sees (the subscription
  // itself runs with the real admin's read permissions either way).
  useEffect(() => {
    if (role !== 'admin' && role !== 'supervisor') return;
    const unsub = subscribePendingDupCount(setPendingDup);
    return () => unsub();
  }, [role]);

  // Open clarification requests on the nurse's own notes (nurse only).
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

  // Anyone with a clinical credential (HHA / CNA / LPN / RN) can author a
  // progress note. When viewing-as a nurse, hide the author CTA (read-only).
  const canAuthorNote = !isViewingAs && (!!effectiveCredential || role === 'admin');

  // Surface the caller's own draft so the "Submit a progress note" card can
  // flip into "Resume draft" mode. Skipped when the user can't author notes
  // (e.g. a non-clinical supervisor) since there's nothing to draft.
  useEffect(() => {
    if (!user || !canAuthorNote) return;
    let cancelled = false;
    (async () => {
      try {
        const draft = await loadDraft(user.uid);
        if (!cancelled) setMyDraft(draft);
      } catch (err) {
        console.error('Dashboard draft load failed:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [user, canAuthorNote]);

  // Built per-render so it reflects the latest draft state.
  const noteCard: Card = myDraft
    ? {
        href: '/progress-note?resume=1',
        icon: <FileEdit size={22} />,
        title: 'Resume Your Draft',
        description: myDraft.clientName
          ? `Pick up where you left off on ${myDraft.clientName}'s note.`
          : 'Pick up where you left off on your unfinished note.',
        allow: ['nurse', 'admin', 'supervisor'],
      }
    : {
        href: '/progress-note',
        icon: <FilePlus size={22} />,
        title: 'Submit a Progress Note',
        description: 'Fill out a new shift note. The form auto-fills your name and credential.',
        allow: ['nurse', 'admin', 'supervisor'],
      };

  // RN oversight visit note. Same credential logic the form enforces: an RN
  // credential, or admin/supervisor signing in their own name.
  const canAuthorOversight =
    !isViewingAs && (effectiveCredential === 'RN' || role === 'admin' || role === 'supervisor');
  const oversightCard: Card = {
    href: '/oversight-note',
    icon: <Stethoscope size={22} />,
    title: 'RN Oversight Visit Note',
    description: 'Document a monthly RN oversight visit for a NOW/COMP client.',
    allow: ['nurse', 'admin', 'supervisor'],
  };

  // Home supervisory visit: nurse supervisors and admins, like the form.
  const canAuthorSupervisory = !isViewingAs && canAuthorSupervisoryVisit(role);
  const supervisoryCard: Card = {
    href: '/supervisory-visit',
    icon: <HomeIcon size={22} />,
    title: 'Home Supervisory Visit',
    description: "Document a supervisory visit at a client's home: vitals, client interview, satisfaction, and recommendations.",
    allow: ['admin', 'supervisor'],
  };

  // Verbal orders: taking one needs an RN/LPN credential (or staff); the
  // queue itself is readable by every clinical role.
  const canTakeVerbalOrder =
    !isViewingAs && (effectiveCredential === 'RN' || effectiveCredential === 'LPN' || role === 'admin' || role === 'supervisor');
  const verbalOrderCard: Card = {
    href: canTakeVerbalOrder ? '/admin/verbal-orders/new' : '/admin/verbal-orders',
    icon: <PhoneCall size={22} />,
    title: canTakeVerbalOrder ? 'Take a Verbal Order' : 'Verbal Orders',
    description: canTakeVerbalOrder
      ? 'Record a physician\'s telephone order, sign it, and fax the physician for signature in one step.'
      : 'See the verbal orders you have taken and whether the physician has signed them.',
    allow: ['nurse', 'admin', 'supervisor'],
  };

  const canFileMedError = !isViewingAs && (!!effectiveCredential || role === 'admin' || role === 'supervisor');
  const medErrorCard: Card = {
    href: canFileMedError ? '/admin/med-errors/new' : '/admin/med-errors',
    icon: <ShieldAlert size={22} />,
    title: canFileMedError ? 'Report a Medication Error' : 'Medication Errors',
    description: canFileMedError
      ? 'Report any medication error you discover, whether or not you were involved. The nursing supervisor reviews it.'
      : 'Medication error reports and their reviews.',
    allow: ['nurse', 'admin', 'supervisor'],
  };

  const visibleCards = [
    ...(canAuthorNote ? [noteCard] : []),
    ...(canAuthorOversight ? [oversightCard] : []),
    ...(canAuthorSupervisory ? [supervisoryCard] : []),
    ...(role !== 'va' ? [verbalOrderCard] : []),
    ...(role !== 'va' ? [medErrorCard] : []),
    ...CARDS.filter((c) => role && c.allow.includes(role)),
  ];
  const kicker = role ? ROLE_KICKER[role] : '';
  const firstName = profile?.displayName?.split(' ')[0] ?? '';

  return (
    <div style={containerStyle}>
      <div style={wrapStyle}>
        <header style={headerStyle}>
          <div>
            <p style={kickerStyle}>{kicker}</p>
            <h1 style={titleStyle}>Dashboard</h1>
            <p style={subtitleStyle}>
              Welcome back{firstName ? `, ${firstName}` : ''}.
            </p>
          </div>
        </header>

        {(role === 'admin' || role === 'supervisor') && <SupervisorFollowUp key={effectiveUid} />}

        {pendingDup > 0 && (
          <Link href="/admin/in-progress" style={{ textDecoration: 'none' }}>
            <div style={alertBannerStyle}>
              <ShieldAlert size={20} style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700 }}>
                  {pendingDup} duplicate-note request{pendingDup === 1 ? '' : 's'} awaiting your approval
                </div>
                <div style={{ fontSize: 13, opacity: 0.9 }}>
                  A nurse is asking to submit a second note for a client already documented that day. Review in In Progress →
                </div>
              </div>
            </div>
          </Link>
        )}

        {openClarifications > 0 && (
          <Link href="/admin/submissions" style={{ textDecoration: 'none' }}>
            <div style={clarificationBannerStyle}>
              <MessageCircleQuestion size={20} style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700 }}>
                  {openClarifications} note{openClarifications === 1 ? '' : 's'} need{openClarifications === 1 ? 's' : ''} your clarification
                </div>
                <div style={{ fontSize: 13, opacity: 0.9 }}>
                  A reviewer asked a question about your documentation. Please respond so it can be resolved →
                </div>
              </div>
            </div>
          </Link>
        )}

        {/* Handoff inbox: the first thing a nurse sees after signing in.
            Hidden entirely when nothing is waiting (compact mode). */}
        {role === 'nurse' && effectiveUid && (
          <section style={{ ...handoffPanelStyle, display: pendingHandoffs > 0 ? 'block' : 'none' }}>
            <div style={handoffPanelTitleStyle}>
              <HandoffInboxTitle count={pendingHandoffs} />
              <Link href="/admin/handoffs" style={handoffAllLinkStyle}>All Handoffs</Link>
            </div>
            <HandoffInbox uid={effectiveUid} readOnly={isViewingAs} compact onCountChange={setPendingHandoffs} />
          </section>
        )}

        <section style={gridStyle}>
          {visibleCards.map((c) => (
            <NavCard key={c.href + c.title} {...c} />
          ))}
        </section>
      </div>
    </div>
  );
}

function NavCard({
  href,
  icon,
  title,
  description,
  disabled,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  disabled?: boolean;
}) {
  const body = (
    <div style={{ ...cardStyle, opacity: disabled ? 0.55 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}>
      <div style={cardIconStyle}>{icon}</div>
      <div style={{ fontWeight: 700, color: '#2c3e50', fontSize: 16 }}>{title}</div>
      <div style={{ fontSize: 13, color: '#5c6b7a', lineHeight: 1.5 }}>{description}</div>
    </div>
  );

  if (disabled) return body;
  return (
    <Link href={href} style={{ textDecoration: 'none', color: 'inherit', display: 'block', height: '100%' }}>
      {body}
    </Link>
  );
}

const containerStyle: React.CSSProperties = {
  minHeight: '70vh',
  background: '#f5f7fa',
  padding: '32px 20px',
};

const wrapStyle: React.CSSProperties = {
  maxWidth: 1100,
  margin: '0 auto',
};

const headerStyle: React.CSSProperties = {
  marginBottom: 24,
};

const kickerStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: 1,
  textTransform: 'uppercase',
  color: '#27ae60',
  margin: 0,
};

const titleStyle: React.CSSProperties = {
  fontSize: 32,
  color: '#2c3e50',
  margin: '4px 0 0',
};

const subtitleStyle: React.CSSProperties = {
  color: '#7f8c8d',
  fontSize: 15,
  marginTop: 6,
};

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: 16,
};

const alertBannerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  background: '#fffbeb',
  border: '1px solid #fde68a',
  color: '#92400e',
  borderRadius: 10,
  padding: '14px 18px',
  marginBottom: 16,
};

const clarificationBannerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  background: '#fef2f2',
  border: '1px solid #fecaca',
  color: '#b3261e',
  borderRadius: 10,
  padding: '14px 18px',
  marginBottom: 16,
};

const handoffPanelStyle: React.CSSProperties = {
  background: 'white',
  border: '1px solid #dbe3ec',
  borderRadius: 12,
  padding: '16px 18px',
  marginBottom: 20,
};

const handoffPanelTitleStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
  fontWeight: 700,
  fontSize: 15,
  color: '#1a3a5c',
  marginBottom: 12,
};

const handoffAllLinkStyle: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 700,
  color: '#1a3a5c',
};

const cardStyle: React.CSSProperties = {
  background: 'white',
  border: '1px solid #e5e7eb',
  borderRadius: 10,
  padding: 20,
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  height: '100%',
  transition: 'transform 0.12s, box-shadow 0.12s',
  boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
};

const cardIconStyle: React.CSSProperties = {
  width: 40,
  height: 40,
  borderRadius: 8,
  background: '#eef5ff',
  color: '#1a3a5c',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};
