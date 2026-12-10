'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { stateApi } from '../../states/api/stateApi';
import { cityApi } from '../../cities/api/cityApi';
import { geographyApi } from '../api/geographyApi';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { useConfirmStore } from '@/lib/store/confirmStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { ImpactPreviewDialog, type ImpactPreviewData } from './ImpactPreviewDialog';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Globe,
  History,
  Layers,
  Map as MapIcon,
  MapPin,
  Plus,
  Search,
  Shield,
  Trash2,
} from 'lucide-react';

export function StatesDistrictsSection({
  initialStateFilter = '',
  selectedDistrictId,
  onSelectDistrict,
  onOpenMapForDistrict,
  onNavigate,
}: {
  initialStateFilter?: string;
  selectedDistrictId: string | null;
  onSelectDistrict: (id: string | null) => void;
  onOpenMapForDistrict: (districtId: string) => void;
  onNavigate: (section: string) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { showConfirm } = useConfirmStore();
  const { can } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canManage = can('locations.districts.manage') && canWriteInScope && !isReadOnly;

  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState(initialStateFilter);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ENABLED' | 'DISABLED'>('ALL');
  const [viewLayout, setViewLayout] = useState<'hierarchy' | 'districts'>('hierarchy');
  const [expandedStates, setExpandedStates] = useState<Record<string, boolean>>({});
  const [expandedDistricts, setExpandedDistricts] = useState<Record<string, boolean>>({});
  const [expandedTowns, setExpandedTowns] = useState<Record<string, boolean>>({});

  const [showAddState, setShowAddState] = useState(false);
  const [newStateName, setNewStateName] = useState('');
  const [showAddDistrict, setShowAddDistrict] = useState(false);
  const [newDistrictName, setNewDistrictName] = useState('');
  const [newDistrictState, setNewDistrictState] = useState('Karnataka');

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ImpactPreviewData | null>(null);
  const [previewReason, setPreviewReason] = useState('');
  const [pendingToggle, setPendingToggle] = useState<{
    entityType: 'STATE' | 'DISTRICT';
    entityId: string;
    targetIsActive: boolean;
  } | null>(null);

  const { data: hierarchyData, isLoading: hierarchyLoading } = useQuery({
    queryKey: ['region-hierarchy-tree'],
    queryFn: cityApi.getHierarchyTree,
  });

  const { data: statesData } = useQuery({
    queryKey: ['states'],
    queryFn: stateApi.getStates,
  });

  const { data: citiesData, isLoading: citiesLoading } = useQuery({
    queryKey: ['cities'],
    queryFn: cityApi.getCities,
  });

  const states: any[] = statesData?.states ?? statesData?.data ?? statesData ?? [];
  const cities: any[] = citiesData?.cities ?? citiesData?.data ?? citiesData ?? [];
  const hierarchy: any[] = hierarchyData?.hierarchy ?? [];

  const createStateMutation = useMutation({
    mutationFn: (name: string) => stateApi.createState({ name, isActive: true }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setNewStateName('');
      setShowAddState(false);
      showToast('State created successfully.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const createDistrictMutation = useMutation({
    mutationFn: () => cityApi.createCity({ name: newDistrictName.trim(), state: newDistrictState, isActive: false }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setNewDistrictName('');
      setShowAddDistrict(false);
      showToast('District added (defaults to disabled).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const deleteStateMutation = useMutation({
    mutationFn: (id: string) => stateApi.deleteState(id),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      showToast('State deleted.', 'info');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const deleteDistrictMutation = useMutation({
    mutationFn: (id: string) => cityApi.deleteCity(id),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      if (selectedDistrictId) onSelectDistrict(null);
      showToast('District deleted.', 'info');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const toggleCommitMutation = useMutation({
    mutationFn: async () => {
      if (!pendingToggle) return;
      if (pendingToggle.entityType === 'STATE') {
        return stateApi.updateState(pendingToggle.entityId, {
          isActive: pendingToggle.targetIsActive,
          reason: previewReason.trim() || undefined,
        } as any);
      }
      return cityApi.toggleDistrictMaster(pendingToggle.entityId, {
        isActive: pendingToggle.targetIsActive,
        reason: previewReason.trim() || undefined,
      } as any);
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setPreviewOpen(false);
      setPendingToggle(null);
      setPreviewReason('');
      showToast(res?.message || 'Configuration updated (child preferences preserved).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const initiateImpactToggle = async (
    entityType: 'STATE' | 'DISTRICT',
    entityId: string,
    targetIsActive: boolean
  ) => {
    setPendingToggle({ entityType, entityId, targetIsActive });
    setPreviewReason('');
    setPreviewData(null);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const impact = await geographyApi.previewImpact({ entityType, entityId, targetIsActive });
      setPreviewData(impact);
    } catch (e: any) {
      showToast(e?.response?.data?.message || e.message || 'Failed to compute impact', 'error');
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  if (selectedDistrictId) {
    return (
      <DistrictDetailView
        districtId={selectedDistrictId}
        onBack={() => onSelectDistrict(null)}
        onOpenMap={() => onOpenMapForDistrict(selectedDistrictId)}
        onNavigate={onNavigate}
        onInitiateToggle={(isActive) => initiateImpactToggle('DISTRICT', selectedDistrictId, isActive)}
      />
    );
  }

  const q = search.trim().toLowerCase();
  const filteredHierarchy = hierarchy.filter((st) => {
    if (stateFilter && st.name.toLowerCase() !== stateFilter.toLowerCase()) return false;
    if (!q && statusFilter === 'ALL') return true;
    const stateMatches = st.name.toLowerCase().includes(q);
    const matchingDistricts = (st.districts || []).filter((d: any) => {
      const statusOk =
        statusFilter === 'ALL' ||
        (statusFilter === 'ENABLED' && d.isActive && st.isActive) ||
        (statusFilter === 'DISABLED' && (!d.isActive || !st.isActive));
      if (!statusOk) return false;
      if (!q || stateMatches) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.displayName || '').toLowerCase().includes(q) ||
        (d.towns || []).some(
          (t: any) =>
            t.name.toLowerCase().includes(q) ||
            (t.localities || []).some((l: any) => l.name.toLowerCase().includes(q))
        )
      );
    });
    return stateMatches || matchingDistricts.length > 0;
  });

  const filteredDistrictCards = cities.filter((d) => {
    if (stateFilter && String(d.state || '').toLowerCase() !== stateFilter.toLowerCase()) return false;
    if (statusFilter === 'ENABLED' && !(d.isActive && d.parentStateActive)) return false;
    if (statusFilter === 'DISABLED' && d.isActive && d.parentStateActive) return false;
    if (q) {
      return (
        d.name.toLowerCase().includes(q) ||
        (d.displayName || '').toLowerCase().includes(q) ||
        String(d.state || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-4 min-w-0">
      {/* Toolbar */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={viewLayout === 'hierarchy' ? 'default' : 'outline'}
                onClick={() => setViewLayout('hierarchy')}
              >
                <Layers className="h-3.5 w-3.5 mr-1.5" /> Hierarchy Tree
              </Button>
              <Button
                size="sm"
                variant={viewLayout === 'districts' ? 'default' : 'outline'}
                onClick={() => setViewLayout('districts')}
              >
                <MapPin className="h-3.5 w-3.5 mr-1.5" /> District Cards ({filteredDistrictCards.length})
              </Button>
            </div>
            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setShowAddState((v) => !v)}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Add State
                </Button>
                <Button size="sm" onClick={() => setShowAddDistrict((v) => !v)}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Add District
                </Button>
              </div>
            )}
          </div>

          {/* Search & Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search state, district, town, or locality..."
                className="pl-8 text-xs"
              />
            </div>
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="">All States ({states.length})</option>
              {states.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name} ({s.isActive ? 'Enabled' : 'Disabled'})
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">All Effective Statuses</option>
              <option value="ENABLED">Effectively Enabled</option>
              <option value="DISABLED">Disabled / Suspended</option>
            </select>
          </div>
        </CardContent>
      </Card>

      {/* Add State Inline Form */}
      {showAddState && canManage && (
        <Card className="border-purple-500/30 bg-purple-500/5">
          <CardContent className="p-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
            <div className="flex-1 space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-white/50 block">State Name</label>
              <Input
                value={newStateName}
                onChange={(e) => setNewStateName(e.target.value)}
                placeholder="e.g. Karnataka"
              />
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowAddState(false)}>Cancel</Button>
              <Button
                size="sm"
                isLoading={createStateMutation.isPending}
                onClick={() => newStateName.trim() && createStateMutation.mutate(newStateName.trim())}
              >
                Create State
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Add District Inline Form */}
      {showAddDistrict && canManage && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-white/50 block">Parent State</label>
              <select
                value={newDistrictState}
                onChange={(e) => setNewDistrictState(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                {states.map((s) => (
                  <option key={s.id} value={s.name}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-white/50 block">District Name</label>
              <Input
                value={newDistrictName}
                onChange={(e) => setNewDistrictName(e.target.value)}
                placeholder="e.g. Mysuru"
              />
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowAddDistrict(false)}>Cancel</Button>
              <Button
                size="sm"
                isLoading={createDistrictMutation.isPending}
                onClick={() => newDistrictName.trim() && createDistrictMutation.mutate()}
              >
                Create District
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Hierarchy View */}
      {viewLayout === 'hierarchy' ? (
        hierarchyLoading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : filteredHierarchy.length === 0 ? (
          <Card className="border-white/10 bg-white/[0.02]">
            <CardContent className="p-10 text-center text-xs text-white/45">
              No states or districts match the current search/filter criteria.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {filteredHierarchy.map((st) => {
              const isStOpen = Boolean(expandedStates[st.id] ?? (Boolean(q) || filteredHierarchy.length <= 2));
              return (
                <div key={st.id} className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
                  <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedStates((p) => ({ ...p, [st.id]: !isStOpen }))}
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      {isStOpen ? (
                        <ChevronDown className="h-4 w-4 text-white/50 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-white/50 shrink-0" />
                      )}
                      <Globe className="h-4 w-4 text-purple-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-white">{st.name}</span>
                          <Badge variant={st.isActive ? 'success' : 'secondary'} className="text-[9px]">
                            {st.isActive ? 'ENABLED' : 'DISABLED'}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-white/45">
                          {st.childCount} district(s) • {st.enabledServiceAreas} enabled / {st.disabledServiceAreas} disabled service areas
                        </p>
                      </div>
                    </button>
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant={st.isActive ? 'outline' : 'default'}
                          onClick={() => initiateImpactToggle('STATE', st.id, !st.isActive)}
                        >
                          {st.isActive ? 'Disable State' : 'Enable State'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            showConfirm({
                              title: `Delete State "${st.name}"?`,
                              message: 'This deletes the state record. Existing orders and historical addresses remain intact.',
                              confirmText: 'Delete State',
                              onConfirm: () => {
                                deleteStateMutation.mutate(st.id);
                              },
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                        </Button>
                      </div>
                    )}
                  </div>

                  {isStOpen && (
                    <div className="border-t border-white/5 p-3 sm:p-4 space-y-2.5 bg-black/20">
                      {(st.districts || []).length === 0 ? (
                        <p className="text-xs text-white/40 py-2">No districts configured in {st.name}.</p>
                      ) : (
                        st.districts.map((d: any) => {
                          const isDistOpen = Boolean(expandedDistricts[d.id]);
                          const distEffective = Boolean(st.isActive && d.isActive && !d.maintenanceMode);
                          return (
                            <div key={d.id} className="rounded-xl border border-white/10 bg-white/[0.02]">
                              <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => setExpandedDistricts((p) => ({ ...p, [d.id]: !isDistOpen }))}
                                  className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                                >
                                  {isDistOpen ? (
                                    <ChevronDown className="h-3.5 w-3.5 text-white/50 shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 text-white/50 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-bold text-white">{d.displayName || d.name}</span>
                                      <Badge variant={d.isActive ? 'success' : 'secondary'} className="text-[9px]">
                                        Config: {d.isActive ? 'ON' : 'OFF'}
                                      </Badge>
                                      <Badge variant={distEffective ? 'success' : 'warning'} className="text-[9px]">
                                        Effective: {distEffective ? 'ACTIVE' : !st.isActive ? 'BLOCKED BY STATE' : 'INACTIVE'}
                                      </Badge>
                                    </div>
                                    <p className="text-[11px] text-white/45">
                                      {d.childCount} towns • {d.enabledServiceAreas} ON / {d.disabledServiceAreas} OFF zones
                                    </p>
                                  </div>
                                </button>
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  <Button size="sm" variant="outline" onClick={() => onSelectDistrict(d.id)}>
                                    Open District
                                  </Button>
                                  <Button size="sm" variant="ghost" onClick={() => onOpenMapForDistrict(d.id)}>
                                    <MapIcon className="h-3.5 w-3.5 mr-1" /> Map
                                  </Button>
                                  {canManage && (
                                    <Button
                                      size="sm"
                                      variant={d.isActive ? 'outline' : 'default'}
                                      onClick={() => initiateImpactToggle('DISTRICT', d.id, !d.isActive)}
                                    >
                                      {d.isActive ? 'Disable' : 'Enable'}
                                    </Button>
                                  )}
                                </div>
                              </div>

                              {isDistOpen && (
                                <div className="border-t border-white/5 p-3 space-y-2 bg-black/25">
                                  {(d.towns || []).map((t: any) => {
                                    const isTownOpen = Boolean(expandedTowns[t.id]);
                                    return (
                                      <div key={t.id} className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5 space-y-2">
                                        <button
                                          type="button"
                                          onClick={() => setExpandedTowns((p) => ({ ...p, [t.id]: !isTownOpen }))}
                                          className="flex flex-wrap items-center gap-2 text-left w-full cursor-pointer"
                                        >
                                          {isTownOpen ? (
                                            <ChevronDown className="h-3 w-3 text-white/40 shrink-0" />
                                          ) : (
                                            <ChevronRight className="h-3 w-3 text-white/40 shrink-0" />
                                          )}
                                          <span className="text-xs font-semibold text-white/90">{t.displayName || t.name}</span>
                                          <Badge variant={t.isActive && distEffective ? 'success' : 'secondary'} className="text-[8px]">
                                            {t.isActive ? (distEffective ? 'Town Effective ON' : 'Town Config ON (Parent OFF)') : 'Town OFF'}
                                          </Badge>
                                          <span className="text-[10px] text-white/40">
                                            {t.childCount} localities • {t.enabledServiceAreas} ON / {t.disabledServiceAreas} OFF
                                          </span>
                                        </button>

                                        {isTownOpen && (
                                          <div className="pl-4 space-y-1.5">
                                            {(t.localities || []).map((loc: any) => (
                                              <div key={loc.id} className="rounded-lg border border-white/5 bg-black/30 p-2 space-y-1.5">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                  <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="text-xs text-white/85 font-medium">{loc.displayName || loc.name}</span>
                                                    <Badge variant={loc.isActive ? 'success' : 'secondary'} className="text-[8px]">
                                                      {loc.isActive ? 'Locality ON' : 'Locality OFF'}
                                                    </Badge>
                                                  </div>
                                                  <span className="text-[10px] text-white/40">
                                                    {(loc.serviceAreas || []).length} service area(s)
                                                  </span>
                                                </div>
                                                {(loc.serviceAreas || []).length > 0 && (
                                                  <div className="flex flex-wrap gap-1.5">
                                                    {loc.serviceAreas.map((sa: any) => (
                                                      <Badge
                                                        key={sa.id}
                                                        variant={sa.isActive ? 'success' : 'secondary'}
                                                        className="text-[9px]"
                                                      >
                                                        {sa.name} ({(sa.geometries || []).length} poly)
                                                      </Badge>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>
                                            ))}
                                            {(t.unlinkedServiceAreas || []).length > 0 && (
                                              <div className="flex flex-wrap gap-1.5 pt-1">
                                                {t.unlinkedServiceAreas.map((sa: any) => (
                                                  <Badge key={sa.id} variant={sa.isActive ? 'success' : 'secondary'} className="text-[9px]">
                                                    {sa.name} ({(sa.geometries || []).length} poly)
                                                  </Badge>
                                                ))}
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                  {(d.unassignedServiceAreas || []).length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                      <span className="text-[10px] text-white/40">Unassigned town areas:</span>
                                      {d.unassignedServiceAreas.map((sa: any) => (
                                        <Badge key={sa.id} variant={sa.isActive ? 'success' : 'secondary'} className="text-[9px]">
                                          {sa.name} ({(sa.geometries || []).length} poly)
                                        </Badge>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : citiesLoading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredDistrictCards.map((d: any) => (
            <Card key={d.id} className="border-white/10 bg-white/[0.02]">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white truncate">{d.displayName || d.name}</h3>
                    <p className="text-[11px] text-white/45">{d.state}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <Badge variant={d.isActive ? 'success' : 'secondary'} className="text-[9px]">
                      Config: {d.isActive ? 'ON' : 'OFF'}
                    </Badge>
                    <Badge variant={d.isActive && d.parentStateActive ? 'success' : 'warning'} className="text-[9px]">
                      Effective: {d.isActive && d.parentStateActive ? 'ACTIVE' : 'OFF'}
                    </Badge>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center bg-black/25 rounded-xl p-2">
                  <div>
                    <p className="text-[10px] text-white/40">Towns</p>
                    <p className="text-xs font-bold text-white">{d.townsCount ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-white/40">Areas</p>
                    <p className="text-xs font-bold text-white">{d.localitiesCount ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-white/40">PINs</p>
                    <p className="text-xs font-bold text-white">{d.postalCodesCount ?? 0}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" className="flex-1" onClick={() => onSelectDistrict(d.id)}>
                    Manage District
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onOpenMapForDistrict(d.id)}>
                    Map
                  </Button>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        showConfirm({
                          title: `Delete District "${d.name}"?`,
                          message: 'Deleting a district removes its towns and service areas.',
                          confirmText: 'Delete',
                          onConfirm: () => {
                            deleteDistrictMutation.mutate(d.id);
                          },
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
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

function DistrictDetailView({
  districtId,
  onBack,
  onOpenMap,
  onNavigate,
  onInitiateToggle,
}: {
  districtId: string;
  onBack: () => void;
  onOpenMap: () => void;
  onNavigate: (section: string) => void;
  onInitiateToggle: (targetIsActive: boolean) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { can } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canManage = can('locations.districts.manage') && canWriteInScope && !isReadOnly;

  const { data, isLoading, error } = useQuery({
    queryKey: ['district-details', districtId],
    queryFn: () => cityApi.getDistrictDetails(districtId),
  });

  const { data: auditData } = useQuery({
    queryKey: ['district-audit-logs', districtId],
    queryFn: () => cityApi.getDistrictAuditLogs(districtId),
  });

  const roleToggleMutation = useMutation({
    mutationFn: async (payload: { type: 'customer' | 'seller' | 'delivery'; body: Record<string, any> }) => {
      if (payload.type === 'customer') return cityApi.updateCustomerSettings(districtId, payload.body);
      if (payload.type === 'seller') return cityApi.updateSellerSettings(districtId, payload.body);
      return cityApi.updateDeliverySettings(districtId, payload.body);
    },
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      showToast('Role availability updated.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  if (isLoading) return <Skeleton className="h-96 rounded-2xl" />;
  if (error || !data?.district) {
    return (
      <Card className="border-rose-500/20 bg-rose-500/5">
        <CardContent className="p-6 space-y-3">
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back to States & Districts
          </Button>
          <p className="text-xs text-rose-300">Unable to load district details.</p>
        </CardContent>
      </Card>
    );
  }

  const d = data.district;
  const overview = data.overview || {};
  const coverage = data.coverageAnalysis || {};
  const assignedAdmins: any[] = data.assignedAdmins || [];
  const auditLogs: any[] = auditData?.logs || [];

  return (
    <div className="space-y-4 min-w-0">
      {/* Header Bar */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={onBack}>
                <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back
              </Button>
              <h2 className="text-lg font-bold text-white">{overview.districtName || d.name}</h2>
              <Badge variant="outline" className="text-[10px]">{d.state}</Badge>
              <Badge variant={d.isActive ? 'success' : 'secondary'} className="text-[10px]">
                Config: {d.isActive ? 'ENABLED' : 'DISABLED'}
              </Badge>
              <Badge
                variant={overview.effectiveStatus === 'LAUNCHED' ? 'success' : 'warning'}
                className="text-[10px]"
              >
                Effective: {overview.effectiveStatus}
              </Badge>
            </div>
            <p className="text-xs text-white/50">
              {overview.townsCount ?? 0} towns • {(d.localities || []).length} localities • {overview.serviceAreasCount ?? 0} service areas ({overview.effectivelyActiveServiceAreasCount ?? 0} effective active) • {overview.uniquePostalCodesCount ?? 0} PIN codes
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={onOpenMap}>
              <MapIcon className="h-3.5 w-3.5 mr-1.5" /> Open Coverage Map
            </Button>
            {canManage && (
              <Button
                size="sm"
                variant={d.isActive ? 'destructive' : 'default'}
                onClick={() => onInitiateToggle(!d.isActive)}
              >
                {d.isActive ? 'Disable District' : 'Enable District'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Overview Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Towns</p>
          <p className="text-lg font-bold text-white">{overview.townsCount ?? 0}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Localities</p>
          <p className="text-lg font-bold text-white">{(d.localities || []).length}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Service Areas</p>
          <p className="text-lg font-bold text-white">{overview.serviceAreasCount ?? 0}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Missing Polygons</p>
          <p className="text-lg font-bold text-amber-300">{coverage.missingBoundariesCount ?? 0}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Customers</p>
          <p className="text-lg font-bold text-white">{overview.customerCount ?? 0}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Active Shops</p>
          <p className="text-lg font-bold text-white">{overview.activeShopsCount ?? 0}</p>
        </div>
      </div>

      {/* Stacked Responsive Detail Sections (NO horizontal tabs!) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Channel Enablement */}
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
              Channel & Role Availability
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-black/25 border border-white/5">
              <span>Customer Ordering & Browsing</span>
              <Button
                size="sm"
                variant={d.isCustomerEnabled ? 'default' : 'outline'}
                disabled={!canManage}
                onClick={() =>
                  roleToggleMutation.mutate({
                    type: 'customer',
                    body: { isCustomerEnabled: !d.isCustomerEnabled, allowCustomerOrdering: !d.isCustomerEnabled },
                  })
                }
              >
                {d.isCustomerEnabled ? 'Enabled' : 'Disabled'}
              </Button>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-black/25 border border-white/5">
              <span>Seller Registration & Shops</span>
              <Button
                size="sm"
                variant={d.isSellerEnabled ? 'default' : 'outline'}
                disabled={!canManage}
                onClick={() =>
                  roleToggleMutation.mutate({
                    type: 'seller',
                    body: { isSellerEnabled: !d.isSellerEnabled, allowSellerRegistration: !d.isSellerEnabled, allowShopCreation: !d.isSellerEnabled },
                  })
                }
              >
                {d.isSellerEnabled ? 'Enabled' : 'Disabled'}
              </Button>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-black/25 border border-white/5">
              <span>Delivery Fleet Operations</span>
              <Button
                size="sm"
                variant={d.isDeliveryEnabled ? 'default' : 'outline'}
                disabled={!canManage}
                onClick={() =>
                  roleToggleMutation.mutate({
                    type: 'delivery',
                    body: { isDeliveryEnabled: !d.isDeliveryEnabled },
                  })
                }
              >
                {d.isDeliveryEnabled ? 'Enabled' : 'Disabled'}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Assigned Administrators & PIN Codes */}
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75 flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-purple-400" /> Assigned Administrators & PINs
            </CardTitle>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('permissions')} className="text-[11px]">
              Manage Permissions
            </Button>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="space-y-1.5">
              {assignedAdmins.length === 0 ? (
                <p className="text-white/45">Only Global Super Admins / Admins manage this district currently.</p>
              ) : (
                assignedAdmins.map((a) => (
                  <div key={a.scopeId} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-black/25">
                    <span className="text-white font-medium">{a.name || a.email}</span>
                    <Badge variant="outline" className="text-[9px]">{a.regionRole} ({a.scopeLevel})</Badge>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-1.5">
              <p className="text-[10px] uppercase tracking-wider text-white/45">
                Associated PIN Codes ({(coverage.uniquePostalCodes || []).length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(coverage.uniquePostalCodes || []).slice(0, 24).map((pin: string) => (
                  <span key={pin} className="px-2 py-0.5 rounded bg-white/5 font-mono text-[10px] text-white/80">
                    {pin}
                  </span>
                ))}
                {(coverage.uniquePostalCodes || []).length === 0 && (
                  <span className="text-white/40">No PIN codes linked yet.</span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Child Management Quick Navigation */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
            Child Towns, Localities & Service Areas
          </CardTitle>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => onNavigate('towns')}>Manage Towns</Button>
            <Button size="sm" variant="outline" onClick={() => onNavigate('localities')}>Manage Localities</Button>
            <Button size="sm" variant="outline" onClick={() => onNavigate('areas')}>Manage Service Areas</Button>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <p className="text-[10px] uppercase text-white/45 font-bold">Cities / Towns ({(d.cityTowns || []).length})</p>
            <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
              {(d.cityTowns || []).map((t: any) => (
                <div key={t.id} className="flex items-center justify-between p-2 rounded-lg bg-black/25">
                  <span className="text-white/90 truncate">{t.displayName || t.name}</span>
                  <Badge variant={t.effectiveIsActive ? 'success' : 'secondary'} className="text-[9px] shrink-0">
                    {t.effectiveIsActive ? 'Effective ON' : t.effectiveReason}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-[10px] uppercase text-white/45 font-bold">Service Areas ({(d.serviceAreas || []).length})</p>
            <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
              {(d.serviceAreas || []).map((sa: any) => (
                <div key={sa.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-black/25">
                  <span className="text-white/90 truncate">{sa.name} ({(sa.geometries || []).length} poly)</span>
                  <Badge variant={sa.effectiveIsActive ? 'success' : 'secondary'} className="text-[9px] shrink-0">
                    {sa.effectiveIsActive ? 'Effective ON' : sa.effectiveReason}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Recent District Changes */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75 flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-purple-400" /> Recent District Audit Changes
          </CardTitle>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-white/40">No audit entries recorded for this district yet.</p>
          ) : (
            <div className="divide-y divide-white/5 text-xs">
              {auditLogs.slice(0, 10).map((log: any) => (
                <div key={log.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-[9px]">{log.entityType}</Badge>
                    <span className="font-semibold text-white">{log.action}</span>
                    <span className="text-white/60">{log.entityLabel}</span>
                    {log.reason && <span className="text-white/45">— {log.reason}</span>}
                  </div>
                  <span className="text-[10px] text-white/40">{log.adminEmail || 'Admin'} • {new Date(log.createdAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
