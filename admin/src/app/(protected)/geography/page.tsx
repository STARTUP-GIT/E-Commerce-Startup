import type { Metadata } from 'next';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export const metadata: Metadata = { title: 'Geography & Serviceability — Admin' };

export default function GeographyPage() {
  return <GeographyWorkspace initialSection="overview" />;
}
