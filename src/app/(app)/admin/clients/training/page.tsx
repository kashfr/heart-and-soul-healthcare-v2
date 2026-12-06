import { epicTrainingEnabled } from '@/lib/epicChart';
import { notFound } from 'next/navigation';
import TrainingChart from './TrainingChart';

export default function TrainingChartPage() {
  if (!epicTrainingEnabled) notFound();
  return <TrainingChart />;
}
