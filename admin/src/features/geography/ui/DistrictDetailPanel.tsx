'use client';

import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cityApi } from '../../cities/api/cityApi';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  Activity,
  ArrowLeft,
  Building2,
  Compass,
  Edit3,
  History,
  Layers,
  Map as MapIcon,
  MapPin,
  Plus,
  Power,
  Search,
  Shield,
  Split,
  Trees,
} from 'lucide-react';

export type DistrictSectionTab =
  | 'overview'
  | 'subdivisions'
  | 'towns'
  | 'villages'
  | 'localities'
  | 'service-areas'
  | 'map'
  | 'permissions'
  | 'history';

const DISTRICT_SECTIONS: Array<{ id: DistrictSectionTab; label: string; icon: any }> = [
  { id: 'overview', label: '1. Overview', icon: Activity },
  { id: 'subdivisions', label: '2. Subdivisions / Taluks', icon: Split },
  { id: 'towns', label: '3. Towns & Cities', icon: Building2 },
  { id: 'villages', label: '4. Villages', icon: Trees },
  { id: 'localities', label: '5. Localities', icon: Layers },
  { id: 'service-areas', label: '6. Service Areas', icon: MapPin },
  { id: 'map', label: '7. Coverage Map', icon: MapIcon },
  { id: 'permissions', label: '8. Permissions', icon: Shield },
  { id: 'history', label: '9. History', icon: History },
];

export function DistrictDetailPanel({
  districtId,
  initialSection = 'overview',
  initialTownId = '',
  onBack,
  onOpenMap,
  onNavigate,
  onInitiateToggle,
}: {
  districtId: string;
  initialSection?: DistrictSectionTab;
  initialTownId?: string;
  onBack: () => void;
  onOpenMap: (areaId?: string, townId?: string, localityId?: string) => void;
  onNavigate: (section: string) => void;
  onInitiateToggle: (entityType: 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA', entityId: string, targetIsActive: boolean) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { can } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canManage = can('locations.districts.manage') && canWriteInScope && !isReadOnly;

  const [section, setSection] = useState<DistrictSectionTab>(initialSection);
  const [filterSubId, setFilterSubId] = useState('');
  const [filterTownId, setFilterTownId] = useState(initialTownId);
  const [localitySearch, setLocalitySearch] = useState('');

  // Inline create/edit states
  const [showAddSub, setShowAddSub] = useState(false);
  const [subName, setSubName] = useState('');
  const [subLgdCode, setSubLgdCode] = useState('');

  const [showAddTown, setShowAddTown] = useState(false);
  const [townName, setTownName] = useState('');
  const [townSubId, setTownSubId] = useState('');
  const [townType, setTownType] = useState<'CITY' | 'TOWN' | 'VILLAGE'>('TOWN');

  const [showAddLocality, setShowAddLocality] = useState(false);
  const [locName, setLocName] = useState('');
  const [locSubId, setLocSubId] = useState('');
  const [locTownId, setLocTownId] = useState('');
  const [locPins, setLocPins] = useState('');

  const [editingLocId, setEditingLocId] = useState<string | null>(null);
  const [editLocTownId, setEditLocTownId] = useState('');
  const [editLocSubId, setEditLocSubId] = useState('');
  const [editLocPins, setEditLocPins] = useState('');

  const [showAddArea, setShowAddArea] = useState(false);
  const [areaName, setAreaName] = useState('');
  const [areaTownId, setAreaTownId] = useState('');
  const [areaLocalityId, setAreaLocalityId] = useState('');
  const [areaPins, setAreaPins] = useState('');

  const [showEditDistrict, setShowEditDistrict] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editLaunchStatus, setEditLaunchStatus] = useState('LAUNCHED');
  const [editMaintenance, setEditMaintenance] = useState(false);
  const [editComingSoonMsg, setEditComingSoonMsg] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['district-details', districtId],
    queryFn: () => cityApi.getDistrictDetails(districtId),
    enabled: Boolean(districtId),
  });

  const { data: auditData } = useQuery({
    queryKey: ['district-audit', districtId],
    queryFn: () => cityApi.getDistrictAuditLogs(districtId),
    enabled: Boolean(districtId),
  });

  const addSubMutation = useMutation({
    mutationFn: () =>
      cityApi.createSubdivision(districtId, {
        name: subName.trim(),
        lgdCode: subLgdCode.trim() || undefined,
        isActive: true,
        isVerified: true,
      }),
    onSuccess: (res) => {
      showToast(res.message || 'Subdivision / Taluk created', 'success');
      setSubName('');
      setSubLgdCode('');
      setShowAddSub(false);
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to create subdivision', 'error'),
  });

  const toggleSubMutation = useMutation({
    mutationFn: ({ subId, isActive }: { subId: string; isActive: boolean }) =>
      cityApi.updateSubdivision(districtId, subId, { isActive }),
    onSuccess: (res) => {
      showToast(res.message || 'Subdivision updated', 'success');
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to update subdivision', 'error'),
  });

  const addTownMutation = useMutation({
    mutationFn: () =>
      cityApi.createCityTown(districtId, {
        name: townName.trim(),
        subdivisionId: townSubId || null,
        settlementType: townType,
        isActive: false,
        launchStatus: 'COMING_SOON',
      }),
    onSuccess: (res) => {
      showToast(res.message || 'Settlement created', 'success');
      setTownName('');
      setShowAddTown(false);
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to add settlement', 'error'),
  });

  const addLocalityMutation = useMutation({
    mutationFn: () =>
      cityApi.createLocality(districtId, {
        name: locName.trim(),
        subdivisionId: locSubId || null,
        cityTownId: locTownId || null,
        postalCodes: locPins,
        isActive: false,
      }),
    onSuccess: (res) => {
      showToast(res.message || 'Locality created (geographic master data)', 'success');
      setLocName('');
      setLocPins('');
      setShowAddLocality(false);
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to create locality', 'error'),
  });

  const updateLocalityParentMutation = useMutation({
    mutationFn: () =>
      cityApi.updateLocality(districtId, editingLocId!, {
        cityTownId: editLocTownId || null,
        subdivisionId: editLocSubId || null,
        postalCodes: editLocPins,
      }),
    onSuccess: (res) => {
      showToast(res.message || 'Locality updated', 'success');
      setEditingLocId(null);
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to update locality', 'error'),
  });

  const addAreaMutation = useMutation({
    mutationFn: () =>
      cityApi.createServiceArea(districtId, {
        name: areaName.trim(),
        cityTownId: areaTownId || null,
        localityId: areaLocalityId || null,
        postalCodes: areaPins,
        isActive: false,
      }),
    onSuccess: (res) => {
      showToast(res.message || 'Service area created', 'success');
      setAreaName('');
      setAreaPins('');
      setShowAddArea(false);
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to create service area', 'error'),
  });

  const roleToggleMutation = useMutation({
    mutationFn: ({ type, body }: { type: 'customer' | 'seller' | 'delivery'; body: any }) => {
      if (type === 'customer') return cityApi.updateCustomerSettings(districtId, body);
      if (type === 'seller') return cityApi.updateSellerSettings(districtId, body);
      return cityApi.updateDeliverySettings(districtId, body);
    },
    onSuccess: (res) => {
      showToast(res.message || 'Channel updated', 'success');
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to update channel', 'error'),
  });

  const updateDistrictSettingsMutation = useMutation({
    mutationFn: async () => {
      await cityApi.updateGeneralSettings(districtId, { displayName: editDisplayName });
      return cityApi.updateLaunchConfig(districtId, {
        launchStatus: editLaunchStatus,
        maintenanceMode: editMaintenance,
        comingSoonMessage: editComingSoonMsg,
      });
    },
    onSuccess: (res) => {
      showToast(res.message || 'District updated', 'success');
      setShowEditDistrict(false);
      invalidateGeographyQueries(qc);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || 'Failed to update district', 'error'),
  });

  const d = data?.district;
  const overview = data?.overview || {};
  const coverage = data?.coverageAnalysis || {};
  const assignedAdmins: any[] = data?.assignedAdmins ?? [];
  const auditLogs: any[] = auditData?.logs ?? [];

  const subdivisions: any[] = d?.subdivisions ?? [];
  const allSettlements: any[] = d?.cityTowns ?? [];
  const townsAndCities = useMemo(() => allSettlements.filter((t: any) => t.settlementType !== 'VILLAGE'), [allSettlements]);
  const villages = useMemo(() => allSettlements.filter((t: any) => t.settlementType === 'VILLAGE'), [allSettlements]);
  const localities: any[] = d?.localities ?? [];
  const serviceAreas: any[] = d?.serviceAreas ?? [];

  const filteredTowns = useMemo(
    () => townsAndCities.filter((t: any) => !filterSubId || t.subdivisionId === filterSubId),
    [townsAndCities, filterSubId]
  );
  const filteredVillages = useMemo(
    () => villages.filter((t: any) => !filterSubId || t.subdivisionId === filterSubId),
    [villages, filterSubId]
  );
  const filteredLocalities = useMemo(() => {
    const q = localitySearch.trim().toLowerCase();
    return localities.filter((l: any) => {
      if (filterSubId && l.subdivisionId !== filterSubId) return false;
      if (filterTownId && l.cityTownId !== filterTownId) return false;
      if (q) {
        const blob = [l.name, l.displayName, l.parentTownName, l.subdivisionName, ...(l.postalCodes || []), ...(l.aliases || [])]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [localities, filterSubId, filterTownId, localitySearch]);

  if (isLoading) {
    return <Skeleton className="h-96 rounded-2xl" />;
  }

  if (!d) {
    return (
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-8 text-center space-y-3">
          <p className="text-sm text-white/70">District not found or access denied.</p>
          <Button size="sm" variant="outline" onClick={onBack}>Back to Districts</Button>
        </CardContent>
      </Card>
    );
  }

  const effectiveLive = Boolean(data?.isParentStateActive && d.isActive && !d.maintenanceMode && d.launchStatus === 'LAUNCHED');

  return (
    <div className="space-y-4 min-w-0">
      {/* Breadcrumb & District Header */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-white/50">
                <button type="button" onClick={onBack} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                  <ArrowLeft className="h-3.5 w-3.5" /> {d.state} Districts
                </button>
                <span>→</span>
                <span className="text-purple-300 font-semibold">{d.displayName || d.name} District</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-white">{d.displayName || d.name} District</h2>
                {d.lgdCode && <Badge variant="outline" className="text-[10px]">LGD {d.lgdCode}</Badge>}
                <Badge variant={d.isActive ? 'success' : 'secondary'} className="text-[10px]">
                  Config: {d.isActive ? 'ENABLED' : 'DISABLED'}
                </Badge>
                <Badge variant={effectiveLive ? 'success' : 'warning'} className="text-[10px]">
                  Effective: {overview.effectiveStatus || (effectiveLive ? 'AVAILABLE' : 'DISABLED')}
                </Badge>
              </div>
              <p className="text-xs text-white/50">
                {subdivisions.length} Taluk(s) • {townsAndCities.length} Town/City • {villages.length} Village(s) • {localities.length} Localities • {overview.publishedPolygonsCount ?? 0} Published Polygons
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" variant="outline" onClick={() => onOpenMap()}>
                <MapIcon className="h-3.5 w-3.5 mr-1.5" /> Coverage Map
              </Button>
              <Button size="sm" variant="outline" onClick={() => onNavigate('diagnostics')}>
                <Compass className="h-3.5 w-3.5 mr-1.5" /> Diagnostics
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
        </CardContent>
      </Card>

      {/* Split Vertical District Section Nav + Section Content (Zero horizontal scroll) */}
      <div className="flex flex-col lg:flex-row gap-4 items-start min-w-0">
        <aside className="w-full lg:w-56 shrink-0 rounded-2xl border border-white/10 bg-white/[0.02] p-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
          {DISTRICT_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = section === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setSection(sec.id)}
                className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-left cursor-pointer transition-colors ${
                  active
                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30'
                    : 'text-white/65 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </aside>

        <div className="flex-1 w-full min-w-0 space-y-4">
          {/* Active filter indicator */}
          {(filterSubId || filterTownId) && (
            <div className="p-2.5 rounded-xl border border-purple-500/25 bg-purple-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-purple-100">
                Filtered:{' '}
                {filterSubId && `Taluk: ${subdivisions.find((s) => s.id === filterSubId)?.name || ''} `}
                {filterTownId && `• Town/City: ${allSettlements.find((t) => t.id === filterTownId)?.name || ''}`}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-[11px]"
                onClick={() => {
                  setFilterSubId('');
                  setFilterTownId('');
                }}
              >
                Clear Filter
              </Button>
            </div>
          )}

          {/* 1. OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
                  <p className="text-[10px] text-white/45 uppercase">Subdivisions / Taluks</p>
                  <p className="text-lg font-bold text-white">{subdivisions.length}</p>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
                  <p className="text-[10px] text-white/45 uppercase">Towns & Cities</p>
                  <p className="text-lg font-bold text-white">{townsAndCities.length}</p>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
                  <p className="text-[10px] text-white/45 uppercase">Villages</p>
                  <p className="text-lg font-bold text-white">{villages.length}</p>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
                  <p className="text-[10px] text-white/45 uppercase">Localities</p>
                  <p className="text-lg font-bold text-white">{localities.length}</p>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
                  <p className="text-[10px] text-white/45 uppercase">Service Areas (Live)</p>
                  <p className="text-lg font-bold text-white">
                    {serviceAreas.filter((a) => a.effectiveIsActive).length}/{serviceAreas.length}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02]">
                  <p className="text-[10px] text-white/45 uppercase">PIN Codes Mapped</p>
                  <p className="text-lg font-bold text-white">{overview.uniquePostalCodesCount ?? 0}</p>
                </div>
              </div>

              <Card className="border-white/10 bg-white/[0.02]">
                <CardHeader className="pb-2 flex flex-row items-center justify-between">
                  <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                    Channel Controls & District Launch Configuration
                  </CardTitle>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditDisplayName(d.displayName || d.name);
                        setEditLaunchStatus(d.launchStatus || 'LAUNCHED');
                        setEditMaintenance(Boolean(d.maintenanceMode));
                        setEditComingSoonMsg(d.comingSoonMessage || '');
                        setShowEditDistrict((v) => !v);
                      }}
                    >
                      <Edit3 className="h-3.5 w-3.5 mr-1" /> Edit Status
                    </Button>
                  )}
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {showEditDistrict && canManage && (
                    <div className="p-3 rounded-xl border border-purple-500/30 bg-purple-500/5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase text-white/50">Display Name</label>
                        <Input value={editDisplayName} onChange={(e) => setEditDisplayName(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase text-white/50">Launch Status</label>
                        <select
                          value={editLaunchStatus}
                          onChange={(e) => setEditLaunchStatus(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                        >
                          <option value="LAUNCHED">LAUNCHED (Operational)</option>
                          <option value="COMING_SOON">COMING_SOON</option>
                          <option value="PLANNED">PLANNED</option>
                          <option value="MAINTENANCE">MAINTENANCE</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editMaintenance}
                            onChange={(e) => setEditMaintenance(e.target.checked)}
                          />
                          <span>Maintenance Mode</span>
                        </label>
                        <Button size="sm" isLoading={updateDistrictSettingsMutation.isPending} onClick={() => updateDistrictSettingsMutation.mutate()}>
                          Save District Settings
                        </Button>
                      </div>
                    </div>
                  )}

                  {[
                    {
                      label: 'Customer Browsing & Ordering',
                      enabled: Boolean(d.isCustomerEnabled),
                      onClick: () =>
                        roleToggleMutation.mutate({
                          type: 'customer',
                          body: { isCustomerEnabled: !d.isCustomerEnabled, allowCustomerOrdering: !d.isCustomerEnabled },
                        }),
                    },
                    {
                      label: 'Seller Registration & Shops',
                      enabled: Boolean(d.isSellerEnabled),
                      onClick: () =>
                        roleToggleMutation.mutate({
                          type: 'seller',
                          body: {
                            isSellerEnabled: !d.isSellerEnabled,
                            allowSellerRegistration: !d.isSellerEnabled,
                            allowShopCreation: !d.isSellerEnabled,
                          },
                        }),
                    },
                    {
                      label: 'Delivery Fleet Operations',
                      enabled: Boolean(d.isDeliveryEnabled),
                      onClick: () =>
                        roleToggleMutation.mutate({
                          type: 'delivery',
                          body: { isDeliveryEnabled: !d.isDeliveryEnabled },
                        }),
                    },
                  ].map((ch) => (
                    <div key={ch.label} className="p-2.5 rounded-xl bg-black/25 border border-white/5 flex items-center justify-between gap-2">
                      <span className="text-white/85 font-medium">{ch.label}</span>
                      <Button
                        size="sm"
                        variant={ch.enabled ? 'default' : 'outline'}
                        disabled={!canManage || roleToggleMutation.isPending}
                        onClick={ch.onClick}
                      >
                        {ch.enabled ? 'Enabled' : 'Disabled'}
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          )}

          {/* 2. SUBDIVISIONS / TALUKS */}
          {section === 'subdivisions' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Subdivisions / Taluks ({subdivisions.length})
                </CardTitle>
                {canManage && (
                  <Button size="sm" onClick={() => setShowAddSub((v) => !v)}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Taluk
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {showAddSub && canManage && (
                  <div className="p-3 rounded-xl border border-purple-500/30 bg-purple-500/5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Taluk Name</label>
                      <Input value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="e.g. Mysuru Taluk" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">LGD Subdistrict Code (optional)</label>
                      <Input value={subLgdCode} onChange={(e) => setSubLgdCode(e.target.value)} placeholder="e.g. 5568" />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" isLoading={addSubMutation.isPending} disabled={!subName.trim()} onClick={() => addSubMutation.mutate()}>
                        Save Taluk
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setShowAddSub(false)}>Cancel</Button>
                    </div>
                  </div>
                )}

                {subdivisions.length === 0 ? (
                  <p className="text-white/45 py-4">No subdivisions / taluks added yet. Use Master Data Import or click Add Taluk.</p>
                ) : (
                  <div className="space-y-2">
                    {subdivisions.map((s: any) => (
                      <div key={s.id} className="p-3 rounded-xl bg-black/25 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white">{s.displayName || s.name}</span>
                            {s.lgdCode && <Badge variant="outline" className="text-[9px]">LGD {s.lgdCode}</Badge>}
                            <Badge variant={s.isActive ? 'success' : 'secondary'} className="text-[9px]">
                              {s.isActive ? 'Taluk ON' : 'Taluk OFF'}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-white/50">
                            {s.townsCount ?? 0} Towns/Cities • {s.villagesCount ?? 0} Villages • {s.localitiesCount ?? 0} Localities • {s.serviceAreasCount ?? 0} Areas
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFilterSubId(s.id);
                              setFilterTownId('');
                              setSection('towns');
                            }}
                          >
                            View Towns
                          </Button>
                          {canManage && (
                            <Button
                              size="sm"
                              variant={s.isActive ? 'outline' : 'default'}
                              onClick={() => toggleSubMutation.mutate({ subId: s.id, isActive: !s.isActive })}
                            >
                              {s.isActive ? 'Disable' : 'Enable'}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* 3. TOWNS & CITIES */}
          {section === 'towns' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Towns & Cities ({filteredTowns.length})
                </CardTitle>
                {canManage && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setTownType('TOWN');
                      setShowAddTown((v) => !v);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Town / City
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {showAddTown && canManage && (
                  <div className="p-3 rounded-xl border border-sky-500/30 bg-sky-500/5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Parent Taluk</label>
                      <select
                        value={townSubId}
                        onChange={(e) => setTownSubId(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                      >
                        <option value="">No specific Taluk</option>
                        {subdivisions.map((s: any) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">City / Town Name</label>
                      <Input value={townName} onChange={(e) => setTownName(e.target.value)} placeholder="e.g. Nanjangud" />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" isLoading={addTownMutation.isPending} disabled={!townName.trim()} onClick={() => addTownMutation.mutate()}>
                        Save Town
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setShowAddTown(false)}>Cancel</Button>
                    </div>
                  </div>
                )}

                {filteredTowns.length === 0 ? (
                  <p className="text-white/45 py-4">No towns or cities recorded in this view.</p>
                ) : (
                  <div className="space-y-2">
                    {filteredTowns.map((t: any) => (
                      <div key={t.id} className="p-3 rounded-xl bg-black/25 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white">{t.displayName || t.name}</span>
                            <Badge variant="outline" className="text-[9px]">{t.settlementType || 'TOWN'}</Badge>
                            {t.subdivisionName && <Badge variant="secondary" className="text-[9px]">{t.subdivisionName}</Badge>}
                            <Badge variant={t.effectiveIsActive ? 'success' : 'secondary'} className="text-[9px]">
                              {t.effectiveIsActive ? 'Effective ON' : t.effectiveReason}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-white/50">
                            {t.localitiesCount ?? 0} Localities • {t.serviceAreasCount ?? 0} Service Areas
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFilterTownId(t.id);
                              setSection('localities');
                            }}
                          >
                            View Localities ({t.localitiesCount ?? 0})
                          </Button>
                          {canManage && (
                            <Button
                              size="sm"
                              variant={t.isActive ? 'outline' : 'default'}
                              onClick={() => onInitiateToggle('TOWN', t.id, !t.isActive)}
                            >
                              {t.isActive ? 'Disable' : 'Enable'}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* 4. VILLAGES */}
          {section === 'villages' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Villages ({filteredVillages.length})
                </CardTitle>
                {canManage && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setTownType('VILLAGE');
                      setShowAddTown((v) => !v);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Village
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {showAddTown && canManage && (
                  <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Parent Taluk</label>
                      <select
                        value={townSubId}
                        onChange={(e) => setTownSubId(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                      >
                        <option value="">Select Taluk</option>
                        {subdivisions.map((s: any) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Village Name</label>
                      <Input value={townName} onChange={(e) => setTownName(e.target.value)} placeholder="e.g. Yelwal" />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" isLoading={addTownMutation.isPending} disabled={!townName.trim()} onClick={() => addTownMutation.mutate()}>
                        Save Village
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setShowAddTown(false)}>Cancel</Button>
                    </div>
                  </div>
                )}

                {filteredVillages.length === 0 ? (
                  <p className="text-white/45 py-4">No villages added under this district yet.</p>
                ) : (
                  <div className="space-y-2">
                    {filteredVillages.map((v: any) => (
                      <div key={v.id} className="p-3 rounded-xl bg-black/25 border border-white/10 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-white">{v.displayName || v.name}</span>
                            {v.subdivisionName && <Badge variant="secondary" className="text-[9px]">{v.subdivisionName}</Badge>}
                          </div>
                          <p className="text-[11px] text-white/45">{v.effectiveIsActive ? 'Enabled for delivery' : 'Geographic record (disabled)'}</p>
                        </div>
                        {canManage && (
                          <Button size="sm" variant={v.isActive ? 'outline' : 'default'} onClick={() => onInitiateToggle('TOWN', v.id, !v.isActive)}>
                            {v.isActive ? 'Disable' : 'Enable'}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* 5. LOCALITIES */}
          {section === 'localities' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Localities & Neighbourhoods ({filteredLocalities.length})
                </CardTitle>
                {canManage && (
                  <Button size="sm" onClick={() => setShowAddLocality((v) => !v)}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Locality
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="relative sm:col-span-2">
                    <Search className="h-3.5 w-3.5 text-white/40 absolute left-3 top-3" />
                    <Input
                      value={localitySearch}
                      onChange={(e) => setLocalitySearch(e.target.value)}
                      placeholder="Search locality name or PIN code (e.g. Vivekananda Nagar, 570023)..."
                      className="pl-8"
                    />
                  </div>
                  <select
                    value={filterTownId}
                    onChange={(e) => setFilterTownId(e.target.value)}
                    className="h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                  >
                    <option value="">All Towns ({townsAndCities.length})</option>
                    {townsAndCities.map((t: any) => (
                      <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                    ))}
                  </select>
                </div>

                {showAddLocality && canManage && (
                  <div className="p-3 rounded-xl border border-cyan-500/30 bg-cyan-500/5 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Taluk / Subdivision</label>
                      <select
                        value={locSubId}
                        onChange={(e) => setLocSubId(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                      >
                        <option value="">Select Taluk</option>
                        {subdivisions.map((s: any) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Parent Town / City</label>
                      <select
                        value={locTownId}
                        onChange={(e) => setLocTownId(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                      >
                        <option value="">Select Town</option>
                        {allSettlements.map((t: any) => (
                          <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Locality Name</label>
                      <Input value={locName} onChange={(e) => setLocName(e.target.value)} placeholder="e.g. Vivekananda Nagar" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">PIN Codes</label>
                      <div className="flex gap-1.5">
                        <Input value={locPins} onChange={(e) => setLocPins(e.target.value)} placeholder="570023" />
                        <Button size="sm" isLoading={addLocalityMutation.isPending} disabled={!locName.trim()} onClick={() => addLocalityMutation.mutate()}>
                          Save
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {filteredLocalities.length === 0 ? (
                  <p className="text-white/45 py-4">No localities match the current filter.</p>
                ) : (
                  <div className="space-y-2">
                    {filteredLocalities.map((loc: any) => {
                      const isEditing = editingLocId === loc.id;
                      return (
                        <div key={loc.id} className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-white">{loc.displayName || loc.name}</span>
                                <Badge variant={loc.isVerified ? 'outline' : 'secondary'} className="text-[9px]">
                                  {loc.verificationStatus || (loc.isVerified ? 'VERIFIED' : 'UNVERIFIED')}
                                </Badge>
                                <Badge
                                  variant={loc.coverageStatus === 'PUBLISHED_ENABLED' ? 'success' : 'warning'}
                                  className="text-[9px]"
                                >
                                  {loc.coverageLabel || loc.coverageStatus}
                                </Badge>
                              </div>
                              <p className="text-[11px] text-white/55">
                                {loc.parentTownName || 'Unlinked Town'} → {loc.subdivisionName || 'Taluk unset'} → {d.displayName || d.name} District
                                {Array.isArray(loc.postalCodes) && loc.postalCodes.length > 0 && ` • PIN: ${loc.postalCodes.join(', ')}`}
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-1.5 shrink-0">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onOpenMap('', loc.cityTownId || '', loc.id)}
                              >
                                <MapIcon className="h-3.5 w-3.5 mr-1" /> Coverage Map
                              </Button>
                              {canManage && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    if (isEditing) {
                                      setEditingLocId(null);
                                    } else {
                                      setEditingLocId(loc.id);
                                      setEditLocTownId(loc.cityTownId || '');
                                      setEditLocSubId(loc.subdivisionId || '');
                                      setEditLocPins((loc.postalCodes || []).join(', '));
                                    }
                                  }}
                                >
                                  Edit Parent / PIN
                                </Button>
                              )}
                              {canManage && (
                                <Button
                                  size="sm"
                                  variant={loc.isActive ? 'outline' : 'default'}
                                  onClick={() => onInitiateToggle('LOCALITY', loc.id, !loc.isActive)}
                                >
                                  {loc.isActive ? 'Disable' : 'Enable'}
                                </Button>
                              )}
                            </div>
                          </div>

                          {isEditing && (
                            <div className="pt-2 border-t border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                              <div className="space-y-1">
                                <label className="text-[10px] uppercase text-white/45">Assign Taluk</label>
                                <select
                                  value={editLocSubId}
                                  onChange={(e) => setEditLocSubId(e.target.value)}
                                  className="w-full h-9 px-2.5 rounded-lg bg-[#11111a] border border-white/10 text-xs text-white"
                                >
                                  <option value="">Unset</option>
                                  {subdivisions.map((s: any) => (
                                    <option key={s.id} value={s.id}>{s.name}</option>
                                  ))}
                                </select>
                              </div>
                              <div className="space-y-1">
                                <label className="text-[10px] uppercase text-white/45">Assign Town / City</label>
                                <select
                                  value={editLocTownId}
                                  onChange={(e) => setEditLocTownId(e.target.value)}
                                  className="w-full h-9 px-2.5 rounded-lg bg-[#11111a] border border-white/10 text-xs text-white"
                                >
                                  <option value="">Unset</option>
                                  {allSettlements.map((t: any) => (
                                    <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                                  ))}
                                </select>
                              </div>
                              <div className="flex gap-1.5 items-end">
                                <div className="flex-1 space-y-1">
                                  <label className="text-[10px] uppercase text-white/45">PINs</label>
                                  <Input value={editLocPins} onChange={(e) => setEditLocPins(e.target.value)} className="h-9" />
                                </div>
                                <Button size="sm" isLoading={updateLocalityParentMutation.isPending} onClick={() => updateLocalityParentMutation.mutate()}>
                                  Save
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* 6. SERVICE AREAS */}
          {section === 'service-areas' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Delivery Service Areas ({serviceAreas.length})
                </CardTitle>
                {canManage && (
                  <Button size="sm" onClick={() => setShowAddArea((v) => !v)}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Service Area
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {showAddArea && canManage && (
                  <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Parent Town</label>
                      <select
                        value={areaTownId}
                        onChange={(e) => {
                          setAreaTownId(e.target.value);
                          setAreaLocalityId('');
                        }}
                        className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                      >
                        <option value="">District-wide</option>
                        {townsAndCities.map((t: any) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Parent Locality</label>
                      <select
                        value={areaLocalityId}
                        onChange={(e) => setAreaLocalityId(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white"
                      >
                        <option value="">Select Locality</option>
                        {localities
                          .filter((l: any) => !areaTownId || l.cityTownId === areaTownId)
                          .map((l: any) => (
                            <option key={l.id} value={l.id}>{l.name}</option>
                          ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-white/50">Service Area Name</label>
                      <Input value={areaName} onChange={(e) => setAreaName(e.target.value)} placeholder="e.g. Vivekananda Nagar Zone" />
                    </div>
                    <div className="flex gap-1.5">
                      <Input value={areaPins} onChange={(e) => setAreaPins(e.target.value)} placeholder="570023" />
                      <Button size="sm" isLoading={addAreaMutation.isPending} disabled={!areaName.trim()} onClick={() => addAreaMutation.mutate()}>
                        Create
                      </Button>
                    </div>
                  </div>
                )}

                {serviceAreas.length === 0 ? (
                  <p className="text-white/45 py-4">No delivery service areas created yet.</p>
                ) : (
                  <div className="space-y-2">
                    {serviceAreas.map((sa: any) => (
                      <div key={sa.id} className="p-3 rounded-xl bg-black/25 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white">{sa.name}</span>
                            <Badge variant={sa.polygonStatus === 'PUBLISHED_ENABLED' ? 'success' : sa.polygonStatus === 'MISSING' ? 'destructive' : 'warning'} className="text-[9px]">
                              Polygon: {sa.polygonStatus || 'MISSING'}
                            </Badge>
                            <Badge variant={sa.effectiveIsActive ? 'success' : 'secondary'} className="text-[9px]">
                              {sa.effectiveIsActive ? 'LIVE' : sa.effectiveReason}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-white/50">
                            {sa.parentLocalityName || 'Unlinked Locality'} → {sa.parentTownName || 'District-wide'}
                          </p>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <Button size="sm" variant="outline" onClick={() => onOpenMap(sa.id, sa.cityTownId || '', sa.localityId || '')}>
                            Open Map
                          </Button>
                          {canManage && (
                            <Button
                              size="sm"
                              variant={sa.isActive ? 'outline' : 'default'}
                              onClick={() => onInitiateToggle('SERVICE_AREA', sa.id, !sa.isActive)}
                            >
                              {sa.isActive ? 'Disable' : 'Enable'}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* 7. COVERAGE MAP */}
          {section === 'map' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardContent className="p-6 text-center space-y-3 text-xs">
                <MapIcon className="h-8 w-8 text-purple-400 mx-auto" />
                <p className="text-sm font-bold text-white">Open Guided Polygon Coverage Editor for {d.displayName || d.name}</p>
                <p className="text-white/55 max-w-md mx-auto">
                  Draw delivery boundaries, validate geometry, check overlaps, save drafts, and publish live polygons in Simple or Advanced mode.
                </p>
                <Button size="sm" onClick={() => onOpenMap()}>
                  Launch Map Workspace
                </Button>
              </CardContent>
            </Card>
          )}

          {/* 8. PERMISSIONS */}
          {section === 'permissions' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Region-Scoped Administrators ({assignedAdmins.length})
                </CardTitle>
                <Button size="sm" variant="outline" onClick={() => onNavigate('permissions')}>
                  Manage Region Permissions
                </Button>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {assignedAdmins.length === 0 ? (
                  <p className="text-white/50">No district-specific overrides assigned yet; global admins retain full control.</p>
                ) : (
                  assignedAdmins.map((a) => (
                    <div key={a.scopeId} className="p-2.5 rounded-xl bg-black/25 border border-white/5 flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{a.name || a.email}</span>
                      <Badge variant="outline" className="text-[9px]">{a.regionRole} ({a.scopeLevel})</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}

          {/* 9. HISTORY */}
          {section === 'history' && (
            <Card className="border-white/10 bg-white/[0.02]">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                  Recent District Audit History
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs">
                {auditLogs.length === 0 ? (
                  <p className="text-white/45">No audit entries recorded for this district yet.</p>
                ) : (
                  <div className="divide-y divide-white/5">
                    {auditLogs.slice(0, 20).map((log: any) => (
                      <div key={log.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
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
          )}
        </div>
      </div>
    </div>
  );
}
