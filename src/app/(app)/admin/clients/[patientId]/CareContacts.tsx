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
  return (
    <section className={styles.contacts} aria-labelledby="care-contacts">
      <h2 id="care-contacts">Care contacts</h2>
      <div className={styles.contactChoices}>
        {categories.map(({ id, label, Icon }) => (
          <button type="button" key={id} aria-expanded={active === id} aria-controls={'contact-' + id}
            onClick={() => setActive(active === id ? null : id)}>
            <Icon size={16} /> {label} <ChevronDown size={14} />
          </button>
        ))}
      </div>
      {categories.map(({ id, Section }) => (
        <div key={id} id={'contact-' + id} hidden={active !== id}>
          <Section {...props} />
        </div>
      ))}
    </section>
  );
}
