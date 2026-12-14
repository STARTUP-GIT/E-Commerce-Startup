'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import axiosInstance from '@/lib/axios/axiosInstance';
import { geographyApi } from '../api/geographyApi';
import { GeographyBreadcrumbs, type BreadcrumbItem } from './GeographyBreadcrumbs';
import { geographyRoutes } from './geographyNavigation';
import { invalidateGeographyQueries } from './geographyHelpers';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Skeleton } from '@/shared/components/Skeleton';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Layers,
  Map as MapIcon,
  MapPin,
  Network,
  Shapes,
  XCircle,
} from 'lucide-react';

export type GeographyEntityType = 'subdivision' | 'city' | 'locality' | 'service-area' | 'polygon';

export function GeographyEntityDetailView({
  entityType,
  entityId,
  onOpenMap,
}: {
  entityType: GeographyEntityType;
  entityId: string;
  onOpenMap?: (districtId: string, areaId?: string, townId?: string, localityId?: string) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const [feedback, setFeedback] = useState<string | null>(null);

  const canManage =
    canWriteInScope &&
    !isReadOnly &&
    canAny(
      'locations.districts.manage',
      'locations.towns.manage',
      'locations.localities.manage',
      'locations.areas.manage',
      'locations.polygons.manage',
      'locations.availability.manage',
      'catalog.manage'
    );

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['geography-entity-detail', entityType, entityId],
    queryFn: () => geographyApi.getEntityDetail(entityType, entityId),
    enabled: Boolean(entityId),
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ nextActive }: { nextActive: boolean }) => {
      const rec = data?.record;
      const districtId = data?.parents?.district?.id || rec?.districtId;
      if (!rec || !districtId) throw new Error('Parent district not resolved');

      if (entityType === 'subdivision') {
        return axiosInstance.put(`/api/admin/cities/${districtId}/subdivisions/${rec.id}`, {
          isActive: nextActive,
        });
      }
      if (entityType === 'city') {
        return axiosInstance.put(`/api/admin/cities/${districtId}/towns/${rec.id}`, {
          isActive: nextActive,
          launchStatus: nextActive ? 'LAUNCHED' : 'COMING_SOON',
        });
      }
      if (entityType === 'locality') {
        return axiosInstance.put(`/api/admin/cities/${districtId}/localities/${rec.id}`, {
          isActive: nextActive,
        });
      }
      if (entityType === 'service-area') {
        return axiosInstance.put(`/api/admin/cities/${districtId}/service-areas/${rec.id}`, {
          isActive: nextActive,
          deliveryEligible: nextActive,
        });
      }
      if (entityType === 'polygon') {
        const areaId = data?.parents?.serviceArea?.id || rec.serviceAreaId;
        return axiosInstance.put(`/api/admin/cities/${districtId}/service-areas/${areaId}/geometries/${rec.id}`, {
          isActive: nextActive,
        });
      }
      throw new Error('Unsupported entity type');
    },
    onSuccess: async () => {
      await invalidateGeographyQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ['geography-entity-detail', entityType, entityId] });
      setFeedback('Status updated.');
    },
    onError: (err: any) => {
      setFeedback(err?.response?.data?.message || err?.message || 'Failed to update status.');
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  if (error || !data?.record) {
    return (
      <Card className="border-rose-500/30 bg-rose-500/10">
        <CardContent className="p-6 space-y-3">
          <p className="text-sm text-rose-200">
            {(error as any)?.response?.data?.message || 'Unable to load geography record.'}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => router.back()}>
              <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Go Back
            </Button>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const record = data.record;
  const parents = data.parents || {};
  const children = data.children || {};

  const breadcrumbs: BreadcrumbItem[] = [{ label: 'India', href: geographyRoutes.india() }];
  if (parents.state) {
    breadcrumbs.push({ label: parents.state.name, href: geographyRoutes.state(parents.state.id) });
  }
  if (parents.district) {
    breadcrumbs.push({
      label: `${parents.district.displayName || parents.district.name} District`,
      href: geographyRoutes.district(parents.district.id),
    });
  }
  if (parents.subdivision) {
    breadcrumbs.push({
      label: parents.subdivision.displayName || parents.subdivision.name,
      href: geographyRoutes.subdivision(parents.subdivision.id),
    });
  }
  if (parents.city) {
    breadcrumbs.push({
      label: parents.city.displayName || parents.city.name,
      href: geographyRoutes.city(parents.city.id),
    });
  }
  if (parents.locality) {
    breadcrumbs.push({
      label: parents.locality.displayName || parents.locality.name,
      href: geographyRoutes.locality(parents.locality.id),
    });
  }
  if (parents.serviceArea) {
    breadcrumbs.push({
      label: parents.serviceArea.name,
      href: geographyRoutes.serviceArea(parents.serviceArea.id),
    });
  }
  breadcrumbs.push({ label: record.displayName || record.name || `${entityType} ${record.id}` });

  const typeLabelMap: Record<GeographyEntityType, string> = {
    subdivision: record.divisionType || 'Subdivision',
    city: record.settlementType || 'City / Town',
    locality: 'Locality',
    'service-area': 'Service Area',
    polygon: record.geometryType || 'Delivery Polygon',
  };

  const clickableRowProps = (href: string) => ({
    role: 'link' as const,
    tabIndex: 0,
    onClick: () => router.push(href),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        router.push(href);
      }
    },
    className:
      'flex items-center justify-between gap-2 px-4 py-3 cursor-pointer hover:bg-white/[0.04] hover:border-purple-500/30 transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500/50',
  });

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <GeographyBreadcrumbs items={breadcrumbs} />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {entityType === 'subdivision' && <Network className="h-5 w-5 text-purple-400" />}
                {entityType === 'city' && <Building2 className="h-5 w-5 text-sky-400" />}
                {entityType === 'locality' && <Layers className="h-5 w-5 text-cyan-400" />}
                {entityType === 'service-area' && <MapPin className="h-5 w-5 text-emerald-400" />}
                {entityType === 'polygon' && <Shapes className="h-5 w-5 text-amber-400" />}
                <h2 className="text-xl font-bold text-white truncate">
                  {record.displayName || record.name || `Polygon ${record.id.slice(0, 8)}`}
                </h2>
                <Badge variant="outline" className="text-[10px]">
                  {typeLabelMap[entityType]}
                </Badge>
                <Badge variant={record.isActive ? 'success' : 'destructive'} className="text-[10px]">
                  {record.isActive ? 'ENABLED' : 'DISABLED'}
                </Badge>
                {entityType === 'polygon' && (
                  <Badge variant={record.isDraft ? 'warning' : 'success'} className="text-[10px]">
                    {record.isDraft ? 'DRAFT' : 'PUBLISHED'}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-white/45 font-mono">
                ID: {record.id}
                {record.lgdCode ? ` • LGD: ${record.lgdCode}` : ''}
                {Array.isArray(record.postalCodes) && record.postalCodes.length > 0
                  ? ` • PINs: ${record.postalCodes.join(', ')}`
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(entityType === 'service-area' || entityType === 'polygon') && parents.district?.id && onOpenMap && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onOpenMap(
                      parents.district.id,
                      entityType === 'service-area' ? record.id : parents.serviceArea?.id,
                      parents.city?.id,
                      parents.locality?.id
                    )
                  }
                >
                  <MapIcon className="h-3.5 w-3.5 mr-1.5" /> Open in Coverage Map
                </Button>
              )}
              {canManage && (
                <Button
                  size="sm"
                  variant={record.isActive ? 'outline' : 'default'}
                  disabled={toggleMutation.isPending}
                  onClick={() => toggleMutation.mutate({ nextActive: !record.isActive })}
                >
                  {record.isActive ? (
                    <>
                      <XCircle className="h-3.5 w-3.5 mr-1.5" /> Disable
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" /> Enable
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>

          {feedback && (
            <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-xs text-purple-200">
              {feedback}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Children Sections */}
      {Array.isArray(children.towns) && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            <div className="px-4 py-2.5 bg-white/[0.02] text-xs font-semibold text-white">
              Cities, Towns &amp; Villages ({children.towns.length})
            </div>
            {children.towns.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No cities, towns, or villages under this subdivision.</div>
            ) : (
              children.towns.map((t: any) => (
                <div key={t.id} {...clickableRowProps(geographyRoutes.city(t.id))}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-medium text-white truncate">{t.displayName || t.name}</span>
                    <Badge variant="outline" className="text-[10px]">{t.settlementType}</Badge>
                    <Badge variant={t.isActive ? 'success' : 'outline'} className="text-[10px]">
                      {t.isActive ? 'ENABLED' : 'DISABLED'}
                    </Badge>
                  </div>
                  <ArrowRight className="h-4 w-4 text-white/40 shrink-0" />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {Array.isArray(children.localities) && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            <div className="px-4 py-2.5 bg-white/[0.02] text-xs font-semibold text-white">
              Localities &amp; Neighbourhoods ({children.localities.length})
            </div>
            {children.localities.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No localities recorded here yet.</div>
            ) : (
              children.localities.map((l: any) => (
                <div key={l.id} {...clickableRowProps(geographyRoutes.locality(l.id))}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-white truncate">{l.displayName || l.name}</span>
                      <Badge variant={l.isActive ? 'success' : 'outline'} className="text-[10px]">
                        {l.isActive ? 'ENABLED' : 'DISABLED'}
                      </Badge>
                    </div>
                    {Array.isArray(l.postalCodes) && l.postalCodes.length > 0 && (
                      <p className="text-[11px] text-white/45">PINs: {l.postalCodes.join(', ')}</p>
                    )}
                  </div>
                  <ArrowRight className="h-4 w-4 text-white/40 shrink-0" />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {Array.isArray(children.serviceAreas) && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            <div className="px-4 py-2.5 bg-white/[0.02] text-xs font-semibold text-white">
              Service Areas ({children.serviceAreas.length})
            </div>
            {children.serviceAreas.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No service areas configured here yet.</div>
            ) : (
              children.serviceAreas.map((a: any) => (
                <div key={a.id} {...clickableRowProps(geographyRoutes.serviceArea(a.id))}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-white truncate">{a.name}</span>
                      <Badge variant={a.isActive && a.deliveryEligible ? 'success' : 'outline'} className="text-[10px]">
                        {a.isActive && a.deliveryEligible ? 'ACTIVE' : 'INACTIVE'}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-white/45">
                      {(a.geometries || []).length} polygon(s)
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-white/40 shrink-0" />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {Array.isArray(children.polygons) && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            <div className="px-4 py-2.5 bg-white/[0.02] text-xs font-semibold text-white">
              Delivery Polygons ({children.polygons.length})
            </div>
            {children.polygons.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No delivery polygons drawn for this service area yet.</div>
            ) : (
              children.polygons.map((g: any) => (
                <div key={g.id} {...clickableRowProps(geographyRoutes.polygon(g.id))}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-white truncate">
                        {g.name || `Polygon ${g.id.slice(0, 8)}`}
                      </span>
                      <Badge variant={g.isDraft ? 'warning' : 'success'} className="text-[10px]">
                        {g.isDraft ? 'DRAFT' : 'PUBLISHED'}
                      </Badge>
                      <Badge variant={g.isActive ? 'success' : 'outline'} className="text-[10px]">
                        {g.isActive ? 'ENABLED' : 'DISABLED'}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-white/45">
                      {g.geometryType} • Priority {g.priority} • SRID {g.srid}
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-white/40 shrink-0" />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
