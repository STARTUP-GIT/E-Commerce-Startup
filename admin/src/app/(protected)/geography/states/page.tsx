import type { Metadata } from 'next';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export const metadata: Metadata = { title: 'States & Union Territories — Admin' };

export default function GeographyStatesPage() {
  return <GeographyWorkspace initialSection="states" />;
}
