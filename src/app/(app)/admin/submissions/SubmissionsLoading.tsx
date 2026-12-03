import { FileHeart } from 'lucide-react';
import styles from './page.module.css';

export function SubmissionsLoading() {
  return (
    <div className={styles.loadingPanel} role="status">
      <div className={styles.loadingHeader}>
        <span className={styles.loadingIcon} aria-hidden="true">
          <FileHeart size={22} strokeWidth={1.6} />
        </span>
        <span>Loading submissions…</span>
      </div>
      <div className={styles.loadingRows} aria-hidden="true">
        {[0, 1, 2, 3].map(row => (
          <div key={row} className={styles.loadingRow}>
            <span className={styles.loadingDate} />
            <span className={styles.loadingName} />
            <span className={styles.loadingNurse} />
            <span className={styles.loadingBadge} />
          </div>
        ))}
      </div>
    </div>
  );
}
