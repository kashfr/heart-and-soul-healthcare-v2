import { epicTrainingEnabled } from '@/lib/epicChart';
import { notFound } from 'next/navigation';
import { AuthGuard } from '@/components/AuthGuard';
import { EpicNotesViewer } from './EpicNotesViewer';

export const dynamic = 'force-dynamic';

export default async function EpicNotesPage({ searchParams }: { searchParams: Promise<{ destination?: string }> }) {
  if (!epicTrainingEnabled) notFound();
  const { destination } = await searchParams;
  return (
    <AuthGuard allow={['admin']}>
      <EpicNotesViewer destination={destination} clientId={process.env.EPIC_SANDBOX_CLIENT_ID ?? ''} redirectUri={process.env.EPIC_SANDBOX_REDIRECT_URI ?? ''} />
    </AuthGuard>
  );
}
