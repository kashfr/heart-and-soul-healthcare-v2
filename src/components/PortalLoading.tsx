import { PortalLoadingPanel } from './PortalLoadingPanel';
import styles from './PortalLoadingPanel.module.css';

/** The session can resolve before the delayed panel becomes visible. */
export function PortalLoading({ label = 'Loading staff portal…' }: { label?: string }) {
  return (
    <div className={styles.session}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/logo-2026.webp" alt="" width={180} height={48} />
      <PortalLoadingPanel label={label} compact />
    </div>
  );
}
