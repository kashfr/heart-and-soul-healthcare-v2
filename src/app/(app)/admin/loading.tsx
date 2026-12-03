import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import layout from './Worklist.module.css';

export default function AdminLoading() {
  return (
    <div className={layout.page}>
      <div className="portal-page-width">
        <PortalLoadingPanel label="Loading staff portal…" />
      </div>
    </div>
  );
}
