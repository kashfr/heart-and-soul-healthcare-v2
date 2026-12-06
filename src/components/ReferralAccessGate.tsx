'use client';

import type { ReactNode } from 'react';
import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import { useEffectiveUser } from '@/components/AuthProvider';
import { useSettings } from '@/components/SettingsProvider';
import { canViewReferrals } from '@/lib/referralPermissions';

/** Admins, plus the assistants checked in Settings > Referrals Access. The
 *  API routes enforce the same rule; this only keeps the page from rendering. */
export function ReferralAccessGate({ area, children }: { area: 'Referrals' | 'Agencies'; children: ReactNode }) {
  const { uid, role } = useEffectiveUser();
  const { settings, ready } = useSettings();
  if (!ready) return <div className="portal-page-width" style={{ paddingBlock: 20 }}><PortalLoadingPanel label={`Loading ${area.toLowerCase()}…`} /></div>;
  if (!canViewReferrals(settings.referralAccess, uid, role)) {
    return (
      <div className="portal-page-width" style={{ marginBlock: 48, color: '#5c6b7a', fontSize: 14.5, lineHeight: 1.5 }}>
        You do not have access to {area}. Ask an admin to add you in Settings.
      </div>
    );
  }
  return <>{children}</>;
}
