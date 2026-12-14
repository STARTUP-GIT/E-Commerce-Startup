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
  Layers,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Table2,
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
  const india = data.indiaSummary || {};
  const recentChanges: any[] = data.recentChanges || [];
  const policy = data.policy || {};

  const readinessCards = [
    {
      label: 'States & Union Territories',
      value: india.totalStatesAndUts ?? m.totalStates ?? 0,
      sub: `${india.statesCount ?? 0} States • ${india.unionTerritoriesCount ?? 0} UTs • ${india.activeStatesCount ?? m.activeStates ?? 0} enabled`,
      icon: Activity,
      tone: 'text-emerald-400',
      target: 'states',
    },
    {
      label: 'Configured Districts',
      value: m.configuredDistricts ?? m.totalDistricts ?? 0,
      sub: `${m.activeDistricts ?? 0} effectively active • ${m.statesWithDistricts ?? 0} state(s) populated`,
      icon: Building2,
      tone: 'text-purple-400',
      target: 'districts',
    },
    {
      label: 'Configured Towns',
      value: m.configuredTowns ?? m.totalTowns ?? 0,
      sub: `${m.activeTowns ?? 0} effectively active`,
      icon: MapPin,
      tone: 'text-sky-400',
      target: 'towns',
    },
    {
      label: 'Configured Localities',
      value: m.configuredLocalities ?? m.totalLocalities ?? 0,
      sub: `${m.activeLocalities ?? 0} effectively active`,
      icon: Layers,
      tone: 'text-cyan-400',
      target: 'localities',
    },
    {
      label: 'Active Service Areas',
      value: m.activeServiceAreas ?? 0,
      sub: `Live with valid published polygons`,
      icon: CheckCircle2,
      tone: 'text-emerald-400',
      target: 'areas',
    },
    {
      label: 'Disabled Service Areas',
      value: m.disabledServiceAreas ?? 0,
      sub: `Blocked by own or parent status`,
      icon: XCircle,
      tone: 'text-amber-400',
      target: 'areas',
    },
    {
      label: 'Areas Lacking Polygons',
      value: m.areasWithoutPolygons ?? 0,
      sub: `${m.draftPolygons ?? 0} unpublished draft(s) • ${m.totalPolygons ?? 0} published`,
      icon: Compass,
      tone: (m.areasWithoutPolygons ?? 0) > 0 ? 'text-amber-400' : 'text-emerald-400',
      target: 'map',
    },
  ];

  const healthCards = [
    {
      label: 'Unserviceable Customer Requests',
      value: m.unconfiguredRequests ?? 0,
      sub: 'Customer locations outside active polygons',
      icon: AlertTriangle,
      tone: (m.unconfiguredRequests ?? 0) > 0 ? 'text-rose-400' : 'text-white/70',
      target: 'requests',
    },
    {
      label: 'Failing Location Checks (24h)',
      value: m.failingLocationChecks ?? 0,
      sub: `Out of ${m.totalLocationChecks24h ?? 0} check(s) in last 24h`,
      icon: ShieldAlert,
      tone: (m.failingLocationChecks ?? 0) > 0 ? 'text-amber-400' : 'text-emerald-400',
      target: 'diagnostics',
    },
    {
      label: 'Config Changes (7d)',
      value: m.recentChangesCount ?? 0,
      sub: `Live policy Config v${data.configVersion ?? 1}`,
      icon: Activity,
      tone: 'text-purple-400',
      target: 'audit',
    },
    {
      label: 'PIN Codes Tracked',
      value: m.pincodesCovered ?? 0,
      sub: policy.pincodeFallbackEnabled ? 'PIN fallback ON' : 'Reference metadata only (polygons required)',
      icon: Table2,
      tone: 'text-white/75',
      target: 'pincodes',
    },
  ];

  return (
    <div className="space-y-5 min-w-0">
      {/* Operational Status Banner */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-bold text-white">Geography Operations Overview</h2>
              <Badge variant="outline" className="text-[10px]">
                Config v{data.configVersion ?? 1}
              </Badge>
              <Badge variant={data.postgisEnabled ? 'success' : 'secondary'} className="text-[10px]">
                <Database className="h-3 w-3 mr-1" />
                {data.postgisEnabled ? 'PostGIS Spatial Active' : 'GeoJSON Spatial Engine'}
              </Badge>
            </div>
            <p className="text-xs text-white/55">
              Hierarchy: State → District → City/Town → Locality → Service Area.{' '}
              {(m.emptyStatesCount ?? 0) > 0 && (
                <span>
                  {m.emptyStatesCount} master-data state(s) have zero configured districts and are hidden by default.
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={() => onNavigate('master')}>
              <Table2 className="h-3.5 w-3.5 mr-1.5" /> Master Geography Table
            </Button>
            <Button size="sm" onClick={() => onNavigate('map')}>
              Open Coverage Map
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Section 1: Hierarchy & Coverage Readiness */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white/60">
            1. Hierarchy & Polygon Readiness (Real Database Counts)
          </h3>
          <Button size="sm" variant="ghost" onClick={() => onNavigate('districts')} className="text-xs">
            Manage Districts →
          </Button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {readinessCards.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.label}
                type="button"
                onClick={() => onNavigate(c.target)}
                className="text-left rounded-2xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.04] hover:border-white/20 transition-all p-4 space-y-1.5 cursor-pointer min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-white/60 truncate">{c.label}</span>
                  <Icon className={`h-4 w-4 shrink-0 ${c.tone}`} />
                </div>
                <p className="text-2xl font-black text-white tracking-tight">{c.value}</p>
                <p className="text-[11px] text-white/45 break-words">{c.sub}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Customer Serviceability & Diagnostics */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white/60">
            2. Customer Demand & Location Diagnostics
          </h3>
          <Button size="sm" variant="ghost" onClick={() => onNavigate('diagnostics')} className="text-xs">
            Test a Coordinate →
          </Button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {healthCards.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.label}
                type="button"
                onClick={() => onNavigate(c.target)}
                className="text-left rounded-2xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.04] hover:border-white/20 transition-all p-4 space-y-1.5 cursor-pointer min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-white/60 truncate">{c.label}</span>
                  <Icon className={`h-4 w-4 shrink-0 ${c.tone}`} />
                </div>
                <p className="text-2xl font-black text-white tracking-tight">{c.value}</p>
                <p className="text-[11px] text-white/45 break-words">{c.sub}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 3: Recent Configuration Changes */}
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
