import { Phone } from 'lucide-react';

/**
 * The client's own numbers, always visible under the name (never inside the
 * collapsed profile) and tap-to-call on a phone. Says so when none is on file
 * so the gap gets noticed and filled through Edit Client.
 */
export function ClientPhones({ primary, secondary }: { primary?: string; secondary?: string }) {
  const nums = [
    { label: 'Primary', value: primary?.trim() },
    { label: 'Secondary', value: secondary?.trim() },
  ].filter((n): n is { label: string; value: string } => !!n.value);
  if (nums.length === 0) {
    return (
      <div style={phoneLineStyle}>
        <Phone size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span style={{ color: '#8a949e' }}>No phone number on file</span>
      </div>
    );
  }
  return (
    <div style={phoneLineStyle}>
      <Phone size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
      {nums.map((n) => (
        <span key={n.label} style={{ whiteSpace: 'nowrap', marginRight: 10 }}>
          {nums.length > 1 && <span style={{ color: '#8a949e' }}>{n.label} </span>}
          <a href={`tel:${n.value.replace(/[^\d+]/g, '')}`} style={phoneLinkStyle}>{n.value}</a>
        </span>
      ))}
    </div>
  );
}

const phoneLineStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 14, color: '#5c6b7a', marginTop: 6 };
const phoneLinkStyle: React.CSSProperties = { color: '#1f4e79', fontWeight: 600, textDecoration: 'none', fontVariantNumeric: 'tabular-nums' };
