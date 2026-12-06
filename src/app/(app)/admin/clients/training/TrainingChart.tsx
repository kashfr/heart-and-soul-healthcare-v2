'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthGuard } from '@/components/AuthGuard';
import { useEffectiveUser } from '@/components/AuthProvider';
import { btn, btnPrimary } from '@/components/buttons';
import { authedFetch } from '@/lib/authedFetch';
import { trainingPatient, type FiledTrainingSummary, type TrainingDischargeSummary } from '@/lib/dischargeSummaryTraining';
import styles from './training.module.css';

const endpoint = '/api/training/discharge-summary';

async function requestChart<T>(url: string, method = 'GET'): Promise<T> {
  const response = await authedFetch(url, { method, cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The training chart is unavailable.');
  return data;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Could not reach the training chart. Please try again.';
}

function Summary({ summary }: { summary: TrainingDischargeSummary }) {
  return (
    <article className={styles.summary}>
      <h3>Discharge summary</h3>
      <p>{summary.patientName} · {summary.recordNumber}</p>
      <p>{summary.source} · Discharged {summary.dischargeDate}</p>
      <p>{summary.status} · Signed by {summary.signedBy}</p>
      <div className={styles.body}>{summary.body}</div>
    </article>
  );
}

function TrainingChart() {
  const [filed, setFiled] = useState<FiledTrainingSummary | null>(null);
  const [preview, setPreview] = useState<TrainingDischargeSummary | null>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    requestChart<{ filed: FiledTrainingSummary | null }>(endpoint).then(data => {
      if (active) { setFiled(data.filed); setReady(true); }
    }).catch(error => { if (active) setError(errorMessage(error)); });
    return () => { active = false; };
  }, [attempt]);

  async function pull() {
    setBusy(true);
    setError('');
    try {
      const { summary } = await requestChart<{ summary: TrainingDischargeSummary }>(endpoint + '?source=hospital');
      if (summary.patientId !== trainingPatient.id || summary.recordNumber !== trainingPatient.recordNumber) {
        throw new Error('The hospital document belongs to a different chart.');
      }
      setPreview(summary);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { filed } = await requestChart<{ filed: FiledTrainingSummary }>(endpoint, 'PUT');
      setFiled(filed);
      setPreview(null);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <Link href="/admin/clients">Back to Clients</Link>
      <header>
        <p className={styles.label}>Training chart · Fictional patient</p>
        <h1>{trainingPatient.name}</h1>
        <p>Record {trainingPatient.recordNumber} · Each staff member has a personal practice copy.</p>
      </header>
      <section className={styles.panel} aria-labelledby="documents-title">
        <h2 id="documents-title">Chart documents</h2>
        {error && <p role="alert">{error}</p>}
        {!ready && (error
          ? <button className={btn} onClick={() => { setError(''); setAttempt(a => a + 1); }}>Retry loading chart</button>
          : <p role="status">Loading chart documents…</p>)}
        {ready && (filed ? (
          <>
            <p role="status">Saved to training chart · {new Date(filed.savedAt).toLocaleString()}</p>
            <details className={styles.saved}>
              <summary>View saved discharge summary</summary>
              <Summary summary={filed.summary} />
            </details>
          </>
        ) : preview ? (
          <>
            <p>Review the hospital summary before saving it to this training chart.</p>
            <Summary summary={preview} />
            <div className={styles.actions}>
              <button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save to training chart'}</button>
              <button className={btn} disabled={busy} onClick={() => { setPreview(null); setError(''); }}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            <p>No discharge summary has been saved.</p>
            <button className={btnPrimary} disabled={busy} onClick={pull}>{busy ? 'Retrieving…' : 'Pull test discharge summary'}</button>
          </>
        ))}
      </section>
    </main>
  );
}

export default function TrainingChartPage() {
  const { uid, isViewingAs } = useEffectiveUser();
  return (
    <AuthGuard allow={['nurse', 'supervisor', 'admin']}>
      {isViewingAs ? <p>Exit View As to open your personal training chart.</p> : uid && <TrainingChart key={uid} />}
    </AuthGuard>
  );
}
