'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, CalendarClock, ChevronDown, ChevronRight, ClipboardCheck, FileHeart } from 'lucide-react';
import { withSelectChevron } from '@/lib/selectChevron';
import { authedFetch } from '@/lib/authedFetch';
import type { FollowUpItem } from '@/lib/supervisorFollowUp';
import { useEffectiveUser } from './AuthProvider';
import { OpenOversightBellPreview } from './OversightBellPreview';
import styles from './SupervisorFollowUp.module.css';

const groups = [
  { key: 'oversight', label: 'RN oversight', icon: CalendarClock },
  { key: 'service', label: 'Service plans', icon: ClipboardCheck },
  { key: 'hcp', label: 'Revised HCPs', icon: FileHeart },
] as const;

interface FollowUpData {
  today: string;
  items: FollowUpItem[];
  alerts: {
    id: string; text: string; href: string; coverage: 'selected' | 'assigned' | 'supervisors';
    recipients: { id: string; name: string }[];
  }[];
}

function dateLabel(iso: string) {
  return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function VisitReportForm({ row, today, onSaved }: { row: FollowUpItem; today: string; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (!editing) return <button type="button" className={styles.more} onClick={() => setEditing(true)}>
    {row.report ? 'Correct report' : 'Record reported visit'}
  </button>;
  return <form className={styles.reportForm} onSubmit={async event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      const response = await authedFetch('/api/admin/supervisor-follow-up', {
        method: 'POST', body: JSON.stringify({
          patientId: row.patientId, month: row.due.slice(0, 7), visitDate: fields.get('visitDate'), source: fields.get('source'), previousRevision: row.report?.revision || '',
        }),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Could not save the report.');
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the report.');
    } finally {
      setSaving(false);
    }
  }}>
    <label>Reported visit date<input type="date" name="visitDate" required defaultValue={row.report?.visitDate || ''} min={row.due.slice(0, 7) + '-01'}
      max={today < row.due ? today : row.due} /></label>
    <label>Reported by<input name="source" required maxLength={100} defaultValue={row.report?.source || ''} /></label>
    <p>The visiting RN still needs to file the oversight note for this date.</p>
    {error && <p role="alert">{error}</p>}
    <div><button disabled={saving} type="submit">Save report</button>
      <button disabled={saving} type="button" onClick={() => setEditing(false)}>Cancel</button></div>
  </form>;
}

export default function SupervisorFollowUp() {
  const { isViewingAs } = useEffectiveUser();
  const openPreview = useContext(OpenOversightBellPreview);
  const [data, setData] = useState<FollowUpData>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [category, setCategory] = useState<FollowUpItem['category'] | null>(null);
  const [month, setMonth] = useState('all');
  const [all, setAll] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    authedFetch('/api/admin/supervisor-follow-up', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Follow-up unavailable');
        const result = await response.json();
        if (!controller.signal.aborted) setData(result);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [reload]);
  const selectedAlerts = data?.alerts.filter(alert => alert.coverage === 'selected') || [];
  const previewRecipients = new Map(selectedAlerts.flatMap(alert => alert.recipients.map(person => [person.id, person] as const)));
  const months = [...new Set(data?.items.filter(row => row.category === 'oversight').map(row => row.due.slice(0, 7)))].sort().reverse();
  const selectedMonth = months.includes(month) ? month : 'all';
  const rows = data?.items.filter(row => row.category === category && (category !== 'oversight' || selectedMonth === 'all' || row.due.startsWith(selectedMonth || ''))) || [];
  return (
    <section className={styles.panel} aria-labelledby="supervisor-follow-up">
      <div className={styles.heading}>
        <h2 id="supervisor-follow-up">Supervisor follow-up</h2>
        {data && <span>As of {dateLabel(data.today)}</span>}
      </div>
      {failed ? <div role="alert">Follow-up list unavailable. <button type="button" onClick={() => setReload(reload + 1)}>Retry</button></div>
        : !data ? <PortalLoadingPanel label="Loading follow-up items…" compact /> : <>
          <div className={styles.groups} role="group" aria-label="Follow-up categories">
            {groups.map(({ key, label, icon: Icon }) => <button type="button" key={key} aria-expanded={category === key} aria-controls="supervisor-follow-up-details"
              onClick={() => { setCategory(current => current === key ? null : key); setAll(false); }}>
              <Icon className={styles.categoryIcon} size={16} aria-hidden />{label}<strong>{data.items.filter(row => row.category === key).length}</strong>
              <ChevronDown className={styles.chevron} size={14} aria-hidden />
            </button>)}
          </div>
          <div id="supervisor-follow-up-details" hidden={!category}>
            {category === 'oversight' && <div className={styles.filter}>
              <p className={styles.caption}>Monthly reminders begin on the 21st. Reported visits stay here until documentation is filed for the visit date.</p>
              {months.length > 1 && <select style={withSelectChevron({})} aria-label="Oversight month" value={selectedMonth} onChange={e => { setMonth(e.target.value); setAll(false); }}>
                <option value="all">All months</option>
                {months.map(m => <option key={m} value={m}>{new Date(m + '-01T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</option>)}
              </select>}
            </div>}
            {category === 'oversight' && openPreview && previewRecipients.size > 0 && <div className={styles.bellChoices}>
              <span><Bell size={14} aria-hidden /> Preview portal bell</span>
              {Array.from(previewRecipients.values()).map(person => <button type="button" key={person.id} onClick={() => openPreview({
                recipient: person,
                reminders: selectedAlerts.filter(alert => alert.recipients.some(p => p.id === person.id)),
              })}>{person.name}</button>)}
            </div>}
            {rows.length === 0 && <p className={styles.empty}>{category === 'hcp' ? 'No assigned nurses are awaiting review of a revised plan.' : category === 'oversight' ? 'No monthly oversight visits need follow-up.' : 'No service plans need follow-up.'}</p>}
            <ul className={styles.rows}>
              {(all ? rows : rows.slice(0, 4)).map(row => {
                const alert = data.alerts.find(a => a.id === row.id);
                return <li key={row.id}>
                  <div className={styles.line}>
                    <div className={styles.identity}>
                      <Link href={row.href}>{row.client}<ChevronRight size={14} aria-hidden /></Link>
                      <span>{row.detail}</span>
                    </div>
                    <div className={styles.deadline}>
                      <strong data-urgent={row.priority <= 1}>{row.status}</strong>
                      {row.due && <time dateTime={row.due}>{dateLabel(row.due)}</time>}
                    </div>
                  </div>
                  {(row.report || (alert && !isViewingAs)) && <div className={styles.reportActions}>
                    {row.report && <span className={styles.caption}>Logged by {row.report.recordedByName} on {dateLabel(row.report.recordedOn)}</span>}
                    {alert && !isViewingAs && <VisitReportForm key={row.report?.revision || row.id} row={row} today={data.today} onSaved={() => setReload(n => n + 1)} />}
                  </div>}
                  {alert && <details className={styles.reminder}>
                    <summary><Bell size={13} aria-hidden /> Reminder recipients ({alert.recipients.length})</summary>
                    <p>{alert.coverage === 'selected' ? 'Selected for oversight reminders' : alert.coverage === 'supervisors' ? 'RN supervisor coverage' : 'Assigned RN coverage'} · {alert.recipients.map(p => p.name).join(', ') || 'No eligible recipient on file'}</p>
                    <p>{alert.text}</p>
                  </details>}
                </li>;
              })}
            </ul>
            {rows.length > 4 && <button type="button" className={styles.more} onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all ' + rows.length}</button>}
          </div>
        </>}
    </section>
  );
}
