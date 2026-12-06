'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { authedFetch } from '@/lib/authedFetch';
import { EPIC_BASE, EPIC_NOTES_PATH, FHIR_BASE, sampleNotes, type CamilaNote } from '@/lib/camilaNotes';
import { noteText } from '@/lib/epicNoteText';
import { epicTrainingEnabled, validChartId } from '@/lib/epicChart';
import styles from './notes.module.css';

type Config = { destination?: string; clientId: string; redirectUri: string };
type DisplayNote = Omit<CamilaNote, 'text'> & { text: string | null };
type LiveNote = Omit<DisplayNote, 'text'> & { html: string | null };
const transactionKey = 'epic-camila-pkce';

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function EpicNotesViewer(config: Config) {
  const { user } = useAuth();
  return user ? <Viewer key={user.uid} uid={user.uid} {...config} /> : null;
}

function Viewer({ uid, clientId, redirectUri, destination }: Config & { uid: string }) {
  const [notes, setNotes] = useState<DisplayNote[]>(sampleNotes);
  const [selected, setSelected] = useState(sampleNotes[0].id);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [returning, setReturning] = useState(false);
  const importing = destination !== undefined;
  const canImport = epicTrainingEnabled && (destination === 'new' || validChartId(destination));
  const handled = useRef(false);

  async function connect() {
    setError('');
    setBusy(true);
    try {
      if (redirectUri !== window.location.origin + EPIC_NOTES_PATH) {
        throw new Error('The configured Epic redirect URI must match this page’s address.');
      }
      if (importing && !canImport) throw new Error('This chart import is unavailable.');
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const state = crypto.randomUUID();
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      sessionStorage.setItem(transactionKey, JSON.stringify({ verifier, state, uid, created: Date.now(), ...(importing ? { operation: 'file', chartId: destination === 'new' ? null : destination } : {}) }));
      const url = new URL(EPIC_BASE + '/oauth2/authorize');
      url.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirectUri, aud: FHIR_BASE,
        scope: 'launch/patient patient/Patient.read patient/DocumentReference.read patient/Binary.read',
        code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(digest)), state,
      }).toString();
      window.location.assign(url.href);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Epic sign-in.');
      setBusy(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (handled.current || (!params.has('code') && !params.has('error'))) return;
    handled.current = true;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    async function finish() {
      setBusy(true);
      try {
        const saved = sessionStorage.getItem(transactionKey);
        sessionStorage.removeItem(transactionKey);
        const transaction = saved ? JSON.parse(saved) : null;
        if (!transaction || transaction.uid !== uid || !transaction.state || params.get('state') !== transaction.state ||
            Date.now() - transaction.created > 15 * 60_000) throw new Error('This sign-in expired or did not match this tab. Connect again.');
        if (transaction.operation === 'file') setReturning(true);
        if (params.has('error')) throw new Error('Epic sign-in was canceled or declined. Connect again when ready.');
        const response = await authedFetch('/api/admin/epic-notes', {
          method: 'POST', cache: 'no-store', body: JSON.stringify({ code: params.get('code'), verifier: transaction.verifier,
            operation: transaction.operation, chartId: transaction.chartId }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to load notes from Epic.');
        if (transaction.operation === 'file') {
          if (!validChartId(result.chartId)) throw new Error('Epic did not return a saved chart.');
          window.location.replace('/admin/clients/' + result.chartId + '?tab=documents');
          return;
        }
        const loaded = (result.notes as LiveNote[]).map(({ id, title, html }) => ({
          id, title, text: html === null ? null : noteText(html),
        }));
        setNotes(loaded);
        setSelected(loaded[0]?.id ?? '');
        setLive(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to connect to Epic.');
      } finally {
        setBusy(false);
      }
    }
    void finish();
  }, [uid]);

  if (importing || returning) {
    return (
      <main className={styles.page}>
        <h1>Import clinical notes from Epic</h1>
        <p>{destination === 'new' ? 'File notes in the linked training chart, or create a chart from the patient’s Epic identity.' :
          returning ? 'Returning to the client’s Documents tab.' : 'Epic must confirm the name and birth date on the selected client chart.'}</p>
        {error && <p role="alert">{error}</p>}
        {busy ? <p role="status">Connecting to Epic…</p> : importing && canImport && clientId && redirectUri ?
          <button className={styles.connect} onClick={connect}>Connect and import notes</button> :
          !error && <p>Epic import is unavailable for this session.</p>}
        <p><Link href={destination && destination !== 'new' && validChartId(destination) ? '/admin/clients/' + destination + '?tab=documents' : '/admin/clients'}>Back to Clients</Link></p>
      </main>
    );
  }
  const note = notes.find(item => item.id === selected);
  return (
    <main className={styles.page}>
      <h1>Epic clinical notes</h1>
      <p>Camila Lopez · {live ? 'Retrieved from Epic’s test environment' : 'Saved sample from Epic’s test environment'}</p>
      {clientId && redirectUri
        ? <button className={styles.connect} disabled={busy} onClick={connect}>{busy ? 'Connecting to Epic…' : live ? 'Reload from Epic' : 'Connect to Epic'}</button>
        : <p className={styles.hint}>Live sign-in requires the Epic test app’s client ID and registered redirect URI.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notes.length === 0 ? <p>Epic returned none of Camila’s six demo notes.</p> :
        <div className={styles.workspace}>
          <nav className={styles.list} aria-label="Camila’s clinical notes">
            <h2>Clinical notes ({notes.length})</h2>
            {notes.map(item => (
              <button key={item.id} onClick={() => setSelected(item.id)} aria-current={selected === item.id ? 'true' : undefined}>{item.title}</button>
            ))}
          </nav>
          {note && <article className={styles.document} aria-label={note.title}>
            <h2>{note.title}</h2>
            <div>{note.text ?? 'Epic listed this note, but its contents could not be retrieved. Use Reload from Epic to retry.'}</div>
            {note.text === '' && <p>This document contains no visible text.</p>}
          </article>}
        </div>}
    </main>
  );
}
