'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function StateDistrictsRoute() {
  const params = useParams();
  const raw = typeof params?.stateName === 'string' ? params.stateName : '';
  const decoded = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="districts" initialStateFilter={decoded} />;
}
