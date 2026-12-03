import { FileHeart } from 'lucide-react';
import styles from './PortalLoadingPanel.module.css';

export function PortalLoadingPanel({ label, compact = false }: { label: string; compact?: boolean }) {
  return (
    <span className={compact ? `${styles.loadingPanel} ${styles.compact}` : styles.loadingPanel} role="status">
      <span className={styles.loadingHeader}>
        <span className={styles.loadingIcon} aria-hidden="true">
          <FileHeart size={22} strokeWidth={1.6} />
        </span>
        <span>{label}</span>
      </span>
      {!compact && (
        <span className={styles.loadingRows} aria-hidden="true">
          {[0, 1, 2, 3].map(row => (
            <span key={row} className={styles.loadingRow}>
              <span className={styles.loadingDate} />
              <span className={styles.loadingName} />
              <span className={styles.loadingNurse} />
              <span className={styles.loadingBadge} />
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
