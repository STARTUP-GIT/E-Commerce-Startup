'use client';

import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { cityApi } from '../../cities/api/cityApi';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import { History, Settings } from 'lucide-react';

export function GeographySettingsSection() {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canEdit = canWriteInScope && !isReadOnly && canAny('locations.settings.manage', 'locations.districts.manage', 'catalog.manage');

  const { data, isLoading } = useQuery({
    queryKey: ['geography-settings'],
    queryFn: geographyApi.getSettings,
  });

  const { data: versionsData } = useQuery({
    queryKey: ['region-config-versions'],
    queryFn: cityApi.getConfigVersions,
  });

  const [excellent, setExcellent] = useState('20');
  const [acceptable, setAcceptable] = useState('50');
  const [hardMax, setHardMax] = useState('250');
  const [maxGpsAgeMs, setMaxGpsAgeMs] = useState('60000');
  const [allowBoundaryPoints, setAllowBoundaryPoints] = useState(true);
  const [pincodeFallbackEnabled, setPincodeFallbackEnabled] = useState(false);

  useEffect(() => {
    if (data?.policy) {
      setExcellent(String(data.policy.excellentMaxMeters ?? 20));
      setAcceptable(String(data.policy.acceptableMaxMeters ?? 50));
      setHardMax(String(data.policy.hardMaxAccuracyMeters ?? 250));
      setMaxGpsAgeMs(String(data.policy.maxGpsAgeMs ?? 60000));
      setAllowBoundaryPoints(data.policy.allowBoundaryPoints !== false);
      setPincodeFallbackEnabled(Boolean(data.policy.pincodeFallbackEnabled));
    }
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      geographyApi.updateSettings({
        excellentAccuracyMeters: Number(excellent) || 20,
        acceptableAccuracyMeters: Number(acceptable) || 50,
        hardMaxAccuracyMeters: Number(hardMax) || 250,
        maxGpsAgeMs: Number(maxGpsAgeMs) || 60000,
        allowBoundaryPoints,
        pincodeFallbackEnabled,
      }),
    onSuccess: (res) => {
      invalidateGeographyQueries(qc);
      showToast(res?.message || 'Geography settings updated.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  if (isLoading) return <Skeleton className="h-64 rounded-2xl" />;

  const versions: any[] = versionsData?.versions ?? [];

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold text-white flex items-center gap-2">
            <Settings className="h-4 w-4 text-purple-400" />
            GPS Accuracy, Boundary & Fallback Policy
            <Badge variant="outline" className="text-[10px]">
              Active Config v{data?.activeVersion ?? 1}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Excellent GPS Max (m)</label>
              <Input type="number" value={excellent} onChange={(e) => setExcellent(e.target.value)} disabled={!canEdit} />
              <p className="text-[10px] text-white/40">Fixes within this radius are trusted even near edges.</p>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Acceptable Outside Max (m)</label>
              <Input type="number" value={acceptable} onChange={(e) => setAcceptable(e.target.value)} disabled={!canEdit} />
              <p className="text-[10px] text-white/40">Outside-polygon fixes coarser than this trigger verification.</p>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Hard Ceiling Anywhere (m)</label>
              <Input type="number" value={hardMax} onChange={(e) => setHardMax(e.target.value)} disabled={!canEdit} />
              <p className="text-[10px] text-white/40">Fixes coarser than this always require pin confirmation.</p>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Max GPS Fix Age (ms)</label>
              <Input type="number" value={maxGpsAgeMs} onChange={(e) => setMaxGpsAgeMs(e.target.value)} disabled={!canEdit} />
              <p className="text-[10px] text-white/40">Stale readings older than this are rejected.</p>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-white/10 bg-black/25 cursor-pointer">
              <input
                type="checkbox"
                checked={allowBoundaryPoints}
                onChange={(e) => setAllowBoundaryPoints(e.target.checked)}
                disabled={!canEdit}
                className="mt-0.5"
              />
              <div>
                <p className="font-semibold text-white">Boundary-Inclusive Serviceability (PostGIS ST_Covers)</p>
                <p className="text-[11px] text-white/50">
                  When checked, coordinates lying exactly on a polygon edge or vertex are treated as inside (`ST_Covers`). When unchecked, strictly interior (`ST_Contains`) is enforced.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-white/10 bg-black/25 cursor-pointer">
              <input
                type="checkbox"
                checked={pincodeFallbackEnabled}
                onChange={(e) => setPincodeFallbackEnabled(e.target.checked)}
                disabled={!canEdit}
                className="mt-0.5"
              />
              <div>
                <p className="font-semibold text-white">Explicit PIN Code Fallback Policy (Default OFF)</p>
                <p className="text-[11px] text-white/50">
                  When disabled (recommended), coordinates outside all polygons return UNCONFIGURED. When enabled, coordinates outside polygons in an active district may match PIN codes explicitly flagged `Fallback Eligible` — NEVER overrides polygons.
                </p>
              </div>
            </label>
          </div>

          {canEdit && (
            <Button onClick={() => saveMutation.mutate()} isLoading={saveMutation.isPending}>
              Save Policy & Publish New Config Version
            </Button>
          )}
        </CardContent>
      </Card>

      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75 flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-purple-400" /> Published Configuration Version History
          </CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-white/5 text-xs">
          {versions.length === 0 ? (
            <p className="text-white/40 py-4">No version snapshots recorded yet.</p>
          ) : (
            versions.slice(0, 15).map((v: any) => (
              <div key={v.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="text-[9px]">v{v.version}</Badge>
                  <span className="text-white/85">{v.summary || 'Configuration published'}</span>
                </div>
                <span className="text-[10px] text-white/45">
                  {v.publishedByEmail || 'Admin'} • {new Date(v.publishedAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
