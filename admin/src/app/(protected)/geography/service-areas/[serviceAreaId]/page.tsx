'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographyServiceAreaDetailPage() {
  const params = useParams();
  const raw = typeof params?.serviceAreaId === 'string' ? params.serviceAreaId : '';
  const id = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="areas" initialEntity={{ type: 'service-area', id }} />;
}
