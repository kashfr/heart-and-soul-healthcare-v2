'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { authedFetch } from '@/lib/authedFetch';
import type { EpicChartNoteSummary, EpicImportReceipt } from '@/lib/epicChart';
import { noteText } from '@/lib/epicNoteText';

async function get(url: string) {
  const response = await authedFetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('Epic records could not be loaded.');
  return response.json();
}

function NoteBody({ url }: { url: string }) {
  const [body, setBody] = useState('Loading note…');
  useEffect(() => {
    let active = true;
    get(url).then(data => {
      if (active) setBody((data.format === 'text/html' ? noteText(data.body) : data.body) || 'This note has no visible text.');
    }).catch(() => { if (active) setBody('Unable to open this note. Close and reopen it to retry.'); });
    return () => { active = false; };
  }, [url]);
  return <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{body}</div>;
}

export default function EpicChartRecords({ chartId, canImport }: { chartId: string; canImport: boolean }) {
  const endpoint = '/api/admin/clients/' + encodeURIComponent(chartId) + '/epic-notes';
  const [notes, setNotes] = useState<EpicChartNoteSummary[]>([]);
  const [status, setStatus] = useState('Loading records…');
  const [imports, setImports] = useState<EpicImportReceipt[]>([]);
  const [open, setOpen] = useState('');
  useEffect(() => {
    let active = true;
    get(endpoint).then(data => {
      if (!active) return;
      const sorted = (data.notes as EpicChartNoteSummary[]).sort((a, b) => b.documentDate.localeCompare(a.documentDate) || b.filedAt.localeCompare(a.filedAt) || a.title.localeCompare(b.title));
      setNotes(sorted);
      setImports(data.imports ?? []);
      const last = data.lastImport;
      setStatus(last ? 'Last import: ' + new Date(last.filedAt).toLocaleString() + ' · ' + last.added + ' new · ' + last.alreadyFiled + ' already filed' +
        (last.omitted ? ' · ' + last.omitted + ' unavailable or unsupported' : '') : 'No Epic notes filed.');
    }).catch(() => { if (active) setStatus('Unable to load Epic records.'); });
    return () => { active = false; };
  }, [endpoint]);
  return (
    <section aria-label="Epic clinical records" style={{ marginBottom: '1.5rem' }}>
      <h3>Outside records from Epic</h3>
      <p role="status">{status}</p>
      {canImport && <Link href={'/admin/epic-notes?destination=' + encodeURIComponent(chartId)}>Import Epic notes into this chart</Link>}
      {canImport && imports.length > 0 && (
        <details>
          <summary>Recent imports</summary>
          <ol>
            {imports.map(receipt => (
              <li key={receipt.id}>
                {new Date(receipt.filedAt).toLocaleString()}{receipt.filedBy && ' · ' + receipt.filedBy}
                {' · '}{receipt.added} new · {receipt.alreadyFiled} already filed · {receipt.omitted} unavailable or unsupported
              </li>
            ))}
          </ol>
        </details>
      )}
      {notes.map(n => (
        <details key={n.id} open={open === n.id} onToggle={e => {
          if (e.currentTarget.open) setOpen(n.id);
          else setOpen(current => current === n.id ? '' : current);
        }}>
          <summary>{n.title}{n.documentDate && ' · ' + n.documentDate.slice(0, 10)}</summary>
          <p>Epic test environment · Filed by {n.filedBy} on {new Date(n.filedAt).toLocaleString()}</p>
          {open === n.id && <NoteBody url={endpoint + '?note=' + n.id} />}
        </details>
      ))}
    </section>
  );
}
