'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { stateApi } from '@/features/states/api/stateApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Globe,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';

export function IndiaStatesSection({
  onSelectState,
  onOpenImport,
}: {
  onSelectState: (stateIdOrName: string) => void;
  onOpenImport: (stateName?: string) => void;
}) {
  const queryClient = useQueryClient();
  const { canAny } = usePermissions();
  const { isReadOnly } = useRegionPermissions();
  const canManageStates = !isReadOnly && canAny('locations.districts.manage', 'catalog.manage');

  const [search, setSearch] = useState('');
  const [stateType, setStateType] = useState<'ALL' | 'STATE' | 'UNION_TERRITORY'>('ALL');
  const [status, setStatus] = useState<'ALL' | 'ENABLED' | 'DISABLED'>('ALL');
  const [sortBy, setSortBy] = useState<string>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['india-states-list', search, stateType, status, sortBy, sortOrder],
    queryFn: () =>
      stateApi.listStates({
        search: search.trim() || undefined,
        stateType,
        status,
        sortBy,
        sortOrder,
      }),
  });

  const syncMutation = useMutation({
    mutationFn: () => stateApi.syncIndiaStates(),
    onSuccess: async (res: any) => {
      setFeedback(
        `Synchronized ${res?.total || 36} Indian States & UTs (${res?.created || 0} created, ${res?.updated || 0} updated).`
      );
      await invalidateGeographyQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ['india-states-list'] });
    },
    onError: (err: any) => {
      setFeedback(err?.response?.data?.message || err?.message || 'Failed to sync Indian States & UTs.');
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive, name }: { id: string; isActive: boolean; name: string }) =>
      stateApi.updateState(id, {
        isActive,
        reason: `Administrative toggle from States & Union Territories (${name})`,
      }),
    onSuccess: async () => {
      await invalidateGeographyQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ['india-states-list'] });
    },
    onError: (err: any) => {
      setFeedback(err?.response?.data?.message || err?.message || 'Failed to update state status.');
    },
  });

  const states: any[] = data?.states ?? [];
  const summary = data?.summary ?? {
    totalStatesAndUts: states.length,
    statesCount: states.filter((s) => s.stateType !== 'UNION_TERRITORY').length,
    unionTerritoriesCount: states.filter((s) => s.stateType === 'UNION_TERRITORY').length,
    activeStatesCount: states.filter((s) => s.isActive).length,
    configuredStatesCount: states.filter((s) => s.configuredStatus === 'CONFIGURED').length,
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortOrder(col === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <Globe className="h-5 w-5 text-purple-400 shrink-0" />
                <h2 className="text-lg sm:text-xl font-bold text-white">
                  India — States &amp; Union Territories
                </h2>
                <Badge variant="outline" className="text-[10px]">
                  Parent: India (IN)
                </Badge>
              </div>
              <p className="text-xs text-white/50">
                Manage all 28 States and 8 Union Territories. Enabling a state never automatically enables child districts or delivery polygons.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canManageStates && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => syncMutation.mutate()}
                  disabled={syncMutation.isPending}
                >
                  <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                  Sync All 36 States &amp; UTs
                </Button>
              )}
              <Button size="sm" variant="default" onClick={() => onOpenImport('ALL')}>
                <Database className="h-3.5 w-3.5 mr-1.5" />
                Import India Master Data
              </Button>
            </div>
          </div>

          {feedback && (
            <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-xs text-purple-200 flex items-center justify-between gap-2">
              <span>{feedback}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-white/60 hover:text-white">
                Dismiss
              </button>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <p className="text-[10px] uppercase tracking-wider text-white/45">Total States &amp; UTs</p>
              <p className="text-lg font-bold text-white mt-0.5">{summary.totalStatesAndUts}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <p className="text-[10px] uppercase tracking-wider text-white/45">States</p>
              <p className="text-lg font-bold text-white mt-0.5">{summary.statesCount}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <p className="text-[10px] uppercase tracking-wider text-white/45">Union Territories</p>
              <p className="text-lg font-bold text-white mt-0.5">{summary.unionTerritoriesCount}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <p className="text-[10px] uppercase tracking-wider text-white/45">Admin Enabled</p>
              <p className="text-lg font-bold text-emerald-300 mt-0.5">{summary.activeStatesCount}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <p className="text-[10px] uppercase tracking-wider text-white/45">With Coverage</p>
              <p className="text-lg font-bold text-purple-300 mt-0.5">{summary.configuredStatesCount}</p>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search state/UT name, ISO code (KA, MH, DL), or LGD code..."
                className="pl-9 h-9 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'STATE', 'UNION_TERRITORY'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setStateType(t)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                    stateType === t
                      ? 'bg-purple-500/20 border-purple-500/40 text-purple-200'
                      : 'bg-white/[0.02] border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  {t === 'ALL' ? 'All Types' : t === 'STATE' ? 'States' : 'Union Territories'}
                </button>
              ))}
              {(['ALL', 'ENABLED', 'DISABLED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatus(st)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                    status === st
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                      : 'bg-white/[0.02] border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  {st === 'ALL' ? 'All Status' : st === 'ENABLED' ? 'Enabled' : 'Disabled'}
                </button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => refetch()} disabled={isFetching}>
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* States & UTs List */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4 space-y-2.5">
              {Array.from({ length: 8 }).map((_, idx) => (
                <Skeleton key={idx} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          ) : states.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <ShieldAlert className="h-8 w-8 text-white/30 mx-auto" />
              <p className="text-sm font-medium text-white">No states or union territories match your filter</p>
              <p className="text-xs text-white/50">
                Try clearing your search or click &quot;Sync All 36 States &amp; UTs&quot; to populate all Indian States &amp; Union Territories.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {/* Sort Header */}
              <div className="hidden lg:grid lg:grid-cols-12 gap-2 px-4 py-2.5 text-[10px] uppercase tracking-wider text-white/45 bg-white/[0.02]">
                <button type="button" onClick={() => toggleSort('name')} className="col-span-3 text-left hover:text-white">
                  State / Union Territory {sortBy === 'name' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                </button>
                <div className="col-span-2">Type &amp; Subdivision</div>
                <button type="button" onClick={() => toggleSort('districtsCount')} className="col-span-1 text-right hover:text-white">
                  Districts
                </button>
                <button type="button" onClick={() => toggleSort('townsCount')} className="col-span-1 text-right hover:text-white">
                  Towns
                </button>
                <button type="button" onClick={() => toggleSort('localitiesCount')} className="col-span-1 text-right hover:text-white">
                  Localities
                </button>
                <button type="button" onClick={() => toggleSort('publishedCoverageAreasCount')} className="col-span-2 text-right hover:text-white">
                  Areas / Coverage
                </button>
                <div className="col-span-2 text-right">Status &amp; Actions</div>
              </div>

              {states.map((st: any) => (
                <div
                  key={st.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => onSelectState(st.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectState(st.id);
                    }
                  }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-2 px-4 py-3 items-center cursor-pointer hover:bg-white/[0.04] transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                >
                  <div className="lg:col-span-3 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-white group-hover:text-purple-300 truncate">
                        {st.name}
                      </span>
                      {st.code && (
                        <Badge variant="outline" className="text-[10px] font-mono">
                          {st.code}
                        </Badge>
                      )}
                      {st.lgdCode && (
                        <span className="text-[10px] text-white/40 font-mono">LGD:{st.lgdCode}</span>
                      )}
                    </div>
                    <p className="text-[11px] text-white/45">
                      India ({st.countryCode || 'IN'}) • {st.configuredStatus || 'UNCONFIGURED'}
                    </p>
                  </div>

                  <div className="lg:col-span-2 flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={st.stateType === 'UNION_TERRITORY' ? 'secondary' : 'outline'}
                      className="text-[10px]"
                    >
                      {st.stateType === 'UNION_TERRITORY' ? 'Union Territory' : 'State'}
                    </Badge>
                    <span className="text-[11px] text-white/55">{st.subdivisionLabel || 'Subdistrict'}</span>
                  </div>

                  <div className="lg:col-span-1 lg:text-right text-xs text-white font-medium">
                    <span className="lg:hidden text-white/45 mr-1">Districts:</span>
                    {st.districtsCount ?? 0}
                    {st.masterDistrictsCount ? (
                      <span className="text-[10px] text-white/40"> / {st.masterDistrictsCount}</span>
                    ) : null}
                  </div>

                  <div className="lg:col-span-1 lg:text-right text-xs text-white/80">
                    <span className="lg:hidden text-white/45 mr-1">Towns:</span>
                    {(st.townsCount ?? 0) + (st.villagesCount ?? 0)}
                  </div>

                  <div className="lg:col-span-1 lg:text-right text-xs text-white/80">
                    <span className="lg:hidden text-white/45 mr-1">Localities:</span>
                    {st.localitiesCount ?? 0}
                  </div>

                  <div className="lg:col-span-2 lg:text-right text-xs">
                    <span className="text-white/80">{st.serviceAreasCount ?? 0} areas</span>
                    <span className="text-white/40"> • </span>
                    <span className={st.publishedCoverageAreasCount > 0 ? 'text-emerald-300 font-medium' : 'text-white/45'}>
                      {st.publishedCoverageAreasCount ?? 0} live
                    </span>
                  </div>

                  <div className="lg:col-span-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={!canManageStates || toggleMutation.isPending}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleMutation.mutate({ id: st.id, isActive: !st.isActive, name: st.name });
                      }}
                      title={
                        canManageStates
                          ? 'Toggle state administrative status (does not auto-enable children)'
                          : 'Read-only'
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold border transition-colors ${
                        st.isActive
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                      } ${!canManageStates ? 'opacity-60 cursor-not-allowed' : 'hover:opacity-90'}`}
                    >
                      {st.isActive ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" /> Enabled
                        </>
                      ) : (
                        <>
                          <XCircle className="h-3 w-3" /> Disabled
                        </>
                      )}
                    </button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectState(st.id);
                      }}
                    >
                      Open <ArrowRight className="h-3 w-3 ml-1" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
