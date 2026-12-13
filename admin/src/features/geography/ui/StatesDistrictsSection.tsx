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
import { DistrictDetailPanel, type DistrictSectionTab } from './DistrictDetailPanel';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Compass,
  Edit3,
  Globe,
  History,
  Layers,
  Map as MapIcon,
  MapPin,
  Plus,
  Power,
  Search,
  Shield,
  Table2,
  Trash2,
} from 'lucide-react';

export function StatesDistrictsSection({
  initialStateFilter = '',
  selectedDistrictId,
  initialDistrictSection = 'overview',
  initialDistrictTownId = '',
  onSelectDistrict,
  onOpenMapForDistrict,
  onNavigate,
}: {
  initialStateFilter?: string;
  selectedDistrictId: string | null;
  initialDistrictSection?: DistrictSectionTab;
  initialDistrictTownId?: string;
  onSelectDistrict: (id: string | null) => void;
  onOpenMapForDistrict: (districtId: string, areaId?: string, townId?: string, localityId?: string) => void;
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
  const [viewLayout, setViewLayout] = useState<'districts' | 'hierarchy'>('districts');
  const [showEmptyStates, setShowEmptyStates] = useState(false);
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
    entityType: 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
    districtId?: string;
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
    mutationFn: (name: string) => stateApi.createState({ name, isActive: false }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setNewStateName('');
      setShowAddState(false);
      showToast('State record created (disabled by default until configured).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const createDistrictMutation = useMutation({
    mutationFn: () => cityApi.createCity({ name: newDistrictName.trim(), state: newDistrictState, isActive: false }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setNewDistrictName('');
      setShowAddDistrict(false);
      showToast('District added (defaults to disabled until configured).', 'success');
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
      const reason = previewReason.trim() || undefined;
      if (pendingToggle.entityType === 'STATE') {
        return stateApi.updateState(pendingToggle.entityId, { isActive: pendingToggle.targetIsActive, reason } as any);
      }
      if (pendingToggle.entityType === 'DISTRICT') {
        return cityApi.toggleDistrictMaster(pendingToggle.entityId, { isActive: pendingToggle.targetIsActive, reason } as any);
      }
      if (!pendingToggle.districtId) throw new Error('District ID missing');
      if (pendingToggle.entityType === 'TOWN') {
        return cityApi.updateCityTown(pendingToggle.districtId, pendingToggle.entityId, { isActive: pendingToggle.targetIsActive, reason });
      }
      if (pendingToggle.entityType === 'LOCALITY') {
        return cityApi.updateLocality(pendingToggle.districtId, pendingToggle.entityId, { isActive: pendingToggle.targetIsActive, reason });
      }
      return cityApi.updateServiceArea(pendingToggle.districtId, pendingToggle.entityId, { isActive: pendingToggle.targetIsActive, reason });
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setPreviewOpen(false);
      setPendingToggle(null);
      setPreviewReason('');
      showToast(res?.message || 'Configuration saved (child preferences preserved).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message || 'Backend update failed.', 'error'),
  });

  const initiateImpactToggle = async (
    entityType: 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA',
    entityId: string,
    targetIsActive: boolean,
    districtId?: string
  ) => {
    setPendingToggle({ entityType, districtId, entityId, targetIsActive });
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
      setPendingToggle(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  if (selectedDistrictId) {
    return (
      <>
        <DistrictDetailPanel
          districtId={selectedDistrictId}
          initialSection={initialDistrictSection}
          initialTownId={initialDistrictTownId}
          onBack={() => onSelectDistrict(null)}
          onOpenMap={(areaId, townId, localityId) =>
            onOpenMapForDistrict(selectedDistrictId, areaId, townId, localityId)
          }
          onNavigate={onNavigate}
          onInitiateToggle={(entityType, entityId, isActive) =>
            initiateImpactToggle(entityType, entityId, isActive, selectedDistrictId)
          }
        />
        <ImpactPreviewDialog
          open={previewOpen}
          preview={previewData}
          loading={previewLoading}
          submitting={toggleCommitMutation.isPending}
          reason={previewReason}
          onReasonChange={setPreviewReason}
          onClose={() => {
            setPreviewOpen(false);
            setPendingToggle(null);
          }}
          onConfirm={() => toggleCommitMutation.mutate()}
        />
      </>
    );
  }

  const q = search.trim().toLowerCase();
  const emptyStatesCount = hierarchy.filter((st) => (st.districts || []).length === 0).length;

  const filteredHierarchy = hierarchy
    .map((st) => {
      if (stateFilter && st.name.toLowerCase() !== stateFilter.toLowerCase()) return null;
      const allDistricts: any[] = st.districts || [];
      if (!showEmptyStates && allDistricts.length === 0 && !q) return null;

      const stateNameMatches = Boolean(q) && st.name.toLowerCase().includes(q);
      const matchingDistricts = allDistricts.filter((d: any) => {
        const effOk = Boolean(d.effectiveIsActive ?? (st.isActive && d.isActive && !d.maintenanceMode && d.launchStatus === 'LAUNCHED'));
        const statusOk =
          statusFilter === 'ALL' ||
          (statusFilter === 'ENABLED' && effOk) ||
          (statusFilter === 'DISABLED' && !effOk);
        if (!statusOk) return false;
        if (!q || stateNameMatches) return true;
        return (
          d.name.toLowerCase().includes(q) ||
          (d.displayName || '').toLowerCase().includes(q) ||
          (d.towns || []).some(
            (t: any) =>
              t.name.toLowerCase().includes(q) ||
              (t.localities || []).some((l: any) => l.name.toLowerCase().includes(q)) ||
              (t.unlinkedServiceAreas || []).some((a: any) => a.name.toLowerCase().includes(q))
          ) ||
          (d.unassignedServiceAreas || []).some((a: any) => a.name.toLowerCase().includes(q))
        );
      });

      if (q && !stateNameMatches && matchingDistricts.length === 0) return null;
      if (statusFilter !== 'ALL' && matchingDistricts.length === 0) {
        if (allDistricts.length === 0) {
          if (statusFilter === 'ENABLED' && !st.isActive) return null;
          if (statusFilter === 'DISABLED' && st.isActive) return null;
          if (!showEmptyStates && !q) return null;
        } else {
          return null;
        }
      }

      return { ...st, districts: matchingDistricts };
    })
    .filter(Boolean) as any[];

  const filteredDistrictCards = cities.filter((d) => {
    if (stateFilter && String(d.state || '').toLowerCase() !== stateFilter.toLowerCase()) return false;
    const effOk = Boolean(d.effectiveIsActive ?? (d.isActive && d.parentStateActive && !d.maintenanceMode && d.launchStatus === 'LAUNCHED'));
    if (statusFilter === 'ENABLED' && !effOk) return false;
    if (statusFilter === 'DISABLED' && effOk) return false;
    if (q) {
      return (
        d.name.toLowerCase().includes(q) ||
        (d.displayName || '').toLowerCase().includes(q) ||
        String(d.state || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const populatedStates = states.filter((s) =>
    cities.some((c) => String(c.state || '').toLowerCase() === String(s.name || '').toLowerCase())
  );

  return (
    <div className="space-y-4 min-w-0">
      {/* Toolbar */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={viewLayout === 'districts' ? 'default' : 'outline'}
                onClick={() => setViewLayout('districts')}
              >
                <MapPin className="h-3.5 w-3.5 mr-1.5" /> Districts ({filteredDistrictCards.length})
              </Button>
              <Button
                size="sm"
                variant={viewLayout === 'hierarchy' ? 'default' : 'outline'}
                onClick={() => setViewLayout('hierarchy')}
              >
                <Layers className="h-3.5 w-3.5 mr-1.5" /> Hierarchy Tree
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onNavigate('master')}
              >
                <Table2 className="h-3.5 w-3.5 mr-1.5" /> Master Table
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
                placeholder="Search Mysuru, district, town, locality, or state..."
                className="pl-8 text-xs"
              />
            </div>
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="">All Configured States ({populatedStates.length})</option>
              {(showEmptyStates ? states : populatedStates).map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name} ({s.isActive ? 'Enabled' : 'Disabled'})
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">All Effective Statuses</option>
              <option value="ENABLED">Effectively Active</option>
              <option value="DISABLED">Disabled / Not Launched</option>
            </select>
          </div>

          {viewLayout === 'hierarchy' && emptyStatesCount > 0 && (
            <label className="inline-flex items-center gap-2 text-xs text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={showEmptyStates}
                onChange={(e) => setShowEmptyStates(e.target.checked)}
                className="rounded border-white/20"
              />
              <span>Show {emptyStatesCount} unconfigured master-data state(s) with 0 districts</span>
            </label>
          )}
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
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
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

      {/* Hierarchy Tree or District Cards */}
      {viewLayout === 'hierarchy' ? (
        hierarchyLoading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : filteredHierarchy.length === 0 ? (
          <Card className="border-white/10 bg-white/[0.02]">
            <CardContent className="p-10 text-center text-xs text-white/45 space-y-2">
              <p>No states or districts match the current search/filter criteria.</p>
              {!showEmptyStates && emptyStatesCount > 0 && (
                <p className="text-white/35">
                  ({emptyStatesCount} unconfigured states with 0 districts are hidden. Enable the checkbox above to view them.)
                </p>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {filteredHierarchy.map((st) => {
              const isStOpen = Boolean(expandedStates[st.id] ?? (Boolean(q) || filteredHierarchy.length <= 2));
              const effEnabled = st.effectiveEnabledServiceAreas ?? 0;
              const effDisabled = st.effectiveDisabledServiceAreas ?? 0;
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
                          {st.childCount === 0 && (
                            <Badge variant="outline" className="text-[9px]">No Districts Configured</Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-white/45">
                          {st.childCount} district(s) • {effEnabled} effectively active / {effDisabled} inactive service areas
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
                          const isDistOpen = Boolean(expandedDistricts[d.id] ?? Boolean(q));
                          const distEffective = Boolean(
                            d.effectiveIsActive ?? (st.isActive && d.isActive && !d.maintenanceMode && d.launchStatus === 'LAUNCHED')
                          );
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
                                        Effective: {distEffective ? 'ACTIVE' : !st.isActive ? 'BLOCKED BY STATE' : d.launchStatus !== 'LAUNCHED' ? d.launchStatus : 'INACTIVE'}
                                      </Badge>
                                    </div>
                                    <p className="text-[11px] text-white/45">
                                      {d.childCount} towns • {d.localitiesCount ?? 0} localities • {d.effectiveEnabledServiceAreas ?? d.enabledServiceAreas} live / {d.effectiveDisabledServiceAreas ?? d.disabledServiceAreas} inactive zones
                                    </p>
                                  </div>
                                </button>
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  <Button size="sm" variant="outline" onClick={() => onSelectDistrict(d.id)}>
                                    Manage District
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
                                    const isTownOpen = Boolean(expandedTowns[t.id] ?? Boolean(q));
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
                                          <Badge variant={t.effectiveIsActive ? 'success' : 'secondary'} className="text-[8px]">
                                            {t.effectiveIsActive ? 'Effective ON' : t.isActive ? `Config ON (${t.launchStatus !== 'LAUNCHED' ? t.launchStatus : 'Parent OFF'})` : 'Town OFF'}
                                          </Badge>
                                          <span className="text-[10px] text-white/40">
                                            {t.childCount} localities • {t.effectiveEnabledServiceAreas ?? t.enabledServiceAreas} live / {t.effectiveDisabledServiceAreas ?? t.disabledServiceAreas} inactive
                                          </span>
                                        </button>

                                        {isTownOpen && (
                                          <div className="pl-4 space-y-1.5">
                                            {(t.localities || []).map((loc: any) => (
                                              <div key={loc.id} className="rounded-lg border border-white/5 bg-black/30 p-2 space-y-1.5">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                  <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="text-xs text-white/85 font-medium">{loc.displayName || loc.name}</span>
                                                    <Badge variant={loc.effectiveIsActive ? 'success' : 'secondary'} className="text-[8px]">
                                                      {loc.effectiveIsActive ? 'Locality Effective ON' : loc.isActive ? 'Locality Config ON (Parent OFF)' : 'Locality OFF'}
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
                                                        variant={sa.effectiveIsActive ? 'success' : sa.isActive ? 'warning' : 'secondary'}
                                                        className="text-[9px]"
                                                      >
                                                        {sa.name} ({(sa.geometries || []).filter((g: any) => !g.isDraft).length} pub / {(sa.geometries || []).filter((g: any) => g.isDraft).length} draft)
                                                      </Badge>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>
                                            ))}
                                            {(t.unlinkedServiceAreas || []).length > 0 && (
                                              <div className="flex flex-wrap gap-1.5 pt-1">
                                                {t.unlinkedServiceAreas.map((sa: any) => (
                                                  <Badge key={sa.id} variant={sa.effectiveIsActive ? 'success' : 'secondary'} className="text-[9px]">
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
                                        <Badge key={sa.id} variant={sa.effectiveIsActive ? 'success' : 'secondary'} className="text-[9px]">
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
      ) : filteredDistrictCards.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-10 text-center text-xs text-white/45">
            No districts match your current search or filter criteria.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredDistrictCards.map((d: any) => {
            const effOk = Boolean(d.effectiveIsActive ?? (d.isActive && d.parentStateActive && !d.maintenanceMode && d.launchStatus === 'LAUNCHED'));
            return (
              <Card key={d.id} className="border-white/10 bg-white/[0.02]">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white truncate">{d.displayName || d.name}</h3>
                      <p className="text-[11px] text-white/45">{d.state} • {d.launchStatus}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge variant={d.isActive ? 'success' : 'secondary'} className="text-[9px]">
                        Config: {d.isActive ? 'ON' : 'OFF'}
                      </Badge>
                      <Badge variant={effOk ? 'success' : 'warning'} className="text-[9px]">
                        Effective: {effOk ? 'ACTIVE' : !d.parentStateActive ? 'STATE OFF' : d.maintenanceMode ? 'MAINTENANCE' : 'OFF'}
                      </Badge>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center bg-black/25 rounded-xl p-2">
                    <div>
                      <p className="text-[10px] text-white/40">Towns</p>
                      <p className="text-xs font-bold text-white">{d.townsCount ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-white/40">Localities</p>
                      <p className="text-xs font-bold text-white">{d.realLocalitiesCount ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-white/40">Areas</p>
                      <p className="text-xs font-bold text-white">{d.effectiveActiveLocalitiesCount ?? 0}/{d.serviceAreasCount ?? d.localitiesCount ?? 0}</p>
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
        onClose={() => {
          setPreviewOpen(false);
          setPendingToggle(null);
        }}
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
  onOpenMap: (areaId?: string) => void;
  onNavigate: (section: string) => void;
  onInitiateToggle: (entityType: 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA', entityId: string, targetIsActive: boolean) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { can } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canManage = can('locations.districts.manage') && canWriteInScope && !isReadOnly;

  const [activeActionPanel, setActiveActionPanel] = useState<'none' | 'town' | 'locality' | 'area' | 'edit'>('none');
  const [townName, setTownName] = useState('');
  const [localityName, setLocalityName] = useState('');
  const [localityTownId, setLocalityTownId] = useState('');
  const [localityPins, setLocalityPins] = useState('');
  const [areaName, setAreaName] = useState('');
  const [areaTownId, setAreaTownId] = useState('');
  const [areaLocalityId, setAreaLocalityId] = useState('');
  const [areaPins, setAreaPins] = useState('');
  const [areaPriority, setAreaPriority] = useState('0');

  // District Edit form
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editLaunchStatus, setEditLaunchStatus] = useState('LAUNCHED');
  const [editMaintenance, setEditMaintenance] = useState(false);
  const [editComingSoonMsg, setEditComingSoonMsg] = useState('');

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
      showToast('Channel availability updated.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const addTownMutation = useMutation({
    mutationFn: () => cityApi.createCityTown(districtId, { name: townName.trim(), isActive: false }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setTownName('');
      setActiveActionPanel('none');
      showToast('Town created (disabled until enabled by admin).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const addLocalityMutation = useMutation({
    mutationFn: () =>
      cityApi.createLocality(districtId, {
        name: localityName.trim(),
        cityTownId: localityTownId || null,
        postalCodes: localityPins,
        isActive: false,
      }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setLocalityName('');
      setLocalityPins('');
      setActiveActionPanel('none');
      showToast('Locality created (disabled until enabled by admin).', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const addAreaMutation = useMutation({
    mutationFn: () =>
      cityApi.createServiceArea(districtId, {
        name: areaName.trim(),
        cityTownId: areaTownId || null,
        localityId: areaLocalityId || null,
        postalCodes: areaPins,
        priority: Number(areaPriority) || 0,
        isActive: false,
      }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setAreaName('');
      setAreaPins('');
      setAreaPriority('0');
      setActiveActionPanel('none');
      showToast('Service area created. Draw and publish its polygon on Coverage Map to activate.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const updateDistrictSettingsMutation = useMutation({
    mutationFn: async () => {
      await cityApi.updateGeneralSettings(districtId, {
        displayName: editDisplayName.trim() || undefined,
        launchStatus: editLaunchStatus,
        maintenanceMode: editMaintenance,
      });
      await cityApi.updateLaunchConfig(districtId, {
        comingSoonMessage: editComingSoonMsg.trim() || null,
      });
    },
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setActiveActionPanel('none');
      showToast('District configuration saved.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  if (isLoading) return <Skeleton className="h-96 rounded-2xl" />;
  if (error || !data?.district) {
    return (
      <Card className="border-rose-500/20 bg-rose-500/5">
        <CardContent className="p-6 space-y-3">
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back to Districts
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
  const towns: any[] = d.cityTowns || [];
  const localities: any[] = d.localities || [];
  const serviceAreas: any[] = d.serviceAreas || [];

  const openEditPanel = () => {
    setEditDisplayName(d.displayName || d.name || '');
    setEditLaunchStatus(d.launchStatus || 'LAUNCHED');
    setEditMaintenance(Boolean(d.maintenanceMode));
    setEditComingSoonMsg(d.comingSoonMessage || '');
    setActiveActionPanel((p) => (p === 'edit' ? 'none' : 'edit'));
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Header & Straightforward Actions */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" onClick={onBack}>
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" /> All Districts
                </Button>
                <h2 className="text-lg font-bold text-white">{overview.districtName || d.name}</h2>
                <Badge variant="outline" className="text-[10px]">State: {d.state}</Badge>
                <Badge variant={d.isActive ? 'success' : 'secondary'} className="text-[10px]">
                  Configured: {d.isActive ? 'ENABLED' : 'DISABLED'}
                </Badge>
                <Badge
                  variant={overview.effectiveStatus === 'LAUNCHED' ? 'success' : 'warning'}
                  className="text-[10px]"
                >
                  Effective: {overview.effectiveStatus}
                </Badge>
              </div>
              <p className="text-xs text-white/50">
                {!data.isParentStateActive
                  ? `Blocked because parent state ${d.state} is disabled.`
                  : !d.isActive
                  ? 'District master toggle is OFF — all child towns, localities, and service areas are suspended.'
                  : d.maintenanceMode
                  ? 'District is in Maintenance Mode.'
                  : d.launchStatus !== 'LAUNCHED'
                  ? `Launch status is ${d.launchStatus} (must be LAUNCHED to serve customers).`
                  : 'District is live. Serviceability requires an enabled Town, Locality, Service Area, and Published Polygon.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" variant="outline" onClick={() => onOpenMap()} title="View and edit service-area polygons on map">
                <MapIcon className="h-3.5 w-3.5 mr-1.5" /> View Coverage
              </Button>
              <Button size="sm" variant="outline" onClick={() => onNavigate('diagnostics')} title="Test exact coordinates for this district">
                <Compass className="h-3.5 w-3.5 mr-1.5" /> View Diagnostics
              </Button>
              {canManage && (
                <Button
                  size="sm"
                  variant={d.isActive ? 'destructive' : 'default'}
                  onClick={() => onInitiateToggle('DISTRICT', d.id, !d.isActive)}
                >
                  <Power className="h-3.5 w-3.5 mr-1.5" /> {d.isActive ? 'Disable District' : 'Enable District'}
                </Button>
              )}
            </div>
          </div>

          {/* Direct Action Bar with Clear Explanations */}
          {canManage && (
            <div className="pt-2 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setActiveActionPanel((p) => (p === 'town' ? 'none' : 'town'))}
                className="text-left p-2.5 rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Plus className="h-3.5 w-3.5 text-sky-400" /> Add Town
                </div>
                <p className="text-[10px] text-white/45 mt-0.5">Create a city or town under {d.displayName || d.name}.</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveActionPanel((p) => (p === 'locality' ? 'none' : 'locality'))}
                className="text-left p-2.5 rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Plus className="h-3.5 w-3.5 text-cyan-400" /> Add Locality
                </div>
                <p className="text-[10px] text-white/45 mt-0.5">Add a named neighborhood linked to a town & PINs.</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveActionPanel((p) => (p === 'area' ? 'none' : 'area'))}
                className="text-left p-2.5 rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Plus className="h-3.5 w-3.5 text-emerald-400" /> Add Service Area
                </div>
                <p className="text-[10px] text-white/45 mt-0.5">Create a polygon-backed delivery zone under a locality.</p>
              </button>

              <button
                type="button"
                onClick={openEditPanel}
                className="text-left p-2.5 rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Edit3 className="h-3.5 w-3.5 text-purple-400" /> Edit District
                </div>
                <p className="text-[10px] text-white/45 mt-0.5">Update display name, launch status, or maintenance.</p>
              </button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Inline Action Panels */}
      {activeActionPanel === 'town' && canManage && (
        <Card className="border-sky-500/30 bg-sky-500/5">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-end gap-3 text-xs">
            <div className="flex-1 space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">New Town / City Name</label>
              <Input value={townName} onChange={(e) => setTownName(e.target.value)} placeholder="e.g. Nanjangud" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setActiveActionPanel('none')}>Cancel</Button>
              <Button size="sm" isLoading={addTownMutation.isPending} disabled={!townName.trim()} onClick={() => addTownMutation.mutate()}>
                Save Town
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {activeActionPanel === 'locality' && canManage && (
        <Card className="border-cyan-500/30 bg-cyan-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Parent Town</label>
              <select
                value={localityTownId}
                onChange={(e) => setLocalityTownId(e.target.value)}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">District-wide</option>
                {towns.map((t: any) => (
                  <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Locality Name</label>
              <Input value={localityName} onChange={(e) => setLocalityName(e.target.value)} placeholder="e.g. Vijayanagar" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">PIN Codes (comma-separated)</label>
              <div className="flex gap-2">
                <Input value={localityPins} onChange={(e) => setLocalityPins(e.target.value)} placeholder="570017" />
                <Button size="sm" isLoading={addLocalityMutation.isPending} disabled={!localityName.trim()} onClick={() => addLocalityMutation.mutate()}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setActiveActionPanel('none')}>Cancel</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {activeActionPanel === 'area' && canManage && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Parent Town</label>
              <select
                value={areaTownId}
                onChange={(e) => {
                  setAreaTownId(e.target.value);
                  setAreaLocalityId('');
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">District-wide</option>
                {towns.map((t: any) => (
                  <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Parent Locality</label>
              <select
                value={areaLocalityId}
                onChange={(e) => setAreaLocalityId(e.target.value)}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">Select locality...</option>
                {localities
                  .filter((l: any) => !areaTownId || l.cityTownId === areaTownId)
                  .map((l: any) => (
                    <option key={l.id} value={l.id}>{l.displayName || l.name}</option>
                  ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Service Area Name</label>
              <Input value={areaName} onChange={(e) => setAreaName(e.target.value)} placeholder="e.g. Vijayanagar Stage 2" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">PINs & Priority</label>
              <div className="flex gap-1.5">
                <Input value={areaPins} onChange={(e) => setAreaPins(e.target.value)} placeholder="570017" />
                <Input type="number" value={areaPriority} onChange={(e) => setAreaPriority(e.target.value)} className="w-20" />
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setActiveActionPanel('none')}>Cancel</Button>
              <Button size="sm" isLoading={addAreaMutation.isPending} disabled={!areaName.trim()} onClick={() => addAreaMutation.mutate()}>
                Create Zone
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {activeActionPanel === 'edit' && canManage && (
        <Card className="border-purple-500/30 bg-purple-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end text-xs">
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Display Name</label>
              <Input value={editDisplayName} onChange={(e) => setEditDisplayName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Launch Status</label>
              <select
                value={editLaunchStatus}
                onChange={(e) => setEditLaunchStatus(e.target.value)}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="LAUNCHED">LAUNCHED (Operational)</option>
                <option value="COMING_SOON">COMING_SOON</option>
                <option value="PLANNED">PLANNED</option>
                <option value="MAINTENANCE">MAINTENANCE</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] uppercase font-bold text-white/50 block">Customer Notice</label>
              <Input value={editComingSoonMsg} onChange={(e) => setEditComingSoonMsg(e.target.value)} placeholder="Optional message..." />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-white/75 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editMaintenance}
                  onChange={(e) => setEditMaintenance(e.target.checked)}
                />
                <span>Maintenance</span>
              </label>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setActiveActionPanel('none')}>Cancel</Button>
                <Button size="sm" isLoading={updateDistrictSettingsMutation.isPending} onClick={() => updateDistrictSettingsMutation.mutate()}>
                  Save Changes
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Coverage Summary Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Towns</p>
          <p className="text-lg font-bold text-white">{towns.length}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Localities</p>
          <p className="text-lg font-bold text-white">{localities.length}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Service Areas</p>
          <p className="text-lg font-bold text-white">
            {serviceAreas.filter((a) => a.effectiveIsActive).length}/{serviceAreas.length}
          </p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Missing Polygons</p>
          <p className="text-lg font-bold text-amber-300">{coverage.missingBoundariesCount ?? 0}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">PIN Codes</p>
          <p className="text-lg font-bold text-white">{overview.uniquePostalCodesCount ?? 0}</p>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] text-white/45 uppercase">Active Shops</p>
          <p className="text-lg font-bold text-white">{overview.activeShopsCount ?? 0}</p>
        </div>
      </div>

      {/* Channel Availability + Assigned Admins & PINs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
              Channel & Role Availability
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/25 border border-white/5">
              <span>Customer Ordering & Browsing</span>
              <Button
                size="sm"
                variant={d.isCustomerEnabled ? 'default' : 'outline'}
                disabled={!canManage || roleToggleMutation.isPending}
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
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/25 border border-white/5">
              <span>Seller Registration & Shops</span>
              <Button
                size="sm"
                variant={d.isSellerEnabled ? 'default' : 'outline'}
                disabled={!canManage || roleToggleMutation.isPending}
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
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/25 border border-white/5">
              <span>Delivery Fleet Operations</span>
              <Button
                size="sm"
                variant={d.isDeliveryEnabled ? 'default' : 'outline'}
                disabled={!canManage || roleToggleMutation.isPending}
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

      {/* Towns, Localities, and Service Areas with Direct Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Towns */}
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
              Cities / Towns ({towns.length})
            </CardTitle>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('towns')} className="text-[11px]">
              Open All
            </Button>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs max-h-72 overflow-y-auto">
            {towns.length === 0 ? (
              <p className="text-white/40">No towns added yet.</p>
            ) : (
              towns.map((t: any) => (
                <div key={t.id} className="p-2 rounded-lg bg-black/25 border border-white/5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-white/90 font-medium truncate">{t.displayName || t.name}</p>
                    <p className="text-[10px] text-white/45 truncate">
                      {t.effectiveIsActive ? 'Effective: LIVE' : t.effectiveReason}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant={t.isActive ? 'outline' : 'default'}
                      onClick={() => onInitiateToggle('TOWN', t.id, !t.isActive)}
                      className="h-7 px-2 text-[11px] shrink-0"
                    >
                      {t.isActive ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Localities */}
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
              Localities ({localities.length})
            </CardTitle>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('localities')} className="text-[11px]">
              Open All
            </Button>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs max-h-72 overflow-y-auto">
            {localities.length === 0 ? (
              <p className="text-white/40">No localities added yet.</p>
            ) : (
              localities.map((loc: any) => (
                <div key={loc.id} className="p-2 rounded-lg bg-black/25 border border-white/5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-white/90 font-medium truncate">{loc.displayName || loc.name}</p>
                    <p className="text-[10px] text-white/45 truncate">
                      {loc.parentTownName ? `${loc.parentTownName} • ` : ''}{loc.effectiveIsActive ? 'Effective: LIVE' : loc.effectiveReason}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant={loc.isActive ? 'outline' : 'default'}
                      onClick={() => onInitiateToggle('LOCALITY', loc.id, !loc.isActive)}
                      className="h-7 px-2 text-[11px] shrink-0"
                    >
                      {loc.isActive ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Service Areas */}
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
              Service Areas ({serviceAreas.length})
            </CardTitle>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('areas')} className="text-[11px]">
              Open All
            </Button>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs max-h-72 overflow-y-auto">
            {serviceAreas.length === 0 ? (
              <p className="text-white/40">No service areas configured yet.</p>
            ) : (
              serviceAreas.map((sa: any) => (
                <div key={sa.id} className="p-2 rounded-lg bg-black/25 border border-white/5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-white/90 font-medium truncate">{sa.name}</p>
                    <p className="text-[10px] text-white/45 truncate">
                      {sa.polygonStatus || 'MISSING'} • {sa.effectiveIsActive ? 'LIVE' : sa.effectiveReason}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button size="sm" variant="ghost" onClick={() => onOpenMap(sa.id)} className="h-7 px-2 text-[11px]">
                      Map
                    </Button>
                    {canManage && (
                      <Button
                        size="sm"
                        variant={sa.isActive ? 'outline' : 'default'}
                        onClick={() => onInitiateToggle('SERVICE_AREA', sa.id, !sa.isActive)}
                        className="h-7 px-2 text-[11px]"
                      >
                        {sa.isActive ? 'Disable' : 'Enable'}
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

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
