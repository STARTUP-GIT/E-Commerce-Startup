'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { stateApi } from '@/features/states/api/stateApi';
import { GeographyBreadcrumbs } from './GeographyBreadcrumbs';
import { geographyRoutes } from './geographyNavigation';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Database,
  Globe,
  History,
  Layers,
  Map as MapIcon,
  MapPin,
  Search,
  XCircle,
} from 'lucide-react';

type StateDetailTab =
  | 'overview'
  | 'districts'
  | 'subdivisions'
  | 'towns'
  | 'localities'
  | 'areas'
  | 'imports'
  | 'audit';

export function StateDetailPanel({
  stateIdOrName,
  onBack,
  onSelectDistrict,
  onOpenMap,
  onOpenImport,
}: {
  stateIdOrName: string;
  onBack: () => void;
  onSelectDistrict: (districtId: string) => void;
  onOpenMap: (districtId: string, areaId?: string) => void;
  onOpenImport: (stateName: string) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { canAny } = usePermissions();
  const { isReadOnly } = useRegionPermissions();
  const canManageStates = !isReadOnly && canAny('locations.districts.manage', 'catalog.manage');

  const [activeTab, setActiveTab] = useState<StateDetailTab>('districts');
  const [search, setSearch] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['india-state-detail', stateIdOrName],
    queryFn: () => stateApi.getStateDetail(stateIdOrName),
    enabled: Boolean(stateIdOrName),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive, name }: { id: string; isActive: boolean; name: string }) =>
      stateApi.updateState(id, {
        isActive,
        reason: `State detail toggle for ${name}`,
      }),
    onSuccess: async () => {
      await invalidateGeographyQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ['india-state-detail', stateIdOrName] });
      await queryClient.invalidateQueries({ queryKey: ['india-states-list'] });
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (error || !data?.state) {
    return (
      <Card className="border-rose-500/30 bg-rose-500/10">
        <CardContent className="p-6 space-y-3">
          <p className="text-sm text-rose-200">Unable to load state details.</p>
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back to States &amp; Union Territories
          </Button>
        </CardContent>
      </Card>
    );
  }

  const state = data.state;
  const completeness = data.dataCompleteness || {};
  const districts: any[] = data.districts ?? [];
  const subdivisions: any[] = data.subdivisions ?? [];
  const towns: any[] = data.towns ?? [];
  const localities: any[] = data.localities ?? [];
  const serviceAreas: any[] = data.serviceAreas ?? [];
  const geometries: any[] = data.geometries ?? [];
  const importHistory: any[] = data.importHistory ?? [];
  const auditHistory: any[] = data.auditHistory ?? [];

  const q = search.trim().toLowerCase();
  const filteredDistricts = q
    ? districts.filter((d) => `${d.displayName || d.name} ${d.lgdCode || ''}`.toLowerCase().includes(q))
    : districts;
  const filteredSubdivisions = q
    ? subdivisions.filter((s) => `${s.name} ${s.displayName || ''} ${s.lgdCode || ''}`.toLowerCase().includes(q))
    : subdivisions;
  const filteredTowns = q
    ? towns.filter((t) => `${t.name} ${t.displayName || ''} ${t.settlementType || ''}`.toLowerCase().includes(q))
    : towns;
  const filteredLocalities = q
    ? localities.filter((l) =>
        `${l.name} ${l.displayName || ''} ${(l.postalCodes || []).join(' ')}`.toLowerCase().includes(q)
      )
    : localities;

  const tabs: Array<{ id: StateDetailTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview & Completeness' },
    { id: 'districts', label: 'Districts', count: districts.length },
    { id: 'subdivisions', label: state.subdivisionLabel || 'Subdivisions', count: subdivisions.length },
    { id: 'towns', label: 'Cities, Towns & Villages', count: towns.length },
    { id: 'localities', label: 'Localities', count: localities.length },
    { id: 'areas', label: 'Service Areas & Polygons', count: serviceAreas.length },
    { id: 'imports', label: 'Import History', count: importHistory.length },
    { id: 'audit', label: 'Audit History', count: auditHistory.length },
  ];

  return (
    <div className="space-y-4 min-w-0">
      {/* Breadcrumb & Header */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <GeographyBreadcrumbs
              items={[
                { label: 'India', href: geographyRoutes.india() },
                { label: 'States & Union Territories', href: geographyRoutes.states() },
                { label: state.name },
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => onOpenImport(state.name)}>
                <Database className="h-3.5 w-3.5 mr-1.5" />
                Import {state.name} Master Data
              </Button>
              {canManageStates && (
                <Button
                  size="sm"
                  variant={state.isActive ? 'outline' : 'default'}
                  disabled={toggleMutation.isPending}
                  onClick={() =>
                    toggleMutation.mutate({ id: state.id, isActive: !state.isActive, name: state.name })
                  }
                >
                  {state.isActive ? (
                    <>
                      <XCircle className="h-3.5 w-3.5 mr-1.5" /> Disable State
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" /> Enable State
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Globe className="h-5 w-5 text-purple-400" />
            <h2 className="text-xl font-bold text-white">{state.name}</h2>
            {state.code && <Badge variant="outline" className="font-mono text-[10px]">{state.code}</Badge>}
            <Badge variant={state.stateType === 'UNION_TERRITORY' ? 'secondary' : 'outline'} className="text-[10px]">
              {state.stateType === 'UNION_TERRITORY' ? 'Union Territory' : 'State'}
            </Badge>
            <Badge variant={state.isActive ? 'success' : 'destructive'} className="text-[10px]">
              {state.isActive ? 'ENABLED' : 'DISABLED'}
            </Badge>
            {state.lgdCode && <span className="text-xs text-white/45 font-mono">LGD Code: {state.lgdCode}</span>}
          </div>

          {/* Tab Strip */}
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  activeTab === tab.id
                    ? 'bg-purple-500/20 border-purple-500/40 text-purple-200'
                    : 'bg-white/[0.02] border-white/10 text-white/60 hover:text-white'
                }`}
              >
                {tab.label}
                {typeof tab.count === 'number' && (
                  <span className="ml-1.5 text-[10px] opacity-75">({tab.count})</span>
                )}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Search Bar for list tabs */}
      {['districts', 'subdivisions', 'towns', 'localities'].includes(activeTab) && (
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Filter ${activeTab} in ${state.name}...`}
            className="pl-9 h-9 text-xs"
          />
        </div>
      )}

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="border-white/10 bg-white/[0.02]">
            <CardContent className="p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-white">Administrative Profile</h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <span className="text-white/50">Country</span>
                <span className="text-white">{state.countryName || 'India'} ({state.countryCode || 'IN'})</span>
                <span className="text-white/50">Official Code</span>
                <span className="text-white font-mono">{state.code || '—'}</span>
                <span className="text-white/50">LGD Code</span>
                <span className="text-white font-mono">{state.lgdCode || '—'}</span>
                <span className="text-white/50">Subdivision Terminology</span>
                <span className="text-white">{state.subdivisionLabel || 'Subdistrict / Taluk'}</span>
                <span className="text-white/50">Configured Status</span>
                <span className="text-white">{state.configuredStatus}</span>
                <span className="text-white/50">Effective Status</span>
                <span className="text-white">{state.effectiveStatus}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-white/10 bg-white/[0.02]">
            <CardContent className="p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-white">Data Completeness &amp; Coverage</h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <span className="text-white/50">Completeness Level</span>
                <span className="text-purple-300 font-medium">{completeness.completenessLevel || 'CUSTOM'}</span>
                <span className="text-white/50">Districts (DB / Master)</span>
                <span className="text-white">{completeness.districtsImported ?? 0} / {completeness.districtsInMaster ?? 0}</span>
                <span className="text-white/50">{state.subdivisionLabel || 'Subdivisions'}</span>
                <span className="text-white">{completeness.subdivisionsCount ?? 0}</span>
                <span className="text-white/50">Cities, Towns &amp; Villages</span>
                <span className="text-white">{(completeness.townsCount ?? 0) + (completeness.villagesCount ?? 0)}</span>
                <span className="text-white/50">Localities</span>
                <span className="text-white">{completeness.localitiesCount ?? 0}</span>
                <span className="text-white/50">Service Areas (Live Polygons)</span>
                <span className="text-emerald-300">
                  {completeness.serviceAreasCount ?? 0} ({completeness.publishedCoverageAreasCount ?? 0} live)
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'districts' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            {filteredDistricts.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">
                No districts found in {state.name}. Use &quot;Import {state.name} Master Data&quot; to import verified districts.
              </div>
            ) : (
              filteredDistricts.map((d: any) => (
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
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 cursor-pointer hover:bg-white/[0.04] transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-white">
                        {d.displayName || d.name}
                      </span>
                      <Badge variant={d.isActive ? 'success' : 'outline'} className="text-[10px]">
                        {d.isActive ? 'ENABLED' : 'DISABLED'}
                      </Badge>
                      {d.publishedCoverageAreasCount > 0 && (
                        <Badge variant="success" className="text-[10px]">
                          {d.publishedCoverageAreasCount} Live Area(s)
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-white/45">
                      {d.subdivisionsCount} subdivisions • {d.townsCount + d.villagesCount} settlements • {d.localitiesCount} localities • {d.serviceAreasCount} service areas
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMap(d.id);
                      }}
                    >
                      <MapIcon className="h-3.5 w-3.5 mr-1" /> Map
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectDistrict(d.id);
                      }}
                    >
                      Manage <ArrowRight className="h-3 w-3 ml-1" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'subdivisions' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            {filteredSubdivisions.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">
                No {state.subdivisionLabel || 'subdivisions'} recorded yet for {state.name}.
              </div>
            ) : (
              filteredSubdivisions.map((s: any) => (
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
                  className="flex items-center justify-between gap-2 px-4 py-2.5 cursor-pointer hover:bg-white/[0.04] transition-colors"
                >
                  <div>
                    <p className="text-xs font-medium text-white">{s.displayName || s.name}</p>
                    <p className="text-[11px] text-white/45">
                      Type: {s.divisionType || 'SUBDISTRICT'} {s.lgdCode ? `• LGD: ${s.lgdCode}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectDistrict(s.districtId);
                    }}
                  >
                    Open District
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'towns' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            {filteredTowns.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No cities, towns, or villages recorded yet for {state.name}.</div>
            ) : (
              filteredTowns.map((t: any) => (
                <div
                  key={t.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => router.push(geographyRoutes.city(t.id))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      router.push(geographyRoutes.city(t.id));
                    }
                  }}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 cursor-pointer hover:bg-white/[0.04] transition-colors"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-white">{t.displayName || t.name}</span>
                      <Badge variant="outline" className="text-[10px]">{t.settlementType}</Badge>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectDistrict(t.districtId);
                    }}
                  >
                    Open District
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'localities' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            {filteredLocalities.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No localities recorded yet for {state.name}.</div>
            ) : (
              filteredLocalities.map((l: any) => (
                <div
                  key={l.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => router.push(geographyRoutes.locality(l.id))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      router.push(geographyRoutes.locality(l.id));
                    }
                  }}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 cursor-pointer hover:bg-white/[0.04] transition-colors"
                >
                  <div>
                    <p className="text-xs font-medium text-white">{l.displayName || l.name}</p>
                    <p className="text-[11px] text-white/45">
                      PINs: {(l.postalCodes || []).join(', ') || '—'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectDistrict(l.districtId);
                    }}
                  >
                    Open District
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'areas' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-white/60">
                {serviceAreas.length} service area(s) • {geometries.filter((g) => g.isActive && !g.isDraft).length} published polygon(s)
              </p>
            </div>
            {serviceAreas.length === 0 ? (
              <p className="text-xs text-white/50">No service areas configured yet for {state.name}.</p>
            ) : (
              <div className="divide-y divide-white/10">
                {serviceAreas.map((a: any) => (
                  <div
                    key={a.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => router.push(geographyRoutes.serviceArea(a.id))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        router.push(geographyRoutes.serviceArea(a.id));
                      }
                    }}
                    className="py-2.5 px-2 flex items-center justify-between gap-2 cursor-pointer hover:bg-white/[0.04] rounded-lg transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <MapPin className="h-3.5 w-3.5 text-purple-400" />
                      <span className="text-xs font-medium text-white">{a.name}</span>
                      <Badge variant={a.isActive && a.deliveryEligible ? 'success' : 'outline'} className="text-[10px]">
                        {a.isActive && a.deliveryEligible ? 'ACTIVE' : 'INACTIVE'}
                      </Badge>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMap(a.districtId, a.id);
                      }}
                    >
                      <Layers className="h-3 w-3 mr-1" /> Open Map
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'imports' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            {importHistory.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No import batches recorded for {state.name}.</div>
            ) : (
              importHistory.map((b: any) => (
                <div key={b.id} className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-white">{b.stateName} • {b.datasetVersion || 'LGD'}</p>
                    <p className="text-[11px] text-white/45">{b.source} • {new Date(b.createdAt).toLocaleString()}</p>
                  </div>
                  <Badge variant={b.status === 'COMMITTED' ? 'success' : 'outline'} className="text-[10px]">
                    {b.status}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'audit' && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-0 divide-y divide-white/10">
            {auditHistory.length === 0 ? (
              <div className="p-6 text-center text-xs text-white/50">No audit entries recorded for {state.name}.</div>
            ) : (
              auditHistory.map((log: any) => (
                <div key={log.id} className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <History className="h-3.5 w-3.5 text-white/40" />
                      <span className="text-xs font-medium text-white">{log.action}</span>
                      <Badge variant="outline" className="text-[10px]">{log.entityType}</Badge>
                    </div>
                    <p className="text-[11px] text-white/45">
                      {log.adminEmail || 'System'} • {log.reason || log.regionScope || ''} • {new Date(log.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
