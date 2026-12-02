'use client';
import { withSelectChevron } from '@/lib/selectChevron';
import { useState } from 'react';
import { AuthGuard } from '@/components/AuthGuard';
import { ClientActivityLog, type ActivityClient, type ActivityStaff } from '@/components/ClientActivityLog';
import { formatDateUS } from '@/lib/dateFormat';
import { formatUSDateInput } from '@/lib/usDateInput';
import { ACTIVITY_TYPES, activityDateBounds, parseActivityUSDate } from '@/lib/activityFilters';
import { btn, btnPrimary, btnSm } from '@/components/buttons';
import layout from '../Worklist.module.css';
import styles from './ActivityFilters.module.css';

const selectStyle = withSelectChevron({});

function ActivityOverview() {
  const [staff, setStaff] = useState<ActivityStaff[]>([]);
  const [actorUid, setActorUid] = useState('');
  const [clients, setClients] = useState<ActivityClient[]>([]);
  const [changeType, setChangeType] = useState('');
  const [client, setClient] = useState('');
  const [fromText, setFromText] = useState('');
  const [throughText, setThroughText] = useState('');
  const [range, setRange] = useState({ from: '', through: '' });
  const [error, setError] = useState('');
  function applyDates(event: React.FormEvent) {
    event.preventDefault();
    const from = fromText.trim() ? parseActivityUSDate(fromText) : '';
    const through = throughText.trim() ? parseActivityUSDate(throughText) : '';
    if (from === null || through === null) { setError('Enter valid dates in MM/DD/YYYY format.'); return; }
    try { activityDateBounds(from, through); } catch (err) { setError((err as Error).message); return; }
    setError(''); setRange({ from, through });
  }
  function clearFilters() {
    setActorUid('');
    setClient('');
    setChangeType('');
    setFromText('');
    setThroughText('');
    setRange({ from: '', through: '' });
    setError('');
  }

  return <div className={layout.page}>
    <div className="portal-page-width">
      <header className={layout.header}>
        <div>
          <h1>Activity Log</h1>
          <p>Review staff changes to client information, documents, and chart records.</p>
        </div>
      </header>
      <form className={styles.filters} onSubmit={applyDates} aria-label="Activity filters">
        <div className={styles.selects}>
          <label>Staff
            <select value={actorUid} onChange={e => setActorUid(e.target.value)} style={selectStyle}>
              <option value="">All staff</option>
              {staff.map(person => <option key={person.uid} value={person.uid}>{person.name}{person.active ? '' : ' (inactive)'}</option>)}
            </select>
          </label>
          <label>Client
            <select value={client} onChange={e => setClient(e.target.value)} style={selectStyle}>
              <option value="">All clients</option>
              {clients.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          <label>Change type
            <select value={changeType} onChange={e => setChangeType(e.target.value)} style={selectStyle}>
              <option value="">All changes</option>
              {ACTIVITY_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </label>
        </div>
        <div className={styles.dates}>
          <label>From
            <input aria-label="From (MM/DD/YYYY)" aria-describedby="activity-date-help" value={fromText} onChange={e => setFromText(formatUSDateInput(e.target.value))} placeholder="MM/DD/YYYY" inputMode="numeric" maxLength={10} />
          </label>
          <label>Through
            <input aria-label="Through (MM/DD/YYYY)" aria-describedby="activity-date-help" value={throughText} onChange={e => setThroughText(formatUSDateInput(e.target.value))} placeholder="MM/DD/YYYY" inputMode="numeric" maxLength={10} />
          </label>
          <div className={styles.actions}>
            <button type="submit" className={`${btnPrimary} ${btnSm}`}>Apply dates</button>
            <button type="button" className={`${btn} ${btnSm}`} onClick={clearFilters}>Clear filters</button>
          </div>
        </div>
        <p id="activity-date-help">Dates include the whole day in Eastern time. Either date can be left blank.</p>
        {(range.from || range.through) && <p role="status">Showing {range.from ? formatDateUS(range.from) : 'any start date'} through {range.through ? formatDateUS(range.through) : 'any end date'}.</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </form>
      <ClientActivityLog key={JSON.stringify([actorUid, client, range, changeType])} actorUid={actorUid} changeType={changeType} filterClient={client} from={range.from} through={range.through} onStaffLoaded={setStaff} onClientsLoaded={setClients} />
    </div>
  </div>;
}
export default function ActivityPage() { return <AuthGuard allow={['admin']}><ActivityOverview /></AuthGuard>; }
