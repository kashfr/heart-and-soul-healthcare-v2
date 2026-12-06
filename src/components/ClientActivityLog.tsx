'use client';

import { roleLabel } from '@/lib/roles';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { authedFetch } from '@/lib/authedFetch';
import { isActivityUpload, undoInformationFields, activityDisplayFields, activityFieldLabel, type ClientActivity } from '@/lib/clientActivity';
import { formatDateTimeUS, formatDateUS } from '@/lib/dateFormat';
import { btn, btnDanger, btnPrimary, btnSm } from './buttons';
import styles from './ClientActivityLog.module.css';

export interface ActivityClient { id: string; name: string }
export interface ActivityStaff { uid: string; name: string; active: boolean }
interface Page { clients?: ActivityClient[]; staff?: ActivityStaff[]; entries: ClientActivity[]; nextCursor: string | null }
function display(value: unknown, field: string): string {
  if (field === 'guardianContacts' && Array.isArray(value)) return value.map(c =>
    [c.name, c.role, c.relationship, c.phone, c.email, c.address].filter(Boolean).join(' · ')).join('\n') || 'None';
  if (field === 'dob') return formatDateUS(String(value || '')) || 'Not on file';
  if (value && typeof value === 'object') return JSON.stringify(value, (_key, v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDateUS(v) : v, 2);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDateUS(value);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:/.test(value)) return formatDateTimeUS(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'string' ? value || 'Not on file' : String(value ?? 'Not on file');
}
export function ClientActivityLog({ patientId, actorUid, changeType, filterClient, from, through, onClientsLoaded, onStaffLoaded, onUndone }: { patientId?: string; actorUid?: string; changeType?: string; filterClient?: string; from?: string; through?: string; onClientsLoaded?: (clients: ActivityClient[]) => void; onStaffLoaded?: (staff: ActivityStaff[]) => void; onUndone?: () => void }) {
  const [entries, setEntries] = useState<ClientActivity[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<ClientActivity | null>(null);
  const [saving, setSaving] = useState(false);
  const base = patientId ? `/api/admin/clients/${encodeURIComponent(patientId)}/activity` : `/api/admin/client-activity?staff=${encodeURIComponent(actorUid || '')}&client=${encodeURIComponent(filterClient || '')}&from=${encodeURIComponent(from || '')}&through=${encodeURIComponent(through || '')}&type=${encodeURIComponent(changeType || '')}`;
  const load = useCallback(async (after?: string) => {
    setLoading(true); setError('');
    try {
      const response = await authedFetch(`${base}${after ? `${patientId ? '?' : '&'}cursor=${encodeURIComponent(after)}` : ''}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not load activity.');
      const page = body as Page;
      if (page.clients) onClientsLoaded?.(page.clients);
      if (page.staff) onStaffLoaded?.(page.staff);
      setEntries(old => after ? [...old, ...page.entries] : page.entries); setCursor(page.nextCursor);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load activity.'); }
    finally { setLoading(false); }
  }, [base, patientId, onStaffLoaded, onClientsLoaded]);
  useEffect(() => { void load(); }, [load]);
  async function undo() {
    if (!selected) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await authedFetch(`/api/admin/clients/${encodeURIComponent(selected.patientId || patientId!)}/activity/${encodeURIComponent(selected.id)}/undo`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not undo this change.');
      setNotice(isActivityUpload(selected) ? 'Upload archived. The original file is preserved in Documents → Archived.' : 'Change undone. The previous information has been restored.');
      setSelected(null); onUndone?.(); await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not undo this change.'); }
    finally { setSaving(false); }
  }
  return <section className={styles.panel}>
    <header className={styles.heading}>
      <h2>{patientId ? 'Activity Log' : 'Recorded changes'}</h2>
      <details className={styles.guide}>
        <summary>About this log</summary>
        <p>Tracking begins when logging is enabled. New entries can take a moment to appear. Undo is available for eligible administrative changes. Clinical changes are read-only, including those saved alongside basic information.</p>
      </details>
    </header>
    {error && !selected && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    {entries.map(entry => {
      const keys = activityDisplayFields(entry);
      const upload = isActivityUpload(entry);
      const canUndo = entry.patientExists !== false && !entry.revertedAt && (upload || undoInformationFields(entry).length > 0);
      const action = entry.action.startsWith('record-')
        ? `${entry.action === 'record-created' ? 'Created' : entry.action === 'record-deleted' ? 'Deleted' : 'Updated'} ${entry.recordLabel || 'client record'}`
        : upload ? 'Uploaded a document' : entry.action === 'admin-undo' ? 'Undid a previous change' : 'Updated client information';
      return <article key={`${entry.patientId || patientId}:${entry.id}`} className={styles.entry}>
        <div className={styles.row}>
          <div>
            {entry.patientName && <p className={styles.client}>{entry.patientExists ? <Link href={`/admin/clients/${encodeURIComponent(entry.patientId!)}?tab=activity`}>{entry.patientName}</Link> : entry.patientName}</p>}
            <h3>{action}</h3>
            <div className={styles.meta}>
              <span><strong>{entry.actorName}</strong>{entry.actorRole && ` (${roleLabel(entry.actorRole) || entry.actorRole})`}</span>
              <time dateTime={entry.at || undefined}>{formatDateTimeUS(entry.at || '')}</time>
            </div>
          </div>
          {canUndo && <button className={`${btn} ${btnSm}`} disabled={saving} onClick={() => { setSelected(entry); setError(''); }}>Undo change</button>}
        </div>
        {upload && <p className={styles.context}>{[entry.after.title || entry.after.fileName || 'Document', entry.after.category, formatDateUS(String(entry.after.docDate || ''))].filter(Boolean).join(' · ')}</p>}
        {entry.action === 'admin-undo' && entry.documentId && <p>Archived: {String(entry.after.title || 'Document')}</p>}
        {keys.length > 0 && <details className={styles.changes}>
          <summary>Compare {keys.length} {keys.length === 1 ? 'field' : 'fields'}</summary>
          <table aria-label="Field changes">
            <thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
            <tbody>{keys.map(key => <tr key={key}>
              <th scope="row">{activityFieldLabel(key)}</th>
              <td>{display(entry.before[key], key)}</td>
              <td>{display(entry.after[key], key)}</td>
            </tr>)}</tbody>
          </table>
        </details>}
        {entry.truncated && <p style={{ color: '#92400e' }}>Some large or protected values were shortened or omitted in this log. Review the source record for full details.</p>}
        {!upload && !keys.length && entry.action !== 'admin-undo' && <p style={{ color: '#64748b' }}>Saved without changing any information.</p>}
        {entry.revertedAt && <p style={{ color: '#166534', marginTop: 12 }}>Undone by {entry.revertedByName || 'Administrator'} · {formatDateTimeUS(entry.revertedAt)}</p>}
        {selected && selected.id === entry.id && selected.patientId === entry.patientId && <div role="region" aria-label="Confirm undo" className={styles.confirm}>
          {selected.patientName && <p style={{ fontWeight: 700, marginBottom: 8 }}>Client: {selected.patientName}</p>}
          <strong>{isActivityUpload(selected) ? 'Archive this uploaded document?' : 'Undo this information change?'}</strong>
          <p style={{ margin: '8px 0' }}>{selected.actorName} · {formatDateTimeUS(selected.at || '')}</p>
          <p style={{ marginBottom: 12 }}>{isActivityUpload(selected)
            ? `“${String(selected.after.title || 'Document')}” will move to Archived. Its file will be kept and can be restored from Documents.`
            : 'Only the basic information fields listed below will return to their previous values. If a related record has been edited since, undo will be blocked. The reversal will be recorded in this log.'}</p>
          {undoInformationFields(selected).length > 0 && <ul style={{ margin: '12px 0', paddingLeft: 20 }}>
            {undoInformationFields(selected).map(key => <li key={key} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><strong>{activityFieldLabel(key)}:</strong> restore to {display(selected.before[key], key)}</li>)}
          </ul>}
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button className={`${btn} ${btnDanger}`} disabled={saving} onClick={() => void undo()}>{saving ? 'Undoing…' : 'Confirm undo'}</button>{' '}
          <button className={btn} disabled={saving} onClick={() => { setSelected(null); setError(''); }}>Cancel</button>
        </div>}
      </article>;
    })}
    {(loading || !entries.length || cursor) && <div className={styles.footer}>
      {loading && <PortalLoadingPanel label="Loading activity…" compact />}
      {!loading && !error && entries.length === 0 && <p>No activity {cursor ? 'matches on this page. Load older activity to continue searching.' : actorUid || filterClient || from || through || changeType ? 'matches these filters.' : patientId ? 'recorded for this client yet.' : 'recorded yet.'}</p>}
      {cursor && <button className={`${btn} ${btnPrimary}`} disabled={loading || saving} onClick={() => void load(cursor)}>Load older activity</button>}
    </div>}
  </section>;
}
