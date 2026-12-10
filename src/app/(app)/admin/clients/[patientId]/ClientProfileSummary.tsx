'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Contact, HeartPulse, ShieldAlert, Users } from 'lucide-react';
import styles from './ClientDashboard.module.css';

const category = /(?:^|[.;]\s+|\n\s*)(drug|medication|food|environmental|latex|other)\s*:\s*/gi;
const noteHeading = /(?:^|[.;]\s+|\n\s*)((?:source|notes?|rn to verify|verification)\s*:)/i;

/** Retain free text verbatim unless the author used explicit section headings. */
function allergyParts(text: string) {
  const note = noteHeading.exec(text);
  const start = note ? note.index + note[0].indexOf(note[1]) : -1;
  // A later category belongs in the alert even when notes precede it.
  const separate = start > 0 && !Array.from(text.slice(start).matchAll(category)).length;
  const list = separate ? text.slice(0, start).trim() : text;
  const headings = Array.from(list.matchAll(category));
  const groups = headings[0]?.index === 0 ? headings.map((heading, i) => ({
    label: heading[1][0].toUpperCase() + heading[1].slice(1).toLowerCase(),
    value: list.slice(heading.index! + heading[0].length, headings[i + 1]?.index ?? list.length).trim(),
  })) : [];
  return { list, groups, notes: separate ? text.slice(start) : '' };
}

export function AllergySummary({ entry, available }: { entry?: string; available: boolean }) {
  const { list, groups, notes } = allergyParts(entry?.trim() || '');
  const summary = (
    <>
      <span className={styles.allergyLabel}><ShieldAlert size={16} aria-hidden="true" /> Allergies</span>
      <span className={styles.allergyList}>
        {groups.length ? groups.map((group, i) => (
          <span key={i}><b>{group.label}:</b> {group.value}</span>
        )) : list || (available ? 'Not documented' : 'Record unavailable')}
      </span>
    </>
  );
  if (!notes) return <div className={styles.allergyBox}><div className={styles.allergySummary}>{summary}</div></div>;
  return (
    <details className={styles.allergyBox}>
      <summary className={styles.allergySummary}>
        {summary}
        <span className={styles.allergyAction}>
          {/\b(?:rn to verify|verification)\s*:/i.test(notes) ? 'Verification notes' : 'Notes'}
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </summary>
      <div className={styles.allergyNotes}>{notes}</div>
    </details>
  );
}

export function ProfileSections({ clinical, contacts, identifiers }: {
  clinical: ReactNode; contacts: ReactNode; identifiers?: ReactNode;
}) {
  const [active, setActive] = useState<string | null>(null);
  const prefix = useId();
  const sections = [
    { key: 'clinical', name: 'Clinical profile', icon: HeartPulse, content: clinical },
    { key: 'contacts', name: 'Care team & contacts', icon: Users, content: contacts },
    ...(identifiers ? [{ key: 'identifiers', name: 'Client details', icon: Contact, content: identifiers }] : []),
  ];
  return (
    <div className={styles.profileBox}>
      <div className={styles.profileChoices}>
        {sections.map(({ key, name, icon: Icon }) => (
          <button key={key} type="button" id={prefix + key + '-button'} aria-expanded={active === key}
            aria-controls={prefix + key} onClick={() => setActive(active === key ? null : key)}>
            <Icon size={16} aria-hidden="true" />{name}<ChevronDown size={13} aria-hidden="true" />
          </button>
        ))}
      </div>
      {sections.map(({ key, content }) => (
        <section key={key} id={prefix + key} aria-labelledby={prefix + key + '-button'}
          hidden={key !== active} className={styles.profilePanel}>{content}</section>
      ))}
    </div>
  );
}

export function ProfileField({ label, value }: { label: string; value?: string | null }) {
  const text = value?.trim() || '—';
  // A long entry gets a verbatim excerpt and a disclosure, including on narrow screens.
  const expandable = text.length > 170 || text.split('\n').length > 3;
  return (
    <div className={styles.profileRow}>
      <dt>{label}</dt>
      <dd>
        {expandable ? (
          <details className={styles.fieldDetails}>
            <summary aria-label={`Show or hide full ${label.toLowerCase()}`}>
              <span className={styles.excerpt}>{text}</span>
              <span className={styles.fieldAction}>
                <span className={styles.fieldMore}>Full text</span><span className={styles.fieldLess}>Show less</span>
                <ChevronDown size={14} aria-hidden="true" />
              </span>
            </summary>
            <div>{text}</div>
          </details>
        ) : text}
      </dd>
    </div>
  );
}
