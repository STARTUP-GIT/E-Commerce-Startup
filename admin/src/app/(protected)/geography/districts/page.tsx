import type { Metadata } from 'next';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export const metadata: Metadata = { title: 'District Management — Admin' };

export default function GeographyDistrictsPage() {
  return <GeographyWorkspace initialSection="districts" />;
}
