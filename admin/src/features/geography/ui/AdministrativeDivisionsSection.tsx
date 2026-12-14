'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { geographyRoutes } from './geographyNavigation';
import { stateApi } from '@/features/states/api/stateApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { ArrowRight, Layers, Search } from 'lucide-react';

export function AdministrativeDivisionsSection({
  onSelectDistrict,
}: {
  onSelectDistrict: (districtId: string) => void;
}) {
  const router = useRouter();
  const [stateFilter, setStateFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');

  const { data: statesData } = useQuery({
    queryKey: ['india-states-list-basic'],
    queryFn: () => stateApi.getStates(),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['geography-subdivisions', stateFilter, search],
    queryFn: () =>
      geographyApi.listSubdivisions({
        state: stateFilter === 'ALL' ? undefined : stateFilter,
        search: search.trim() || undefined,
      }),
  });

  const states: any[] = statesData?.states ?? [];
  const subdivisions: any[] = data?.subdivisions ?? [];

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-purple-400" />
            <div>
              <h2 className="text-lg font-bold text-white">Administrative Divisions</h2>
              <p className="text-xs text-white/50">
                Subdistricts, Taluks, Talukas, Tehsils, Mandals, CD Blocks, and Revenue Circles across India.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subdistrict, taluk, tehsil, mandal, or LGD code..."
                className="pl-9 h-9 text-xs"
              />
            </div>
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="h-9 rounded-lg border border-white/10 bg-[#12121a] px-3 text-xs text-white"
            >
              <option value="ALL">All States &amp; UTs</option>
              {states.map((s: any) => (
                <option key={s.id} value={s.name}>
                  {s.name} ({s.subdivisionLabel || 'Subdistrict'})
                </option>
              ))}
            </select>
          </div>
        </CardContent>
      </Card>

      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-0 divide-y divide-white/10">
          {isLoading ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full rounded-lg" />
              ))}
            </div>
          ) : subdivisions.length === 0 ? (
            <div className="p-6 text-center text-xs text-white/50">
              No administrative divisions found for the current filter.
            </div>
          ) : (
            subdivisions.map((s: any) => (
              <div
                key={s.id}
                role="link"
                tabIndex={0}
                onClick={() => router.push(geographyRoutes.subdivision(s.id))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    router.push(geographyRoutes.subdivision(s.id));
                  }
                }}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 cursor-pointer hover:bg-white/[0.04] transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500/50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-white">{s.displayName || s.name}</span>
                    <Badge variant="outline" className="text-[10px]">{s.divisionType || 'SUBDISTRICT'}</Badge>
                    <Badge variant={s.isActive ? 'success' : 'outline'} className="text-[10px]">
                      {s.isActive ? 'ENABLED' : 'DISABLED'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-white/45">
                    {s.district?.displayName || s.district?.name} • {s.district?.state}
                    {s.lgdCode ? ` • LGD: ${s.lgdCode}` : ''} • {s._count?.cityTowns ?? 0} settlements • {s._count?.localities ?? 0} localities
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectDistrict(s.districtId);
                  }}
                >
                  Open District <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
