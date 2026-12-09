"use client";

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cityApi } from '../api/cityApi';
import { stateApi } from '../../states/api/stateApi';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import {
  ChevronRight,
  ChevronDown,
  Layers,
  UploadCloud,
  History,
  MapPin,
  Sliders,
} from 'lucide-react';

export function RegionHierarchyDashboard({
  onSelectDistrict,
}: {
  onSelectDistrict: (districtId: string) => void;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useUIStore();
  const [expandedStates, setExpandedStates] = useState<Record<string, boolean>>({});
  const [expandedDistricts, setExpandedDistricts] = useState<Record<string, boolean>>({});
  const [expandedTowns, setExpandedTowns] = useState<Record<string, boolean>>({});
  const [publishSummary, setPublishSummary] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['region-hierarchy-tree'],
    queryFn: cityApi.getHierarchyTree,
  });

  const { data: versionsData } = useQuery({
    queryKey: ['region-config-versions'],
    queryFn: cityApi.getConfigVersions,
  });

  const publishMutation = useMutation({
    mutationFn: (summary?: string) => cityApi.publishConfiguration(summary),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['region-hierarchy-tree'] });
      queryClient.invalidateQueries({ queryKey: ['region-config-versions'] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      setPublishSummary('');
      showToast(res?.message || 'Configuration published.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message || 'Publish failed', 'error'),
  });

  const toggleStateMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => stateApi.updateState(id, { isActive }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['region-hierarchy-tree'] });
      queryClient.invalidateQueries({ queryKey: ['states'] });
      showToast('State status updated (child toggles preserved independently).', 'success');
    },
  });

  const hierarchy: any[] = data?.hierarchy || [];
  const draftCount = data?.draftChangesCount || 0;
  const configVersion = data?.configVersion || versionsData?.activeVersion || 1;
  const versions: any[] = versionsData?.versions || [];

  const toggle = (setter: React.Dispatch<React.SetStateAction<Record<string, boolean>>>, id: string) => {
    setter((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (isLoading) {
    return <Skeleton className="h-64 w-full rounded-2xl" />;
  }

  return (
    <div className="space-y-4">
      {/* Configuration Version & Publish Bar */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="pt-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-purple-400" />
              <span className="text-sm font-bold text-white">Geographic Serviceability Hierarchy</span>
              <Badge variant="outline" className="text-[10px]">
                Active Config v{configVersion}
              </Badge>
              {draftCount > 0 && (
                <Badge variant="warning" className="text-[10px]">
                  {draftCount} Unpublished Draft Polygon(s)
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-white/50">
              State → District → City/Town → Locality → Service Area Polygons. Disabled parents block children; enabling a parent preserves child toggles.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={publishSummary}
              onChange={(e) => setPublishSummary(e.target.value)}
              placeholder="Publish note (optional)"
              className="bg-black/30 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder:text-white/30 outline-none"
            />
            <Button
              size="sm"
              onClick={() => publishMutation.mutate(publishSummary.trim() || undefined)}
              isLoading={publishMutation.isPending}
              className="gap-1.5"
            >
              <UploadCloud className="h-3.5 w-3.5" />
              Publish Config
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Expandable Hierarchy Tree */}
      <div className="space-y-2">
        {hierarchy.map((st) => {
          const isStOpen = Boolean(expandedStates[st.id]);
          return (
            <div key={st.id} className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() => toggle(setExpandedStates, st.id)}
                  className="flex items-center gap-2 text-left flex-1 min-w-[200px]"
                >
                  {isStOpen ? <ChevronDown className="h-4 w-4 text-white/50" /> : <ChevronRight className="h-4 w-4 text-white/50" />}
                  <span className="text-sm font-bold text-white">{st.name}</span>
                  <Badge variant={st.isActive ? 'success' : 'secondary'} className="text-[9px]">
                    {st.isActive ? 'ENABLED' : 'DISABLED'}
                  </Badge>
                  <span className="text-[11px] text-white/45">
                    {st.childCount} districts • {st.enabledServiceAreas} enabled / {st.disabledServiceAreas} disabled zones
                  </span>
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-white/35">
                    Updated {new Date(st.updatedAt).toLocaleDateString()}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => toggleStateMutation.mutate({ id: st.id, isActive: !st.isActive })}
                  >
                    {st.isActive ? 'Disable State' : 'Enable State'}
                  </Button>
                </div>
              </div>

              {isStOpen && (
                <div className="border-t border-white/5 pl-6 pr-3 py-2 space-y-2 bg-black/20">
                  {(st.districts || []).length === 0 ? (
                    <p className="text-xs text-white/40 py-2">No districts configured under {st.name}.</p>
                  ) : (
                    st.districts.map((d: any) => {
                      const isDistOpen = Boolean(expandedDistricts[d.id]);
                      return (
                        <div key={d.id} className="rounded-xl border border-white/10 bg-white/[0.02]">
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => toggle(setExpandedDistricts, d.id)}
                              className="flex items-center gap-2 text-left flex-1 min-w-[200px]"
                            >
                              {isDistOpen ? (
                                <ChevronDown className="h-3.5 w-3.5 text-white/50" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-white/50" />
                              )}
                              <span className="text-xs font-semibold text-white">{d.displayName || d.name}</span>
                              <Badge variant={d.isActive && st.isActive ? 'success' : 'secondary'} className="text-[9px]">
                                {!st.isActive ? 'PARENT STATE OFF' : d.isActive ? 'ENABLED' : 'DISABLED'}
                              </Badge>
                              <span className="text-[11px] text-white/45">
                                {d.childCount} towns • {d.enabledServiceAreas} ON / {d.disabledServiceAreas} OFF zones
                              </span>
                            </button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onSelectDistrict(d.id)}
                              className="gap-1 text-[11px]"
                            >
                              <Sliders className="h-3 w-3" />
                              Configure & Map Polygons
                            </Button>
                          </div>

                          {isDistOpen && (
                            <div className="border-t border-white/5 pl-6 pr-3 py-2 space-y-2">
                              {(d.towns || []).map((t: any) => {
                                const isTownOpen = Boolean(expandedTowns[t.id]);
                                return (
                                  <div key={t.id} className="rounded-lg border border-white/5 bg-black/20 p-2 space-y-1.5">
                                    <button
                                      type="button"
                                      onClick={() => toggle(setExpandedTowns, t.id)}
                                      className="flex items-center gap-2 text-left w-full"
                                    >
                                      {isTownOpen ? (
                                        <ChevronDown className="h-3 w-3 text-white/40" />
                                      ) : (
                                        <ChevronRight className="h-3 w-3 text-white/40" />
                                      )}
                                      <span className="text-xs font-medium text-white/90">{t.displayName || t.name}</span>
                                      <Badge variant={t.isActive && d.isActive && st.isActive ? 'success' : 'secondary'} className="text-[8px]">
                                        {t.isActive ? 'Town ON' : 'Town OFF'}
                                      </Badge>
                                      <span className="text-[10px] text-white/40">
                                        {t.childCount} localities • {t.enabledServiceAreas} ON / {t.disabledServiceAreas} OFF
                                      </span>
                                    </button>

                                    {isTownOpen && (
                                      <div className="pl-5 space-y-1.5 pt-1">
                                        {(t.localities || []).map((loc: any) => (
                                          <div key={loc.id} className="rounded-lg border border-white/5 bg-white/[0.02] p-2">
                                            <div className="flex items-center justify-between gap-2">
                                              <div className="flex items-center gap-2">
                                                <MapPin className="h-3 w-3 text-purple-400" />
                                                <span className="text-xs text-white/85">{loc.displayName || loc.name}</span>
                                                <Badge variant={loc.isActive ? 'success' : 'secondary'} className="text-[8px]">
                                                  {loc.isActive ? 'Locality ON' : 'Locality OFF'}
                                                </Badge>
                                              </div>
                                              <span className="text-[10px] text-white/40">
                                                {(loc.serviceAreas || []).length} service area(s)
                                              </span>
                                            </div>
                                            {(loc.serviceAreas || []).length > 0 && (
                                              <div className="flex flex-wrap gap-1.5 mt-1.5">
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
                                    )}
                                  </div>
                                );
                              })}
                              {(d.unassignedServiceAreas || []).length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  <span className="text-[10px] text-white/40 mr-1">District-level areas:</span>
                                  {d.unassignedServiceAreas.map((sa: any) => (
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

      {/* Published Configuration Version History */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-bold text-white/80 flex items-center gap-2">
            <History className="h-3.5 w-3.5 text-purple-400" />
            Published Configuration History
          </CardTitle>
        </CardHeader>
        <CardContent>
          {versions.length === 0 ? (
            <p className="text-xs text-white/40">No published version snapshots recorded yet.</p>
          ) : (
            <div className="divide-y divide-white/5 text-xs">
              {versions.slice(0, 8).map((v: any) => (
                <div key={v.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[9px]">v{v.version}</Badge>
                    <span className="text-white/85">{v.summary || 'Configuration published'}</span>
                  </div>
                  <span className="text-[10px] text-white/45">
                    {v.publishedByEmail || 'Admin'} • {new Date(v.publishedAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
