import { useState } from 'react';
import { AlertTriangle, Archive, ArchiveRestore, CheckCircle2, ChevronDown, Clock, Eye, RotateCw, Search } from 'lucide-react';
import { btn, btnSm } from '@/components/buttons';
import { faxDeliveryState, type FaxDeliveryState, type OutboundFax } from '@/lib/faxShared';
import { formatUSFaxNumber } from '@/lib/verbalOrderShared';
import { withSelectChevron } from '@/lib/selectChevron';
import { PPOT_REQUEST_LABEL } from '@/lib/ppotShared';
import styles from './FaxCenter.module.css';

const PAGE_SIZE = 10;
const selectStyle = withSelectChevron({});
const delivery = {
  sending: { bg: '#fef7e0', fg: '#805100', icon: Clock, label: 'Sending' },
  sent: { bg: '#e6f4ea', fg: '#216641', icon: CheckCircle2, label: 'Delivered' },
  failed: { bg: '#fdecea', fg: '#a42e27', icon: AlertTriangle, label: 'Failed' },
};

export function fmtDateTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function SentFaxes({ faxes, busyId, configured, onView, onRetry, onArchive }: {
  faxes: OutboundFax[];
  busyId: string | null;
  configured: boolean;
  onView: (fax: OutboundFax) => void;
  onRetry: (fax: OutboundFax) => void;
  onArchive: (fax: OutboundFax, archived: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<FaxDeliveryState | ''>('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const needle = query.trim().toLowerCase();
  const archivedCount = faxes.filter(f => f.archived).length;
  const shown = faxes.filter(f =>
    (showArchived || !f.archived) && (!status || faxDeliveryState(f.sentStatus) === status) &&
    (!needle || [f.recipientName, f.recipientOrg, f.regarding, f.toNumber, formatUSFaxNumber(f.toNumber), f.sentByName, f.fileName].join(' ').toLowerCase().includes(needle)),
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;

  return (
    <section>
      <h2>Sent Faxes</h2>
      <div className={styles.filters}>
        <div className={styles.search}>
          <Search size={16} />
          <input type="search" aria-label="Search sent faxes" placeholder="Search recipient, number, subject or sender" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} />
        </div>
        <label>Delivery
          <select style={selectStyle} aria-label="Delivery status" value={status} onChange={e => { setStatus(e.target.value as typeof status); setPage(1); }}>
            <option value="">All statuses</option>
            {Object.entries(delivery).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </select>
        </label>
        {archivedCount > 0 && <label><input type="checkbox" checked={showArchived} onChange={e => { setShowArchived(e.target.checked); setPage(1); }} /> Show archived ({archivedCount})</label>}
      </div>
      {shown.length === 0 ? (
        <div className={styles.empty}>{needle || status ? 'No faxes match these filters.' : archivedCount ? 'Archived faxes are hidden. Select Show archived to see them.' : 'No faxes sent yet.'}</div>
      ) : (
        <>
          <ul className={styles.sentList}>
            {shown.slice(start, start + PAGE_SIZE).map(f => {
              const state = faxDeliveryState(f.sentStatus);
              const { bg, fg, icon: Icon, label } = delivery[state];
              return (
                <li key={f.id}>
                  <details>
                    <summary className={styles.sentSummary}>
                      <span><strong>{f.recipientName}</strong>{f.archived && ' (archived)'}<small className={styles.meta}>{[f.recipientOrg, formatUSFaxNumber(f.toNumber)].filter(Boolean).join(' · ')}</small></span>
                      <span className={styles.sentSubject}><span className={styles.subjectText}>{f.regarding || f.fileName}</span><small className={styles.meta}>{fmtDateTime(f.createdAt)} · {f.sentByName || 'Staff'}</small></span>
                      <span className={styles.delivery} style={{ color: fg, background: bg }}><Icon size={14} /> {label}</span>
                      <ChevronDown aria-hidden="true" size={16} />
                    </summary>
                    <div className={styles.sentDetail}>
                      <dl>
                        <div><dt>Document</dt><dd>{f.fileName} · {f.pages} page{f.pages === 1 ? '' : 's'}{f.includeCover && ' with cover'}</dd></div>
                        <div><dt>{label}</dt><dd>{state === 'failed' ? f.error || 'Delivery failed' : fmtDateTime(state === 'sent' ? f.sentAt : f.queuedAt || f.createdAt)}{f.attempts > 1 && ` · ${f.attempts} attempts`}</dd></div>
                        {f.kind === 'ppot' && f.ppot && <div><dt>PPOT Request</dt><dd>{PPOT_REQUEST_LABEL[f.ppot.requestType]}</dd></div>}
                      </dl>
                      <div className={styles.actions}>
                        <button className={`${btn} ${btnSm}`} onClick={() => onView(f)}><Eye size={14} /> View fax</button>
                        {state === 'failed' && <button className={`${btn} ${btnSm}`} disabled={busyId === f.id || !configured} onClick={() => onRetry(f)}><RotateCw size={14} /> Resend</button>}
                        {state !== 'sending' && <button className={`${btn} ${btnSm}`} disabled={busyId === f.id} onClick={() => onArchive(f, !f.archived)}>{f.archived ? <><ArchiveRestore size={14} /> Restore</> : <><Archive size={14} /> Archive</>}</button>}
                      </div>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
          <div className={styles.pager}>
            <span>{start + 1}–{Math.min(start + PAGE_SIZE, shown.length)} of {shown.length}</span>
            {pages > 1 && <>
              <button disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
              <button disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button>
            </>}
          </div>
        </>
      )}
    </section>
  );
}
