'use client';

import RosterIdentity from '@/components/RosterIdentity';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { backdropDismiss } from '@/lib/backdropDismiss';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { btn, btnDanger, btnPrimary, btnSm } from '@/components/buttons';
import { Search, X, Plus, Pencil, Trash2, Mail, Phone, ChevronDown } from 'lucide-react';
import styles from './Agencies.module.css';
import { authedFetch } from '@/lib/authedFetch';
import { formatUSPhone, isValidUSPhone } from '@/lib/phone';
import { applyFieldErrors, FieldError, FIELD_ERROR_STYLE } from '@/lib/formEscort';

type AgencyField = 'name' | 'email' | 'phone';
const AGENCY_FIELD_ORDER: readonly AgencyField[] = ['name', 'email', 'phone'];
const agencyFieldId = (k: AgencyField) => `agency-form-${k}`;
const AGENCY_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
import { GA_COUNTIES, GAPP_SERVICES, SERVICE_SHORT, normalizeCounty, type GappServiceKey } from '@/lib/georgia';

interface PartnerAgency {
  id: string;
  name: string;
  email: string;
  phone: string;
  contactName: string;
  notes: string;
  counties: string[];
  services: GappServiceKey[];
  shareCount: number;
  lastSharedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

type EditTarget = PartnerAgency | 'new' | null;

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function AgenciesPage() {
  const [agencies, setAgencies] = useState<PartnerAgency[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<EditTarget>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authedFetch('/api/admin/agencies');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${res.status}).`);
      }
      const data = await res.json();
      setAgencies(data.agencies ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load agencies.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return agencies;
    return agencies.filter((a) =>
      `${a.name} ${a.email} ${a.contactName} ${a.phone} ${(a.counties ?? []).join(' ')}`
        .toLowerCase()
        .includes(needle)
    );
  }, [agencies, q]);

  const remove = async (a: PartnerAgency) => {
    if (!confirm(`Remove ${a.name} from your agency directory? Past shares are unaffected.`)) return;
    try {
      const res = await authedFetch(`/api/admin/agencies/${a.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${res.status}).`);
      }
      setAgencies((prev) => prev.filter((x) => x.id !== a.id));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not remove agency.');
    }
  };

  const onSaved = (saved: PartnerAgency) => {
    setAgencies((prev) => {
      const exists = prev.some((a) => a.id === saved.id);
      const next = exists ? prev.map((a) => (a.id === saved.id ? saved : a)) : [...prev, saved];
      return next.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    });
    setEditing(null);
  };

  return (
    <div className={styles.page}>
      <div className={`portal-page-width ${styles.directory}`}>
        <header className={styles.header}>
          <h1>Agencies</h1>
          <button onClick={() => setEditing('new')} className={btnPrimary}>
            <Plus size={16} /> Add Agency
          </button>
        </header>
        <div className={styles.toolbar}>
          <div className={styles.search}>
            <Search size={16} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)}
              aria-label="Search agencies" placeholder="Search by agency, contact, email, phone or county" />
            {q && <button onClick={() => setQ('')} aria-label="Clear search"><X size={16} /></button>}
          </div>
        </div>

        {loading ? (
          <PortalLoadingPanel label="Loading agencies…" />
        ) : error ? (
          <div style={{ ...emptyStyle, color: '#b3261e' }}>
            {error}
            <div style={{ marginTop: 12 }}>
              <button onClick={load} className={btn}>Try Again</button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div style={emptyStyle}>
            {q ? 'No agencies match your search.' : 'No partner agencies yet. Add one, or share a referral and it will be saved here automatically.'}
          </div>
        ) : (
          <ul className={styles.list} aria-label="Partner agencies">
            {filtered.map((agency, index) => (
              <AgencyRow key={agency.id} agency={agency} position={index + 1} onEdit={() => setEditing(agency)} onRemove={() => remove(agency)} />
            ))}
          </ul>
        )}
      </div>

      {editing && (
        <AgencyForm
          agency={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}

function AgencyRow({ agency, position, onEdit, onRemove }: { agency: PartnerAgency; position: number; onEdit: () => void; onRemove: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const counties = agency.counties ?? [];
  const services = (agency.services ?? []).map(key => SERVICE_SHORT[key]);
  const coverage = [...services, counties.length ? countyCountLabel(counties.length) : 'No counties on file'].join(' · ');
  const detailsId = `agency-details-${agency.id}`;
  return (
    <li>
      <div className={styles.row}>
        <button className={styles.identity} onClick={onEdit} aria-label={`Edit ${agency.name}`} title={agency.name}>
          <RosterIdentity position={position}>
            <strong>{agency.name}</strong>
            <small>{coverage}</small>
          </RosterIdentity>
        </button>
        <div className={styles.contact}>
          {agency.email && <a href={`mailto:${agency.email}`} aria-label={`Email ${agency.name}`} title={agency.email}>
            <Mail size={15} /><span>{agency.email}</span>
          </a>}
          {agency.phone && <a href={`tel:${agency.phone}`} aria-label={`Call ${agency.name}`} title={formatUSPhone(agency.phone)}>
            <Phone size={15} /><span>{formatUSPhone(agency.phone)}</span>
          </a>}
        </div>
        <div className={styles.shares}>
          <span>{agency.shareCount} {agency.shareCount === 1 ? 'share' : 'shares'}</span>
          <small>{agency.lastSharedAt ? formatDate(agency.lastSharedAt) : 'Never shared'}</small>
        </div>
        <button className={styles.toggle} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
          aria-controls={detailsId} aria-label={`Details for ${agency.name}`}>
          <span>Details</span><ChevronDown size={16} />
        </button>
      </div>
      <div id={detailsId} hidden={!expanded} className={styles.details}>
        <strong>{agency.name}</strong>
        <dl>
          <dt>Contact</dt><dd>{agency.contactName || '—'}</dd>
          <dt>Email</dt><dd>{agency.email ? <a href={`mailto:${agency.email}`}>{agency.email}</a> : '—'}</dd>
          <dt>Phone</dt><dd>{agency.phone ? <a href={`tel:${agency.phone}`}>{formatUSPhone(agency.phone)}</a> : '—'}</dd>
          <dt>Services</dt><dd>{services.join(', ') || '—'}</dd>
          <dt>Counties</dt><dd>{counties.join(', ') || 'None on file'}</dd>
          <dt>Shares</dt><dd>{agency.shareCount}{agency.lastSharedAt && ` · Last shared ${formatDate(agency.lastSharedAt)}`}</dd>
          {agency.notes && <><dt>Notes</dt><dd>{agency.notes}</dd></>}
        </dl>
        <div className={styles.actions}>
          <button onClick={onEdit} className={`${btn} ${btnSm}`}><Pencil size={14} /> Edit agency</button>
          <button onClick={onRemove} className={`${btnDanger} ${btnSm}`}><Trash2 size={14} /> Remove</button>
        </div>
      </div>
    </li>
  );
}

/** "19 counties" / "1 county" — shared by the list line and the edit form so the
 *  two never disagree on how coverage is counted. */
function countyCountLabel(n: number): string {
  return `${n} ${n === 1 ? 'county' : 'counties'}`;
}

function AgencyForm({
  agency,
  onClose,
  onSaved,
}: {
  agency: PartnerAgency | null;
  onClose: () => void;
  onSaved: (a: PartnerAgency) => void;
}) {
  const [name, setName] = useState(agency?.name ?? '');
  const [email, setEmail] = useState(agency?.email ?? '');
  // Normalize the seeded value so legacy entries (e.g. "+1 (470) 249-1083")
  // display cleanly on open and persist normalized on save.
  const [phone, setPhone] = useState(formatUSPhone(agency?.phone ?? ''));
  const [contactName, setContactName] = useState(agency?.contactName ?? '');
  const [notes, setNotes] = useState(agency?.notes ?? '');
  const [counties, setCounties] = useState<string[]>(agency?.counties ?? []);
  const [countyInput, setCountyInput] = useState('');
  const [services, setServices] = useState<string[]>(agency?.services ?? []);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AgencyField, string>>>({});
  const clearFieldError = (k: AgencyField) => {
    if (fieldErrors[k]) setFieldErrors((prev) => ({ ...prev, [k]: undefined }));
  };

  const addCounty = () => {
    const c = normalizeCounty(countyInput);
    if (!c) {
      if (countyInput.trim()) setErr(`"${countyInput.trim()}" isn't a Georgia county.`);
      return;
    }
    setCounties((prev) => (prev.includes(c) ? prev : [...prev, c].sort()));
    setCountyInput('');
    setErr(null);
  };
  const removeCounty = (c: string) => setCounties((prev) => prev.filter((x) => x !== c));
  const toggleService = (key: GappServiceKey) =>
    setServices((prev) => (prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]));

  const submit = async () => {
    if (saving) return;
    setErr(null);
    const errs: Partial<Record<AgencyField, string>> = {};
    if (!name.trim()) errs.name = 'Enter the agency name.';
    if (!email.trim()) errs.email = 'Enter the agency email.';
    else if (!AGENCY_EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address, like intake@agency.org.';
    if (phone.trim() && !isValidUSPhone(phone)) errs.phone = 'Enter a 10-digit US phone number, or leave it blank.';
    if (!applyFieldErrors(errs, AGENCY_FIELD_ORDER, setFieldErrors, agencyFieldId)) return;
    setSaving(true);
    try {
      const body = {
        name: name.trim(), email: email.trim(), phone: phone.trim(),
        contactName: contactName.trim(), notes: notes.trim(),
        counties, services,
      };
      const res = await authedFetch(
        agency ? `/api/admin/agencies/${agency.id}` : '/api/admin/agencies',
        { method: agency ? 'PATCH' : 'POST', body: JSON.stringify(body) }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
      onSaved(data.agency);
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : 'Could not save the agency. Please try again.';
      if (/email/i.test(message)) applyFieldErrors({ email: message }, AGENCY_FIELD_ORDER, setFieldErrors, agencyFieldId);
      else if (/agency name/i.test(message)) applyFieldErrors({ name: message }, AGENCY_FIELD_ORDER, setFieldErrors, agencyFieldId);
      else setErr(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={backdropStyle} {...backdropDismiss(onClose)}>
      <div style={modalStyle} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div style={modalHeaderStyle}>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#2c3e50' }}>
            {agency ? 'Edit Agency' : 'Add Agency'}
          </div>
          <button onClick={onClose} style={closeBtnStyle} aria-label="Close"><X size={18} /></button>
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }} className={styles.modalBody}>
          <Field label="Agency name *" id={agencyFieldId('name')} error={fieldErrors.name}>
            <input value={name} onChange={(e) => { setName(e.target.value); clearFieldError('name'); }} style={{ ...inp, ...(fieldErrors.name ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.name} autoFocus />
          </Field>
          <Field label="Email *" id={agencyFieldId('email')} error={fieldErrors.email}>
            <input value={email} onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }} type="email" style={{ ...inp, ...(fieldErrors.email ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.email} />
          </Field>
          <div style={{ display: 'flex', gap: 12 }} className={styles.formRow}>
            <Field label="Phone" id={agencyFieldId('phone')} error={fieldErrors.phone}>
              <input type="tel" value={phone} onChange={(e) => { setPhone(formatUSPhone(e.target.value)); clearFieldError('phone'); }} placeholder="(XXX) XXX-XXXX" style={{ ...inp, ...(fieldErrors.phone ? FIELD_ERROR_STYLE : null) }} aria-invalid={!!fieldErrors.phone} />
            </Field>
            <Field label="Contact person"><input value={contactName} onChange={(e) => setContactName(e.target.value)} style={inp} /></Field>
          </div>

          <Field label="Services offered (GAPP)">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, paddingTop: 2 }}>
              {GAPP_SERVICES.map((s) => (
                <label key={s.key} style={serviceCheckStyle}>
                  <input
                    type="checkbox"
                    checked={services.includes(s.key)}
                    onChange={() => toggleService(s.key)}
                  />
                  {s.label}
                </label>
              ))}
            </div>
          </Field>

          <Field
            label="Service area (Georgia counties)"
            hint={counties.length > 0 ? countyCountLabel(counties.length) : undefined}
          >
            {counties.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {counties.map((c) => (
                  <span key={c} style={countyChipStyle}>
                    {c}
                    <button
                      type="button"
                      onClick={() => removeCounty(c)}
                      style={chipRemoveStyle}
                      aria-label={`Remove ${c}`}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={countyInput}
                onChange={(e) => setCountyInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCounty(); } }}
                placeholder="Type a county, e.g. DeKalb"
                style={{ ...inp, flex: 1 }}
                list="ga-county-options"
                autoComplete="off"
              />
              <datalist id="ga-county-options">
                {GA_COUNTIES.filter((c) => !counties.includes(c)).map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <button type="button" onClick={addCounty} className={btn}>
                <Plus size={14} /> Add
              </button>
            </div>
          </Field>

          <Field label="Notes"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} style={{ ...inp, resize: 'vertical' }} /></Field>
          {err && <div role="alert" style={{ color: '#b3261e', fontSize: 13, fontWeight: 600 }}>{err}</div>}
        </div>
        <div style={modalFooterStyle}>
          <button onClick={onClose} className={btn}>Cancel</button>
          <button
            onClick={submit}
            disabled={saving}
            className={btnPrimary}
          >
            {saving ? 'Saving…' : agency ? 'Save Changes' : 'Add Agency'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
  id,
  error,
}: {
  label: string;
  /** Optional right-aligned counter/annotation, e.g. "19 counties". */
  hint?: string;
  children: React.ReactNode;
  id?: string;
  error?: string;
}) {
  return (
    <label id={id} style={{ display: 'block', flex: 1 }}>
      <span style={fieldLabelRowStyle}>
        <span>{label}</span>
        {hint && <span style={fieldHintStyle}>{hint}</span>}
      </span>
      {children}
      <FieldError message={error} />
    </label>
  );
}

const emptyStyle: React.CSSProperties = { textAlign: 'center', padding: '60px 24px', background: 'white', border: '1px solid #e5e7eb', borderRadius: 10, color: '#5c6b7a', fontSize: 14 };
const fieldLabelRowStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8,
  fontSize: 12, color: '#5c6b7a', marginBottom: 4, fontWeight: 600,
};
const fieldHintStyle: React.CSSProperties = {
  fontWeight: 700, color: '#1a3a5c', whiteSpace: 'nowrap',
};
const serviceCheckStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, color: '#374151',
  cursor: 'pointer', fontWeight: 400,
};
const countyChipStyle: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, background: '#eef5ff', color: '#1a3a5c',
  border: '1px solid #d6e4f7', borderRadius: 999, padding: '3px 6px 3px 10px', fontSize: 12.5, fontWeight: 600,
};
const chipRemoveStyle: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'transparent',
  border: 'none', color: '#5c7aa3', cursor: 'pointer', padding: 0,
};
const backdropStyle: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 };
const modalStyle: React.CSSProperties = { background: 'white', borderRadius: 12, width: '100%', maxWidth: 520, maxHeight: '88vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' };
const modalHeaderStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid #e5e7eb' };
const modalFooterStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, padding: '14px 20px', borderTop: '1px solid #e5e7eb' };
const closeBtnStyle: React.CSSProperties = { background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'inline-flex' };
const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #d1d5db', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'inherit', color: '#111827' };
