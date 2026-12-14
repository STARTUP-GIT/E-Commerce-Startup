'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographyCityDetailPage() {
  const params = useParams();
  const raw = typeof params?.cityId === 'string' ? params.cityId : '';
  const id = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="towns" initialEntity={{ type: 'city', id }} />;
}
