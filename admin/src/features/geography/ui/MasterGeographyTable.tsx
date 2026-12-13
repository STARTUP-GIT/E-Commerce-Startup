'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { stateApi } from '../../states/api/stateApi';
import { cityApi } from '../../cities/api/cityApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { ImpactPreviewDialog, type ImpactPreviewData } from './ImpactPreviewDialog';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Map as MapIcon,
  Power,
  Search,
  SlidersHorizontal,
} from 'lucide-react';

type EntityTypeFilter = 'ALL' | 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';

const ENTITY_BADGE_MAP: Record<string, { label: string; className: string }> = {
  STATE: { label: 'State', className: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200' },
  DISTRICT: { label: 'District', className: 'border-purple-500/30 bg-purple-500/10 text-purple-200' },
  TOWN: { label: 'Town / City', className: 'border-sky-500/30 bg-sky-500/10 text-sky-200' },
  LOCALITY: { label: 'Locality', className: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200' },
  SERVICE_AREA: { label: 'Service Area', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' },
};

const COVERAGE_BADGE_MAP: Record<string, { label: string; variant: 'success' | 'warning' | 'secondary' | 'destructive' | 'outline' }> = {
  COVERED: { label: 'Published & Active', variant: 'success' },
  PUBLISHED_DISABLED: { label: 'Published (Disabled)', variant: 'warning' },
  DRAFT_ONLY: { label: 'Draft Only', variant: 'warning' },
  MISSING_POLYGON: { label: 'Missing Polygon', variant: 'destructive' },
  NO_DISTRICTS: { label: 'No Districts', variant: 'secondary' },
  PARTIAL: { label: 'No Active Polygons', variant: 'warning' },
  'N/A': { label: 'N/A', variant: 'outline' },
};

export function MasterGeographyTable({
  initialSearch = '',
  initialState = '',
  onOpenDistrict,
  onOpenMap,
}: {
  initialSearch?: string;
  initialState?: string;
  onOpenDistrict: (districtId: string) => void;
  onOpenMap: (districtId: string, areaId?: string, townId?: string, localityId?: string) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canManage =
    canWriteInScope &&
    !isReadOnly &&
    canAny(
      'locations.districts.manage',
      'locations.towns.manage',
      'locations.localities.manage',
      'locations.areas.manage',
      'catalog.manage'
    );

  const [search, setSearch] = useState(initialSearch);
  const [entityType, setEntityType] = useState<EntityTypeFilter>('ALL');
  const [stateFilter, setStateFilter] = useState(initialState);
  const [districtFilter, setDistrictFilter] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<'ALL' | 'ENABLED' | 'DISABLED'>('ALL');
  const [configuredFilter, setConfiguredFilter] = useState<'ALL' | 'CONFIGURED' | 'UNCONFIGURED'>('ALL');
  const [serviceabilityFilter, setServiceabilityFilter] = useState<'ALL' | 'SERVICEABLE' | 'UNSERVICEABLE'>('ALL');
  const [includeEmptyStates, setIncludeEmptyStates] = useState(false);
  const [sortBy, setSortBy] = useState<string>('entityType');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ImpactPreviewData | null>(null);
  const [previewReason, setPreviewReason] = useState('');
  const [pendingToggle, setPendingToggle] = useState<{
    entityType: 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
    districtId: string | null;
    entityId: string;
    targetIsActive: boolean;
  } | null>(null);

  const { data: statesData } = useQuery({ queryKey: ['states'], queryFn: stateApi.getStates });
  const { data: citiesData } = useQuery({ queryKey: ['cities'], queryFn: cityApi.getCities });

  const states: any[] = statesData?.states ?? statesData?.data ?? statesData ?? [];
  const districts: any[] = citiesData?.cities ?? citiesData?.data ?? citiesData ?? [];

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: [
      'geography-master-table',
      search,
      entityType,
      stateFilter,
      districtFilter,
      enabledFilter,
      configuredFilter,
      serviceabilityFilter,
      includeEmptyStates,
      sortBy,
      sortOrder,
      page,
      limit,
    ],
    queryFn: () =>
      geographyApi.getMasterTable({
        search: search.trim() || undefined,
        entityType,
        state: stateFilter || undefined,
        districtId: districtFilter || undefined,
        enabledStatus: enabledFilter,
        configuredStatus: configuredFilter,
        effectiveServiceability: serviceabilityFilter,
        includeEmptyStates,
        sortBy,
        sortOrder,
        page,
        limit,
      }),
  });

  const toggleCommitMutation = useMutation({
    mutationFn: async () => {
      if (!pendingToggle) return;
      const reason = previewReason.trim() || undefined;
      if (pendingToggle.entityType === 'STATE') {
        return stateApi.updateState(pendingToggle.entityId, {
          isActive: pendingToggle.targetIsActive,
          reason,
        } as any);
      }
      if (pendingToggle.entityType === 'DISTRICT') {
        return cityApi.toggleDistrictMaster(pendingToggle.entityId, {
          isActive: pendingToggle.targetIsActive,
          reason,
        } as any);
      }
      if (!pendingToggle.districtId) throw new Error('Missing parent district ID.');
      if (pendingToggle.entityType === 'TOWN') {
        return cityApi.updateCityTown(pendingToggle.districtId, pendingToggle.entityId, {
          isActive: pendingToggle.targetIsActive,
          reason,
        });
      }
      if (pendingToggle.entityType === 'LOCALITY') {
        return cityApi.updateLocality(pendingToggle.districtId, pendingToggle.entityId, {
          isActive: pendingToggle.targetIsActive,
          reason,
        });
      }
      return cityApi.updateServiceArea(pendingToggle.districtId, pendingToggle.entityId, {
        isActive: pendingToggle.targetIsActive,
        reason,
      });
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setPreviewOpen(false);
      setPendingToggle(null);
      setPreviewReason('');
      showToast(res?.message || 'Geography configuration persisted.', 'success');
    },
    onError: (e: any) => {
      showToast(e?.response?.data?.message || e.message || 'Backend update failed; state unchanged.', 'error');
    },
  });

  const initiateToggle = async (row: any) => {
    const targetIsActive = !row.configuredIsActive;
    setPendingToggle({
      entityType: row.entityType,
      districtId: row.districtId || null,
      entityId: row.id,
      targetIsActive,
    });
    setPreviewReason('');
    setPreviewData(null);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const impact = await geographyApi.previewImpact({
        entityType: row.entityType,
        entityId: row.id,
        targetIsActive,
      });
      setPreviewData(impact);
    } catch (e: any) {
      showToast(e?.response?.data?.message || e.message || 'Unable to preview configuration impact', 'error');
      setPreviewOpen(false);
      setPendingToggle(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const toggleSort = (col: string) => {
    setPage(1);
    if (sortBy === col) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortOrder('asc');
    }
  };

  const items: any[] = data?.items ?? [];
  const pagination = data?.pagination ?? { total: 0, page: 1, limit: 25, totalPages: 1 };
  const summary = data?.summary ?? {};

  // Entity-specific visibility rules so irrelevant columns aren't shown for every type
  const showTownCol = entityType === 'ALL' || entityType === 'TOWN' || entityType === 'LOCALITY' || entityType === 'SERVICE_AREA';
  const showLocalityCol = entityType === 'ALL' || entityType === 'LOCALITY' || entityType === 'SERVICE_AREA';

  const resetFilters = () => {
    setSearch('');
    setEntityType('ALL');
    setStateFilter('');
    setDistrictFilter('');
    setEnabledFilter('ALL');
    setConfiguredFilter('ALL');
    setServiceabilityFilter('ALL');
    setIncludeEmptyStates(false);
    setPage(1);
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Header & Search Toolbar */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white">Master Geography Table</h2>
              <p className="text-xs text-white/50">
                Hierarchy: State → District → City/Town → Locality → Service Area. Search &ldquo;Mysuru&rdquo;, a locality, or a PIN code directly.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Badge variant="outline" className="text-[10px]">
                {pagination.total} matching record(s)
              </Badge>
              {isFetching && !isLoading && (
                <Badge variant="secondary" className="text-[10px]">Refreshing...</Badge>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by name, Mysuru, state, town, locality, or 6-digit PIN..."
                className="pl-8 text-xs"
              />
            </div>

            <select
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value as EntityTypeFilter);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">All Hierarchy Levels</option>
              <option value="STATE">States Only</option>
              <option value="DISTRICT">Districts Only</option>
              <option value="TOWN">Cities & Towns Only</option>
              <option value="LOCALITY">Localities Only</option>
              <option value="SERVICE_AREA">Service Areas Only</option>
            </select>

            <select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setDistrictFilter('');
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="">All States</option>
              {states.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name} ({s.isActive ? 'Enabled' : 'Disabled'})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <select
              value={districtFilter}
              onChange={(e) => {
                setDistrictFilter(e.target.value);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="">All Districts</option>
              {districts
                .filter((d) => !stateFilter || String(d.state).toLowerCase() === stateFilter.toLowerCase())
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.displayName || d.name} ({d.state})
                  </option>
                ))}
            </select>

            <select
              value={enabledFilter}
              onChange={(e) => {
                setEnabledFilter(e.target.value as any);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">Config Toggle: All</option>
              <option value="ENABLED">Config Toggle: Enabled</option>
              <option value="DISABLED">Config Toggle: Disabled</option>
            </select>

            <select
              value={configuredFilter}
              onChange={(e) => {
                setConfiguredFilter(e.target.value as any);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">Readiness: All</option>
              <option value="CONFIGURED">Configured (Has Children / Polygon)</option>
              <option value="UNCONFIGURED">Unconfigured (Empty / No Polygon)</option>
            </select>

            <select
              value={serviceabilityFilter}
              onChange={(e) => {
                setServiceabilityFilter(e.target.value as any);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">Effective Status: All</option>
              <option value="SERVICEABLE">Effectively Serviceable</option>
              <option value="UNSERVICEABLE">Not Effectively Serviceable</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <label className="inline-flex items-center gap-2 text-white/65 cursor-pointer">
              <input
                type="checkbox"
                checked={includeEmptyStates}
                onChange={(e) => {
                  setIncludeEmptyStates(e.target.checked);
                  setPage(1);
                }}
                className="rounded border-white/20"
              />
              <span>Show unconfigured master-data states with 0 districts</span>
            </label>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/50">
              <span>
                {summary.districtsCount ?? 0} District(s) • {summary.townsCount ?? 0} Town(s) • {summary.localitiesCount ?? 0} Locality(ies) • {summary.serviceAreasCount ?? 0} Service Area(s)
              </span>
              {(search || entityType !== 'ALL' || stateFilter || districtFilter || enabledFilter !== 'ALL' || configuredFilter !== 'ALL' || serviceabilityFilter !== 'ALL' || includeEmptyStates) && (
                <Button size="sm" variant="ghost" onClick={resetFilters}>
                  <SlidersHorizontal className="h-3 w-3 mr-1" /> Reset Filters
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Content */}
      {isLoading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : error ? (
        <Card className="border-rose-500/20 bg-rose-500/5">
          <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-rose-300">
              Failed to load geography records: {(error as any)?.message || 'Server error'}
            </p>
            <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-10 text-center space-y-2">
            <Compass className="h-8 w-8 text-white/25 mx-auto" />
            <p className="text-sm font-semibold text-white">No geography records match your filters</p>
            <p className="text-xs text-white/45 max-w-md mx-auto">
              Empty master-data states with zero districts are hidden by default. Try searching &ldquo;Mysuru&rdquo;, clearing filters, or enabling unconfigured states above.
            </p>
            <Button size="sm" variant="outline" onClick={resetFilters}>Clear Filters</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile / Tablet Responsive Card List (Zero Horizontal Scroll) */}
          <div className="grid grid-cols-1 gap-3 lg:hidden">
            {items.map((row) => {
              const typeMeta = ENTITY_BADGE_MAP[row.entityType] || { label: row.entityType, className: '' };
              const covMeta = COVERAGE_BADGE_MAP[row.coverageStatus] || { label: row.coverageStatus, variant: 'outline' as const };
              return (
                <Card key={`${row.entityType}-${row.id}`} className="border-white/10 bg-white/[0.02]">
                  <CardContent className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${typeMeta.className}`}>
                            {typeMeta.label}
                          </span>
                          <span className="text-sm font-bold text-white break-words">{row.displayName}</span>
                        </div>
                        <p className="text-[11px] text-white/50 mt-0.5 break-words">
                          {[row.stateName, row.districtName, row.townName, row.localityName]
                            .filter((v, idx, arr) => v && v !== row.displayName && arr.indexOf(v) === idx)
                            .join(' → ') || row.parentName || 'Top-level'}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <Badge variant={row.configuredIsActive ? 'success' : 'secondary'} className="text-[9px]">
                          Config: {row.configuredStatus}
                        </Badge>
                        <Badge
                          variant={row.effectiveIsActive ? 'success' : row.effectiveStatus === 'UNCONFIGURED' ? 'warning' : 'destructive'}
                          className="text-[9px]"
                        >
                          {row.effectiveIsActive ? 'EFFECTIVE: LIVE' : row.effectiveReason}
                        </Badge>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 p-2 rounded-xl bg-black/25 text-center">
                      <div>
                        <p className="text-[10px] text-white/40">Children</p>
                        <p className="font-bold text-white">{row.childCount}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-white/40">Service Areas</p>
                        <p className="font-bold text-white">{row.activeServiceAreasCount}/{row.serviceAreasCount}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-white/40">Coverage</p>
                        <Badge variant={covMeta.variant} className="text-[9px] mt-0.5">{covMeta.label}</Badge>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[10px] text-white/40">
                        Updated {new Date(row.updatedAt).toLocaleDateString()}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {row.districtId && (
                          <Button size="sm" variant="outline" onClick={() => onOpenDistrict(row.districtId)}>
                            District
                          </Button>
                        )}
                        {row.districtId && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => onOpenMap(row.districtId, row.entityType === 'SERVICE_AREA' ? row.id : '', row.townId || '', row.localityId || '')}
                          >
                            <MapIcon className="h-3.5 w-3.5 mr-1" /> Map
                          </Button>
                        )}
                        {canManage && (
                          <Button
                            size="sm"
                            variant={row.configuredIsActive ? 'outline' : 'default'}
                            onClick={() => initiateToggle(row)}
                          >
                            <Power className="h-3 w-3 mr-1" /> {row.configuredIsActive ? 'Disable' : 'Enable'}
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Desktop Responsive Table (No horizontal scrolling) */}
          <div className="hidden lg:block rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
            <table className="w-full table-fixed text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.03] text-[10px] font-bold uppercase tracking-wider text-white/55">
                  <th className="p-3 w-[22%]">
                    <button type="button" onClick={() => toggleSort('name')} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                      Name & Lineage <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="p-3 w-[11%]">
                    <button type="button" onClick={() => toggleSort('entityType')} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                      Type <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="p-3 w-[15%]">
                    {showLocalityCol ? 'State / District / Town / Locality' : showTownCol ? 'State / District / Town' : 'State / Parent'}
                  </th>
                  <th className="p-3 w-[13%]">Configured</th>
                  <th className="p-3 w-[15%]">
                    <button type="button" onClick={() => toggleSort('effectiveStatus')} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                      Effective Status <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="p-3 w-[10%]">
                    <button type="button" onClick={() => toggleSort('serviceAreasCount')} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                      Coverage <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="p-3 w-[14%] text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-xs">
                {items.map((row) => {
                  const typeMeta = ENTITY_BADGE_MAP[row.entityType] || { label: row.entityType, className: '' };
                  const covMeta = COVERAGE_BADGE_MAP[row.coverageStatus] || { label: row.coverageStatus, variant: 'outline' as const };
                  const lineageParts = [
                    row.stateName,
                    row.entityType !== 'STATE' && row.entityType !== 'DISTRICT' ? row.districtName : null,
                    showTownCol && row.entityType !== 'TOWN' ? row.townName : null,
                    showLocalityCol && row.entityType !== 'LOCALITY' ? row.localityName : null,
                  ].filter(Boolean);

                  return (
                    <tr key={`${row.entityType}-${row.id}`} className="hover:bg-white/[0.025] transition-colors">
                      <td className="p-3 align-top">
                        <div className="font-semibold text-white break-words">{row.displayName}</div>
                        <div className="text-[10px] text-white/45 mt-0.5 break-words">
                          Parent: {row.parentName || '—'}
                          {(row.postalCodes || []).length > 0 && ` • PIN: ${row.postalCodes.slice(0, 3).join(', ')}${row.postalCodes.length > 3 ? '…' : ''}`}
                        </div>
                        <div className="text-[10px] text-white/35 mt-0.5">
                          Updated {new Date(row.updatedAt).toLocaleDateString()}
                        </div>
                      </td>

                      <td className="p-3 align-top">
                        <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-semibold ${typeMeta.className}`}>
                          {typeMeta.label}
                        </span>
                        <div className="text-[10px] text-white/45 mt-1">
                          {row.entityType === 'SERVICE_AREA'
                            ? `${row.polygonCount} pub / ${row.draftPolygonCount} draft`
                            : `${row.childCount} child • ${row.activeServiceAreasCount}/${row.serviceAreasCount} SAs`}
                        </div>
                      </td>

                      <td className="p-3 align-top text-[11px] text-white/70 break-words">
                        {lineageParts.length > 0 ? lineageParts.join(' → ') : '—'}
                      </td>

                      <td className="p-3 align-top">
                        <Badge variant={row.configuredIsActive ? 'success' : 'secondary'} className="text-[9px]">
                          {row.configuredStatus}
                        </Badge>
                        <div className="text-[10px] text-white/45 mt-1">
                          {row.isConfiguredRecord ? 'Configured' : 'Unconfigured'}
                        </div>
                      </td>

                      <td className="p-3 align-top">
                        <Badge
                          variant={row.effectiveIsActive ? 'success' : row.effectiveStatus === 'UNCONFIGURED' ? 'warning' : 'destructive'}
                          className="text-[9px] whitespace-normal text-left"
                        >
                          {row.effectiveIsActive ? 'SERVICEABLE' : row.effectiveStatus}
                        </Badge>
                        <div className="text-[10px] text-white/45 mt-1 break-words">
                          {row.effectiveReason}
                        </div>
                      </td>

                      <td className="p-3 align-top">
                        <Badge variant={covMeta.variant} className="text-[9px] whitespace-normal text-left">
                          {covMeta.label}
                        </Badge>
                      </td>

                      <td className="p-3 align-top text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {row.districtId && (
                            <Button size="sm" variant="outline" onClick={() => onOpenDistrict(row.districtId)} className="h-7 px-2 text-[11px]">
                              Manage
                            </Button>
                          )}
                          {row.districtId && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                onOpenMap(row.districtId, row.entityType === 'SERVICE_AREA' ? row.id : '', row.townId || '', row.localityId || '')
                              }
                              className="h-7 px-2 text-[11px]"
                            >
                              Map
                            </Button>
                          )}
                          {canManage && (
                            <Button
                              size="sm"
                              variant={row.configuredIsActive ? 'outline' : 'default'}
                              onClick={() => initiateToggle(row)}
                              className="h-7 px-2 text-[11px]"
                            >
                              {row.configuredIsActive ? 'Disable' : 'Enable'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1 text-xs text-white/60">
            <div className="flex items-center gap-2">
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
              </span>
              <select
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
                className="h-8 px-2 rounded-lg bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value={15}>15 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Prev
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              >
                Next <ChevronRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </div>
          </div>
        </>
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
