'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cityApi } from '../../cities/api/cityApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import { MapPin, Search } from 'lucide-react';

export function UnconfiguredRequestsSection({
  onOpenMapForDistrict,
}: {
  onOpenMapForDistrict: (districtId: string) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canManage = canWriteInScope && !isReadOnly && canAny('locations.areas.manage', 'locations.districts.manage', 'catalog.manage');

  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [promoteDistrictId, setPromoteDistrictId] = useState('');
  const [promoteAreaName, setPromoteAreaName] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['location-requests', statusFilter, search],
    queryFn: () =>
      cityApi.listLocationRequests({
        status: statusFilter || undefined,
        search: search.trim() || undefined,
        limit: 50,
      }),
  });

  const { data: citiesData } = useQuery({ queryKey: ['cities'], queryFn: cityApi.getCities });
  const districts: any[] = citiesData?.cities ?? [];
  const requests: any[] = data?.requests ?? [];

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      cityApi.updateLocationRequest(id, { status }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      showToast('Request status updated.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const createAreaMutation = useMutation({
    mutationFn: () =>
      cityApi.createServiceAreaFromRequest(promotingId!, {
        districtId: promoteDistrictId,
        serviceAreaName: promoteAreaName.trim(),
        isActive: true,
      }),
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setPromotingId(null);
      setPromoteAreaName('');
      showToast(res?.message || 'Service area created from request.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search locality, district, state, or PIN..."
              className="pl-8 text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
          >
            <option value="">All Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="REVIEWED">REVIEWED</option>
            <option value="APPROVED">APPROVED</option>
            <option value="DISMISSED">DISMISSED</option>
          </select>
        </CardContent>
      </Card>

      {promotingId && canManage && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">Target District</label>
              <select
                value={promoteDistrictId}
                onChange={(e) => setPromoteDistrictId(e.target.value)}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">Select district...</option>
                {districts.map((d) => (
                  <option key={d.id} value={d.id}>{d.displayName || d.name} ({d.state})</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">New Service Area Name</label>
              <Input value={promoteAreaName} onChange={(e) => setPromoteAreaName(e.target.value)} placeholder="e.g. Bogadi Phase 2" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPromotingId(null)}>Cancel</Button>
              <Button
                size="sm"
                isLoading={createAreaMutation.isPending}
                disabled={!promoteDistrictId || !promoteAreaName.trim()}
                onClick={() => createAreaMutation.mutate()}
              >
                Create Service Area
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : requests.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-8 text-center text-xs text-white/45">
            No unconfigured location requests found.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {requests.map((r: any) => (
            <Card key={r.id} className="border-white/10 bg-white/[0.02]">
              <CardContent className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                      <span className="font-bold text-white truncate">
                        {r.locality || r.city || r.district || 'Unresolved Point'}
                      </span>
                      <Badge variant="outline" className="text-[9px]">{r.requestType}</Badge>
                      <Badge variant={r.status === 'APPROVED' ? 'success' : r.status === 'DISMISSED' ? 'secondary' : 'warning'} className="text-[9px]">
                        {r.status}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-white/55">
                      {[r.district, r.state, r.postalCode].filter(Boolean).join(' • ')}
                    </p>
                  </div>
                  <Badge variant="outline" className="text-[9px] shrink-0">
                    {r.occurrenceCount || 1}x
                  </Badge>
                </div>

                {r.latitude != null && r.longitude != null && (
                  <p className="font-mono text-[10px] text-white/45">
                    Coords: {Number(r.latitude).toFixed(6)}, {Number(r.longitude).toFixed(6)}
                  </p>
                )}

                {canManage && r.status !== 'APPROVED' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setPromotingId(r.id);
                        setPromoteAreaName(r.locality || r.city || '');
                        const matchedDist = districts.find(
                          (d) => d.name.toLowerCase() === String(r.district || '').toLowerCase()
                        );
                        setPromoteDistrictId(matchedDist?.id || districts[0]?.id || '');
                      }}
                    >
                      Create Service Area
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => updateStatusMutation.mutate({ id: r.id, status: 'DISMISSED' })}
                    >
                      Dismiss
                    </Button>
                    {(districts.find((d) => d.name.toLowerCase() === String(r.district || '').toLowerCase())?.id || districts[0]?.id) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const targetDist =
                            districts.find((d) => d.name.toLowerCase() === String(r.district || '').toLowerCase())?.id ||
                            districts[0]?.id;
                          if (targetDist) onOpenMapForDistrict(targetDist);
                        }}
                      >
                        Open Map
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
