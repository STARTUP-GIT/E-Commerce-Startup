'use client';

import React from 'react';
import { Dialog } from '@/shared/components/Dialog';
import { Button } from '@/shared/components/Button';
import { Badge } from '@/shared/components/Badge';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';

export interface ImpactPreviewData {
  entityType: 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
  entityId: string;
  entityName: string;
  currentIsActive: boolean;
  targetIsActive: boolean;
  broadImpact: boolean;
  summary: string;
  affectedCounts: {
    districts?: number;
    towns?: number;
    localities?: number;
    serviceAreasAffected: number;
    preservedDisabledChildren: number;
  };
  preservedChildrenNotice: string;
  serviceabilityDecisionsWillChange: boolean;
}

export function ImpactPreviewDialog({
  open,
  preview,
  loading,
  submitting,
  reason,
  onReasonChange,
  onClose,
  onConfirm,
}: {
  open: boolean;
  preview: ImpactPreviewData | null;
  loading: boolean;
  submitting: boolean;
  reason: string;
  onReasonChange: (v: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      isOpen={open}
      onClose={onClose}
      title="Configuration Impact Preview"
      description="Review downstream hierarchy and serviceability changes before applying."
      maxWidth="max-w-lg"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 w-full">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            variant={preview?.targetIsActive ? 'default' : 'destructive'}
            onClick={onConfirm}
            isLoading={submitting}
            disabled={loading || !preview}
          >
            {preview?.targetIsActive ? 'Confirm Enable' : 'Confirm Disable'}
          </Button>
        </div>
      }
    >
      {loading || !preview ? (
        <div className="py-8 text-center text-xs text-white/50">Calculating hierarchy impact...</div>
      ) : (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl border border-white/10 bg-white/[0.03] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-white break-words">{preview.entityName}</span>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="text-[10px]">
                  {preview.entityType}
                </Badge>
                <Badge variant={preview.targetIsActive ? 'success' : 'destructive'} className="text-[10px]">
                  {preview.currentIsActive ? 'ON' : 'OFF'} → {preview.targetIsActive ? 'ON' : 'OFF'}
                </Badge>
              </div>
            </div>
            <p className="text-xs text-white/75 leading-relaxed">{preview.summary}</p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {preview.affectedCounts.districts !== undefined && (
              <div className="p-3 rounded-xl border border-white/10 bg-black/30">
                <p className="text-[10px] uppercase tracking-wider text-white/40">Districts</p>
                <p className="text-lg font-bold text-white">{preview.affectedCounts.districts}</p>
              </div>
            )}
            {preview.affectedCounts.towns !== undefined && (
              <div className="p-3 rounded-xl border border-white/10 bg-black/30">
                <p className="text-[10px] uppercase tracking-wider text-white/40">Towns / Cities</p>
                <p className="text-lg font-bold text-white">{preview.affectedCounts.towns}</p>
              </div>
            )}
            <div className="p-3 rounded-xl border border-white/10 bg-black/30">
              <p className="text-[10px] uppercase tracking-wider text-white/40">Service Areas Impacted</p>
              <p className="text-lg font-bold text-amber-300">{preview.affectedCounts.serviceAreasAffected}</p>
            </div>
            <div className="p-3 rounded-xl border border-white/10 bg-black/30">
              <p className="text-[10px] uppercase tracking-wider text-white/40">Preserved Disabled</p>
              <p className="text-lg font-bold text-white/80">{preview.affectedCounts.preservedDisabledChildren}</p>
            </div>
          </div>

          <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 flex items-start gap-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
            <span>{preview.preservedChildrenNotice}</span>
          </div>

          {preview.serviceabilityDecisionsWillChange && (
            <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/10 flex items-start gap-2.5 text-xs text-amber-200">
              {preview.broadImpact ? (
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              )}
              <span>
                Live customer, seller, and delivery serviceability decisions will immediately update and increment the active configuration version.
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-white/45 block">
              Audit Reason (Optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="e.g. Launching Mysuru Phase 2 zones"
              className="w-full h-10 px-3 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white placeholder:text-white/30 outline-none focus:border-white/30"
            />
          </div>
        </div>
      )}
    </Dialog>
  );
}
