'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  FileCheck2,
  GitMerge,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';

export function KarnatakaImportPanel({
  onImportComplete,
  initialStateName = 'ALL',
}: {
  onImportComplete?: () => void;
  initialStateName?: string;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canImport = canWriteInScope && !isReadOnly && canAny('locations.districts.manage', 'locations.settings.manage', 'catalog.manage');

  const [stateName, setStateName] = useState(initialStateName || 'ALL');
  const [resolveParentMismatches, setResolveParentMismatches] = useState(true);
  const [previewData, setPreviewData] = useState<any | null>(null);
  const [lastReport, setLastReport] = useState<any | null>(null);
  const [issueFilter, setIssueFilter] = useState<'ALL' | 'DUPLICATE' | 'PARENT_MISMATCH' | 'MISSING_GEO_ID'>('ALL');

  const { data: sourcesData, isLoading: sourcesLoading } = useQuery({
    queryKey: ['geo-import-sources'],
    queryFn: geographyApi.getImportSources,
  });

  const { data: batchesData, isLoading: batchesLoading, refetch: refetchBatches } = useQuery({
    queryKey: ['geo-import-batches'],
    queryFn: () => geographyApi.listImportBatches(15),
  });

  const previewMutation = useMutation({
    mutationFn: () => geographyApi.previewMasterImport(stateName),
    onSuccess: (res) => {
      setPreviewData(res);
      showToast('Preview generated — review changes before committing import.', 'success');
    },
    onError: (err: any) => {
      showToast(err?.response?.data?.message || 'Failed to generate master-data preview', 'error');
    },
  });

  const commitMutation = useMutation({
    mutationFn: () =>
      geographyApi.commitMasterImport({
        stateName,
        resolveParentMismatches,
      }),
    onSuccess: (res) => {
      setLastReport(res);
      showToast(
        `Import finished: ${res.summary?.importedCount ?? 0} created, ${res.summary?.updatedCount ?? 0} updated, ${res.summary?.skippedDuplicates ?? 0} skipped duplicates.`,
        'success'
      );
      invalidateGeographyQueries(qc);
      qc.invalidateQueries({ queryKey: ['geo-import-batches'] });
      qc.invalidateQueries({ queryKey: ['districts-summary'] });
      if (onImportComplete) onImportComplete();
    },
    onError: (err: any) => {
      showToast(err?.response?.data?.message || 'Master-data import failed', 'error');
    },
  });

  const sources: any[] = sourcesData?.sources ?? [];
  const batches: any[] = batchesData?.batches ?? [];

  const activeIssues: any[] = (lastReport?.issues ?? previewData?.issues ?? []).filter(
    (iss: any) => issueFilter === 'ALL' || iss.issueType === issueFilter
  );

  return (
    <div className="space-y-4 min-w-0">
      {/* Authoritative Data Sources & Rules */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-bold text-white flex items-center gap-2">
                <Database className="h-4 w-4 text-purple-400 shrink-0" />
                India-Wide Geographic Master-Data Import
              </CardTitle>
              <p className="text-xs text-white/50 mt-0.5">
                Safely import verified LGD states, union territories, districts, subdivisions, towns, villages &amp; localities with full provenance tracking.
              </p>
            </div>
            <Badge variant="outline" className="text-[10px] w-fit">
              Safe Non-Destructive Workflow
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-100 flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">Geographic Existence vs Delivery Coverage Policy</p>
              <p className="text-amber-100/80 text-[11px]">
                Imported records exist purely as verified geographic master data and remain <strong>disabled for delivery</strong> until an administrator explicitly configures and publishes a delivery polygon. Administrator-approved records and existing IDs are never overwritten.
              </p>
            </div>
          </div>

          {/* Target State / All-India Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <label htmlFor="import-scope-select" className="text-xs font-medium text-white/75 shrink-0">
              Import Scope:
            </label>
            <select
              id="import-scope-select"
              value={stateName}
              onChange={(e) => {
                setStateName(e.target.value);
                setPreviewData(null);
              }}
              className="h-9 rounded-lg border border-white/15 bg-[#12121a] px-3 text-xs text-white flex-1 max-w-md"
            >
              <option value="ALL">All India (28 States &amp; 8 Union Territories)</option>
              {sources.map((src: any) => (
                <option key={src.stateName} value={src.stateName}>
                  {src.stateName} ({src.code}) — {src.districtsCount} districts ({src.dataCompleteness === 'FULL_HIERARCHY' ? 'Full Hierarchy' : 'Districts Verified'})
                </option>
              ))}
            </select>
          </div>

          {/* Sources summary */}
          {sourcesLoading ? (
            <Skeleton className="h-20 rounded-xl" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {(stateName === 'ALL'
                ? sources.slice(0, 3)
                : sources.filter((s: any) => s.stateName.toLowerCase() === stateName.toLowerCase())
              ).map((src: any) => (
                <div key={src.stateName || src.source} className="p-3 rounded-xl border border-white/10 bg-black/25 space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">{src.stateName} ({src.code || 'IN'})</span>
                    <Badge variant="outline" className="text-[9px] shrink-0">{src.dataCompleteness || 'LGD Verified'}</Badge>
                  </div>
                  <p className="text-[11px] text-white/65">{src.source}</p>
                  <p className="text-[10px] text-white/45">
                    {src.districtsCount} districts • {src.subdivisionsCount} {src.subdivisionLabel || 'subdivisions'} • {src.townsVillagesCount} towns/villages • {src.localitiesCount} localities
                  </p>
                  {src.sourceUrl && (
                    <a
                      href={src.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] text-purple-300 hover:underline"
                    >
                      Source Reference <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Step-by-Step Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/10">
            <label className="inline-flex items-center gap-2 text-xs text-white/75 cursor-pointer">
              <input
                type="checkbox"
                checked={resolveParentMismatches}
                onChange={(e) => setResolveParentMismatches(e.target.checked)}
              />
              <span>Automatically fix parent taluk/town links on unverified or imported records (never overwrites admin-approved records)</span>
            </label>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="outline"
                isLoading={previewMutation.isPending}
                onClick={() => previewMutation.mutate()}
              >
                <FileCheck2 className="h-3.5 w-3.5 mr-1.5" />
                1. Preview Master Data
              </Button>
              {canImport && (
                <Button
                  size="sm"
                  disabled={!previewData || commitMutation.isPending}
                  isLoading={commitMutation.isPending}
                  onClick={() => commitMutation.mutate()}
                >
                  <UploadCloud className="h-3.5 w-3.5 mr-1.5" />
                  2. Import Safely
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Preview Breakdown */}
      {previewData && (
        <Card className="border-purple-500/25 bg-purple-500/[0.03]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-purple-200 flex items-center gap-1.5">
              <GitMerge className="h-3.5 w-3.5 text-purple-400" />
              Pre-Import Reconciliation Preview ({previewData.stateName})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <p className="text-[10px] text-white/45 uppercase">Districts</p>
                <p className="text-base font-bold text-white">{previewData.summary?.districtsInDataset ?? 0}</p>
                <p className="text-[10px] text-emerald-300">+{previewData.summary?.districtsToCreate ?? 0} new</p>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <p className="text-[10px] text-white/45 uppercase">Subdivisions</p>
                <p className="text-base font-bold text-white">{previewData.summary?.subdivisionsInDataset ?? 0}</p>
                <p className="text-[10px] text-emerald-300">+{previewData.summary?.subdivisionsToCreate ?? 0} new</p>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <p className="text-[10px] text-white/45 uppercase">Towns & Villages</p>
                <p className="text-base font-bold text-white">{previewData.summary?.townsAndVillagesInDataset ?? 0}</p>
                <p className="text-[10px] text-emerald-300">+{(previewData.summary?.townsToCreate ?? 0) + (previewData.summary?.villagesToCreate ?? 0)} new</p>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <p className="text-[10px] text-white/45 uppercase">Localities</p>
                <p className="text-base font-bold text-white">{previewData.summary?.localitiesInDataset ?? 0}</p>
                <p className="text-[10px] text-emerald-300">+{previewData.summary?.localitiesToCreate ?? 0} new</p>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <p className="text-[10px] text-white/45 uppercase">Parent Mismatches</p>
                <p className="text-base font-bold text-amber-300">{previewData.summary?.parentMismatches ?? 0}</p>
                <p className="text-[10px] text-white/40">Review / Fixable</p>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <p className="text-[10px] text-white/45 uppercase">Skipped / Preserved</p>
                <p className="text-base font-bold text-sky-300">{previewData.summary?.skippedDuplicates ?? 0}</p>
                <p className="text-[10px] text-white/40">Admin / Existing</p>
              </div>
            </div>

            {previewData.previewDistricts && Array.isArray(previewData.previewDistricts) && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase text-white/55">District Coverage in Dataset ({previewData.previewDistricts.length} Districts)</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                  {previewData.previewDistricts.map((d: any) => (
                    <div key={d.name} className="p-2.5 rounded-xl bg-black/30 border border-white/5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{d.name}</p>
                        <p className="text-[10px] text-white/45">
                          LGD {d.lgdCode} • {d.subdivisionsCount} taluks • {d.townsCount + d.villagesCount} towns • {d.localitiesCount} localities
                        </p>
                      </div>
                      <Badge variant={d.existsInDb ? 'outline' : 'success'} className="text-[9px] shrink-0">
                        {d.existsInDb ? 'In DB' : 'New'}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Commit Import Report */}
      {lastReport && (
        <Card className="border-emerald-500/30 bg-emerald-500/[0.04]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-emerald-200 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Import Completed — Report (Batch {lastReport.batchId})
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-black/30">
              <p className="text-[10px] text-white/45 uppercase">Imported</p>
              <p className="text-base font-bold text-emerald-300">{lastReport.summary?.importedCount ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-black/30">
              <p className="text-[10px] text-white/45 uppercase">Updated</p>
              <p className="text-base font-bold text-sky-300">{lastReport.summary?.updatedCount ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-black/30">
              <p className="text-[10px] text-white/45 uppercase">Skipped Duplicates</p>
              <p className="text-base font-bold text-white">{lastReport.summary?.skippedDuplicates ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-black/30">
              <p className="text-[10px] text-white/45 uppercase">Parent Mismatches</p>
              <p className="text-base font-bold text-amber-300">{lastReport.summary?.parentMismatchesCount ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-black/30">
              <p className="text-[10px] text-white/45 uppercase">Manual Review</p>
              <p className="text-base font-bold text-amber-200">{lastReport.summary?.manualReviewCount ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-black/30">
              <p className="text-[10px] text-white/45 uppercase">Missing Geo IDs</p>
              <p className="text-base font-bold text-white/70">{lastReport.summary?.missingGeoIdsCount ?? 0}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Reconciliation Issues Table */}
      {(previewData || lastReport) && (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                Reconciliation Notes & Warnings ({activeIssues.length})
              </CardTitle>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'DUPLICATE', 'PARENT_MISMATCH', 'MISSING_GEO_ID'] as const).map((f) => (
                  <Button
                    key={f}
                    size="sm"
                    variant={issueFilter === f ? 'default' : 'outline'}
                    onClick={() => setIssueFilter(f)}
                    className="h-7 text-[10px]"
                  >
                    {f.replace(/_/g, ' ')}
                  </Button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {activeIssues.length === 0 ? (
              <p className="text-xs text-white/45">No reconciliation issues in this category.</p>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
                {activeIssues.slice(0, 60).map((iss: any, idx: number) => (
                  <div key={idx} className="p-2.5 rounded-xl bg-black/25 border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="text-[9px]">{iss.administrativeLevel}</Badge>
                        <Badge variant={iss.issueType === 'PARENT_MISMATCH' ? 'warning' : 'secondary'} className="text-[9px]">
                          {iss.issueType}
                        </Badge>
                        <span className="font-semibold text-white">{iss.entityName}</span>
                      </div>
                      <p className="text-[11px] text-white/55">{iss.details}</p>
                    </div>
                    {iss.issueType === 'PARENT_MISMATCH' && (
                      <Badge variant="warning" className="text-[9px] shrink-0 w-fit">Manual Review</Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Past Import Batches */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
            Import Audit History
          </CardTitle>
          <Button size="sm" variant="ghost" onClick={() => refetchBatches()} className="h-7 text-[11px]">
            <RefreshCw className="h-3 w-3 mr-1" /> Refresh
          </Button>
        </CardHeader>
        <CardContent className="text-xs">
          {batchesLoading ? (
            <Skeleton className="h-24 rounded-xl" />
          ) : batches.length === 0 ? (
            <p className="text-white/45">No master-data imports have been executed yet.</p>
          ) : (
            <div className="space-y-2">
              {batches.map((b: any) => {
                const s = b.summaryJson || {};
                const imp = (s.importedDistricts || 0) + (s.importedSubdivisions || 0) + (s.importedTowns || 0) + (s.importedLocalities || 0);
                const upd = (s.updatedDistricts || 0) + (s.updatedSubdivisions || 0) + (s.updatedTowns || 0) + (s.updatedLocalities || 0);
                return (
                <div key={b.id} className="p-3 rounded-xl bg-black/25 border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-white">{b.stateName}</span>
                      <Badge variant={b.status === 'COMMITTED' ? 'success' : 'warning'} className="text-[9px]">{b.status}</Badge>
                      <span className="text-[11px] text-white/50">{b.source}</span>
                    </div>
                    <p className="text-[11px] text-white/50">
                      Imported: {imp} • Updated: {upd} • Skipped: {s.skippedDuplicates ?? 0} • Mismatches: {s.parentMismatches ?? 0}
                    </p>
                  </div>
                  <div className="text-[10px] text-white/40 shrink-0">
                    {b.importedByEmail || 'Admin'} • {new Date(b.createdAt).toLocaleString()}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
