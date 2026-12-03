'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authedFetch } from '@/lib/authedFetch';
import type { SubmissionSearchResult } from '@/lib/submissionListSearch';
import type { SubmissionSummary } from '@/lib/submissions';

type DateKey = 'submittedAt' | 'archivedAt' | 'nurseArchivedAt' | 'cosignedAt';
type WireRow = Omit<SubmissionSummary, DateKey> & Record<DateKey, string | null>;
type SearchReply = { rows: WireRow[]; index?: SubmissionSearchResult; pageSize?: number };
type Search = { key: string; index: SubmissionSearchResult; pageSize: number };

function asDate(value: string | null) { return value ? new Date(value) : null; }
function asRow(row: WireRow): SubmissionSummary {
  return { ...row, submittedAt: asDate(row.submittedAt), archivedAt: asDate(row.archivedAt),
    nurseArchivedAt: asDate(row.nurseArchivedAt), cosignedAt: asDate(row.cosignedAt) };
}

async function requestPage(body: object, signal?: AbortSignal) {
  return authedFetch('/api/admin/submissions/search', { method: 'POST', body: JSON.stringify(body), signal });
}
async function readReply(response: Response): Promise<SearchReply> {
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'Could not load submissions.');
  return response.json();
}

export function useSubmissionPages(query: string, page: number, enabled: boolean, target?: string) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const key = JSON.stringify([target, query, revision]);
  const pageKey = JSON.stringify([key, page]);
  const search = useRef<Search | null>(null);
  const [result, setResult] = useState<{ pageKey: string; rows: SubmissionSummary[]; search: Search } | null>(null);
  const [failure, setFailure] = useState<{ pageKey: string; message: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      let current = search.current;
      let response: Response | undefined;
      if (current?.key === key) {
        const last = Math.max(1, Math.ceil(current.index.ids.length / current.pageSize));
        const offset = (Math.min(page, last) - 1) * current.pageSize;
        response = await requestPage({ ids: current.index.ids.slice(offset, offset + current.pageSize), target }, signal);
      }
      if (!response || response.status === 409) {
        response = await requestPage({ query, page, target }, signal);
      }
      const reply = await readReply(response);
      if (signal.aborted) return;
      if (reply.index && reply.pageSize) {
        current = { key, index: reply.index, pageSize: reply.pageSize };
        search.current = current;
      }
      if (!current || current.key !== key) throw new Error('Incomplete submissions list.');
      setFailure(null);
      setResult({ pageKey, rows: reply.rows.map(asRow), search: current });
    }
    void load().catch((error: Error) => {
      if (!signal.aborted) setFailure({ pageKey, message: error.message });
    });
    return () => controller.abort();
  }, [enabled, key, pageKey, query, page, target]);

  const current = result?.pageKey === pageKey && enabled ? result : null;
  const error = failure?.pageKey === pageKey ? failure.message : null;
  return { index: enabled && result?.search.key === key ? result.search.index : null,
    rows: current?.rows, pageSize: current?.search.pageSize ?? result?.search.pageSize,
    loading: !current && !error, error, refresh };
}
