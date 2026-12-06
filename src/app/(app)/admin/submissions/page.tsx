'use client';

import { isAssistantRole } from '@/lib/roles';
import { backdropDismiss } from '@/lib/backdropDismiss';
import MonthPicker from '@/components/MonthPicker';

import { useCallback, useMemo, useState, useEffect } from 'react';
import { btn, btnDanger, btnPrimary, btnSm } from '@/components/buttons';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { Archive as ArchiveIcon, Download, RotateCcw, X, Search, Plus, CheckCircle2, Clock, FileSpreadsheet } from 'lucide-react';
import {
  setSubmissionsArchive,
  needsCosign,
  clarificationTurnLabel,
  type ArchiveView,
  type SubmissionSummary,
} from '@/lib/submissions';
import { listHours, type HoursPivotRow } from '@/lib/submissionListHours';
import { useSubmissionPages } from './useSubmissionPages';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { loadDraft, deleteDraft, type NoteDraft } from '@/lib/drafts';
import { authedFetch } from '@/lib/authedFetch';
import CoSignModal from '@/components/CoSignModal';
import {
  buildZip,
  buildMergedPdf,
  triggerDownload,
  type BatchExportProgress,
  type ExportFormat,
} from '@/lib/batchExport';
import { logExport } from '@/lib/audit';
import { useAuth, useEffectiveUser } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { RN_COSIGN_SESSION_KEY } from '@/lib/settings';
import { RANGE_PRESETS, describeRange, isRangePreset, resolveRange, type RangePreset } from '@/lib/dateRange';
import {
  QTY_VIEW_LABEL,
  fmtDollars,
  fmtH,
  fmtUnits,
  segmentsToUnits,
  type OversightVisitBilling,
  totalOfSegments,
  type QtyView,
} from '@/lib/shiftHours';
import { formatDateUS, formatDateUSFile } from '@/lib/dateFormat';
import { SUPERVISORY_NOTE_TYPE, canAuthorSupervisoryVisit } from '@/lib/supervisoryVisit';
import layout from '../Worklist.module.css';
import styles from './page.module.css';
import { withSelectChevron } from '@/lib/selectChevron';

const MAX_BATCH = 50;
// PAGE_SIZE used to be a constant here; it's now driven by
// settings.submissions.pageSize so an admin can tune it from
// /admin/settings without a deploy. The constant below is the
// fallback for any code path that runs before the settings hook
// hydrates (rare — the page only renders the table after auth).
const FALLBACK_PAGE_SIZE = 25;

// 'team' is nurse-only: notes for patients she's on the care team for
// where the AUTHOR is somebody else. Used to browse what her teammates
// have written without her own notes mixed in. Archive state still
// applies (uses the nurse-personal archive field), so a nurse can
// archive a care-team note from her view without affecting anyone
// else's. Admin/supervisor never see this scope.
type Scope = 'active' | 'archived' | 'all' | 'team';
type SortKey = 'submittedAt' | 'dateOfService' | 'clientName' | 'nurseName' | 'hours' | 'credential' | 'flags';
type SortDir = 'asc' | 'desc';

/** Local calendar date as 'YYYY-MM-DD' (the date-of-service convention). */
function localTodayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function useDebounced<T>(value: T, delay = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

/** Tooltip for an RN oversight row's hours: documented time and what bills. */
function oversightBillTitle(s: SubmissionSummary, b: OversightVisitBilling | undefined): string {
  const window = `RN oversight visit, ${s.shiftStart || '?'} to ${s.shiftEnd || '?'}`;
  if (!b || b.capHours == null) return `${window}. Counted as RN oversight hours, not shift hours.`;
  if (b.nonBillable) return `${window} (${fmtH(b.documentedHours)} h documented). Non-billable: the month's ${fmtH(b.capHours)} RN hours bill with an earlier visit.`;
  if (b.trimmed || b.toppedUp) return `${window} (${fmtH(b.documentedHours)} h documented). Bills the month's ${fmtH(b.capHours)} authorized RN hours.`;
  return `${window}. Bills the month's ${fmtH(b.capHours)} authorized RN hours.`;
}

export default function SubmissionsPage() {
  const { user } = useAuth();
  const viewer = useEffectiveUser();
  return <SubmissionList key={JSON.stringify([user?.uid, viewer.uid, viewer.role])} />;
}

function SubmissionList() {
  const { user, profile, loading: authLoading } = useAuth();
  // Effective identity: the impersonated nurse when an admin is "viewing as".
  // The list scopes to the effective nurse so an admin previews her view.
  const { uid: effectiveUid, role, isViewingAs } = useEffectiveUser();
  const isNurse = role === 'nurse';
  /** Whether the signed-in user can co-sign HHA/CNA/LPN notes. Their staff
      profile credential must be RN; their portal role can be anything. */
  const isRn = profile?.credential === 'RN';
  const searchParams = useSearchParams();
  const router = useRouter();
  // Org-wide defaults from /admin/settings. `settings` is the merged
  // shape and never null, so we can read fields directly without a
  // loading check — the very first render uses the hard-coded
  // DEFAULT_SETTINGS until the live doc lands a moment later.
  const { settings: appSettings, ready: settingsReady } = useSettings();
  const subDefaults = appSettings.submissions;
  // Memoize the cosign required-credentials Set so every needsCosign
  // call below gets the same reference (and doesn't rebuild the Set
  // on every row render).
  const requiredCosignCreds = useMemo(
    () => new Set(appSettings.cosign.requiredCredentials),
    [appSettings.cosign.requiredCredentials],
  );

  const view = searchParams.get('view');
  const scope: Scope = view === 'active' || view === 'archived' || view === 'all' || view === 'team'
    ? view : subDefaults.defaultScope;
  const qParam = searchParams.get('q') ?? '';
  // Default sort + direction now come from settings/global so an admin
  // can flip them from /admin/settings without a code change. URL
  // params still override per-session.
  const sortParam = (searchParams.get('sort') as SortKey) || subDefaults.defaultSort;
  const dirParam = (searchParams.get('dir') as SortDir) || subDefaults.defaultDir;
  const credParam = searchParams.get('cred') ?? '';
  const nurseParam = searchParams.get('nurse') ?? '';
  const clientParam = searchParams.get('client') ?? '';
  // Owner-only views for the Hours column / totals: hours or 15-minute units
  // (?u=units), and, independently, dollars at the client's line rate shown
  // alongside (?usd=1).
  const qtyView: QtyView = searchParams.get('u') === 'units' ? 'units' : 'hours';
  const showDollars = searchParams.get('usd') === '1';
  // Date-of-service range: a relative preset, a picked month (?range=m&m=YYYY-MM)
  // or an explicit window (?range=c&from=&to=). Resolved to ISO bounds below.
  const rangeRaw = searchParams.get('range');
  const rangePreset: RangePreset = isRangePreset(rangeRaw) ? rangeRaw : '';
  const monthParam = searchParams.get('m') ?? '';
  const fromParam = searchParams.get('from') ?? '';
  const toParam = searchParams.get('to') ?? '';
  const flagAbnormal = searchParams.get('abn') === '1';
  const flagIncident = searchParams.get('inc') === '1';
  const flagPhysNotified = searchParams.get('phy') === '1';
  const flagNeedsCosign = searchParams.get('cosign') === '1';
  const flagHospitalEr = searchParams.get('hosp') === '1';
  const flagMedChange = searchParams.get('med') === '1';
  const flagOpen = searchParams.get('flag') === '1';
  const requestedPage = Number(searchParams.get('p'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  // Current filter/sort state, carried to the note detail page so its
  // "Back to Submissions" returns to this exact filtered view.
  const returnQs = searchParams.toString();

  const [selected, setSelected] = useState<Map<string, SubmissionSummary>>(new Map());
  const [modalOpen, setModalOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('zip');
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<BatchExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [queryInput, setQueryInput] = useState(qParam);
  const debouncedQuery = useDebounced(queryInput, 250);
  const [draftSavedToast, setDraftSavedToast] = useState(false);
  /** Which form the saved/discarded draft came from (oversight, supervisory, or the shift note). */
  const [draftToastKind, setDraftToastKind] = useState<'note' | 'oversight' | 'supervisory'>('note');
  const [draftDiscardedToast, setDraftDiscardedToast] = useState(false);
  /** The notes currently shown in the co-sign modal (1 = per-note flow, many = batch). */
  const [cosignTargets, setCosignTargets] = useState<SubmissionSummary[]>([]);
  /** Toast: how many notes were just cosigned. Auto-clears. */
  const [cosignToast, setCosignToast] = useState<number>(0);
  // The caller's own in-progress draft (one per user). Surfaced in a banner
  // so nurses landing here after Save & exit can get back to their note.
  const [myDraft, setMyDraft] = useState<NoteDraft | null>(null);
  const [discardingDraft, setDiscardingDraft] = useState(false);

  // Show a confirmation toast when we arrive here via Save & exit or Discard.
  // Both share the same dismissal pattern; only one can be true at a time.
  useEffect(() => {
    const savedParam = searchParams.get('draftSaved');
    const discardedParam = searchParams.get('discarded');
    const kindOf = (v: string | null) => (v === 'oversight' || v === 'supervisory' ? v : v === '1' ? 'note' : null);
    const savedKind = kindOf(savedParam);
    const discardedKind = kindOf(discardedParam);
    const saved = !!savedKind;
    const discarded = !!discardedKind;
    if (!saved && !discarded) return;
    setDraftToastKind(savedKind || discardedKind || 'note');
    if (saved) setDraftSavedToast(true);
    if (discarded) setDraftDiscardedToast(true);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('draftSaved');
    params.delete('discarded');
    const qs = params.toString();
    router.replace(qs ? `/admin/submissions?${qs}` : '/admin/submissions');
    const t = setTimeout(() => {
      setDraftSavedToast(false);
      setDraftDiscardedToast(false);
    }, 5000);
    return () => clearTimeout(t);
  }, [searchParams, router]);

  // Load the caller's own draft (if any). Re-runs when the draftSaved toast
  // fires so the banner reflects a just-saved draft without a hard refresh.
  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    (async () => {
      try {
        const draft = await loadDraft(user.uid);
        if (!cancelled) setMyDraft(draft);
      } catch (err) {
        console.error('Failed to load draft:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [authLoading, user, draftSavedToast]);

  const handleDiscardDraft = async () => {
    if (!user || discardingDraft) return;
    if (!window.confirm('Discard this draft? This cannot be undone.')) return;
    setDiscardingDraft(true);
    try {
      await deleteDraft(user.uid);
      setMyDraft(null);
    } catch (err) {
      console.error('Failed to discard draft:', err);
      alert('Could not discard the draft. Please try again.');
    } finally {
      setDiscardingDraft(false);
    }
  };

  const updateParams = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') params.delete(k);
      else params.set(k, v);
    }
    const qs = params.toString();
    router.replace(qs ? `/admin/submissions?${qs}` : '/admin/submissions');
  };

  // Sync debounced text input back to URL.
  useEffect(() => {
    if (debouncedQuery === qParam) return;
    updateParams({ q: debouncedQuery || null, p: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);

  // When an RN lands here with no filters applied at all, default to the
  // "Needs co-signature" view — that's almost always what they came for.
  // We only do this once per session via sessionStorage so the RN can clear
  // the filter and not have it reappear every time they navigate back.
  // The whole behavior is opt-out via settings.submissions.rnDefaultsToNeedsCosign
  // so an admin can disable it for the org from /admin/settings.
  //
  // IMPORTANT: wait for `settingsReady`. SettingsProvider serves the hard-coded
  // DEFAULT_SETTINGS (rnDefaultsToNeedsCosign: true) until the saved doc loads.
  // Without this gate, on a fresh mount (e.g. landing here after discarding a
  // new note) the effect would read the default `true` and apply ?cosign=1 even
  // when the org has the setting turned OFF — then the sessionStorage guard hid
  // it from re-firing, which is exactly the "checked once, can't reproduce" bug.
  useEffect(() => {
    if (!isRn || authLoading || !settingsReady) return;
    if (!subDefaults.rnDefaultsToNeedsCosign) return;
    if (typeof window === 'undefined') return;
    if (sessionStorage.getItem(RN_COSIGN_SESSION_KEY) === '1') return;
    const hasAnyFilter =
      qParam || credParam || nurseParam || clientParam || rangePreset ||
      flagAbnormal || flagIncident || flagPhysNotified || flagNeedsCosign || flagHospitalEr || flagMedChange || flagOpen;
    if (hasAnyFilter) {
      sessionStorage.setItem(RN_COSIGN_SESSION_KEY, '1');
      return;
    }
    sessionStorage.setItem(RN_COSIGN_SESSION_KEY, '1');
    updateParams({ cosign: '1' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRn, authLoading, settingsReady, subDefaults.rnDefaultsToNeedsCosign]);

  // Memoized so the range does not shift under a midnight boundary mid-session.
  const todayIso = useMemo(() => localTodayISO(), []);
  const { fromISO: rangeFrom, toISO: rangeTo } = useMemo(
    () => resolveRange(rangePreset, { month: monthParam, from: fromParam, to: toParam }, todayIso),
    [rangePreset, monthParam, fromParam, toParam, todayIso],
  );
  const rangeActive = Boolean(rangeFrom || rangeTo);

  const params = new URLSearchParams();
  for (const name of ['q', 'cred', 'nurse', 'client', 'abn', 'inc', 'phy', 'cosign', 'hosp', 'med', 'flag']) {
    const value = searchParams.get(name);
    if (value) params.set(name, value);
  }
  params.set('view', scope);
  params.set('sort', sortParam);
  params.set('dir', dirParam);
  if (rangeFrom) params.set('from', rangeFrom);
  if (rangeTo) params.set('to', rangeTo);
  const listQuery = params.toString();
  const target = isViewingAs ? effectiveUid ?? undefined : undefined;
  const { index, rows, pageSize: loadedPageSize, loading, error: loadError, refresh: reloadSubmissions } =
    useSubmissionPages(listQuery, page, !authLoading && settingsReady && !!user && !!effectiveUid && !!role && !isAssistantRole(role), target);
  const submissions = rows ?? [];
  const ids = index?.ids;
  const matchCount = ids?.length ?? 0;
  const { activeCount = 0, archivedCount = 0, teamCount = 0, clientOptions = [], nurseOptions = [], crossScopeCounts, hoursStats } = index ?? {};
  const totalCount = activeCount + archivedCount;
  const scopeCount = scope === 'team' ? teamCount : scope === 'all' ? totalCount : scope === 'archived' ? archivedCount : activeCount;

  const showHours = role === 'admin';
  const { segments, rowHours, rowUnits, rowDollars, rateHint, oversightBillingById } =
    useMemo(() => listHours(index?.billing ?? null, rangeFrom, rangeTo), [index?.billing, rangeFrom, rangeTo]);
  const isOversight = (s: SubmissionSummary) => s.noteType === 'rn-oversight-visit';
  /** A row's quantity in the chosen view. */
  const rowQty = useCallback(
    (s: SubmissionSummary, h: number): string => (qtyView === 'units' ? fmtUnits(rowUnits(s)) : fmtH(h)),
    [qtyView, rowUnits],
  );
  /** The row's dollars as text ('—' when the client has no rate). */
  const rowDollarText = useCallback(
    (s: SubmissionSummary): string => {
      const d = rowDollars(s);
      return d == null ? '—' : fmtDollars(d);
    },
    [rowDollars],
  );

  const hasAnyFilter =
    !!qParam ||
    !!credParam ||
    !!nurseParam ||
    !!clientParam ||
    !!rangePreset ||
    flagAbnormal ||
    flagIncident ||
    flagPhysNotified ||
    flagNeedsCosign ||
    flagHospitalEr ||
    flagMedChange ||
    flagOpen ||
    sortParam !== subDefaults.defaultSort ||
    dirParam !== subDefaults.defaultDir;

  // Keep selections across pages; reconcile them against the full matching
  // ID list when filters, permissions or writes change the result.
  useEffect(() => {
    if (!ids) return;
    const matches = new Set(ids);
    setSelected(prev => {
      const next = new Map(prev);
      for (const [id] of next) if (!matches.has(id)) next.delete(id);
      for (const row of rows ?? []) if (next.has(row.id)) next.set(row.id, row);
      return next.size !== prev.size || rows?.some(row => prev.has(row.id) && prev.get(row.id) !== row) ? next : prev;
    });
  }, [ids, rows]);

  const [pivot, setPivot] = useState<'' | 'client' | 'nurse' | 'day'>('');
  // Pivot column sort. Resets to each pivot's natural order when you switch
  // pivots (days newest first, clients / nurses by most hours).
  type PivotSortKey = 'key' | 'who' | 'shifts' | 'hours' | 'dollars' | 'visits' | 'rnHours' | 'rnDollars';
  const [pivotSort, setPivotSort] = useState<{ key: PivotSortKey; dir: 'asc' | 'desc' } | null>(null);
  const openPivot = (next: '' | 'client' | 'nurse' | 'day') => {
    setPivot(next);
    setPivotSort(null);
  };
  const clickPivotSort = (key: PivotSortKey) => {
    setPivotSort((cur) => {
      // First click on a text column sorts A to Z; on a number column, biggest first.
      const firstDir: 'asc' | 'desc' = key === 'key' || key === 'who' ? (pivot === 'day' && key === 'key' ? 'desc' : 'asc') : 'desc';
      if (!cur || cur.key !== key) return { key, dir: firstDir };
      return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
    });
  };
  const pivotIndicator = (key: PivotSortKey) =>
    pivotSort?.key === key ? (pivotSort.dir === 'asc' ? ' ↑' : ' ↓') : '';
  const money = (d: number | null): string => (d == null ? '—' : fmtDollars(d));
  /** A pivot quantity: exact hours or whole billable units. */
  const pq = (hours: number, units: number): string => (qtyView === 'units' ? fmtUnits(units) : fmtH(hours));

  // CSV of the filtered list with per-row hours: the billing worksheet. Same
  // rows as the totals strip, so what is exported is what was on screen.
  const exportHoursCsv = async () => {
    if (!user || !hoursStats || busy) return;
    setBusy(true);
    try {
      const response = await authedFetch('/api/admin/submissions/search', {
        method: 'POST', body: JSON.stringify({ query: listQuery, exportCsv: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (!response.ok) throw new Error('Could not export submission hours. Please retry.');
      const result = await response.json() as { csv: string; ids: string[] };
      const suffix = rangeActive ? `${formatDateUSFile(rangeFrom) || 'start'}_to_${formatDateUSFile(rangeTo) || 'today'}` : 'all-dates';
      triggerDownload(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }), `shift-notes-hours_${suffix}.csv`);
      await logExport(user, { submissionIds: result.ids, count: result.ids.length, format: 'hours-csv',
        dateRangeStart: rangeFrom || null, dateRangeEnd: rangeTo || null });
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Could not export submission hours.');
    } finally {
      setBusy(false);
    }
  };

  // Pagination — page size from /admin/settings, with a fallback for
  // the brief window before the settings hook hydrates on first paint.
  const pageSize = loadedPageSize || subDefaults.pageSize || FALLBACK_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(matchCount / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageStart = (safePage - 1) * pageSize;
  const pageEnd = Math.min(pageStart + pageSize, matchCount);

  const setScope = (next: Scope) => {
    setSelected(new Map());
    updateParams({ view: next === subDefaults.defaultScope ? null : next, p: null });
  };

  const setSort = (key: SortKey) => {
    if (sortParam === key) {
      updateParams({ dir: dirParam === 'asc' ? 'desc' : 'asc', p: null });
    } else {
      updateParams({ sort: key, dir: 'desc', p: null });
    }
  };

  const clearAllFilters = () => {
    setQueryInput('');
    setSelected(new Map());
    updateParams({
      q: null,
      cred: null,
      nurse: null,
      client: null,
      range: null,
      m: null,
      from: null,
      to: null,
      abn: null,
      inc: null,
      phy: null,
      cosign: null,
      hosp: null,
      med: null,
      flag: null,
      sort: null,
      dir: null,
      p: null,
    });
  };

  const selectedIds = useMemo(() => Array.from(selected.keys()), [selected]);
  const selectedSubmissions = useMemo(
    () => Array.from(selected.values()),
    [selected]
  );

  const dateRange = useMemo(() => {
    if (selectedSubmissions.length === 0) return { start: null, end: null };
    const isoKey = (d: string) => {
      const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      return m ? `${m[3]}-${m[1]}-${m[2]}` : d;
    };
    const dates = selectedSubmissions
      .map((s) => s.dateOfService)
      .filter(Boolean)
      .sort((a, b) => isoKey(a).localeCompare(isoKey(b)));
    return { start: dates[0] || null, end: dates[dates.length - 1] || null };
  }, [selectedSubmissions]);

  // For the bulk Co-sign button: the RN can sign every selected note (i.e. all
  // are HHA/CNA/LPN, not already cosigned, not authored by the RN). If even one
  // selected note fails this, the button shows disabled with a tooltip — cleaner
  // than letting them click and getting partial-failure messages back.
  const bulkCosignState = useMemo(() => {
    if (!isRn || selectedSubmissions.length === 0) {
      return { canBulkCosign: false, blockedReason: '' as string };
    }
    const blockers: string[] = [];
    for (const s of selectedSubmissions) {
      if (s.credential === 'RN') {
        blockers.push('RN-authored notes do not need co-sign');
        break;
      }
      if (s.cosignedAt != null) {
        blockers.push('one or more notes are already co-signed');
        break;
      }
      if (s.nurseId && s.nurseId === user?.uid) {
        blockers.push('you cannot co-sign a note you authored');
        break;
      }
      if (!needsCosign(s, requiredCosignCreds)) {
        blockers.push('one or more notes are not eligible for co-sign');
        break;
      }
    }
    return {
      canBulkCosign: blockers.length === 0,
      blockedReason: blockers[0] || '',
    };
  }, [isRn, selectedSubmissions, user?.uid]);

  const toggleRow = (row: SubmissionSummary) => {
    const id = row.id;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, row);
      return next;
    });
  };

  const toggleAllOnPage = () => {
    setSelected((prev) => {
      const ids = submissions.map((s) => s.id);
      const allOnPage = ids.every((id) => prev.has(id));
      const next = new Map(prev);
      if (allOnPage) ids.forEach((id) => next.delete(id));
      else submissions.forEach(row => next.set(row.id, row));
      return next;
    });
  };

  const clearSelection = () => setSelected(new Map());

  const handleBulkArchive = async (action: 'archive' | 'restore') => {
    if (!user || !role || isViewingAs) return;
    if (selectedIds.length === 0) return;
    if (action === 'archive') {
      const msg = isNurse
        ? `Archive ${selectedIds.length} note${selectedIds.length === 1 ? '' : 's'} from your view? Your supervisor will still see them. Nothing is deleted.`
        : `Archive ${selectedIds.length} note${selectedIds.length === 1 ? '' : 's'}? They will be hidden from the default view but nothing is deleted.`;
      if (!window.confirm(msg)) return;
    }
    setBusy(true);
    try {
      await setSubmissionsArchive(
        selectedIds,
        isNurse ? 'nurse' : 'staff',
        action,
        { uid: user.uid, displayName: user.displayName, role }
      );
      reloadSubmissions();
      clearSelection();
    } catch (err) {
      console.error(`Failed to ${action}:`, err);
      alert(`Failed to ${action}. Please try again.`);
    } finally {
      setBusy(false);
    }
  };

  const handleRowArchive = async (s: SubmissionSummary, action: 'archive' | 'restore') => {
    if (!user || !role) return;
    if (action === 'archive') {
      const msg = isNurse
        ? `Archive the note for ${s.clientName} on ${s.dateOfService} from your view? Your supervisor will still see it. Nothing is deleted.`
        : `Archive the note for ${s.clientName} on ${s.dateOfService}? It will be hidden from the default view but nothing is deleted.`;
      if (!window.confirm(msg)) return;
    }
    setBusy(true);
    try {
      await setSubmissionsArchive(
        [s.id],
        isNurse ? 'nurse' : 'staff',
        action,
        { uid: user.uid, displayName: user.displayName, role }
      );
      reloadSubmissions();
      setSelected((prev) => {
        const next = new Map(prev);
        next.delete(s.id);
        return next;
      });
    } catch (err) {
      console.error(`Failed to ${action}:`, err);
      alert(`Failed to ${action}. Please try again.`);
    } finally {
      setBusy(false);
    }
  };

  // Permanent delete — admin only. Goes through the Admin SDK route, which
  // snapshots the note into deletedNotes (recoverable) before removing it.
  // Gated again here defensively even though the button only renders for
  // admins: the server route is the real authorization.
  const handleRowDelete = async (s: SubmissionSummary) => {
    if (role !== 'admin') return;
    const msg =
      `Permanently delete the note for ${s.clientName} on ${s.dateOfService}?\n\n` +
      `This removes it from the submissions list. An audit copy is kept for recovery, ` +
      `but the live note will be gone. This cannot be undone from here.`;
    if (!window.confirm(msg)) return;

    setBusy(true);
    try {
      const res = await authedFetch(`/api/admin/submissions/${s.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Delete failed (${res.status})`);
      }
      reloadSubmissions();
      setSelected((prev) => {
        const next = new Map(prev);
        next.delete(s.id);
        return next;
      });
    } catch (err) {
      console.error('Failed to delete note:', err);
      alert(err instanceof Error ? err.message : 'Failed to delete. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const openExportModal = () => {
    setExportError(null);
    setProgress(null);
    setModalOpen(true);
  };

  const closeExportModal = () => {
    if (exporting) return;
    setModalOpen(false);
  };

  const handleExport = async () => {
    if (!user) {
      setExportError('You must be signed in to export.');
      return;
    }
    if (selectedIds.length === 0) return;
    if (selectedIds.length > MAX_BATCH) {
      setExportError(`Select no more than ${MAX_BATCH} at a time.`);
      return;
    }

    setExporting(true);
    setExportError(null);
    try {
      const result =
        format === 'zip'
          ? await buildZip(selectedIds, setProgress)
          : await buildMergedPdf(selectedIds, setProgress);

      triggerDownload(result.blob, result.filename);

      await logExport(user, {
        submissionIds: selectedIds,
        count: result.pdfCount,
        format,
        dateRangeStart: result.dateRange.start,
        dateRangeEnd: result.dateRange.end,
      });

      setModalOpen(false);
      clearSelection();
    } catch (err) {
      console.error('Batch export failed:', err);
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  const pageIds = submissions.map((s) => s.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPageSelected = pageIds.some((id) => selected.has(id)) && !allOnPageSelected;

  // The draft row is pinned at the top of the table on Active and All scopes
  // (never Archived — drafts aren't archivable). It only appears on the first
  // page since it isn't counted in the paginator.
  const showDraftRow = myDraft != null && scope !== 'archived' && safePage === 1;

  // Header buttons. Progress notes: anyone with a clinical credential, or an
  // admin. Oversight notes: the same gate the form enforces (RN credential,
  // or an admin/supervisor signing in their own name).
  const canAuthorProgressNote = !isViewingAs && (!!profile?.credential || role === 'admin');
  const canAuthorOversightNote =
    !isViewingAs && (profile?.credential === 'RN' || role === 'admin' || role === 'supervisor');
  const canAuthorSupervisory = !isViewingAs && canAuthorSupervisoryVisit(role);

  const sortIndicator = (key: SortKey) =>
    sortParam === key ? (dirParam === 'asc' ? ' ↑' : ' ↓') : '';

  return (
    <div className={layout.page}>
      <div className={`portal-page-width ${styles.worklist}`}>
        {draftSavedToast && (
          <div
            role="status"
            style={{
              background: '#d1fae5',
              border: '1px solid #10b981',
              color: '#065f46',
              borderRadius: '6px',
              padding: '12px 16px',
              marginBottom: '16px',
              fontSize: '14px',
              fontWeight: 500,
            }}
          >
            {draftToastKind === 'oversight'
              ? '✓ Oversight note draft saved. Open New Oversight Note to resume it.'
              : draftToastKind === 'supervisory'
                ? '✓ Supervisory visit draft saved. Open New Supervisory Visit to resume it.'
                : '✓ Draft saved. You can resume it anytime from the progress note page.'}
          </div>
        )}
        {draftDiscardedToast && (
          <div
            role="status"
            style={{
              background: '#fef2f2',
              border: '1px solid #fca5a5',
              color: '#991b1b',
              borderRadius: '6px',
              padding: '12px 16px',
              marginBottom: '16px',
              fontSize: '14px',
              fontWeight: 500,
            }}
          >
            Draft discarded. Nothing was saved.
          </div>
        )}
        {cosignToast > 0 && (
          <div
            role="status"
            style={{
              background: '#d1fae5',
              border: '1px solid #10b981',
              color: '#065f46',
              borderRadius: '6px',
              padding: '12px 16px',
              marginBottom: '16px',
              fontSize: '14px',
              fontWeight: 500,
            }}
          >
            ✓ Co-signed {cosignToast} {cosignToast === 1 ? 'note' : 'notes'}.
          </div>
        )}
        <header className={layout.header}>
          <div>
            <h1>Progress Note Submissions</h1>
            <p>Review submitted notes by client, staff member, or date of service.</p>
          </div>
          {(canAuthorProgressNote || canAuthorOversightNote || canAuthorSupervisory) && (
          <div className={styles.actions}>
          {/* Visible to anyone who can author a progress note: any user with
              a clinical credential (HHA / CNA / LPN / RN), OR an admin (so
              they can still demo / test the flow). This catches RN-credentialed
              supervisors who are clinically licensed and need to author too.
              A pure non-clinical supervisor still doesn't see it.
              Label swaps to "Resume draft" when a draft already exists so the
              user never gets a "wait, what's this banner?" moment after
              clicking. The link target is the same either way; the
              progress-note page's existing resume-banner logic hydrates. */}
          {canAuthorProgressNote && (
            <Link
              href={myDraft ? '/progress-note?resume=1' : '/progress-note'}
              className={btnPrimary}
            >
              <Plus size={16} />
              {myDraft ? 'Resume Draft' : 'New Progress Note'}
            </Link>
          )}
          {/* RN oversight visit note — same gate the form enforces: an RN
              credential, or an admin/supervisor signing in their own name. */}
          {canAuthorOversightNote && (
            <Link href="/oversight-note" className={btn}>
              <Plus size={16} />
              New Oversight Note
            </Link>
          )}
          {/* Home supervisory visit — supervisors and admins only, like the form. */}
          {canAuthorSupervisory && (
            <Link href="/supervisory-visit" className={btn}>
              <Plus size={16} />
              New Supervisory Visit
            </Link>
          )}
          </div>
          )}
        </header>

        <div className={styles.tabs} role="tablist" aria-label="Submissions view">
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'active'}
            onClick={() => setScope('active')}
            className={styles.tab}
          >
            Active <span className={styles.count}>{index ? activeCount : '—'}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'archived'}
            onClick={() => setScope('archived')}
            className={styles.tab}
          >
            Archived <span className={styles.count}>{index ? archivedCount : '—'}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'all'}
            onClick={() => setScope('all')}
            className={styles.tab}
            title="Search across active + archived"
          >
            All <span className={styles.count}>{index ? totalCount : '—'}</span>
          </button>
          {/* Care team tab — nurse-only. Surfaces notes for patients
              she's on the care team for that were authored by other
              nurses (Phase 3 cross-nurse visibility). */}
          {isNurse && (
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'team'}
              onClick={() => setScope('team')}
              className={styles.tab}
              title="Notes from other nurses on patients you also work with"
            >
              Care Team <span className={styles.count}>{index ? teamCount : '—'}</span>
            </button>
          )}
        </div>

        {/* Filter bar */}
        <div className={styles.filterBar}>
          <div className={styles.search}>
            <Search size={14} className={styles.searchIcon} aria-hidden />
            <input
              type="search"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Search client, nurse, diagnosis, date…"
              className={styles.searchInput}
              aria-label="Search submissions"
            />
          </div>

          <select
            value={rangePreset}
            onChange={(e) => {
              const next = e.target.value as RangePreset;
              // Picking "month" defaults to the current month; "custom"
              // starts from whatever bounds the previous preset resolved to
              // so the inputs open pre-filled rather than blank.
              updateParams({
                range: next || null,
                m: next === 'm' ? monthParam || todayIso.slice(0, 7) : null,
                from: next === 'c' ? fromParam || rangeFrom || null : null,
                to: next === 'c' ? toParam || rangeTo || null : null,
                p: null,
              });
            }}
            style={selectStyle}
            className={styles.select}
            aria-label="Date of service range"
          >
            {RANGE_PRESETS.map((p) => (
              <option key={p.value || 'any'} value={p.value}>{p.label}</option>
            ))}
          </select>
          {rangePreset === 'm' && (
            <MonthPicker
              value={monthParam}
              onChange={(month) => updateParams({ m: month || null, p: null })}
            />
          )}
          {rangePreset === 'c' && (
            <span className={styles.rangeInputs}>
              <input
                type="date"
                value={fromParam}
                max={toParam || undefined}
                onChange={(e) => updateParams({ from: e.target.value || null, p: null })}
                aria-label="From date"
              />
              <span style={{ fontSize: 12, color: '#7f8c8d' }}>to</span>
              <input
                type="date"
                value={toParam}
                min={fromParam || undefined}
                onChange={(e) => updateParams({ to: e.target.value || null, p: null })}
                aria-label="To date"
              />
            </span>
          )}

          <select
            value={credParam}
            onChange={(e) => updateParams({ cred: e.target.value || null, p: null })}
            style={selectStyle}
            className={styles.select}
            aria-label="Credential"
          >
            <option value="">All Credentials</option>
            <option value="HHA">HHA</option>
            <option value="CNA">CNA</option>
            <option value="LPN">LPN</option>
            <option value="RN">RN</option>
          </select>

          {!isNurse && nurseOptions.length > 0 && (
            <select
              value={nurseParam}
              onChange={(e) => updateParams({ nurse: e.target.value || null, p: null })}
              style={selectStyle}
              className={styles.select}
              aria-label="Nurse"
            >
              <option value="">All Nurses</option>
              {nurseOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}

          {clientOptions.length > 1 && (
            <select
              value={clientParam}
              onChange={(e) => updateParams({ client: e.target.value || null, p: null })}
              style={selectStyle}
              className={styles.select}
              aria-label="Client"
            >
              <option value="">All Clients</option>
              {clientOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}

          <select
            value={`${sortParam}:${dirParam}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(':') as [SortKey, SortDir];
              updateParams({ sort: k, dir: d, p: null });
            }}
            style={selectStyle}
            className={styles.select}
            aria-label="Sort by"
          >
            <option value="submittedAt:desc">Newest Submitted</option>
            <option value="submittedAt:asc">Oldest Submitted</option>
            <option value="dateOfService:desc">Newest Service Date</option>
            <option value="dateOfService:asc">Oldest Service Date</option>
            <option value="clientName:asc">Client A–Z</option>
            <option value="clientName:desc">Client Z–A</option>
            <option value="nurseName:asc">Nurse A–Z</option>
            <option value="nurseName:desc">Nurse Z–A</option>
            {showHours && <option value="hours:desc">Most Hours</option>}
            {showHours && <option value="hours:asc">Fewest Hours</option>}
            <option value="credential:asc">Credential (RN First)</option>
            <option value="flags:desc">Most Flags</option>
          </select>
        </div>

        <div className={styles.flagsRow}>
          <label className={styles.flagChip}>
            <input
              type="checkbox"
              checked={flagAbnormal}
              onChange={(e) => updateParams({ abn: e.target.checked ? '1' : null, p: null })}
            />
            Abnormal Vitals
          </label>
          <label className={styles.flagChip}>
            <input
              type="checkbox"
              checked={flagIncident}
              onChange={(e) => updateParams({ inc: e.target.checked ? '1' : null, p: null })}
            />
            Incident Reported
          </label>
          <label className={styles.flagChip}>
            <input
              type="checkbox"
              checked={flagPhysNotified}
              onChange={(e) => updateParams({ phy: e.target.checked ? '1' : null, p: null })}
            />
            Physician Notified
          </label>
          <label className={styles.flagChip}>
            <input
              type="checkbox"
              checked={flagNeedsCosign}
              onChange={(e) => updateParams({ cosign: e.target.checked ? '1' : null, p: null })}
            />
            Needs Co-Signature
          </label>
          <label className={styles.flagChip}>
            <input
              type="checkbox"
              checked={flagHospitalEr}
              onChange={(e) => updateParams({ hosp: e.target.checked ? '1' : null, p: null })}
            />
            Hospital / ER Visit
          </label>
          <label className={styles.flagChip}>
            <input
              type="checkbox"
              checked={flagMedChange}
              onChange={(e) => updateParams({ med: e.target.checked ? '1' : null, p: null })}
            />
            Med Change Reported
          </label>
          <label className={styles.flagChip} title="Notes with an open correction or clarification flag">
            <input
              type="checkbox"
              checked={flagOpen}
              onChange={(e) => updateParams({ flag: e.target.checked ? '1' : null, p: null })}
            />
            Flagged
          </label>

          <div className={styles.flagsSpacer} />

          {/* Always rendered so its (taller-than-the-checkboxes) box reserves the
              row height — the row no longer grows when a filter is applied. Just
              hidden + non-interactive when there's nothing to clear. */}
          <button
            type="button"
            onClick={clearAllFilters}
            className={`${btn} ${btnSm} ${styles.clearFilters}`}
            aria-hidden={!hasAnyFilter}
            tabIndex={hasAnyFilter ? 0 : -1}
          >
            <X size={12} /> Clear All
          </button>
        </div>

        {/* Prominent result banner — only shown when a filter is active.
            Tells the nurse/admin exactly how many matches they have, and when
            the current scope has zero hits, surfaces matches in other scopes
            as one-click switches so a search doesn't dead-end on the wrong
            tab. */}
        {hasAnyFilter && index && (
          <div
            style={{
              ...resultBannerStyle,
              ...(matchCount === 0 && crossScopeCounts && crossScopeCounts.total > 0
                ? resultBannerEmptyStyle
                : matchCount === 0
                  ? resultBannerNoneStyle
                  : resultBannerHitStyle),
            }}
          >
            {matchCount > 0 && (
              <>
                <strong style={{ fontSize: 15, color: '#0f172a' }}>
                  {matchCount} {matchCount === 1 ? 'match' : 'matches'}
                </strong>
                <span style={{ color: '#475569', fontSize: 13 }}>
                  {matchCount !== scopeCount && (
                    <> · filtered from {scopeCount} in {scope === 'all' ? 'All' : scope === 'archived' ? 'Archived' : 'Active'}</>
                  )}
                  {pageCount > 1 && (
                    <> · showing {pageStart + 1}–{pageEnd}</>
                  )}
                </span>
              </>
            )}
            {matchCount === 0 && (
              <>
                <strong style={{ fontSize: 15, color: '#7c2d12' }}>
                  No matches in {scope === 'all' ? 'All' : scope === 'archived' ? 'Archived' : 'Active'}
                </strong>
                {crossScopeCounts && crossScopeCounts.total > 0 && (
                  <span style={{ color: '#334155', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>·</span>
                    <span>Try:</span>
                    {scope !== 'active' && crossScopeCounts.active > 0 && (
                      <button type="button" onClick={() => setScope('active')} style={scopeJumpBtnStyle}>
                        Active ({crossScopeCounts.active})
                      </button>
                    )}
                    {scope !== 'archived' && crossScopeCounts.archived > 0 && (
                      <button type="button" onClick={() => setScope('archived')} style={scopeJumpBtnStyle}>
                        Archived ({crossScopeCounts.archived})
                      </button>
                    )}
                    {scope !== 'all' && (
                      <button type="button" onClick={() => setScope('all')} style={scopeJumpBtnStyle}>
                        All ({crossScopeCounts.total})
                      </button>
                    )}
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {/* Bulk actions stay hidden during view-as: archive/restore and
            co-sign are live writes, and a "(read-only)" preview must not
            offer them. */}
        {!loading && !loadError && !isViewingAs && selected.size > 0 && (
          <div style={bulkBarStyle} className={styles.bulkBar}>
            <span style={{ fontWeight: 600, color: '#2c3e50' }}>
              {selected.size} selected
            </span>
            {dateRange.start && (
              <span style={bulkMetaStyle}>
                {dateRange.start === dateRange.end
                  ? dateRange.start
                  : `${dateRange.start} → ${dateRange.end}`}
              </span>
            )}
            <div style={{ flex: 1 }} />
            {isRn && (
              <button
                onClick={() => setCosignTargets([...selectedSubmissions])}
                className={btnPrimary}
                disabled={busy || !bulkCosignState.canBulkCosign}
                title={
                  bulkCosignState.canBulkCosign
                    ? `Co-sign all ${selectedSubmissions.length} selected notes`
                    : `Cannot co-sign — ${bulkCosignState.blockedReason}`
                }
              >
                <CheckCircle2 size={14} />
                Co-Sign Selected
              </button>
            )}
            {/* One primary per bar: co-signing leads for RNs, export for everyone else. */}
            <button onClick={openExportModal} className={isRn ? btn : btnPrimary} disabled={busy}>
              <Download size={14} />
              Export as PDF
            </button>
            {scope !== 'archived' ? (
              <button
                onClick={() => handleBulkArchive('archive')}
                className={btn}
                disabled={busy}
              >
                <ArchiveIcon size={14} />
                Archive
              </button>
            ) : (
              <button
                onClick={() => handleBulkArchive('restore')}
                className={btn}
                disabled={busy}
              >
                <RotateCcw size={14} />
                Restore
              </button>
            )}
            <button onClick={clearSelection} className={btn} disabled={busy}>
              <X size={14} />
              Clear
            </button>
          </div>
        )}

        {/* Hours strip (owner only): totals for the whole filtered list plus
            an optional by-client / by-nurse pivot and a CSV of the rows. */}
        {!loading && hoursStats && matchCount > 0 && (
          <div style={hoursStripStyle}>
            {/* Row 1: the numbers. Row 2: what they cover. Row 3: the
                controls, always on their own line, so toggling $ (which adds
                two dollar figures to row 1) never reflows the buttons. */}
            <div style={hoursStripRowStyle} className={styles.hoursRow}>
              <span style={hoursStripIconStyle}><Clock size={14} /></span>
              <span style={hoursStatStyle}>
                <strong style={hoursStatNumStyle}>{pq(hoursStats.hours, hoursStats.units)}</strong>
                {qtyView === 'hours' ? ' shift hours' : ' shift units'}
                {showDollars && <strong style={{ ...hoursStatNumStyle, marginLeft: 8, color: '#166534' }}>{money(hoursStats.dollars)}</strong>}
                <span style={{ color: '#64748b' }}> · {hoursStats.shifts} {hoursStats.shifts === 1 ? 'shift' : 'shifts'}</span>
              </span>
              {(hoursStats.visits > 0 || hoursStats.rnHours > 0) && (
                <span style={{ ...hoursStatStyle, color: '#1d4ed8' }} title="RN oversight visit hours (start time to end time); never added to shift hours">
                  <strong style={{ ...hoursStatNumStyle, color: '#1d4ed8' }}>{pq(hoursStats.rnHours, hoursStats.rnUnits)}</strong>
                  {qtyView === 'hours' ? ' RN oversight hours' : ' RN oversight units'}
                  {showDollars && <strong style={{ ...hoursStatNumStyle, marginLeft: 8, color: '#166534' }}>{money(hoursStats.rnDollars)}</strong>}
                  <span style={{ color: '#3b82f6' }}> · {hoursStats.visits} {hoursStats.visits === 1 ? 'visit' : 'visits'}</span>
                </span>
              )}
              {showDollars && hoursStats.unpriced > 0 && (
                <Link href="/admin/settings/billing-rates" style={{ ...hoursStatStyle, color: '#b45309', textDecoration: 'underline' }} title="Dollars need a billing rate for the client's program (Settings → Billing Rates)">
                  {hoursStats.unpriced} {hoursStats.unpriced === 1 ? 'row has' : 'rows have'} no rate
                </Link>
              )}
              <span style={hoursStatStyle}>
                <strong style={hoursStatNumStyle}>{hoursStats.clients}</strong> {hoursStats.clients === 1 ? 'client' : 'clients'}
              </span>
              <span style={hoursStatStyle}>
                <strong style={hoursStatNumStyle}>{hoursStats.nurses}</strong> {hoursStats.nurses === 1 ? 'nurse' : 'nurses'}
              </span>
            </div>
            <div style={hoursStripNoteStyle}>
              {describeRange({ fromISO: rangeFrom, toISO: rangeTo })}
              {rangeActive && ' · shifts are split at midnight; only the hours inside the range count'}
              {' · RN oversight visits are shown in blue and never added to shift hours'}
            </div>
            <div style={hoursToolbarStyle} className={styles.hoursToolbar}>
              <span style={segmentedStyle} role="group" aria-label="Show as">
                {(['hours', 'units'] as QtyView[]).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateParams({ u: v === 'hours' ? null : v })}
                    style={qtyView === v ? segmentedActiveStyle : segmentedBtnStyle}
                    title={v === 'units' ? '15-minute billing units (4 per hour)' : 'Hours'}
                  >
                    {v === 'hours' ? 'Hours' : 'Units'}
                  </button>
                ))}
              </span>
              <button
                type="button"
                onClick={() => updateParams({ usd: showDollars ? null : '1' })}
                style={{ ...(showDollars ? dollarsBtnActiveStyle : pivotBtnStyle), minWidth: 60, justifyContent: 'center' }}
                title="Show dollars alongside: units × the rate on the client's authorization line"
                aria-pressed={showDollars}
              >
                $ {showDollars ? 'On' : 'Off'}
              </button>
              <div style={{ flex: 1 }} className={styles.hoursSpacer} />
              <button
                type="button"
                onClick={() => openPivot(pivot === 'day' ? '' : 'day')}
                style={pivot === 'day' ? pivotBtnActiveStyle : pivotBtnStyle}
                title="Each calendar day's hours (overnight shifts split at midnight)"
              >
                By Day
              </button>
              <button
                type="button"
                onClick={() => openPivot(pivot === 'client' ? '' : 'client')}
                style={pivot === 'client' ? pivotBtnActiveStyle : pivotBtnStyle}
              >
                By Client
              </button>
              <button
                type="button"
                onClick={() => openPivot(pivot === 'nurse' ? '' : 'nurse')}
                style={pivot === 'nurse' ? pivotBtnActiveStyle : pivotBtnStyle}
              >
                By Nurse
              </button>
              <button type="button" onClick={exportHoursCsv} style={pivotBtnStyle} title="Download these rows with hours as a spreadsheet">
                <FileSpreadsheet size={13} /> CSV
              </button>
            </div>
            {pivot && (
              <div className={styles.pivotWrap}>
              <table style={{ ...pivotTableStyle, ...(pivot === 'day' ? { maxWidth: 760 } : null) }}>
                <thead>
                  <tr>
                    <th style={pivotThSortStyle} onClick={() => clickPivotSort('key')}>{pivot === 'client' ? 'Client' : pivot === 'nurse' ? 'Nurse' : 'Day'}{pivotIndicator('key')}</th>
                    {pivot === 'day' && <th style={pivotThSortStyle} onClick={() => clickPivotSort('who')}>Who{pivotIndicator('who')}</th>}
                    {pivot === 'nurse' && <th style={pivotThSortStyle} onClick={() => clickPivotSort('who')}>Type{pivotIndicator('who')}</th>}
                    <th style={{ ...pivotThSortStyle, textAlign: 'right' }} onClick={() => clickPivotSort('shifts')}>Shifts{pivotIndicator('shifts')}</th>
                    <th style={{ ...pivotThSortStyle, textAlign: 'right' }} onClick={() => clickPivotSort('hours')}>{qtyView === 'hours' ? 'Shift Hours' : 'Shift Units'}{pivotIndicator('hours')}</th>
                    {showDollars && <th style={{ ...pivotThSortStyle, textAlign: 'right', color: '#166534' }} onClick={() => clickPivotSort('dollars')}>Shift ${pivotIndicator('dollars')}</th>}
                    {pivot !== 'day' && <th style={{ ...pivotThSortStyle, textAlign: 'right' }} onClick={() => clickPivotSort('hours')}>Share{pivotIndicator('hours')}</th>}
                    {hoursStats.visits > 0 && <th style={{ ...pivotThSortStyle, textAlign: 'right', color: '#1d4ed8' }} onClick={() => clickPivotSort('visits')}>RN Visits{pivotIndicator('visits')}</th>}
                    {hoursStats.visits > 0 && <th style={{ ...pivotThSortStyle, textAlign: 'right', color: '#1d4ed8' }} onClick={() => clickPivotSort('rnHours')}>{qtyView === 'hours' ? 'RN Hours' : 'RN Units'}{pivotIndicator('rnHours')}</th>}
                    {hoursStats.visits > 0 && showDollars && <th style={{ ...pivotThSortStyle, textAlign: 'right', color: '#166534' }} onClick={() => clickPivotSort('rnDollars')}>RN ${pivotIndicator('rnDollars')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const base = pivot === 'client' ? hoursStats.byClient : pivot === 'nurse' ? hoursStats.byNurse : hoursStats.byDay;
                    if (!pivotSort) return base;
                    const val = (b: HoursPivotRow): string | number => {
                      switch (pivotSort.key) {
                        case 'key': return b.key.toLowerCase();
                        case 'who': return (b.who || '').toLowerCase();
                        case 'shifts': return b.shifts;
                        case 'hours': return b.hours;
                        case 'dollars': return b.dollars ?? -1;
                        case 'visits': return b.visits;
                        case 'rnHours': return b.rnHours;
                        case 'rnDollars': return b.rnDollars ?? -1;
                      }
                    };
                    const dir = pivotSort.dir === 'asc' ? 1 : -1;
                    return [...base].sort((x, y) => {
                      const a = val(x);
                      const b = val(y);
                      return a < b ? -dir : a > b ? dir : x.key.localeCompare(y.key);
                    });
                  })().map((b) => (
                    <tr key={b.key}>
                      <td style={{ ...pivotTdStyle, whiteSpace: 'nowrap' }}>{pivot === 'day' ? formatDateUS(b.key) : b.key}</td>
                      {pivot === 'day' && <td style={{ ...pivotTdStyle, color: '#475569' }}>{b.who}</td>}
                      {pivot === 'nurse' && <td style={{ ...pivotTdStyle, color: '#475569' }}>{b.who}</td>}
                      <td style={{ ...pivotTdStyle, textAlign: 'right' }}>{b.shifts || ''}</td>
                      <td style={{ ...pivotTdStyle, textAlign: 'right', fontWeight: 700 }}>{b.shifts ? pq(b.hours, b.units) : ''}</td>
                      {showDollars && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#166534', fontWeight: 600 }}>{b.shifts ? money(b.dollars) : ''}</td>}
                      {pivot !== 'day' && (
                        <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#64748b' }}>
                          {b.shifts && hoursStats.hours > 0 ? `${Math.round((b.hours / hoursStats.hours) * 100)}%` : ''}
                        </td>
                      )}
                      {hoursStats.visits > 0 && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#1d4ed8' }}>{b.visits || ''}</td>}
                      {hoursStats.visits > 0 && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#1d4ed8', fontWeight: 700 }}>{b.visits ? pq(b.rnHours, b.rnUnits) : ''}</td>}
                      {hoursStats.visits > 0 && showDollars && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#166534', fontWeight: 600 }}>{b.visits ? money(b.rnDollars) : ''}</td>}
                    </tr>
                  ))}
                </tbody>
                {pivot === 'day' && (
                  <tfoot>
                    <tr>
                      <td style={{ ...pivotTdStyle, fontWeight: 700 }} colSpan={2}>Total</td>
                      <td style={{ ...pivotTdStyle, textAlign: 'right' }}>{hoursStats.shifts}</td>
                      <td style={{ ...pivotTdStyle, textAlign: 'right', fontWeight: 700 }}>{pq(hoursStats.hours, hoursStats.units)}</td>
                      {showDollars && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#166534', fontWeight: 700 }}>{money(hoursStats.dollars)}</td>}
                      {hoursStats.visits > 0 && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#1d4ed8' }}>{hoursStats.visits}</td>}
                      {hoursStats.visits > 0 && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#1d4ed8', fontWeight: 700 }}>{pq(hoursStats.rnHours, hoursStats.rnUnits)}</td>}
                      {hoursStats.visits > 0 && showDollars && <td style={{ ...pivotTdStyle, textAlign: 'right', color: '#166534', fontWeight: 700 }}>{money(hoursStats.rnDollars)}</td>}
                    </tr>
                  </tfoot>
                )}
              </table>
              </div>
            )}
          </div>
        )}

        {loadError ? (
          <div style={emptyStyle} role="alert"><p>{loadError}</p><button className={btn} onClick={reloadSubmissions}>Retry</button></div>
        ) : loading ? (
          <PortalLoadingPanel label="Loading submissions…" />
        ) : matchCount === 0 && !showDraftRow ? (
          <div style={emptyStyle}>
            <p style={emptyTitleStyle}>
              {totalCount === 0 ? 'No Submissions Yet' : 'No Matches'}
            </p>
            <p style={emptySubStyle}>
              {totalCount === 0
                ? 'Submitted progress notes will appear here.'
                : 'Try clearing a filter or broadening your search.'}
            </p>
          </div>
        ) : (
          <>
            <div className={styles.results}>
              <table style={tableStyle} className={styles.table}>
                <thead>
                  <tr>
                    <th style={{ ...thStyle, width: 40 }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={allOnPageSelected}
                          disabled={isViewingAs}
                          ref={(el) => {
                            if (el) el.indeterminate = someOnPageSelected;
                          }}
                          onChange={toggleAllOnPage}
                          aria-label="Select all on this page"
                          style={checkboxStyle}
                        />
                        <span className={styles.compactLabel}>Select all on this page</span>
                      </label>
                    </th>
                    <th
                      style={{ ...thStyle, width: 48, textAlign: 'right', color: '#94a3b8' }}
                      title="Row number across the whole filtered list (continuous across pages)"
                    >
                      #
                    </th>
                    <th
                      style={{ ...thStyle, cursor: 'pointer' }}
                      onClick={() => setSort('dateOfService')}
                    >
                      Date of Service{sortIndicator('dateOfService')}
                    </th>
                    <th
                      style={{ ...thStyle, cursor: 'pointer' }}
                      onClick={() => setSort('clientName')}
                    >
                      Client Name{sortIndicator('clientName')}
                    </th>
                    <th
                      style={{ ...thStyle, cursor: 'pointer' }}
                      onClick={() => setSort('nurseName')}
                    >
                      Nurse{sortIndicator('nurseName')}
                    </th>
                    <th style={{ ...thStyle, cursor: 'pointer' }} onClick={() => setSort('credential')} title="Sort by nurse type (RN, LPN, CNA, HHA)">
                      Credential{sortIndicator('credential')}
                    </th>
                    {showHours && (
                      <th
                        style={{ ...thStyle, cursor: 'pointer', textAlign: 'right', whiteSpace: 'nowrap' }}
                        onClick={() => setSort('hours')}
                        title={rangeActive ? 'Hours inside the selected range (shifts split at midnight)' : 'Total shift hours'}
                      >
                        {QTY_VIEW_LABEL[qtyView]}{sortIndicator('hours')}
                      </th>
                    )}
                    <th style={{ ...thStyle, cursor: 'pointer' }} onClick={() => setSort('flags')} title="Sort by how many flags a note has">
                      Flags{sortIndicator('flags')}
                    </th>
                    <th
                      style={{ ...thStyle, cursor: 'pointer' }}
                      onClick={() => setSort('submittedAt')}
                    >
                      Submitted At{sortIndicator('submittedAt')}
                    </th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {showDraftRow && myDraft && (
                    <tr className={styles.row} data-draft="true" style={{ background: '#fffbeb' }}>
                      <td style={tdStyle} className={styles.cSelect}>
                        {/* Draft rows are never bulk-selectable — batch export
                            and archive only apply to submitted notes. */}
                        <input
                          type="checkbox"
                          disabled
                          aria-label="Drafts cannot be selected"
                          style={{ ...checkboxStyle, cursor: 'not-allowed', opacity: 0.4 }}
                        />
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', color: '#cbd5e1' }} className={styles.cNum}>—</td>
                      <td style={tdStyle} className={styles.cDate}>
                        {myDraft.dateOfService
                          ? (() => {
                              // dateOfService is stored as YYYY-MM-DD in the draft
                              const [y, m, d] = myDraft.dateOfService.split('-');
                              return y && m && d ? `${m}/${d}/${y}` : myDraft.dateOfService;
                            })()
                          : '—'}
                      </td>
                      <td style={tdStyle} className={styles.cClient}>{myDraft.clientName || <em style={{ color: '#94a3b8' }}>Not set</em>}</td>
                      <td style={tdStyle} className={styles.cNurse}>{myDraft.nurseName || <em style={{ color: '#94a3b8' }}>Not set</em>}</td>
                      <td style={tdStyle} className={styles.cCred}>
                        <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>
                      </td>
                      {showHours && <td style={{ ...tdStyle, textAlign: 'right', color: '#cbd5e1' }} className={styles.cHours}>—</td>}
                      <td style={tdStyle} className={styles.cFlags}>
                        <span style={draftBadgeStyle} title="This note hasn't been submitted yet">
                          Draft
                        </span>
                      </td>
                      <td style={tdStyle} className={styles.cSubmitted}>
                        {myDraft.updatedAt ? (
                          <span title={myDraft.updatedAt.toLocaleString('en-US')}>
                            Saved {myDraft.updatedAt.toLocaleString('en-US', {
                              month: 'short', day: 'numeric',
                              hour: 'numeric', minute: '2-digit',
                            })}
                          </span>
                        ) : '--'}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }} className={styles.cActions}>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                          <Link href="/progress-note?resume=1" className={`${btn} ${btnSm}`}>
                            Resume
                          </Link>
                          <button
                            onClick={handleDiscardDraft}
                            disabled={discardingDraft}
                            className={`${btnDanger} ${btnSm}`}
                          >
                            {discardingDraft ? 'Discarding…' : 'Discard'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {submissions.map((s, i) => {
                    const isSelected = selected.has(s.id);
                    const rowArchived = isNurse ? s.nurseArchivedAt != null : s.archivedAt != null;
                    // The whole row navigates to the note (replaces the old "View"
                    // button, freeing space so the action buttons fit on one line).
                    const viewHref = `/admin/submissions/${s.id}${returnQs ? `?back=${encodeURIComponent(returnQs)}` : ''}`;
                    const restingBg = isSelected ? '#eef5ff' : i % 2 === 1 ? '#f9fafb' : 'white';
                    return (
                      <tr
                        key={s.id}
                        className={styles.row}
                        data-selected={isSelected ? 'true' : undefined}
                        onClick={() => router.push(viewHref)}
                        style={{
                          ...(i % 2 === 1 ? altRowStyle : {}),
                          ...(isSelected ? { backgroundColor: '#eef5ff' } : {}),
                          cursor: 'pointer',
                        }}
                        title={`Open ${s.clientName}'s note`}
                        onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.background = '#f1f5f9'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = restingBg; }}
                      >
                        <td style={tdStyle} className={styles.cSelect} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={isViewingAs}
                            onChange={() => toggleRow(s)}
                            aria-label={`Select ${s.clientName} ${s.dateOfService}`}
                            style={checkboxStyle}
                          />
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'right', color: '#64748b', fontVariantNumeric: 'tabular-nums' }} className={styles.cNum}>
                          {pageStart + i + 1}
                        </td>
                        <td style={tdStyle} className={styles.cDate}>
                          {s.dateOfService}
                        </td>
                        <td style={tdStyle} className={styles.cClient}>
                          <Link href={viewHref} className={styles.clientLink} onClick={event => event.stopPropagation()}>
                            {s.clientName}
                          </Link>
                          {s.noteType === 'rn-oversight-visit' && (
                            <span
                              style={{
                                marginLeft: 6,
                                padding: '1px 6px',
                                borderRadius: 4,
                                fontSize: 10.5,
                                fontWeight: 700,
                                background: '#eef4fb',
                                color: '#1a3a5c',
                                border: '1px solid #c8def5',
                                whiteSpace: 'nowrap',
                              }}
                              title="RN oversight visit note"
                            >
                              OVERSIGHT
                            </span>
                          )}
                          {s.noteType === 'rn-oversight-visit' && (oversightBillingById.get(s.id)?.nonBillable ?? s.nonBillable) && (
                            <span
                              style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 4, fontSize: 10.5, fontWeight: 700, background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}
                              title="The month's authorized RN hours bill with an earlier visit. This visit is on the record and is not billed."
                            >
                              NON-BILLABLE
                            </span>
                          )}
                          {s.noteType === SUPERVISORY_NOTE_TYPE && (
                            <span
                              style={{
                                marginLeft: 6,
                                padding: '1px 6px',
                                borderRadius: 4,
                                fontSize: 10.5,
                                fontWeight: 700,
                                background: '#f3eefb',
                                color: '#4a2a7a',
                                border: '1px solid #dccdf2',
                                whiteSpace: 'nowrap',
                              }}
                              title="Home supervisory visit"
                            >
                              SUPERVISORY
                            </span>
                          )}
                        </td>
                        <td style={tdStyle} className={styles.cNurse}>{s.nurseName}</td>
                        <td style={tdStyle} className={styles.cCred}>
                          <span style={credentialBadge}>{s.credential}</span>
                        </td>
                        {showHours && (() => {
                          const h = rowHours(s);
                          const rn = isOversight(s);
                          const total = totalOfSegments(segments(s));
                          const partial = h != null && rangeActive && Math.abs(total - h) >= 0.01;
                          return (
                            <td
                              className={styles.cHours}
                              style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                              title={
                                s.noteType === SUPERVISORY_NOTE_TYPE
                                  ? 'Home supervisory visit. Not counted toward shift or oversight hours.'
                                  : h == null
                                  ? 'No usable time window on this note'
                                  : rn
                                    ? oversightBillTitle(s, oversightBillingById.get(s.id))
                                    : partial
                                      ? `${fmtH(h)} of this ${fmtH(total)}-hour shift falls inside the selected range (${s.shiftStart || '?'} to ${s.shiftEnd || '?'})`
                                      : `${s.shiftStart || '?'} to ${s.shiftEnd || '?'}`
                              }
                            >
                              {h == null ? (
                                <span style={{ color: '#cbd5e1' }}>—</span>
                              ) : rn ? (
                                <span style={rnHoursChipStyle}>RN {rowQty(s, h)}</span>
                              ) : (
                                <>
                                  <strong style={{ color: '#0f172a' }}>{rowQty(s, h)}</strong>
                                  {partial && <span style={{ color: '#94a3b8', fontSize: 11 }}> of {qtyView === 'units' ? fmtUnits(segmentsToUnits(segments(s))) : fmtH(total)}</span>}
                                </>
                              )}
                              {h != null && <small className={styles.compactLabel}> {QTY_VIEW_LABEL[qtyView].toLowerCase()}</small>}
                              {h != null && showDollars && (
                                <div style={{ fontSize: 11.5, color: '#166534', fontWeight: 600 }} title={rateHint(s)}>{rowDollarText(s)}</div>
                              )}
                            </td>
                          );
                        })()}
                        <td style={tdStyle} className={styles.cFlags}>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {s.hasCriticalVitals ? (
                              <span style={{ ...flagBadgeRed, fontWeight: 700 }} title="Critical vital — provider-notification threshold">
                                Critical Vital
                              </span>
                            ) : s.hasAbnormalVitals && (
                              <span style={flagBadgeRed} title="Abnormal vitals">
                                Vitals
                              </span>
                            )}
                            {s.hasIncident && (
                              <span style={flagBadgeAmber} title="Incident reported">
                                Incident
                              </span>
                            )}
                            {s.physicianNotified && (
                              <span style={flagBadgeBlue} title="Physician notified">
                                Physician
                              </span>
                            )}
                            {(s.hospitalAdmission || s.erUrgentCare) && (
                              <span
                                style={flagBadgeRed}
                                title={`${[s.hospitalAdmission ? 'Hospital admission' : '', s.erUrgentCare ? 'Urgent care / ER visit' : ''].filter(Boolean).join(' · ')} since the last shift`}
                              >
                                Hospital/ER
                              </span>
                            )}
                            {s.medChangeReported && (
                              <span style={flagBadgeAmber} title="Medication started, changed, or stopped since the last shift — verify the MAR">
                                Med Change
                              </span>
                            )}
                            {needsCosign(s, requiredCosignCreds) && (
                              <span style={flagBadgeAmber} title="Awaiting RN co-signature">
                                Needs Co-Sign
                              </span>
                            )}
                            {s.clarificationStatus === 'open' && (
                              s.clarificationKind === 'correction' ? (
                                <span style={flagBadgeRed} title="Open correction flag">
                                  Needs Correction
                                </span>
                              ) : (
                                <span style={flagBadgeAmber} title="Open clarification flag">
                                  Needs Clarification
                                </span>
                              )
                            )}
                            {s.clarificationStatus === 'open' && s.clarificationTurn && (() => {
                              // Whose move the thread is on. The Flagged filter lists
                              // every open flag while each nav badge counts one side,
                              // so this hint is what reconciles the two numbers.
                              const viewerIsAuthor = isNurse && s.nurseId === effectiveUid;
                              const myTurn = viewerIsAuthor
                                ? s.clarificationTurn === 'nurse'
                                : !isNurse && s.clarificationTurn === 'reviewer';
                              return (
                                <span
                                  style={myTurn ? flagTurnMine : flagTurnOther}
                                  title={
                                    s.clarificationTurn === 'nurse'
                                      ? 'No reply from the nurse since the last reviewer message'
                                      : 'The nurse replied or amended; no reviewer has answered or resolved since'
                                  }
                                >
                                  {clarificationTurnLabel(s.clarificationTurn, viewerIsAuthor)}
                                </span>
                              );
                            })()}
                            {s.clarificationBlocksNotes && (
                              <span
                                style={flagBadgeBlocking}
                                title="The author can't start or submit new notes until she amends this one."
                              >
                                Blocking Author
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={tdStyle} className={styles.cSubmitted}>
                          {s.submittedAt ? s.submittedAt.toLocaleString('en-US') : '--'}
                        </td>
                        {/* Actions cell stops click-propagation so the buttons
                            don't also trigger the row's open-note navigation.
                            whiteSpace:nowrap + flex nowrap keep all buttons on a
                            single line (the column claims the width it needs). */}
                        <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }} className={styles.cActions} onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                            {!isViewingAs && isRn && needsCosign(s, requiredCosignCreds) && s.nurseId !== user?.uid && (
                              // The row button is now a *navigation* into the
                              // view page in cosign mode. Single-note signing
                              // must go through a full read of the note —
                              // signing from a row would let the RN co-sign
                              // without ever seeing the clinical content,
                              // which defeats the compliance review.
                              <Link
                                href={`/admin/submissions/${s.id}?cosign=1${returnQs ? `&back=${encodeURIComponent(returnQs)}` : ''}`}
                                className={`${btnPrimary} ${btnSm}`}
                                title="Review and co-sign this note"
                              >
                                Co-Sign
                              </Link>
                            )}
                            {/* Archive button gated for nurses to own notes only.
                                The personal-archive field (nurseArchivedAt) lives
                                on the note doc itself — there's no per-nurse view
                                state — so a nurse archiving a teammate's note would
                                hide it from the teammate too. Firestore rules also
                                deny the write. Cleaner to just hide the button on
                                care-team rows; admin/supervisor still see it. */}
                            {!isViewingAs && (!isNurse || !s.nurseId || s.nurseId === effectiveUid) && (
                              rowArchived ? (
                                <button
                                  onClick={() => handleRowArchive(s, 'restore')}
                                  className={`${btn} ${btnSm}`}
                                  disabled={busy}
                                >
                                  Restore
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleRowArchive(s, 'archive')}
                                  className={`${btn} ${btnSm}`}
                                  disabled={busy}
                                >
                                  Archive
                                </button>
                              )
                            )}
                            {/* Permanent delete — admin only. No one else,
                                not even the authoring nurse, sees this. */}
                            {role === 'admin' && (
                              <button
                                onClick={() => handleRowDelete(s)}
                                className={`${btnDanger} ${btnSm}`}
                                disabled={busy}
                                title="Permanently delete this note (admin only)"
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {pageCount > 1 && (
              <div style={paginationStyle}>
                <button
                  type="button"
                  onClick={() => updateParams({ p: String(safePage - 1) })}
                  disabled={safePage <= 1}
                  className={`${btn} ${btnSm}`}
                >
                  ← Prev
                </button>
                <span style={pageMetaStyle}>
                  Page {safePage} of {pageCount}
                </span>
                <button
                  type="button"
                  onClick={() => updateParams({ p: String(safePage + 1) })}
                  disabled={safePage >= pageCount}
                  className={`${btn} ${btnSm}`}
                >
                  Next →
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {modalOpen && (
        <div style={modalBackdropStyle} {...backdropDismiss(closeExportModal)}>
          <div style={modalStyle} onClick={(e) => e.stopPropagation()}>
            <div style={modalHeaderStyle}>
              <h2 style={{ margin: 0, fontSize: 18, color: '#2c3e50' }}>Export Progress Notes</h2>
              <button
                onClick={closeExportModal}
                disabled={exporting}
                style={modalCloseStyle}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div style={{ padding: 20 }}>
              <p style={{ margin: '0 0 14px', color: '#2c3e50', fontSize: 14 }}>
                You&apos;re about to export <strong>{selected.size}</strong> progress note
                {selected.size === 1 ? '' : 's'}
                {dateRange.start && (
                  <>
                    {' '}from <strong>{dateRange.start}</strong>
                    {dateRange.end && dateRange.end !== dateRange.start && (
                      <> to <strong>{dateRange.end}</strong></>
                    )}
                  </>
                )}
                .
              </p>

              <fieldset style={fieldsetStyle} disabled={exporting}>
                <legend style={legendStyle}>Format</legend>
                <label style={radioLabelStyle}>
                  <input
                    type="radio"
                    name="format"
                    value="zip"
                    checked={format === 'zip'}
                    onChange={() => setFormat('zip')}
                  />
                  <div>
                    <div style={{ fontWeight: 600, color: '#2c3e50' }}>
                      ZIP of Individual PDFs
                    </div>
                    <div style={radioDescStyle}>
                      One PDF per note, named by date + client + nurse. Best for searching or attaching a single note to a record.
                    </div>
                  </div>
                </label>
                <label style={radioLabelStyle}>
                  <input
                    type="radio"
                    name="format"
                    value="merged-pdf"
                    checked={format === 'merged-pdf'}
                    onChange={() => setFormat('merged-pdf')}
                  />
                  <div>
                    <div style={{ fontWeight: 600, color: '#2c3e50' }}>
                      Single Merged PDF
                    </div>
                    <div style={radioDescStyle}>
                      All notes combined into one file with page breaks. Best for audit review or handing off a batch in one document.
                    </div>
                  </div>
                </label>
              </fieldset>

              {progress && exporting && (
                <div style={progressStyle}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: '#2c3e50' }}>
                    {progress.stage === 'assembling'
                      ? 'Assembling archive…'
                      : `Rendering ${progress.completed}/${progress.total}…`}
                  </div>
                  <div style={progressTrackStyle}>
                    <div
                      style={{
                        ...progressFillStyle,
                        width: `${(progress.completed / progress.total) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {exportError && <div style={errorStyle}>{exportError}</div>}

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 }}>
                <button
                  onClick={closeExportModal}
                  disabled={exporting}
                  className={btn}
                >
                  Cancel
                </button>
                <button onClick={handleExport} disabled={exporting} className={btnPrimary}>
                  {exporting ? 'Exporting…' : 'Download'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {cosignTargets.length > 0 && (
        <CoSignModal
          notes={cosignTargets}
          onClose={() => setCosignTargets([])}
          onSuccess={async (cosignedIds) => {
            setCosignToast(cosignedIds.length);
            // Drop the cosigned notes from the selection so the bulk bar
            // doesn't try to re-act on them, then reload from Firestore so the
            // pills + buttons reflect the new cosignedAt timestamps.
            setSelected((prev) => {
              const next = new Map(prev);
              for (const id of cosignedIds) next.delete(id);
              return next;
            });
            reloadSubmissions();
            // Auto-clear the toast after a few seconds.
            setTimeout(() => setCosignToast(0), 5000);
          }}
        />
      )}
    </div>
  );
}

// --- Inline styles ---

const bulkBarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '10px 14px',
  background: '#eef5ff',
  border: '1px solid #bfd6f3',
  borderRadius: 8,
  marginBottom: 14,
  fontSize: 13,
};

const bulkMetaStyle: React.CSSProperties = {
  color: '#5c6b7a',
  fontSize: 12,
  padding: '2px 8px',
  background: 'white',
  border: '1px solid #dfe5ec',
  borderRadius: 999,
};

const selectStyle = withSelectChevron({});

const hoursStripStyle: React.CSSProperties = {
  marginBottom: 12,
  padding: '10px 14px',
  background: 'white',
  border: '1px solid #d5dfe6',
  borderRadius: 8,
};

const hoursStripRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 14,
};

const hoursStripIconStyle: React.CSSProperties = {
  display: 'inline-flex',
  color: '#1a3a5c',
};

const hoursStatStyle: React.CSSProperties = {
  fontSize: 13,
  color: '#334155',
  whiteSpace: 'nowrap',
};

const hoursStatNumStyle: React.CSSProperties = {
  fontSize: 16,
  color: '#0f172a',
  fontVariantNumeric: 'tabular-nums',
};

const segmentedStyle: React.CSSProperties = {
  display: 'inline-flex',
  border: '1px solid #c8def5',
  borderRadius: 6,
  overflow: 'hidden',
  background: 'white',
};

const segmentedBtnStyle: React.CSSProperties = {
  background: 'white',
  color: '#1a3a5c',
  border: 'none',
  padding: '5px 10px',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const segmentedActiveStyle: React.CSSProperties = {
  ...segmentedBtnStyle,
  background: '#1a3a5c',
  color: 'white',
};


/** Blue = RN oversight hours, matching the client Hours tab. */
const rnHoursChipStyle: React.CSSProperties = {
  display: 'inline-block',
  padding: '1px 7px',
  borderRadius: 999,
  fontSize: 11.5,
  fontWeight: 700,
  background: '#dbeafe',
  color: '#1d4ed8',
  border: '1px solid #bfdbfe',
};

const pivotBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  background: 'white',
  color: '#1a3a5c',
  padding: '5px 10px',
  borderRadius: 6,
  border: '1px solid #c8def5',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const pivotBtnActiveStyle: React.CSSProperties = {
  ...pivotBtnStyle,
  background: '#1a3a5c',
  color: 'white',
  // Longhand-free: overriding the `border` shorthand with borderColor makes
  // React warn about mixed shorthand/longhand on rerender.
  border: '1px solid #1a3a5c',
};

const hoursStripNoteStyle: React.CSSProperties = {
  color: '#64748b',
  fontSize: 12,
  marginTop: 6,
  lineHeight: 1.45,
};

const hoursToolbarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 8,
  marginTop: 10,
  paddingTop: 10,
  borderTop: '1px solid #dbe7f5',
};

const pivotThSortStyle: React.CSSProperties = {
  textAlign: 'left',
  padding: '6px 10px',
  fontSize: 11,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
  color: '#64748b',
  borderBottom: '1px solid #e2e8f0',
  cursor: 'pointer',
  userSelect: 'none',
  whiteSpace: 'nowrap',
};

const dollarsBtnActiveStyle: React.CSSProperties = {
  ...pivotBtnStyle,
  background: '#166534',
  color: 'white',
  border: '1px solid #166534',
};

const pivotTableStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 560,
  marginTop: 10,
  borderCollapse: 'collapse',
  fontSize: 13,
  background: 'white',
  borderRadius: 6,
  overflow: 'hidden',
};

const pivotThStyle: React.CSSProperties = {
  textAlign: 'left',
  padding: '6px 10px',
  fontSize: 11,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
  color: '#64748b',
  borderBottom: '1px solid #e2e8f0',
};

const pivotTdStyle: React.CSSProperties = {
  padding: '6px 10px',
  borderBottom: '1px solid #f1f5f9',
  color: '#1e293b',
};

const resultBannerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  padding: '10px 14px',
  borderRadius: 8,
  marginBottom: 12,
  fontSize: 14,
  border: '1px solid transparent',
};

// Filter active, matches found.
const resultBannerHitStyle: React.CSSProperties = {
  background: '#f0f9ff',
  borderColor: '#bae6fd',
};

// Filter active, no matches in current scope, matches in another scope.
const resultBannerEmptyStyle: React.CSSProperties = {
  background: '#fff7ed',
  borderColor: '#fed7aa',
};

// Filter active, zero matches anywhere.
const resultBannerNoneStyle: React.CSSProperties = {
  background: '#f8fafc',
  borderColor: '#e2e8f0',
};

const scopeJumpBtnStyle: React.CSSProperties = {
  background: '#fff',
  border: '1px solid #fb923c',
  color: '#9a3412',
  padding: '4px 10px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const emptyStyle: React.CSSProperties = {
  textAlign: 'center',
  padding: '32px 16px',
  background: 'white',
  border: '1px solid #d5dfe6',
  borderRadius: 8,
};

const emptyTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 600,
  color: '#2c3e50',
  marginBottom: 8,
};

const emptySubStyle: React.CSSProperties = {
  fontSize: 14,
  color: '#7f8c8d',
};

const tableStyle: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: 14,
};

const thStyle: React.CSSProperties = {
  textAlign: 'left',
  padding: '10px 12px',
  borderBottom: '1px solid #d5dfe6',
  background: '#f3f6f8',
  color: '#2c3e50',
  fontWeight: 700,
  fontSize: 13,
  whiteSpace: 'nowrap',
  userSelect: 'none',
};

const tdStyle: React.CSSProperties = {
  padding: '10px 12px',
  borderBottom: '1px solid #e0e0e0',
  color: '#333',
};

const altRowStyle: React.CSSProperties = {
  backgroundColor: '#f9fafb',
};

const credentialBadge: React.CSSProperties = {
  display: 'inline-block',
  background: '#e8eef4',
  color: '#1a3a5c',
  padding: '2px 8px',
  borderRadius: 4,
  fontWeight: 600,
  fontSize: 12,
};

const flagBadgeBase: React.CSSProperties = {
  display: 'inline-block',
  padding: '1px 6px',
  borderRadius: 3,
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: 0.3,
  whiteSpace: 'nowrap',
};

const flagBadgeRed: React.CSSProperties = {
  ...flagBadgeBase,
  background: '#fdecea',
  color: '#b3261e',
};

const flagBadgeAmber: React.CSSProperties = {
  ...flagBadgeBase,
  background: '#fff4e5',
  color: '#a35400',
};

const flagBadgeBlue: React.CSSProperties = {
  ...flagBadgeBase,
  background: '#e8eef4',
  color: '#1a3a5c',
};

// Turn hints ride next to the Needs correction / clarification badge: outlined
// rather than filled so they read as a status, not another flag.
const flagTurnBase: React.CSSProperties = {
  ...flagBadgeBase,
  fontWeight: 600,
  background: 'transparent',
};

const flagTurnMine: React.CSSProperties = {
  ...flagTurnBase,
  border: '1px solid #f0b429',
  color: '#8a4b00',
};

const flagTurnOther: React.CSSProperties = {
  ...flagTurnBase,
  border: '1px solid #d0d7de',
  color: '#57606a',
};

const flagBadgeBlocking: React.CSSProperties = {
  ...flagBadgeBase,
  background: '#7f1d1d',
  color: 'white',
};

const draftBadgeStyle: React.CSSProperties = {
  ...flagBadgeBase,
  background: '#fef3c7',
  color: '#92400e',
  border: '1px solid #fcd34d',
};

const checkboxStyle: React.CSSProperties = {
  width: 16,
  height: 16,
  cursor: 'pointer',
};

// Subtle "by Andrea Hall" subtext rendered under the date-of-service
// cell on rows whose author is somebody other than the current nurse.
const paginationStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 16,
  marginTop: 16,
};

const pageMetaStyle: React.CSSProperties = {
  color: '#5c6b7a',
  fontSize: 13,
};

const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(0,0,0,0.45)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  zIndex: 1000,
};

const modalStyle: React.CSSProperties = {
  background: 'white',
  width: '100%',
  maxWidth: 520,
  maxHeight: '90vh',
  overflowY: 'auto',
  borderRadius: 10,
  boxShadow: '0 12px 40px rgba(0,0,0,0.25)',
};

const modalHeaderStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '16px 20px',
  borderBottom: '1px solid #f1f3f5',
};

const modalCloseStyle: React.CSSProperties = {
  background: 'none',
  border: 'none',
  fontSize: 20,
  cursor: 'pointer',
  color: '#7f8c8d',
};

const fieldsetStyle: React.CSSProperties = {
  border: '1px solid #e5e7eb',
  borderRadius: 8,
  padding: 12,
  margin: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const legendStyle: React.CSSProperties = {
  padding: '0 6px',
  fontSize: 12,
  fontWeight: 700,
  color: '#5c6b7a',
  textTransform: 'uppercase',
  letterSpacing: 0.5,
};

const radioLabelStyle: React.CSSProperties = {
  display: 'flex',
  gap: 10,
  padding: 10,
  border: '1px solid transparent',
  borderRadius: 6,
  cursor: 'pointer',
  alignItems: 'flex-start',
};

const radioDescStyle: React.CSSProperties = {
  fontSize: 12,
  color: '#5c6b7a',
  marginTop: 2,
  lineHeight: 1.4,
};

const progressStyle: React.CSSProperties = {
  marginTop: 16,
  padding: 12,
  background: '#f8fafc',
  border: '1px solid #e5e7eb',
  borderRadius: 8,
};

const progressTrackStyle: React.CSSProperties = {
  marginTop: 8,
  background: '#e5e7eb',
  borderRadius: 999,
  overflow: 'hidden',
  height: 6,
};

const progressFillStyle: React.CSSProperties = {
  background: '#27ae60',
  height: '100%',
  transition: 'width 0.2s',
};

const errorStyle: React.CSSProperties = {
  marginTop: 12,
  padding: '10px 12px',
  background: '#fdecea',
  color: '#b3261e',
  borderRadius: 6,
  fontSize: 13,
};

