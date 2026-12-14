'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographyDistrictDetailPage() {
  const params = useParams();
  const raw = typeof params?.districtId === 'string' ? params.districtId : '';
  const districtId = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="districts" initialDistrictId={districtId} />;
}
