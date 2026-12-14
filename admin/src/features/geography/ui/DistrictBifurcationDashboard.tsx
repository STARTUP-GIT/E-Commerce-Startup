'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { stateApi } from '@/features/states/api/stateApi';
import { geographyRoutes } from './geographyNavigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Database,
  Globe,
  Map as MapIcon,
  Search,
  Sparkles,
  X,
} from 'lucide-react';

export function DistrictBifurcationDashboard({
  onSelectDistrict,
  onOpenDistrictSection,
  onOpenMap,
  onOpenImport,
}: {
  onSelectDistrict: (districtId: string) => void;
  onOpenDistrictSection?: (districtId: string, section: string, focusTownId?: string) => void;
  onOpenMap: (districtId: string, areaId?: string, townId?: string, localityId?: string) => void;
  onOpenImport: () => void;
}) {
  const router = useRouter();
  const [stateFilter, setStateFilter] = useState<string>('ALL');
  const [globalQuery, setGlobalQuery] = useState('');
  const [tableSearch, setTableSearch] = useState('');
  const [coverageFilter, setCoverageFilter] = useState<'ALL' | 'COVERED' | 'UNCOVERED'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ENABLED' | 'DISABLED'>('ALL');
  const [sortBy, setSortBy] = useState<'name' | 'localitiesCount' | 'subdivisionsCount' | 'townsCount' | 'publishedCoverageAreasCount'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const { data: statesData } = useQuery({
    queryKey: ['india-states-list-basic'],
    queryFn: () => stateApi.getStates(),
  });
  const allStates: any[] = statesData?.states ?? [];

  const { data: summaryData, isLoading } = useQuery({
    queryKey: ['districts-summary', stateFilter, tableSearch, coverageFilter, statusFilter, sortBy, sortDir, page],
    queryFn: () =>
      geographyApi.getDistrictsSummary({
        state: stateFilter,
        search: tableSearch || undefined,
        coverage: coverageFilter,
        status: statusFilter,
        sortBy,
        sortDir,
        page,
        limit: 40,
      }),
  });

  const { data: searchData, isFetching: searching } = useQuery({
    queryKey: ['geography-global-search', stateFilter, globalQuery],
    queryFn: () => geographyApi.globalSearch(globalQuery.trim(), stateFilter, 25),
    enabled: globalQuery.trim().length >= 2,
  });

  const summary = summaryData?.summary || {
    state: stateFilter === 'ALL' ? 'India' : stateFilter,
    totalDistricts: 0,
    configuredDistricts: 0,
    subdivisionsCount: 0,
    townsCount: 0,
    villagesCount: 0,
    localitiesCount: 0,
    serviceAreasCount: 0,
    publishedCoverageAreasCount: 0,
  };
  const items: any[] = summaryData?.items ?? [];
  const pagination = summaryData?.pagination ?? { page: 1, totalPages: 1, total: 0 };
  const searchResults: any[] = searchData?.results ?? [];

  return (
    <div className="space-y-4 min-w-0">
      {/* Header & Top Actions */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <Globe className="h-5 w-5 text-purple-400 shrink-0" />
                <h2 className="text-lg sm:text-xl font-bold text-white">
                  {stateFilter === 'ALL' ? 'India District Management' : `${stateFilter} District Management`}
                </h2>
                <select
                  value={stateFilter}
                  onChange={(e) => {
                    setStateFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by State or Union Territory"
                  className="h-8 rounded-lg border border-white/15 bg-[#12121a] px-2.5 text-xs text-white"
                >
                  <option value="ALL">All India (28 States &amp; 8 UTs)</option>
                  {allStates.map((s: any) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xs text-white/50">
                India → State / UT → District → Subdistrict / Taluk / Tehsil / Mandal → City / Town / Village → Locality → Service Area → Polygon
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" variant="outline" onClick={onOpenImport}>
                <Database className="h-3.5 w-3.5 mr-1.5" />
                Import Master Data
              </Button>
            </div>
          </div>

          {/* 6 KPI Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="p-3 rounded-xl border border-white/10 bg-black/25">
              <p className="text-[10px] text-white/45 uppercase">Total Districts</p>
              <p className="text-lg font-bold text-white">{summary.totalDistricts}</p>
              <p className="text-[10px] text-emerald-300">{summary.configuredDistricts} enabled</p>
            </div>
            <div className="p-3 rounded-xl border border-white/10 bg-black/25">
              <p className="text-[10px] text-white/45 uppercase">Taluks / Subdivisions</p>
              <p className="text-lg font-bold text-white">{summary.subdivisionsCount}</p>
              <p className="text-[10px] text-white/40">Admin divisions</p>
            </div>
            <div className="p-3 rounded-xl border border-white/10 bg-black/25">
              <p className="text-[10px] text-white/45 uppercase">Towns & Cities</p>
              <p className="text-lg font-bold text-white">{summary.townsCount}</p>
              <p className="text-[10px] text-white/40">{summary.villagesCount} villages</p>
            </div>
            <div className="p-3 rounded-xl border border-white/10 bg-black/25">
              <p className="text-[10px] text-white/45 uppercase">Localities</p>
              <p className="text-lg font-bold text-white">{summary.localitiesCount}</p>
              <p className="text-[10px] text-white/40">Neighbourhoods</p>
            </div>
            <div className="p-3 rounded-xl border border-white/10 bg-black/25">
              <p className="text-[10px] text-white/45 uppercase">Service Areas</p>
              <p className="text-lg font-bold text-white">{summary.serviceAreasCount}</p>
              <p className="text-[10px] text-white/40">Delivery zones</p>
            </div>
            <div className="p-3 rounded-xl border border-white/10 bg-black/25">
              <p className="text-[10px] text-white/45 uppercase">Published Coverage</p>
              <p className="text-lg font-bold text-emerald-300">{summary.publishedCoverageAreasCount}</p>
              <p className="text-[10px] text-white/40">Active polygon areas</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Global Search With Full Hierarchy Path */}
      <Card className="border-purple-500/20 bg-purple-500/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-purple-200 flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-purple-400" />
            Global Hierarchy Search (District, Taluk, Town, Locality, or PIN Code)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-white/40 absolute left-3 top-3" />
            <Input
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder='Search e.g. "Vivekananda Nagar", "Bagalkote", "Mysuru", "Hebbal", or "570023"...'
              className="pl-9 pr-9"
            />
            {globalQuery && (
              <button
                type="button"
                onClick={() => setGlobalQuery('')}
                className="absolute right-3 top-3 text-white/45 hover:text-white cursor-pointer"
                aria-label="Clear global search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {globalQuery.trim().length >= 2 && (
            <div className="space-y-2">
              {searching ? (
                <Skeleton className="h-20 rounded-xl" />
              ) : searchResults.length === 0 ? (
                <p className="text-xs text-white/50 p-3 rounded-xl bg-black/25 border border-white/5">
                  No matching districts, taluks, towns, or localities found for &ldquo;{globalQuery}&rdquo;. Try importing Karnataka master data if missing.
                </p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {searchResults.map((res: any) => {
                    const targetUrl = geographyRoutes.fromSearchResult(res);
                    return (
                      <div
                        key={`${res.entityType}-${res.id}`}
                        role="link"
                        tabIndex={0}
                        onClick={() => router.push(targetUrl)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            router.push(targetUrl);
                          }
                        }}
                        className="p-3 rounded-xl bg-black/30 border border-white/10 hover:bg-white/[0.04] hover:border-purple-500/35 cursor-pointer transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="text-[9px]">{res.entityType}</Badge>
                            <span className="font-bold text-white">{res.name}</span>
                            {Array.isArray(res.postalCodes) && res.postalCodes.length > 0 && (
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-white/75">
                                {res.postalCodes.join(', ')}
                              </span>
                            )}
                            <Badge
                              variant={res.coverageStatus === 'PUBLISHED_ENABLED' || res.coverageStatus === 'CONFIGURED_DISTRICT' ? 'success' : 'secondary'}
                              className="text-[9px]"
                            >
                              {res.coverageLabel || res.coverageStatus}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-purple-200/80 break-words">
                            {(res.hierarchyPath || []).join(' → ')}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                              e.stopPropagation();
                              router.push(targetUrl);
                            }}
                          >
                            Open <ArrowRight className="h-3 w-3 ml-1" />
                          </Button>
                          {(res.entityType === 'LOCALITY' || res.entityType === 'SERVICE_AREA') && res.districtId && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenMap(
                                  res.districtId,
                                  res.serviceAreaId || '',
                                  res.townId || '',
                                  res.localityId || ''
                                );
                              }}
                            >
                              <MapIcon className="h-3.5 w-3.5 mr-1" /> Map
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Filters & District-Wise Table */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-white/40 absolute left-3 top-3" />
              <Input
                value={tableSearch}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter districts, towns, localities, PIN..."
                className="pl-8"
              />
            </div>

            <select
              value={coverageFilter}
              onChange={(e) => {
                setCoverageFilter(e.target.value as any);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">All Coverage States</option>
              <option value="COVERED">Has Published Coverage</option>
              <option value="UNCOVERED">Geographic Only / No Polygon</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as any);
                setPage(1);
              }}
              className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              <option value="ALL">All Enabled States</option>
              <option value="ENABLED">District Enabled</option>
              <option value="DISABLED">District Disabled</option>
            </select>

            <div className="flex gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="name">Sort: District Name</option>
                <option value="localitiesCount">Sort: Localities Count</option>
                <option value="subdivisionsCount">Sort: Taluks Count</option>
                <option value="townsCount">Sort: Towns Count</option>
                <option value="publishedCoverageAreasCount">Sort: Published Coverage</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                className="h-10 px-3 shrink-0"
              >
                {sortDir.toUpperCase()}
              </Button>
            </div>
          </div>

          {isLoading ? (
            <Skeleton className="h-64 rounded-xl" />
          ) : items.length === 0 ? (
            <div className="p-8 text-center rounded-xl border border-white/10 bg-black/20 text-xs text-white/50 space-y-2">
              <p>No districts match the current filters.</p>
              <Button size="sm" variant="outline" onClick={onOpenImport}>
                Import Master Data
              </Button>
            </div>
          ) : (
            <>
              {/* Desktop District Bifurcation Table (Zero Horizontal Scroll) */}
              <div className="hidden md:block w-full">
                <table className="w-full table-fixed border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-white/50 text-left">
                      <th className="py-2.5 px-2 w-[22%]">District</th>
                      <th className="py-2.5 px-2 w-[11%]">Subdivisions</th>
                      <th className="py-2.5 px-2 w-[12%]">Towns/Cities</th>
                      <th className="py-2.5 px-2 w-[11%]">Localities</th>
                      <th className="py-2.5 px-2 w-[12%]">Service Areas</th>
                      <th className="py-2.5 px-2 w-[18%]">Coverage</th>
                      <th className="py-2.5 px-2 w-[14%] text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {items.map((d: any) => (
                      <tr
                        key={d.id}
                        role="link"
                        tabIndex={0}
                        onClick={() => onSelectDistrict(d.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectDistrict(d.id);
                          }
                        }}
                        className="hover:bg-white/[0.04] cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                      >
                        <td className="py-2.5 px-2 align-middle">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-white truncate">
                                {d.name}
                              </span>
                              <Badge variant={d.effectiveEnabled ? 'success' : 'secondary'} className="text-[9px]">
                                {d.effectiveEnabled ? 'ON' : 'OFF'}
                              </Badge>
                            </div>
                            <p className="text-[10px] text-white/40 truncate">
                              {d.state || 'India'}{d.lgdCode ? ` • LGD ${d.lgdCode}` : ''}
                            </p>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-white/85">{d.subdivisionsCount}</td>
                        <td className="py-2.5 px-2 text-white/85">
                          <span className="font-semibold">{d.townsCount}</span>
                          {d.villagesCount > 0 && (
                            <span className="text-[10px] text-white/45 block">{d.villagesCount} villages</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-white/85">{d.localitiesCount}</td>
                        <td className="py-2.5 px-2 text-white/85">
                          {d.activeServiceAreasCount}/{d.serviceAreasCount}
                        </td>
                        <td className="py-2.5 px-2">
                          <Badge
                            variant={
                              d.publishedCoverageAreasCount > 0 && d.effectiveEnabled
                                ? 'success'
                                : d.publishedCoverageAreasCount > 0
                                ? 'warning'
                                : 'outline'
                            }
                            className="text-[9px] whitespace-normal leading-tight"
                          >
                            {d.publishedCoverageAreasCount > 0
                              ? `${d.publishedCoverageAreasCount} Published`
                              : 'No Polygon Coverage'}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectDistrict(d.id);
                              }}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              Manage
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenMap(d.id);
                              }}
                              className="h-7 px-2 text-[11px]"
                            >
                              Map
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden space-y-2.5">
                {items.map((d: any) => (
                  <div
                    key={d.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => onSelectDistrict(d.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectDistrict(d.id);
                      }
                    }}
                    className="p-3.5 rounded-xl border border-white/10 bg-black/25 hover:bg-white/[0.04] hover:border-purple-500/35 cursor-pointer transition-colors space-y-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-white truncate">{d.name}</h3>
                        <p className="text-[10px] text-white/45">
                          {d.state || 'India'}{d.lgdCode ? ` • LGD ${d.lgdCode}` : ''}
                        </p>
                      </div>
                      <Badge variant={d.effectiveEnabled ? 'success' : 'secondary'} className="text-[9px]">
                        {d.effectiveEnabled ? 'Enabled' : 'Disabled'}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center bg-white/[0.03] rounded-lg p-2">
                      <div>
                        <p className="text-[9px] text-white/40">Taluks</p>
                        <p className="font-bold text-white">{d.subdivisionsCount}</p>
                      </div>
                      <div>
                        <p className="text-[9px] text-white/40">Towns</p>
                        <p className="font-bold text-white">{d.townsCount}</p>
                      </div>
                      <div>
                        <p className="text-[9px] text-white/40">Localities</p>
                        <p className="font-bold text-white">{d.localitiesCount}</p>
                      </div>
                      <div>
                        <p className="text-[9px] text-white/40">Coverage</p>
                        <p className="font-bold text-emerald-300">{d.publishedCoverageAreasCount}</p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        className="flex-1"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectDistrict(d.id);
                        }}
                      >
                        Manage District
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenMap(d.id);
                        }}
                      >
                        Map
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Pagination */}
              {pagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 border-t border-white/10 text-xs">
                  <span className="text-white/50">
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} districts)
                  </span>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page >= pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
