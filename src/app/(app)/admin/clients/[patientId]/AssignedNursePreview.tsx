'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { btn, btnSm } from '@/components/buttons';
import { useViewAs, type ViewAsTarget } from '@/components/ImpersonationProvider';
import { getUserProfile } from '@/lib/auth';

import { withSelectChevron } from '@/lib/selectChevron';

const selectStyle = withSelectChevron({ border: '1px solid #c9d7e3', borderRadius: 6, padding: '6px 8px', color: '#18324a' });

export default function AssignedNursePreview({ assignedIds }: { assignedIds?: string[] }) {
  const { startViewAs } = useViewAs();
  const [choices, setChoices] = useState<ViewAsTarget[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const rows = await Promise.all((assignedIds || []).map(async uid => {
        const profile = await getUserProfile(uid);
        if (profile?.role !== 'nurse' || profile.active === false) return [];
        return [{ uid, displayName: profile.displayName || profile.email, credential: profile.credential || null, role: profile.role }];
      }));
      setChoices(rows.flat());
    } catch {
      setError('Could not load the assigned nurses. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const choose = async (nurse: ViewAsTarget) => {
    setBusy(true);
    setError('');
    try {
      await startViewAs(nurse);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not start the audited preview. Try again.');
      setBusy(false);
    }
  };
  return <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
    {choices === null ? <button className={`${btn} ${btnSm}`} disabled={busy} onClick={load}>
      <Eye size={14} /> {busy ? 'Loading nurses…' : 'View as nurse'}
    </button> : <>
      {choices.length ? <label>View as nurse{' '}
        <select style={selectStyle} aria-label="Assigned nurse" disabled={busy} value="" onChange={e => {
          const nurse = choices.find(n => n.uid === e.target.value);
          if (nurse) void choose(nurse);
        }}>
          <option value="">Choose an assigned nurse</option>
          {choices.map(n => <option key={n.uid} value={n.uid}>{[n.displayName, n.credential].filter(Boolean).join(', ')}</option>)}
        </select>
      </label> : <span>No active nurses assigned.</span>}
      <button className={`${btn} ${btnSm}`} disabled={busy} onClick={() => { setChoices(null); setError(''); }}>Cancel</button>
    </>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
