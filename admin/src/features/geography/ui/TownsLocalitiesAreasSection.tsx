'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cityApi } from '../../cities/api/cityApi';
import { geographyApi } from '../api/geographyApi';
import { geographyRoutes } from './geographyNavigation';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { useConfirmStore } from '@/lib/store/confirmStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { ImpactPreviewDialog, type ImpactPreviewData } from './ImpactPreviewDialog';
import { invalidateGeographyQueries } from './geographyHelpers';
import { Map as MapIcon, Plus, Search, Trash2 } from 'lucide-react';

export function TownsLocalitiesAreasSection({
  mode,
  onOpenMapForArea,
}: {
  mode: 'towns' | 'localities' | 'areas';
  onOpenMapForArea: (districtId: string, areaId: string) => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { showConfirm } = useConfirmStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();

  const canWrite =
    canWriteInScope &&
    !isReadOnly &&
    (mode === 'towns'
      ? canAny('locations.towns.manage', 'locations.districts.manage', 'catalog.manage')
      : mode === 'localities'
      ? canAny('locations.localities.manage', 'locations.towns.manage', 'locations.districts.manage', 'catalog.manage')
      : canAny('locations.areas.manage', 'locations.polygons.manage', 'locations.towns.manage', 'locations.districts.manage', 'catalog.manage'));

  const [selectedDistrictId, setSelectedDistrictId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [townId, setTownId] = useState('');
  const [localityId, setLocalityId] = useState('');
  const [postalCodes, setPostalCodes] = useState('');
  const [aliases, setAliases] = useState('');
  const [priority, setPriority] = useState('0');

  // Impact preview
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ImpactPreviewData | null>(null);
  const [previewReason, setPreviewReason] = useState('');
  const [pendingToggle, setPendingToggle] = useState<{
    entityType: 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
    districtId: string;
    entityId: string;
    targetIsActive: boolean;
  } | null>(null);

  const { data: citiesData } = useQuery({
    queryKey: ['cities'],
    queryFn: cityApi.getCities,
  });
  const districts: any[] = citiesData?.cities ?? [];
  const activeDistrictId = selectedDistrictId || districts[0]?.id || '';

  const { data: detailsData, isLoading: detailsLoading } = useQuery({
    queryKey: ['district-details', activeDistrictId],
    queryFn: () => cityApi.getDistrictDetails(activeDistrictId),
    enabled: Boolean(activeDistrictId),
  });

  const district = detailsData?.district;
  const towns: any[] = district?.cityTowns ?? [];
  const localities: any[] = district?.localities ?? [];
  const areas: any[] = district?.serviceAreas ?? [];

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!activeDistrictId || !name.trim()) throw new Error('District and name are required.');
      if (mode === 'towns') {
        return cityApi.createCityTown(activeDistrictId, { name: name.trim(), isActive: false });
      }
      if (mode === 'localities') {
        return cityApi.createLocality(activeDistrictId, {
          name: name.trim(),
          cityTownId: townId || null,
          aliases,
          postalCodes,
          isActive: false,
        });
      }
      return cityApi.createServiceArea(activeDistrictId, {
        name: name.trim(),
        cityTownId: townId || null,
        localityId: localityId || null,
        postalCodes,
        priority: Number(priority) || 0,
        isActive: false,
      });
    },
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setName('');
      setPostalCodes('');
      setAliases('');
      setPriority('0');
      setShowCreate(false);
      showToast('Record created successfully (defaults to disabled until configured).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: async (entityId: string) => {
      if (mode === 'towns') return cityApi.deleteCityTown(activeDistrictId, entityId);
      if (mode === 'localities') return cityApi.deleteLocality(activeDistrictId, entityId);
      return cityApi.deleteServiceArea(activeDistrictId, entityId);
    },
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      showToast('Record deleted.', 'info');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const toggleCommitMutation = useMutation({
    mutationFn: async () => {
      if (!pendingToggle) return;
      const body = { isActive: pendingToggle.targetIsActive, reason: previewReason.trim() || undefined };
      if (pendingToggle.entityType === 'TOWN') {
        return cityApi.updateCityTown(pendingToggle.districtId, pendingToggle.entityId, body);
      }
      if (pendingToggle.entityType === 'LOCALITY') {
        return cityApi.updateLocality(pendingToggle.districtId, pendingToggle.entityId, body);
      }
      return cityApi.updateServiceArea(pendingToggle.districtId, pendingToggle.entityId, body);
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setPreviewOpen(false);
      setPendingToggle(null);
      setPreviewReason('');
      showToast(res?.message || 'Status updated.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const initiateToggle = async (
    entityType: 'TOWN' | 'LOCALITY' | 'SERVICE_AREA',
    entityId: string,
    targetIsActive: boolean
  ) => {
    setPendingToggle({ entityType, districtId: activeDistrictId, entityId, targetIsActive });
    setPreviewReason('');
    setPreviewData(null);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const impact = await geographyApi.previewImpact({ entityType, entityId, targetIsActive });
      setPreviewData(impact);
    } catch (e: any) {
      showToast(e?.response?.data?.message || e.message, 'error');
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const q = search.trim().toLowerCase();
  const rows = (mode === 'towns' ? towns : mode === 'localities' ? localities : areas).filter((item) => {
    if (!q) return true;
    return (
      String(item.name || '').toLowerCase().includes(q) ||
      String(item.displayName || '').toLowerCase().includes(q) ||
      String(item.parentTownName || '').toLowerCase().includes(q) ||
      (item.postalCodes || []).some((p: string) => p.includes(q))
    );
  });

  const titleLabel =
    mode === 'towns' ? 'Cities & Towns' : mode === 'localities' ? 'Localities' : 'Service Areas';

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">{titleLabel} Management</h2>
              <p className="text-xs text-white/45">
                Parent disablement suspends effective availability while preserving child toggle settings.
              </p>
            </div>
            {canWrite && activeDistrictId && (
              <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add {mode === 'towns' ? 'Town' : mode === 'localities' ? 'Locality' : 'Service Area'}
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              value={activeDistrictId}
              onChange={(e) => setSelectedDistrictId(e.target.value)}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              {districts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.displayName || d.name} ({d.state})
                </option>
              ))}
            </select>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Filter ${titleLabel.toLowerCase()} or PIN...`}
                className="pl-8 text-xs"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {showCreate && canWrite && (
        <Card className="border-purple-500/30 bg-purple-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/50 block">Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Vijayanagar" />
            </div>

            {mode !== 'towns' && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/50 block">Parent Town</label>
                <select
                  value={townId}
                  onChange={(e) => setTownId(e.target.value)}
                  className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">District-wide / Unassigned</option>
                  {towns.map((t) => (
                    <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                  ))}
                </select>
              </div>
            )}

            {mode === 'areas' && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/50 block">Parent Locality</label>
                <select
                  value={localityId}
                  onChange={(e) => setLocalityId(e.target.value)}
                  className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">None (Direct under Town/District)</option>
                  {localities.map((l) => (
                    <option key={l.id} value={l.id}>{l.displayName || l.name}</option>
                  ))}
                </select>
              </div>
            )}

            {mode !== 'towns' && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/50 block">PIN Codes (comma-separated)</label>
                <Input value={postalCodes} onChange={(e) => setPostalCodes(e.target.value)} placeholder="570017, 570023" />
              </div>
            )}

            {mode === 'localities' && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/50 block">Aliases</label>
                <Input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="Vijay Nagar, Vijaynagar" />
              </div>
            )}

            {mode === 'areas' && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/50 block">Overlap Priority</label>
                <Input type="number" value={priority} onChange={(e) => setPriority(e.target.value)} placeholder="0" />
              </div>
            )}

            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowCreate(false)}>Cancel</Button>
              <Button size="sm" isLoading={createMutation.isPending} onClick={() => createMutation.mutate()}>
                Save
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {detailsLoading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : rows.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-10 text-center text-xs text-white/45">
            No {titleLabel.toLowerCase()} found in this district.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rows.map((item: any) => {
            const polyCount = Array.isArray(item.geometries) ? item.geometries.length : item.polygonGeoJson ? 1 : 0;
            const detailHref =
              mode === 'towns'
                ? geographyRoutes.city(item.id)
                : mode === 'localities'
                ? geographyRoutes.locality(item.id)
                : geographyRoutes.serviceArea(item.id);
            return (
              <Card
                key={item.id}
                role="link"
                tabIndex={0}
                onClick={() => router.push(detailHref)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    router.push(detailHref);
                  }
                }}
                className="border-white/10 bg-white/[0.02] hover:bg-white/[0.04] hover:border-purple-500/35 cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500/50"
              >
                <CardContent className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{item.displayName || item.name}</p>
                      <p className="text-[11px] text-white/50 truncate">
                        {[item.parentTownName, item.parentLocalityName, district?.displayName || district?.name]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge variant={item.isActive ? 'success' : 'secondary'} className="text-[9px]">
                        Config: {item.isActive ? 'ON' : 'OFF'}
                      </Badge>
                      <Badge variant={item.effectiveIsActive ? 'success' : 'warning'} className="text-[9px]">
                        {item.effectiveIsActive ? 'Effective ON' : item.effectiveReason}
                      </Badge>
                    </div>
                  </div>

                  {mode === 'areas' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <Badge variant="outline" className="text-[9px]">Priority: {item.priority ?? 0}</Badge>
                      <Badge variant={polyCount > 0 ? 'success' : 'warning'} className="text-[9px]">
                        {polyCount} polygon(s)
                      </Badge>
                    </div>
                  )}

                  {(item.postalCodes || []).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {item.postalCodes.map((pin: string) => (
                        <span key={pin} className="px-1.5 py-0.5 rounded bg-white/5 font-mono text-[10px] text-white/75">
                          {pin}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {mode === 'areas' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenMapForArea(activeDistrictId, item.id);
                        }}
                      >
                        <MapIcon className="h-3.5 w-3.5 mr-1" /> Polygons
                      </Button>
                    )}
                    {canWrite && (
                      <Button
                        size="sm"
                        variant={item.isActive ? 'outline' : 'default'}
                        onClick={(e) => {
                          e.stopPropagation();
                          initiateToggle(
                            mode === 'towns' ? 'TOWN' : mode === 'localities' ? 'LOCALITY' : 'SERVICE_AREA',
                            item.id,
                            !item.isActive
                          );
                        }}
                      >
                        {item.isActive ? 'Disable' : 'Enable'}
                      </Button>
                    )}
                    {canWrite && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          showConfirm({
                            title: `Delete "${item.displayName || item.name}"?`,
                            message: 'This action cannot be undone.',
                            confirmText: 'Delete',
                            onConfirm: () => {
                              deleteMutation.mutate(item.id);
                            },
                          });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ImpactPreviewDialog
        open={previewOpen}
        preview={previewData}
        loading={previewLoading}
        submitting={toggleCommitMutation.isPending}
        reason={previewReason}
        onReasonChange={setPreviewReason}
        onClose={() => setPreviewOpen(false)}
        onConfirm={() => toggleCommitMutation.mutate()}
      />
    </div>
  );
}
