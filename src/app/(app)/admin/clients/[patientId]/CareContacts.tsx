'use client';

import { useState, type ComponentProps } from 'react';
import { Briefcase, Building2, ChevronDown, Scale, Stethoscope } from 'lucide-react';
import DayProgramSection from './DayProgramSection';
import GuardianSection from './GuardianSection';
import PhysiciansSection from './PhysiciansSection';
import SupportCoordinatorSection from './SupportCoordinatorSection';
import styles from './ClientDashboard.module.css';

const categories = [
  { id: 'physicians', label: 'Physicians', Icon: Stethoscope, Section: PhysiciansSection },
  { id: 'guardian', label: 'Guardian & responsible parties', Icon: Scale, Section: GuardianSection },
  { id: 'coordinator', label: 'Support coordinator', Icon: Briefcase, Section: SupportCoordinatorSection },
  { id: 'day-program', label: 'Day program', Icon: Building2, Section: DayProgramSection },
];

export default function CareContacts(props: ComponentProps<typeof PhysiciansSection>) {
  const [active, setActive] = useState<string | null>(null);
  // Mount each directory on first open and keep it mounted to preserve edits.
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  function toggle(id: string) {
    setActive(current => current === id ? null : id);
    setOpened(current => current.has(id) ? current : new Set(current).add(id));
  }
  return (
    <section className={styles.contacts} aria-labelledby="care-contacts">
      <h2 id="care-contacts">Care contacts</h2>
      <div className={styles.contactChoices}>
        {categories.map(({ id, label, Icon }) => (
          <button type="button" key={id} aria-expanded={active === id} aria-controls={'contact-' + id}
            onClick={() => toggle(id)}>
            <Icon size={16} /> {label} <ChevronDown size={14} />
          </button>
        ))}
      </div>
      {categories.map(({ id, Section }) => (
        <div key={id} id={'contact-' + id} hidden={active !== id}>
          {opened.has(id) && <Section {...props} />}
        </div>
      ))}
    </section>
  );
}
