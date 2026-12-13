'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { History, Search } from 'lucide-react';

export function AuditHistorySection() {
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['geography-audit-logs', search, entityType],
    queryFn: () =>
      geographyApi.listAuditLogs({
        search: search.trim() || undefined,
        entityType: entityType || undefined,
        limit: 120,
      }),
  });

  const logs: any[] = data?.logs ?? [];

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search admin, action, region scope, or reason..."
              className="pl-8 text-xs"
            />
          </div>
          <select
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
          >
            <option value="">All Entity Types</option>
            <option value="STATE">STATE</option>
            <option value="DISTRICT">DISTRICT</option>
            <option value="CITY_TOWN">CITY_TOWN</option>
            <option value="LOCALITY">LOCALITY</option>
            <option value="SERVICE_AREA">SERVICE_AREA</option>
            <option value="GEOMETRY">GEOMETRY</option>
            <option value="REGION_PERMISSION">REGION_PERMISSION</option>
            <option value="PINCODE">PINCODE</option>
            <option value="CONFIG">CONFIG</option>
          </select>
        </CardContent>
      </Card>

      {isLoading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : logs.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-8 text-center text-xs text-white/45">
            No audit history records match the current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {logs.map((log: any) => {
            const isOpen = expandedId === log.id;
            return (
              <Card key={log.id} className="border-white/10 bg-white/[0.02]">
                <CardContent className="p-3.5 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <History className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                      <Badge variant="outline" className="text-[9px]">{log.entityType}</Badge>
                      <span className="text-xs font-bold text-white">{log.action}</span>
                      {log.regionScope && (
                        <Badge variant="secondary" className="text-[9px]">{log.regionScope}</Badge>
                      )}
                      {log.configurationVersion && (
                        <Badge variant="outline" className="text-[9px]">v{log.configurationVersion}</Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-white/45">
                        {log.adminEmail || 'System'} • {new Date(log.createdAt).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : log.id)}
                        className="text-[11px] text-purple-300 hover:underline cursor-pointer"
                      >
                        {isOpen ? 'Hide Diff' : 'Diff'}
                      </button>
                    </div>
                  </div>
                  {log.reason && <p className="text-xs text-white/65">Reason: {log.reason}</p>}
                  {isOpen && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 text-[11px]">
                      <div className="p-2.5 rounded-xl bg-black/40 border border-white/5 overflow-hidden">
                        <p className="text-[10px] font-bold text-white/45 uppercase mb-1">Previous</p>
                        <pre className="whitespace-pre-wrap break-all font-mono text-white/70 max-h-48 overflow-y-auto">
                          {JSON.stringify(log.previousValues, null, 2)}
                        </pre>
                      </div>
                      <div className="p-2.5 rounded-xl bg-black/40 border border-white/5 overflow-hidden">
                        <p className="text-[10px] font-bold text-white/45 uppercase mb-1">New</p>
                        <pre className="whitespace-pre-wrap break-all font-mono text-emerald-200/80 max-h-48 overflow-y-auto">
                          {JSON.stringify(log.newValues, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
