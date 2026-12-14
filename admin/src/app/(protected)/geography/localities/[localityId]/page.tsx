'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographyLocalityDetailPage() {
  const params = useParams();
  const raw = typeof params?.localityId === 'string' ? params.localityId : '';
  const id = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="localities" initialEntity={{ type: 'locality', id }} />;
}
