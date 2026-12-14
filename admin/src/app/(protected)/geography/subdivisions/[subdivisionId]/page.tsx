'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographySubdivisionDetailPage() {
  const params = useParams();
  const raw = typeof params?.subdivisionId === 'string' ? params.subdivisionId : '';
  const id = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="subdivisions" initialEntity={{ type: 'subdivision', id }} />;
}
