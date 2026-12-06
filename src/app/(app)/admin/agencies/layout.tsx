'use client';

import { AuthGuard } from '@/components/AuthGuard';
import { ReferralAccessGate } from '@/components/ReferralAccessGate';

export default function AgenciesLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard allow={['admin', 'va', 'assistant']}>
      <ReferralAccessGate area="Agencies">{children}</ReferralAccessGate>
    </AuthGuard>
  );
}
