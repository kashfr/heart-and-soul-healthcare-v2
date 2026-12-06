import type { ReactNode } from 'react';
import { deriveInitials } from '@/lib/marShared';
import styles from './RosterIdentity.module.css';

interface Props {
  position?: number;
  initialsName?: string;
  children: ReactNode;
}

export default function RosterIdentity({ position, initialsName, children }: Props) {
  return (
    <span className={styles.identity}>
      {position !== undefined && <span className={styles.position}>{position}</span>}
      {initialsName !== undefined && (
        <span className={styles.avatar} aria-hidden="true">{deriveInitials(initialsName) || '—'}</span>
      )}
      <span className={styles.lines}>{children}</span>
    </span>
  );
}
