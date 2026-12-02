'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { btn, btnPrimary } from '@/components/buttons';
import layout from '../Worklist.module.css';
import styles from './Referrals.module.css';
import { Search, X, LayoutGrid, List, PhoneCall } from 'lucide-react';
import { authedFetch } from '@/lib/authedFetch';
import { useEffectiveUser } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { type GappServiceKey } from '@/lib/georgia';
import type { ServiceKey } from '@/lib/diagnosisCatalog';
import { assessReferralFit } from '@/lib/referralFit';
import { summarizePartnerMatches } from '@/lib/agencyMatch';
import { usePartnerAgencies } from './PartnerAgenciesProvider';
import ReferralBoard from './ReferralBoard';
import ReferralTable from './ReferralTable';
import ReferralDetail from './ReferralDetail';
import PrintOverlay from './PrintOverlay';
import ReferOutModal from './ReferOutModal';
import PhoneReferralModal from './PhoneReferralModal';
import {
  REFERRAL_STAGES, STAGE_LABEL, matchInputFor,
  serviceForReferral,
  statusFromStage,
  type Referral, type ReferralActivity, type ReferralStage, type StaffOption,
  compareInStage,
} from './types';

type View = 'board' | 'table';
const VIEW_KEY = 'referrals-view';

export default function ReferralsPage() {
  // Deleting referrals is admin-only; the VA gets the full workflow minus
  // delete. EFFECTIVE role, so a "View as Rosita" preview hides the delete
  // affordances she never sees (and view-as targets are never admins, so this
  // can only narrow). Board writes during a preview are separately refused by
  // the authedFetch view-as guard, which the optimistic mutate runner
  // surfaces as an alert + rollback.
  const { role } = useEffectiveUser();
  const canDelete = role === 'admin';
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [loggingCall, setLoggingCall] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('board');
  const [tableOrder, setTableOrder] = useState<string[] | null>(null);
  const [stageFilter, setStageFilter] = useState<ReferralStage | 'all'>('all');
  const [dueOnly, setDueOnly] = useState(false);
  const [q, setQ] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [shareFilter, setShareFilter] = useState<'all' | 'shared' | 'unshared'>('all');
  const [fitFilter, setFitFilter] = useState<'all' | 'good' | 'partial' | 'none'>('all');
  const [partnerFilter, setPartnerFilter] = useState<'all' | 'match' | 'none'>('all');
  // The org's own intake profile drives the per-card fit badge and this filter.
  const { settings } = useSettings();
  // The saved agency directory drives the partner-match badge and its filter.
  const { agencies } = usePartnerAgencies();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [printList, setPrintList] = useState<Referral[] | null>(null);
  // A move into Referred Out that needs an agency captured first (drag or
  // dropdown). The card doesn't move until the modal is confirmed.
  const [pendingReferOut, setPendingReferOut] = useState<{
    id: string;
    name: string;
    county: string;
    service: GappServiceKey | null;
    clientEmail: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Per-referral request sequence. Each mutation bumps the counter and records
  // its number; a response only applies if it's still the latest for that id, so
  // a slow earlier response can't clobber a newer optimistic state.
  const reqCounter = useRef(0);
  const latestReq = useRef<Map<string, number>>(new Map());

  // Restore the saved view once on mount (SSR-safe).
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === 'board' || saved === 'table') setView(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const changeView = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [refRes, staffRes] = await Promise.all([
        authedFetch('/api/admin/referrals'),
        authedFetch('/api/admin/users'),
      ]);
      if (!refRes.ok) {
        const data = await refRes.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${refRes.status}).`);
      }
      const refData = await refRes.json();
      setReferrals(refData.referrals ?? []);

      // Staff list powers the assignee picker; non-fatal if it fails.
      if (staffRes.ok) {
        const staffData = await staffRes.json();
        const options: StaffOption[] = (staffData.users ?? [])
          .filter((u: { active?: boolean }) => u.active !== false)
          .map((u: { uid: string; displayName: string | null; role: string | null }) => ({
            uid: u.uid,
            displayName: u.displayName ?? '(unnamed)',
            role: u.role ?? '',
            active: true,
          }))
          .sort((a: StaffOption, b: StaffOption) => a.displayName.localeCompare(b.displayName));
        setStaff(options);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load referrals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Deep link from the new-referral email: /admin/referrals?open=<id> opens
  // that card once the list has loaded. Read from window.location (not
  // useSearchParams, which would need a Suspense boundary on this page), then
  // stripped from the URL so closing the drawer or refreshing doesn't reopen it.
  const linkedId = useRef<string | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const id = url.searchParams.get('open');
      if (!id) return;
      linkedId.current = id;
      url.searchParams.delete('open');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    if (loading || !linkedId.current) return;
    const id = linkedId.current;
    linkedId.current = null;
    if (referrals.some((r) => r.id === id)) {
      setSelectedId(id);
    } else if (!error) {
      setLinkNotice('That referral is no longer on the board. It may have been deleted.');
    }
  }, [loading, referrals, error]);

  // The open drawer is derived from the live list, so it always reflects the
  // latest data for its referral without a syncing effect. Resolves to null if
  // the referral disappears (e.g. filtered out by a refetch).
  const selected = useMemo(
    () => (selectedId ? referrals.find((r) => r.id === selectedId) ?? null : null),
    [referrals, selectedId]
  );

  const searchInput = useRef<HTMLInputElement>(null);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const detailOpen = Boolean(selected);
  const openReferral = (referral: Referral, trigger: HTMLElement, order?: string[]) => {
    setTableOrder(order ?? null);
    detailTrigger.current = trigger;
    setSelectedId(referral.id);
  };
  useEffect(() => {
    if (!detailOpen && detailTrigger.current) {
      const target = detailTrigger.current.isConnected ? detailTrigger.current : searchInput.current;
      target?.focus({ preventScroll: true });
      detailTrigger.current = null;
    }
  }, [detailOpen]);

  // The print preview can also open directly from the table.
  useEffect(() => {
    if (!printList) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPrintList(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [printList]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return referrals.filter((r) => {
      if (assigneeFilter === 'unassigned' && r.assigneeUid) return false;
      if (assigneeFilter !== 'all' && assigneeFilter !== 'unassigned' && r.assigneeUid !== assigneeFilter) {
        return false;
      }
      // "Shared externally" = ever shared with a partner agency (any link, even
      // if it has since expired or been revoked — it's still part of the set
      // we've handed out).
      if (shareFilter !== 'all') {
        const isShared = (r.shareSummary?.total ?? 0) > 0;
        if (shareFilter === 'shared' && !isShared) return false;
        if (shareFilter === 'unshared' && isShared) return false;
      }
      // Fit against the org's own intake profile (same logic as the card badge).
      if (fitFilter !== 'all') {
        const fit = assessReferralFit(matchInputFor(r), settings.intake);
        if ((fit?.level ?? null) !== fitFilter) return false;
      }
      // Partner match against the saved agency directory (same logic as the
      // card badge). Cards we can't judge are in neither bucket, so "No partner
      // match" stays a real finding rather than a catch-all.
      if (partnerFilter !== 'all') {
        const summary = summarizePartnerMatches(matchInputFor(r), agencies);
        if ((summary?.level ?? null) !== partnerFilter) return false;
      }
      if (!needle) return true;
      const hay =
        `${r.clientName} ${r.clientEmail} ${r.clientPhone} ${r.county} ${r.program} ${r.referrerName ?? ''}`.toLowerCase();
      return hay.includes(needle);
    });
  }, [referrals, q, assigneeFilter, shareFilter, fitFilter, settings.intake, partnerFilter, agencies]);

  // Keep the current call list while the drawer is open, even when logging a
  // contact moves the current referral out of the due queue.
  const navigation = useMemo(() => {
    if (!selected) return null;
    const existing = new Set(referrals.map(r => r.id));
    const ids = tableOrder
      ? tableOrder.filter(id => existing.has(id))
      : filtered.filter(r => r.stage === selected.stage).sort(compareInStage).map(r => r.id);
    const index = ids.indexOf(selected.id);
    if (index < 0) return null;
    return {
      label: tableOrder ? 'this list' : STAGE_LABEL[selected.stage],
      index, total: ids.length, prevId: ids[index - 1] ?? null, nextId: ids[index + 1] ?? null,
    };
  }, [filtered, selected, referrals, tableOrder]);

  const handleContact = (id: string, entry: ReferralActivity) => {
    setReferrals(rows => rows.map(row => row.id === id ? {
      ...row, lastOutreachAt: entry.at,
      ...(entry.nextFollowUp !== undefined ? { nextFollowUp: entry.nextFollowUp } : {}),
    } : row));
  };

  // --- Mutations (optimistic, with server reconcile) ---

  // Shared optimistic-mutation runner. Applies `patch` to the card immediately,
  // sends the PATCH, and reconciles — but only if this is still the latest
  // request for the card, so overlapping mutations don't clobber each other. On
  // failure it rolls back just this card to the snapshot it captured (never a
  // full reload, which would also wipe an open drawer's optimistic edits).
  const mutate = useCallback(
    async (
      id: string,
      apply: (r: Referral) => Referral,
      body: Record<string, unknown>,
      failMsg: string
    ) => {
      const seq = ++reqCounter.current;
      latestReq.current.set(id, seq);
      const isLatest = () => latestReq.current.get(id) === seq;

      const snapshot: { before?: Referral } = {};
      setReferrals((prev) =>
        prev.map((r) => {
          if (r.id !== id) return r;
          snapshot.before = r;
          return apply(r);
        })
      );
      setBusyId(id);

      try {
        const res = await authedFetch(`/api/admin/referrals/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Update failed (${res.status}).`);
        }
        const data = await res.json();
        if (data.referral && isLatest()) {
          setReferrals(prev => prev.map(row => {
            if (row.id !== id) return row;
            const saved: Referral = data.referral;
            const newerContact = (row.lastOutreachAt ?? '') > (saved.lastOutreachAt ?? '');
            return {
              ...saved, shareSummary: saved.shareSummary ?? row.shareSummary,
              ...(newerContact ? { lastOutreachAt: row.lastOutreachAt, nextFollowUp: row.nextFollowUp } : {}),
            };
          }));
        }
      } catch (err) {
        if (isLatest()) {
          alert(err instanceof Error ? err.message : failMsg);
          const restore = snapshot.before;
          if (restore) {
            setReferrals(prev => prev.map(row => row.id === id ? {
              ...restore, lastOutreachAt: row.lastOutreachAt, nextFollowUp: row.nextFollowUp,
            } : row));
          }
        }
      } finally {
        if (isLatest()) setBusyId((b) => (b === id ? null : b));
      }
    },
    []
  );

  const handleMove = useCallback(
    (id: string, stage: ReferralStage, order: number) => {
      // Gate: a card entering Referred Out with no agency on record must capture
      // who it was handed off to first. (A card already shared, or already in
      // Referred Out and just being reordered, moves freely.)
      if (stage === 'referred_out') {
        const ref = referrals.find((r) => r.id === id);
        const entering = !!ref && ref.stage !== 'referred_out';
        // Satisfied by an agency share OR a provider-list send — both are
        // recorded handoffs.
        const hasAgency =
          (ref?.shareSummary?.total ?? 0) > 0 || !!ref?.providerListSentAt;
        if (entering && !hasAgency) {
          setPendingReferOut({
            id,
            name: ref?.clientName || 'this referral',
            county: ref?.county ?? '',
            service: ref ? serviceForReferral(ref) : null,
            clientEmail: ref?.clientEmail ?? '',
          });
          return;
        }
      }
      mutate(
        id,
        (r) => ({ ...r, stage, status: statusFromStage(stage), order }),
        { stage, order },
        'Could not move referral.'
      );
    },
    [mutate, referrals]
  );

  const handleAssign = useCallback(
    (id: string, assignee: { uid: string; name: string } | null) =>
      mutate(
        id,
        (r) => ({ ...r, assigneeUid: assignee?.uid ?? null, assigneeName: assignee?.name ?? null }),
        { assignee },
        'Could not assign referral.'
      ),
    [mutate]
  );

  // Staff override of the service line. Optimistic like the others, so the fit
  // and partner badges re-derive the moment the select changes.
  const handleServiceChange = useCallback(
    (id: string, service: ServiceKey | null) =>
      mutate(
        id,
        (r) => ({ ...r, service }),
        { service },
        'Could not update the care need.'
      ),
    [mutate]
  );

  const handleDelete = useCallback(async (id: string) => {
    try {
      const res = await authedFetch(`/api/admin/referrals/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Delete failed (${res.status}).`);
      }
      setReferrals((prev) => prev.filter((r) => r.id !== id));
      setSelectedId((cur) => (cur === id ? null : cur));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not delete referral.');
    }
  }, []);

  const handleDeleteMany = useCallback(async (ids: string[]) => {
    const results = await Promise.allSettled(
      ids.map((id) => authedFetch(`/api/admin/referrals/${id}`, { method: 'DELETE' }))
    );
    const deleted = new Set<string>();
    let failures = 0;
    results.forEach((res, i) => {
      if (res.status === 'fulfilled' && res.value.ok) deleted.add(ids[i]);
      else failures++;
    });
    if (deleted.size > 0) {
      setReferrals((prev) => prev.filter((r) => !deleted.has(r.id)));
      setSelectedId((cur) => (cur && deleted.has(cur) ? null : cur));
    }
    if (failures > 0) alert(`${failures} referral${failures === 1 ? '' : 's'} could not be deleted.`);
  }, []);

  const openPrint = (list: Referral[]) => {
    if (list.length > 0) setPrintList(list);
  };

  return (
    <div className={layout.page}>
      <div className="portal-page-width">
        <header className={layout.header}>
          <div>
            <h1>Referrals</h1>
            <p>
              Manage intake from the GAPP and Heart &amp; Soul websites and referrals taken by phone.
            </p>
          </div>
          <button onClick={() => setLoggingCall(true)} className={btnPrimary}>
            <PhoneCall size={15} /> Log Phone Referral
          </button>
        </header>

        <div className={styles.toolbar}>
          <div style={segmentStyle}>
            <button
              onClick={() => changeView('board')}
              style={view === 'board' ? { ...segBtn, ...segBtnActive } : segBtn}
              aria-pressed={view === 'board'}
            >
              <LayoutGrid size={15} /> Board
            </button>
            <button
              onClick={() => changeView('table')}
              style={view === 'table' ? { ...segBtn, ...segBtnActive } : segBtn}
              aria-pressed={view === 'table'}
            >
              <List size={15} /> Table
            </button>
          </div>

          <div style={searchWrapStyle}>
            <Search size={15} style={{ color: '#94a3b8', flexShrink: 0 }} />
            <input
              ref={searchInput}
              aria-label="Search referrals"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, email, county, program…"
              style={searchInputStyle}
            />
            {q && (
              <button onClick={() => setQ('')} style={searchClearStyle} aria-label="Clear search">
                <X size={14} />
              </button>
            )}
          </div>

          <select
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            style={filterSelectStyle}
            aria-label="Filter by assignee"
          >
            <option value="all">All Assignees</option>
            <option value="unassigned">Unassigned</option>
            {staff.map((s) => (
              <option key={s.uid} value={s.uid}>
                {s.displayName}
              </option>
            ))}
          </select>

          <select
            value={shareFilter}
            onChange={(e) => setShareFilter(e.target.value as 'all' | 'shared' | 'unshared')}
            style={filterSelectStyle}
            aria-label="Filter by sharing"
          >
            <option value="all">All Sharing</option>
            <option value="shared">Shared Externally</option>
            <option value="unshared">Not Shared</option>
          </select>

          <select
            value={fitFilter}
            onChange={(e) => setFitFilter(e.target.value as 'all' | 'good' | 'partial' | 'none')}
            style={filterSelectStyle}
            aria-label="Filter by intake fit"
          >
            <option value="all">All Fits</option>
            <option value="good">Good Fit</option>
            <option value="partial">Possible Fit</option>
            <option value="none">Not a Fit</option>
          </select>

          <select
            value={partnerFilter}
            onChange={(e) => setPartnerFilter(e.target.value as 'all' | 'match' | 'none')}
            style={filterSelectStyle}
            aria-label="Filter by partner agency match"
          >
            <option value="all">All Partners</option>
            <option value="match">Partner Match</option>
            <option value="none">No Partner Match</option>
          </select>
        </div>

        {view === 'table' && (
          <div className={styles.listFilters} aria-label="Call list filters" role="group">
            <select aria-label="Filter by stage" style={filterSelectStyle} value={stageFilter}
              onChange={e => setStageFilter(e.target.value as typeof stageFilter)}>
              <option value="all">All stages</option>
              {REFERRAL_STAGES.map(stage => <option key={stage} value={stage}>{STAGE_LABEL[stage]}</option>)}
            </select>
            <button type="button" aria-pressed={stageFilter === 'new' && assigneeFilter === 'unassigned'}
              onClick={() => {
                const active = stageFilter === 'new' && assigneeFilter === 'unassigned';
                setStageFilter(active ? 'all' : 'new');
                setAssigneeFilter(active ? 'all' : 'unassigned');
                setDueOnly(false);
              }}>New &amp; unassigned</button>
            <button type="button" aria-pressed={dueOnly}
              onClick={() => {
                if (!dueOnly && stageFilter === 'new' && assigneeFilter === 'unassigned') {
                  setStageFilter('all');
                  setAssigneeFilter('all');
                }
                setDueOnly(!dueOnly);
              }}>Due today or overdue</button>
          </div>
        )}

        {linkNotice && (
          <div
            role="status"
            style={{ ...emptyStyle, textAlign: 'left', padding: '10px 14px', marginBottom: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
          >
            <span>{linkNotice}</span>
            <button onClick={() => setLinkNotice(null)} aria-label="Dismiss" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', display: 'flex' }}>
              <X size={16} />
            </button>
          </div>
        )}

        {loading && referrals.length === 0 ? (
          <div style={emptyStyle}>Loading…</div>
        ) : error ? (
          <div style={{ ...emptyStyle, color: '#b3261e' }}>
            {error}
            <div style={{ marginTop: 12 }}>
              <button onClick={load} className={btn}>
                Try Again
              </button>
            </div>
          </div>
        ) : referrals.length === 0 ? (
          <div style={emptyStyle}>No referrals yet.</div>
        ) : view === 'board' ? (
          <ReferralBoard referrals={filtered} onOpen={openReferral} onMove={handleMove} />
        ) : (
          <ReferralTable
            stageFilter={stageFilter}
            dueOnly={dueOnly}
            referrals={filtered}
            onOpen={openReferral}
            onPrint={openPrint}
            onDelete={handleDeleteMany}
            canDelete={canDelete}
            onChanged={load}
          />
        )}
      </div>

      {selected && (
        <ReferralDetail
          referral={selected}
          staff={staff}
          busy={busyId === selected.id}
          onClose={() => setSelectedId(null)}
          onStageChange={(stage) => handleMove(selected.id, stage, selected.order)}
          onAssign={(assignee) => handleAssign(selected.id, assignee)}
          onServiceChange={(service) => handleServiceChange(selected.id, service)}
          onPrint={(r) => openPrint([r])}
          onDelete={() => handleDelete(selected.id)}
          canDelete={canDelete}
          onChanged={load}
          nav={navigation}
          onContactLogged={handleContact}
          onNavigate={(id) => setSelectedId(id)}
        />
      )}

      {loggingCall && (
        <PhoneReferralModal
          staff={staff}
          onClose={() => setLoggingCall(false)}
          onCreated={async (id) => {
            setLoggingCall(false);
            await load();
            setTableOrder(null);
            setSelectedId(id);
          }}
        />
      )}

      {printList && <PrintOverlay printList={printList} onClose={() => setPrintList(null)} />}

      {pendingReferOut && (
        <ReferOutModal
          referralId={pendingReferOut.id}
          referralName={pendingReferOut.name}
          county={pendingReferOut.county}
          service={pendingReferOut.service}
          clientEmail={pendingReferOut.clientEmail}
          onClose={() => setPendingReferOut(null)}
          onDone={() => { setPendingReferOut(null); load(); }}
        />
      )}
    </div>
  );
}

const segmentStyle: React.CSSProperties = {
  display: 'inline-flex',
  background: '#eef1f5',
  borderRadius: 9,
  padding: 3,
  gap: 2,
  alignItems: 'stretch',
};
const segBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  background: 'transparent',
  border: 'none',
  borderRadius: 7,
  padding: '6px 14px',
  fontSize: 13,
  fontWeight: 600,
  color: '#5c6b7a',
  cursor: 'pointer',
  fontFamily: 'inherit',
};
const segBtnActive: React.CSSProperties = {
  background: 'white',
  color: '#1a3a5c',
  boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
};
// Custom chevron-down to match selects elsewhere on the site (e.g. the patient
// form's "Sex" dropdown), with right padding so the arrow isn't cramped.
const SELECT_CHEVRON =
  "white url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23555' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\") no-repeat right 12px center";

const filterSelectStyle: React.CSSProperties = {
  appearance: 'none',
  WebkitAppearance: 'none',
  MozAppearance: 'none',
  border: '1px solid #d1d5db',
  borderRadius: 8,
  padding: '8px 12px',
  paddingRight: 36,
  fontSize: 13,
  fontWeight: 600,
  color: '#374151',
  background: SELECT_CHEVRON,
  backgroundSize: '14px',
  cursor: 'pointer',
  fontFamily: 'inherit',
};
const searchWrapStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  background: 'white',
  border: '1px solid #d1d5db',
  borderRadius: 8,
  padding: '7px 12px',
  minWidth: 0,
};
const searchInputStyle: React.CSSProperties = {
  border: 'none',
  outline: 'none',
  fontSize: 14,
  flex: 1,
  fontFamily: 'inherit',
  color: '#111827',
};
const searchClearStyle: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: '#94a3b8',
  cursor: 'pointer',
  display: 'inline-flex',
};
const emptyStyle: React.CSSProperties = {
  textAlign: 'center',
  padding: '60px 24px',
  background: 'white',
  border: '1px solid #e5e7eb',
  borderRadius: 10,
  color: '#5c6b7a',
  fontSize: 14,
};
