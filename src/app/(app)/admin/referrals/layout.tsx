'use client';

import { AuthGuard } from '@/components/AuthGuard';
import { ReferralAccessGate } from '@/components/ReferralAccessGate';
import { PartnerAgenciesProvider } from './PartnerAgenciesProvider';

export default function ReferralsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthGuard allow={['admin', 'va', 'assistant']}>
      <ReferralAccessGate area="Referrals">
        <PartnerAgenciesProvider>{children}</PartnerAgenciesProvider>
      </ReferralAccessGate>
    </AuthGuard>
  );
}
