'use client';
import { isAssistantRole, roleLabel } from '@/lib/roles';
import { PROGRAMS } from '@/lib/programs';

import type { AssistantClientGrant, AssistantClientsSettings } from '@/lib/assistantClientAccess';

const muted = { color: '#5c6b7a', fontSize: 13 } as const;
const check = { display: 'flex', gap: 8, alignItems: 'center' } as const;

export function AssistantClientAccessSettings({ value, staff, onChange, fieldId, error }: {
  value: AssistantClientsSettings;
  staff: Array<{ uid: string; displayName: string; role: string }>;
  onChange: (value: AssistantClientsSettings) => void;
  /** DOM id the page escorts to when a grant has no client group chosen. */
  fieldId?: string;
  error?: string;
}) {
  const assistants = staff.filter((person) => isAssistantRole(person.role));
  function update(uid: string, grant: AssistantClientGrant | null) {
    onChange({ grants: [...value.grants.filter((g) => g.uid !== uid), ...(grant ? [grant] : [])] });
  }
  function toggleProgram(grant: AssistantClientGrant, id: string, on: boolean) {
    const picked = on ? [...grant.programs, id] : grant.programs.filter((p) => p !== id);
    // Kept in programs.ts order so the saved list is stable.
    update(grant.uid, { ...grant, scope: 'programs', programs: PROGRAMS.map((p) => p.id).filter((p) => picked.includes(p)) });
  }
  return <div id={fieldId}>
    <p style={{ color: '#5c6b7a', fontSize: 14, marginBottom: 16 }}>
      Give individual assistants and virtual assistants the client roster and dashboard. Choose which client
      groups each one sees (any number of them, or All Clients), then enable editing and uploads as needed;
      with editing on, an assistant maintains client records the way staff do. Save settings to apply changes.
      Deleting anything, dollar amounts and billing rates, clinical charting, medication orders, the Activity
      Log, and staff permissions remain restricted. New clients in a chosen group are included automatically.
    </p>
    {assistants.map((person) => {
      const grant = value.grants.find((g) => g.uid === person.uid);
      const missing = !!grant && grant.scope !== 'all' && grant.programs.length === 0;
      return <div key={person.uid} style={{ border: `1px solid ${missing && error ? '#c0392b' : '#e2e8f0'}`, borderRadius: 8, padding: 16, marginBottom: 10 }}>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 600 }}>
          <input type="checkbox" checked={!!grant} onChange={(e) => update(person.uid, e.target.checked
            ? { uid: person.uid, scope: 'programs', programs: [], editInfo: false, uploadDocuments: false } : null)} />
          {person.displayName}
          <span style={{ ...muted, fontWeight: 400 }}>{roleLabel(person.role)}</span>
        </label>
        {grant && <>
          <fieldset aria-label={`Client groups for ${person.displayName}`} style={{ border: 'none', padding: 0, margin: '14px 0 0' }}>
            <legend style={{ fontSize: 13, fontWeight: 600, color: '#2c3e50', padding: 0, marginBottom: 8 }}>Client groups</legend>
            <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={check}><input type="checkbox" checked={grant.scope === 'all'}
                onChange={(e) => update(person.uid, { ...grant, scope: e.target.checked ? 'all' : 'programs', programs: [] })} />All Clients</label>
              <span aria-hidden="true" style={{ width: 1, height: 18, background: '#cbd5e1' }} />
              {PROGRAMS.map((p) => (
                <label key={p.id} title={p.full} style={{ ...check, opacity: grant.scope === 'all' ? 0.6 : 1 }}>
                  <input type="checkbox" disabled={grant.scope === 'all'}
                    checked={grant.scope === 'all' || grant.programs.includes(p.id)}
                    onChange={(e) => toggleProgram(grant, p.id, e.target.checked)} />{p.label}</label>
              ))}
            </div>
            {missing && <p role={error ? 'alert' : undefined} style={{ color: error ? '#c0392b' : '#5c6b7a', fontSize: 13, margin: '8px 0 0' }}>
              Choose All Clients or at least one client group.
            </p>}
          </fieldset>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
            <label style={check}><input type="checkbox" checked={grant.editInfo}
              onChange={(e) => update(person.uid, { ...grant, editInfo: e.target.checked })} />Edit client information</label>
            <label style={check}><input type="checkbox" checked={grant.uploadDocuments}
              onChange={(e) => update(person.uid, { ...grant, uploadDocuments: e.target.checked })} />Upload documents</label>
            <span style={muted}>Viewing client information and documents is included.</span>
          </div>
        </>}
      </div>;
    })}
    {assistants.length === 0 && <p>No active assistants available, or the staff list could not be loaded.</p>}
  </div>;
}
