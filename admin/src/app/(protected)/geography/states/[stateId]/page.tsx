'use client';

import { useParams } from 'next/navigation';
import { GeographyWorkspace } from '@/features/geography/ui/GeographyWorkspace';

export default function GeographyStateDetailPage() {
  const params = useParams();
  const raw = typeof params?.stateId === 'string' ? params.stateId : '';
  const stateId = raw ? decodeURIComponent(raw) : '';
  return <GeographyWorkspace initialSection="states" initialStateId={stateId} />;
}
