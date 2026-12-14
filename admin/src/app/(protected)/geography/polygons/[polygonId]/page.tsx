'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographyPolygonDetailPage() {
  const params = useParams();
  const raw = typeof params?.polygonId === 'string' ? params.polygonId : '';
  const id = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="map" initialEntity={{ type: 'polygon', id }} />;
}
