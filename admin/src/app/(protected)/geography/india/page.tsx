import type { Metadata } from 'next';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export const metadata: Metadata = { title: 'India Geography Overview — Admin' };

export default function IndiaGeographyPage() {
  return <GeographyWorkspace initialSection="overview" />;
}
