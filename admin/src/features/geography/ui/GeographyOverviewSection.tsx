'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Skeleton } from '@/shared/components/Skeleton';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Compass,
  Database,
  Globe,
  Layers,
  MapPin,
  Pin,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

export function GeographyOverviewSection({
  onNavigate,
}: {
  onNavigate: (section: string) => void;
}) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['geography-overview'],
    queryFn: geographyApi.getOverview,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="border-rose-500/20 bg-rose-500/5">
        <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-rose-300">
            Failed to load geography overview: {(error as any)?.message || 'Unauthorized or network error.'}
          </p>
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const m = data.metrics || {};
  const recentChanges: any[] = data.recentChanges || [];
  const policy = data.policy || {};

  const metricCards = [
    {
      label: 'Total States',
      value: m.totalStates ?? 0,
      sub: `${m.activeStates ?? 0} active`,
      icon: Globe,
      target: 'districts',
    },
    {
      label: 'Districts',
      value: m.totalDistricts ?? 0,
      sub: `${m.activeDistricts ?? 0} active`,
      icon: Building2,
      target: 'districts',
    },
    {
      label: 'Cities & Towns',
      value: m.totalTowns ?? 0,
      sub: `${m.activeTowns ?? 0} active`,
      icon: MapPin,
      target: 'towns',
    },
    {
      label: 'Localities',
      value: m.totalLocalities ?? 0,
      sub: `${m.activeLocalities ?? 0} active`,
      icon: Layers,
      target: 'localities',
    },
    {
      label: 'Active Service Areas',
      value: m.activeServiceAreas ?? 0,
      sub: `${m.totalServiceAreas ?? 0} total configured`,
      icon: CheckCircle2,
      tone: 'text-emerald-400',
      target: 'areas',
    },
    {
      label: 'Disabled Service Areas',
      value: m.disabledServiceAreas ?? 0,
      sub: 'Suspended or disabled',
      icon: XCircle,
      tone: 'text-amber-400',
      target: 'areas',
    },
    {
      label: 'Configured Polygons',
      value: m.totalPolygons ?? 0,
      sub: `${m.draftPolygons ?? 0} unpublished draft(s)`,
      icon: Compass,
      target: 'map',
    },
    {
      label: 'PIN Codes Covered',
      value: m.pincodesCovered ?? 0,
      sub: policy.pincodeFallbackEnabled ? 'Fallback policy ON' : 'Reference only',
      icon: Pin,
      target: 'pincodes',
    },
    {
      label: 'Unconfigured Requests',
      value: m.unconfiguredRequests ?? 0,
      sub: 'Pending demand signals',
      icon: AlertTriangle,
      tone: (m.unconfiguredRequests ?? 0) > 0 ? 'text-rose-400' : 'text-white/70',
      target: 'requests',
    },
    {
      label: 'Recent Config Changes',
      value: m.recentChangesCount ?? 0,
      sub: `Config v${data.configVersion ?? 1}`,
      icon: Activity,
      target: 'audit',
    },
  ];

  return (
    <div className="space-y-5 min-w-0">
      {/* Status Banner */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-bold text-white">AtlasBasket Geography & Serviceability Engine</h2>
              <Badge variant="outline" className="text-[10px]">
                Config v{data.configVersion ?? 1}
              </Badge>
              <Badge variant={data.postgisEnabled ? 'success' : 'secondary'} className="text-[10px]">
                <Database className="h-3 w-3 mr-1" />
                {data.postgisEnabled ? 'PostGIS ST_Covers Active' : 'Indexed GeoJSON Engine'}
              </Badge>
            </div>
            <p className="text-xs text-white/55">
              Accuracy Policy: Excellent ≤ {policy.excellentAccuracyMeters ?? 20}m • Acceptable ≤ {policy.acceptableAccuracyMeters ?? 50}m • Hard Max ≤ {policy.hardMaxAccuracyMeters ?? 250}m • Boundary Mode: {policy.allowBoundaryPoints !== false ? 'Inclusive (ST_Covers)' : 'Strict Interior (ST_Contains)'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={() => onNavigate('diagnostics')}>
              Run Diagnostics
            </Button>
            <Button size="sm" onClick={() => onNavigate('map')}>
              Open Coverage Map
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {metricCards.map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              type="button"
              onClick={() => onNavigate(c.target)}
              className="text-left rounded-2xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.04] hover:border-white/20 transition-all p-4 space-y-2 cursor-pointer min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-white/55 truncate">{c.label}</span>
                <Icon className={`h-4 w-4 shrink-0 ${c.tone || 'text-purple-400'}`} />
              </div>
              <p className="text-2xl font-black text-white tracking-tight">{c.value}</p>
              <p className="text-[11px] text-white/45 truncate">{c.sub}</p>
            </button>
          );
        })}
      </div>

      {/* Recent Configuration Changes */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm font-bold text-white">Recent Configuration Changes</CardTitle>
          <Button size="sm" variant="ghost" onClick={() => onNavigate('audit')} className="text-xs">
            View Full Audit History
          </Button>
        </CardHeader>
        <CardContent>
          {recentChanges.length === 0 ? (
            <p className="text-xs text-white/40 py-4">No recent geography configuration changes recorded.</p>
          ) : (
            <div className="divide-y divide-white/5">
              {recentChanges.slice(0, 8).map((log: any) => (
                <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Badge variant="outline" className="text-[9px] shrink-0">
                      {log.entityType}
                    </Badge>
                    <span className="text-xs font-semibold text-white">{log.action}</span>
                    {log.regionScope && (
                      <span className="text-[11px] text-purple-300 truncate">{log.regionScope}</span>
                    )}
                    {log.reason && (
                      <span className="text-[11px] text-white/50 truncate">— {log.reason}</span>
                    )}
                  </div>
                  <span className="text-[10px] text-white/40 shrink-0">
                    {log.adminEmail || 'System'} • {new Date(log.createdAt).toLocaleString()}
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
