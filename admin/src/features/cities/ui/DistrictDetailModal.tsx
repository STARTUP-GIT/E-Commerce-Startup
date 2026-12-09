"use client";

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cityApi } from '../api/cityApi';
import { Dialog } from '@/shared/components/Dialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { ImageUploadField } from '@/shared/components/ImageUploadField';
import { DistrictCoverageMap } from './DistrictCoverageMap';
import { CoverageDiagnosticsTool } from './CoverageDiagnosticsTool';
import {
  MapPin, ShieldAlert, CheckCircle2, AlertTriangle, Building2,
  Users, Store, ShoppingBag, Settings, Truck, Rocket, MessageSquare,
  History, Plus, Trash2, Edit3, Save, X, ExternalLink, ChevronDown,
  Search, Check, SlidersHorizontal, ArrowRight, Eye, ShieldCheck,
  CheckCircle, XCircle, Filter, Compass
} from 'lucide-react';

interface DistrictDetailModalProps {
  districtId: string | null;
  isOpen: boolean;
  onClose: () => void;
}

export function DistrictDetailModal({ districtId, isOpen, onClose }: DistrictDetailModalProps) {
  const queryClient = useQueryClient();
  const { showToast } = useUIStore();
  const [activeTab, setActiveTab] = useState<string>('overview');

  // --- Service Area & Hierarchy Creation State ---
  const [areaSearch, setAreaSearch] = useState('');
  const [areaTownFilter, setAreaTownFilter] = useState<string>('ALL');
  const [areaStatusFilter, setAreaStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DISABLED'>('ALL');
  const [showAddTown, setShowAddTown] = useState(false);
  const [newTownName, setNewTownName] = useState('');
  const [showAddArea, setShowAddArea] = useState(false);
  const [newAreaName, setNewAreaName] = useState('');
  const [newAreaTownId, setNewAreaTownId] = useState('');
  const [newAreaPins, setNewAreaPins] = useState('');
  const [editingPinsAreaId, setEditingPinsAreaId] = useState<string | null>(null);
  const [editingPinsValue, setEditingPinsValue] = useState('');
  const [showAddLocality, setShowAddLocality] = useState(false);
  const [newLocalityName, setNewLocalityName] = useState('');
  const [newLocalityTownId, setNewLocalityTownId] = useState('');
  const [newLocalityPins, setNewLocalityPins] = useState('');
  const [newLocalityAliases, setNewLocalityAliases] = useState('');

  // Fetch full details
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['district-details', districtId],
    queryFn: () => cityApi.getDistrictDetails(districtId!),
    enabled: !!districtId && isOpen,
  });

  const district = data?.district;
  const overview = data?.overview;
  const isParentStateActive = data?.isParentStateActive ?? true;

  // Form state for Customer Settings
  const [customerForm, setCustomerForm] = useState<any>({});
  // Form state for Seller Settings
  const [sellerForm, setSellerForm] = useState<any>({});
  // Form state for Delivery Settings
  const [deliveryForm, setDeliveryForm] = useState<any>({});
  // Form state for Launch Config
  const [launchForm, setLaunchForm] = useState<any>({});

  // Sync state when data loads
  React.useEffect(() => {
    if (district) {

      setCustomerForm({
        isCustomerEnabled: district.isCustomerEnabled ?? true,
        allowCustomerBrowsing: district.allowCustomerBrowsing ?? true,
        allowCustomerOrdering: district.allowCustomerOrdering ?? true,
        customerNoticeMessage: district.customerNoticeMessage || '',
      });

      setSellerForm({
        isSellerEnabled: district.isSellerEnabled ?? true,
        allowSellerRegistration: district.allowSellerRegistration ?? true,
        allowShopCreation: district.allowShopCreation ?? true,
        sellerNoticeMessage: district.sellerNoticeMessage || '',
      });

      setDeliveryForm({
        isDeliveryEnabled: district.isDeliveryEnabled ?? true,
      });

      setLaunchForm({
        comingSoonMessage: district.comingSoonMessage || '',
        launchAnnouncement: district.launchAnnouncement || '',
        expectedLaunchDate: district.expectedLaunchDate ? district.expectedLaunchDate.split('T')[0] : '',
        bannerUrl: district.bannerUrl || '',
      });
    }
  }, [district]);

  // Mutations
  const updateGeneralMutation = useMutation({
    mutationFn: (payload: any) => cityApi.updateGeneralSettings(districtId!, payload),
    onSuccess: () => {
      showToast('General settings updated successfully', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.message || 'Failed to update settings', 'error')
  });

  const updateCustomerMutation = useMutation({
    mutationFn: (payload: any) => cityApi.updateCustomerSettings(districtId!, payload),
    onSuccess: () => {
      showToast('Customer availability updated', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.message || 'Failed to update customer settings', 'error')
  });

  const updateSellerMutation = useMutation({
    mutationFn: (payload: any) => cityApi.updateSellerSettings(districtId!, payload),
    onSuccess: () => {
      showToast('Seller availability updated', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.message || 'Failed to update seller settings', 'error')
  });

  const updateDeliveryMutation = useMutation({
    mutationFn: (payload: any) => cityApi.updateDeliverySettings(districtId!, payload),
    onSuccess: () => {
      showToast('Delivery settings updated', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.message || 'Failed to update delivery settings', 'error')
  });

  const updateLaunchMutation = useMutation({
    mutationFn: (payload: any) => cityApi.updateLaunchConfig(districtId!, payload),
    onSuccess: () => {
      showToast('Launch configuration updated', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.message || 'Failed to update launch config', 'error')
  });

  // 1. Universal District Master Mutation
  const toggleMasterMutation = useMutation({
    mutationFn: (payload: { isActive: boolean }) =>
      cityApi.toggleDistrictMaster(districtId!, payload),
    onSuccess: (data: any, variables: { isActive: boolean }) => {
      const districtName = district?.displayName || district?.name || 'District';
      const msg = data.message || `${districtName} district ${variables.isActive ? 'enabled' : 'disabled'}.`;
      showToast(msg, 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => {
      showToast(err.response?.data?.message || err.message || 'Operation failed', 'error');
    }
  });

  // 2. Town / City Group Master Mutation
  const toggleTownMutation = useMutation({
    mutationFn: ({ townId, isActive }: { townId: string; isActive: boolean }) =>
      cityApi.updateCityTown(districtId!, townId, { isActive }),
    onSuccess: (data: any, variables: { townId: string; isActive: boolean }) => {
      const matchedTown = (district?.cityTowns || []).find((t: any) => t.id === variables.townId);
      const townName = matchedTown?.displayName || matchedTown?.name || 'Town';
      const msg = data.message || `${townName} town ${variables.isActive ? 'enabled' : 'disabled'}.`;
      showToast(msg, 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      queryClient.invalidateQueries({ queryKey: ['district-audit-logs', districtId] });
    },
    onError: (err: any) => {
      showToast(err.response?.data?.message || err.message || 'Failed to update town', 'error');
    }
  });

  // 3. Individual Service Area Mutation
  const toggleAreaMutation = useMutation({
    mutationFn: ({ areaId, isActive }: { areaId: string; isActive: boolean }) =>
      cityApi.updateServiceArea(districtId!, areaId, {
        isActive,
        deliveryEligible: isActive
      }),
    onSuccess: (data: any, variables: { areaId: string; isActive: boolean }) => {
      const matchedArea = (district?.serviceAreas || []).find((a: any) => a.id === variables.areaId);
      const areaName = matchedArea?.name || 'Service area';
      const msg = data.message || `${areaName} service area ${variables.isActive ? 'enabled' : 'disabled'}.`;
      showToast(msg, 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      queryClient.invalidateQueries({ queryKey: ['district-audit-logs', districtId] });
    },
    onError: (err: any) => {
      showToast(err.response?.data?.message || err.message || 'Failed to update service area', 'error');
    }
  });

  const createTownMutation = useMutation({
    mutationFn: (payload: { name: string }) => cityApi.createCityTown(districtId!, payload),
    onSuccess: () => {
      showToast('Town created (individual localities default to disabled).', 'success');
      setNewTownName('');
      setShowAddTown(false);
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to create town', 'error')
  });

  const createAreaMutation = useMutation({
    mutationFn: (payload: { name: string; cityTownId?: string; postalCodes?: string; boundaries?: any; reason?: string }) =>
      cityApi.createServiceArea(districtId!, payload),
    onSuccess: () => {
      showToast('Service area created successfully.', 'success');
      setNewAreaName('');
      setNewAreaTownId('');
      setNewAreaPins('');
      setShowAddArea(false);
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      queryClient.invalidateQueries({ queryKey: ['district-audit-logs', districtId] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to create service area', 'error')
  });

  const { data: localitiesData, isLoading: isLocalitiesLoading } = useQuery({
    queryKey: ['district-localities', districtId],
    queryFn: () => cityApi.listLocalities(districtId!),
    enabled: !!districtId && isOpen && activeTab === 'localities',
  });

  const createLocalityMutation = useMutation({
    mutationFn: (payload: { name: string; cityTownId?: string; postalCodes?: string[]; aliases?: string[] }) =>
      cityApi.createLocality(districtId!, payload),
    onSuccess: () => {
      showToast('Locality created successfully.', 'success');
      setNewLocalityName('');
      setNewLocalityTownId('');
      setNewLocalityPins('');
      setNewLocalityAliases('');
      setShowAddLocality(false);
      queryClient.invalidateQueries({ queryKey: ['district-localities', districtId] });
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to create locality', 'error'),
  });

  const toggleLocalityMutation = useMutation({
    mutationFn: ({ localityId, isActive }: { localityId: string; isActive: boolean }) =>
      cityApi.updateLocality(districtId!, localityId, { isActive }),
    onSuccess: () => {
      showToast('Locality status updated.', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-localities', districtId] });
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to update locality', 'error'),
  });

  const deleteLocalityMutation = useMutation({
    mutationFn: (localityId: string) => cityApi.deleteLocality(districtId!, localityId),
    onSuccess: () => {
      showToast('Locality deleted.', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-localities', districtId] });
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to delete locality', 'error'),
  });

  const updateAreaPinsMutation = useMutation({
    mutationFn: ({ areaId, postalCodes }: { areaId: string; postalCodes: string }) =>
      cityApi.updateServiceArea(districtId!, areaId, { postalCodes }),
    onSuccess: () => {
      showToast('Locality PIN codes updated.', 'success');
      setEditingPinsAreaId(null);
      setEditingPinsValue('');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['cities'] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to update PIN codes', 'error')
  });

  const saveBoundaryMutation = useMutation({
    mutationFn: ({ areaId, boundaries, reason }: { areaId: string; boundaries: any | null; reason?: string }) =>
      cityApi.updateServiceArea(districtId!, areaId, { boundaries, reason }),
    onSuccess: (data: any) => {
      showToast(data?.message || 'Geographic coverage boundary saved.', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-details', districtId] });
      queryClient.invalidateQueries({ queryKey: ['district-audit-logs', districtId] });
    },
    onError: (err: any) => showToast(err.response?.data?.message || err.message || 'Failed to save boundary', 'error')
  });

  const getAreaEffectiveStatus = (area: any) => {
    if (!isParentStateActive) {
      return {
        label: area.isActive ? 'Toggle ON (Unavailable)' : 'Disabled',
        reason: 'Parent State Disabled',
        variant: (area.isActive ? 'warning' : 'destructive') as 'warning' | 'destructive' | 'secondary' | 'success',
        description: `Individual toggle is ${area.isActive ? 'ON' : 'OFF'}, but parent state "${district?.state}" is inactive.`
      };
    }
    if (!district?.isActive) {
      return {
        label: area.isActive ? 'Toggle ON (Unavailable)' : 'Disabled',
        reason: 'Parent District Disabled',
        variant: (area.isActive ? 'warning' : 'secondary') as 'warning' | 'destructive' | 'secondary' | 'success',
        description: `Individual toggle is ${area.isActive ? 'ON' : 'OFF'}, but parent district "${district?.name}" master is OFF.`
      };
    }
    if (district?.maintenanceMode) {
      return {
        label: 'Unavailable',
        reason: 'District Maintenance',
        variant: 'warning' as const,
        description: 'District is in maintenance mode.'
      };
    }
    const parentTown = area.cityTownId ? (district?.cityTowns || []).find((t: any) => t.id === area.cityTownId) : null;
    if (parentTown && !parentTown.isActive) {
      return {
        label: area.isActive ? 'Toggle ON (Unavailable)' : 'Disabled',
        reason: `Parent Town Disabled`,
        variant: (area.isActive ? 'warning' : 'secondary') as 'warning' | 'destructive' | 'secondary' | 'success',
        description: area.isActive
          ? `Toggle is ON, but unavailable because parent town "${parentTown.displayName || parentTown.name}" is disabled.`
          : `Both locality and parent town "${parentTown.displayName || parentTown.name}" are disabled.`
      };
    }
    if (!area.isActive) {
      return {
        label: 'Disabled',
        reason: null,
        variant: 'secondary' as const,
        description: 'Individually disabled'
      };
    }
    return {
      label: 'Enabled & Live',
      reason: null,
      variant: 'success' as const,
      description: 'Active & serviceable'
    };
  };

  // Location Requests query
  const { data: requestsData, isLoading: isRequestsLoading } = useQuery({
    queryKey: ['district-requests', districtId],
    queryFn: () => cityApi.getDistrictRequests(districtId!),
    enabled: activeTab === 'requests' && !!districtId,
  });

  // Audit Logs query
  const { data: auditData, isLoading: isAuditLoading } = useQuery({
    queryKey: ['district-audit-logs', districtId],
    queryFn: () => cityApi.getDistrictAuditLogs(districtId!),
    enabled: activeTab === 'audit' && !!districtId,
  });

  // Update Request status mutation
  const updateRequestMutation = useMutation({
    mutationFn: ({ id, status, adminNotes }: { id: string; status: string; adminNotes?: string }) =>
      cityApi.updateLocationRequest(id, { status, adminNotes }),
    onSuccess: () => {
      showToast('Request status updated', 'success');
      queryClient.invalidateQueries({ queryKey: ['district-requests', districtId] });
    },
    onError: (err: any) => showToast(err.message || 'Failed to update request', 'error')
  });

  if (!isOpen) return null;

  const tabs = [
    { id: 'overview', label: 'Overview', icon: MapPin },
    { id: 'general', label: 'General Settings', icon: Settings },
    { id: 'areas', label: `Service Cities & Areas (${district?.serviceAreas?.length || 0})`, icon: MapPin },
    { id: 'localities', label: `Localities (${district?.localities?.length || 0})`, icon: Building2 },
    { id: 'map', label: 'Coverage Map', icon: Compass },
    { id: 'diagnostics', label: 'Coverage Diagnostics', icon: Search },
    { id: 'customer', label: 'Customer Availability', icon: Users },
    { id: 'seller', label: 'Seller Availability', icon: Store },
    { id: 'delivery', label: 'Delivery Settings', icon: Truck },
    { id: 'launch', label: 'Launch Configuration', icon: Rocket },
    { id: 'requests', label: 'Location Requests', icon: MessageSquare },
    { id: 'audit', label: 'Activity & Audit', icon: History },
  ];

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-[960px]"
      title={
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0">
            <MapPin className="h-5 w-5 text-purple-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-tight">
              {district?.displayName || district?.name || 'District Management'}
            </h2>
            <p className="text-[10px] text-white/45">
              {district?.state} State • Single Source of Truth District Control
            </p>
          </div>
        </div>
      }
    >
      {isLoading ? (
        <div className="space-y-4 py-8">
          <Skeleton className="h-8 w-1/3" />
          <div className="grid grid-cols-3 gap-3">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : !district ? (
        <div className="text-center py-12 text-xs text-white/40">District not found.</div>
      ) : (
        <div className="space-y-5">
          {/* Parent State Inheritance Warning */}
          {!isParentStateActive && (
            <div className="p-3.5 rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-300 text-xs flex items-start gap-3">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <div>
                <span className="font-bold block text-white">Inherited Availability Blocked by Parent State</span>
                <span className="text-white/70 text-[11px] leading-relaxed">
                  The parent state <strong>"{district.state}"</strong> is currently deactivated in the States configuration.
                  All child districts, cities, and service areas inside this state are automatically unserviceable to customers and sellers regardless of local switches.
                </span>
              </div>
            </div>
          )}

          {/* Responsive Navigation Tabs with Overflow Prevention */}
          {/* Mobile Dropdown View */}
          <div className="block md:hidden pb-1 border-b border-white/10">
            <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block mb-1">
              Configuration Section
            </label>
            <div className="relative">
              <select
                value={activeTab}
                onChange={(e) => setActiveTab(e.target.value)}
                className="w-full bg-[#14141f] border border-white/15 rounded-xl px-3 py-2 text-xs font-bold text-white outline-none cursor-pointer appearance-none"
              >
                {tabs.map((tab) => (
                  <option key={tab.id} value={tab.id} className="bg-[#14141f] text-white">
                    {tab.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-white/40 pointer-events-none" />
            </div>
          </div>

          {/* Desktop Responsive Scrollable Sticky Tabs */}
          <div className="hidden md:flex items-center gap-1.5 overflow-x-auto pb-1.5 border-b border-white/10 scrollbar-none sticky top-0 bg-[#0d0d12]/95 backdrop-blur-md z-10">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30 shadow-xs'
                      : 'text-white/50 hover:text-white/80 hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              {/* Inherited Status Banner */}
              <div className="p-4 rounded-xl border border-white/10 bg-white/[0.02] flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-white/40 tracking-wider block">Authoritative Availability Status</span>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-sm font-extrabold text-white">
                      {overview?.effectiveStatus === 'ENABLED'
                        ? 'Operational & Serviceable'
                        : overview?.effectiveStatus === 'DISABLED_BY_STATE'
                        ? 'Disabled by Parent State'
                        : overview?.effectiveStatus === 'DISABLED_BY_DISTRICT'
                        ? 'Disabled at District Level'
                        : overview?.effectiveStatus === 'MAINTENANCE'
                        ? 'Under Maintenance'
                        : `Launch Status: ${overview?.effectiveStatus}`}
                    </span>
                    <Badge
                      variant={
                        overview?.effectiveStatus === 'ENABLED'
                          ? 'success'
                          : overview?.effectiveStatus === 'MAINTENANCE'
                          ? 'warning'
                          : 'secondary'
                      }
                      className="text-[9px]"
                    >
                      {overview?.effectiveStatus}
                    </Badge>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-white/40 block">Canonical Name</span>
                  <span className="text-xs font-mono font-bold text-white/80">{district.name}</span>
                </div>
              </div>

              {/* Statistics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
                  <span className="text-[10px] font-bold text-white/40 uppercase block">Towns/Cities</span>
                  <span className="text-lg font-black text-white mt-1 block">
                    {overview?.activeTownsCount} / {overview?.townsCount}
                  </span>
                  <span className="text-[9px] text-white/40">Active / Total</span>
                </div>
                <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
                  <span className="text-[10px] font-bold text-white/40 uppercase block">Localities (Live)</span>
                  <span className="text-lg font-black text-emerald-400 mt-1 block">
                    {overview?.effectivelyActiveServiceAreasCount ?? overview?.activeServiceAreasCount} / {overview?.serviceAreasCount}
                  </span>
                  <span className="text-[9px] text-white/40">
                    {overview?.activeServiceAreasCount ?? 0} ON • {overview?.disabledServiceAreasCount ?? 0} OFF
                  </span>
                </div>
                <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
                  <span className="text-[10px] font-bold text-white/40 uppercase block">PIN Codes Covered</span>
                  <span className="text-lg font-black text-purple-300 mt-1 block">{overview?.uniquePostalCodesCount ?? 0}</span>
                  <span className="text-[9px] text-white/40">Unique PIN codes</span>
                </div>
                <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
                  <span className="text-[10px] font-bold text-white/40 uppercase block">Customers</span>
                  <span className="text-lg font-black text-emerald-400 mt-1 block">{overview?.customerCount}</span>
                  <span className="text-[9px] text-white/40">Addresses mapped</span>
                </div>
                <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
                  <span className="text-[10px] font-bold text-white/40 uppercase block">Active Shops</span>
                  <span className="text-lg font-black text-amber-400 mt-1 block">{overview?.activeShopsCount}</span>
                  <span className="text-[9px] text-white/40">{overview?.sellerCount} seller addrs</span>
                </div>
                <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
                  <span className="text-[10px] font-bold text-white/40 uppercase block">Requests</span>
                  <span className="text-lg font-black text-blue-400 mt-1 block">{overview?.requestsCount}</span>
                  <span className="text-[9px] text-white/40">Launch interest</span>
                </div>
              </div>

              {Array.isArray(overview?.uniquePostalCodes) && overview.uniquePostalCodes.length > 0 && (
                <div className="p-3.5 rounded-xl border border-white/5 bg-white/[0.01] space-y-2">
                  <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                    Covered PIN Codes ({overview.uniquePostalCodes.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {overview.uniquePostalCodes.map((pin: string) => (
                      <span key={pin} className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[10px] text-white/75">
                        {pin}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* District Overview Details */}
              <div className="p-4 rounded-xl border border-white/5 bg-white/[0.01] space-y-2 text-xs">
                <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Description & Notices</span>
                <p className="text-white/70 leading-relaxed">
                  {district.description || 'No custom description provided for this district.'}
                </p>
                {district.customerNoticeMessage && (
                  <p className="text-amber-300/80 text-[11px] bg-amber-500/10 p-2 rounded-lg border border-amber-500/20">
                    <strong>Customer Notice:</strong> {district.customerNoticeMessage}
                  </p>
                )}
                {district.sellerNoticeMessage && (
                  <p className="text-purple-300/80 text-[11px] bg-purple-500/10 p-2 rounded-lg border border-purple-500/20">
                    <strong>Seller Notice:</strong> {district.sellerNoticeMessage}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: GENERAL SETTINGS */}
          {activeTab === 'general' && (
            <div className="space-y-4">
              <div className="p-5 rounded-2xl border border-white/10 bg-white/[0.02] space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white">District Operational Status</h3>
                  <p className="text-[10px] text-white/40 mt-0.5">
                    District identity and master availability status for {district.name}.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                    <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">District Name</span>
                    <span className="text-sm font-bold text-white mt-0.5 block">{district.name}</span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                    <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Parent State</span>
                    <span className="text-sm font-bold text-white mt-0.5 block">{district.state}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-white/5 bg-white/[0.01] flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Master Activation Control</span>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge variant={district.isActive ? 'success' : 'secondary'} className="text-[10px] font-bold">
                        {district.isActive ? 'Master Enabled' : 'Master Disabled'}
                      </Badge>
                      {!isParentStateActive && (
                        <Badge variant="warning" className="text-[9px] font-bold">
                          Unavailable: State is Disabled
                        </Badge>
                      )}
                    </div>
                    <p className="text-[10px] text-white/40 mt-1">
                      To prevent conflicting configurations, district activation is managed via the master switch in Service Cities & Areas.
                    </p>
                  </div>

                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs font-bold px-3 h-9 flex items-center gap-1.5"
                    onClick={() => setActiveTab('areas')}
                  >
                    <span>Manage in Service Cities & Areas</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: SERVICE CITIES & AREAS */}
          {activeTab === 'areas' && (
            <div className="space-y-4">
              {/* Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-white/5">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-white">Service Cities & Areas</h3>
                    <Badge variant="outline" className="text-[10px]">
                      {(district.serviceAreas || []).length} Localities
                    </Badge>
                  </div>
                    <p className="text-[10px] text-white/40 mt-0.5">
                    Coverage localities and PIN codes within {district.name}, organized by parent town/city.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-[10px] h-8"
                    onClick={() => {
                      setShowAddTown(!showAddTown);
                      setShowAddArea(false);
                    }}
                  >
                    <Plus className="h-3 w-3 mr-1" /> Add Town
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-[10px] h-8"
                    onClick={() => {
                      setShowAddArea(!showAddArea);
                      setShowAddTown(false);
                    }}
                  >
                    <Plus className="h-3 w-3 mr-1" /> Add Locality
                  </Button>
                </div>
              </div>

              {showAddTown && (
                <div className="p-3.5 rounded-xl border border-purple-500/20 bg-purple-500/5 flex flex-col sm:flex-row gap-2.5 items-end">
                  <div className="flex-1 w-full">
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">New Town / City Name</label>
                    <Input
                      value={newTownName}
                      onChange={(e) => setNewTownName(e.target.value)}
                      placeholder="e.g. Nanjangud"
                      className="text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    isLoading={createTownMutation.isPending}
                    disabled={!newTownName.trim()}
                    onClick={() => createTownMutation.mutate({ name: newTownName.trim() })}
                  >
                    Create Town
                  </Button>
                </div>
              )}

              {showAddArea && (
                <div className="p-3.5 rounded-xl border border-purple-500/20 bg-purple-500/5 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">Locality Name</label>
                    <Input
                      value={newAreaName}
                      onChange={(e) => setNewAreaName(e.target.value)}
                      placeholder="e.g. Vijayanagar Stage 2"
                      className="text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">Parent Town</label>
                    <select
                      value={newAreaTownId}
                      onChange={(e) => setNewAreaTownId(e.target.value)}
                      className="w-full bg-[#14141f] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="">District Root</option>
                      {(district.cityTowns || []).map((t: any) => (
                        <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">PIN Codes (comma-separated)</label>
                    <Input
                      value={newAreaPins}
                      onChange={(e) => setNewAreaPins(e.target.value)}
                      placeholder="570017, 570018"
                      className="text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    isLoading={createAreaMutation.isPending}
                    disabled={!newAreaName.trim()}
                    onClick={() => createAreaMutation.mutate({
                      name: newAreaName.trim(),
                      cityTownId: newAreaTownId || undefined,
                      postalCodes: newAreaPins
                    })}
                  >
                    Create Locality
                  </Button>
                </div>
              )}

              {/* DISTRICT MASTER TOGGLE CARD */}
              <div className="p-4 sm:p-5 rounded-2xl border border-white/10 bg-gradient-to-r from-purple-950/20 via-white/[0.02] to-white/[0.01] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <SlidersHorizontal className="h-4 w-4 text-purple-400" />
                      <h4 className="text-sm font-bold text-white">Enable Entire District</h4>
                      <Badge
                        variant={district.isActive ? 'success' : 'secondary'}
                        className="text-[10px] font-bold"
                      >
                        {district.isActive ? 'Master ON' : 'Master OFF'}
                      </Badge>
                      {!isParentStateActive && (
                        <Badge variant="warning" className="text-[9px] font-bold">
                          State Disabled
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-white/50">
                      Master control for {district.displayName || district.name}. Turning it OFF suspends all delivery in this district; turning it ON resumes without overwriting individual town or locality settings.
                    </p>
                    {!district.isActive && (
                      <p className="text-[11px] text-amber-300/80 pt-0.5">
                        District master is OFF: Effective delivery status is Unavailable across all towns & localities, while individual toggles remain preserved.
                      </p>
                    )}
                    {!isParentStateActive && (
                      <p className="text-[11px] text-red-300/80 pt-0.5">
                        State "{district.state}" is disabled. Enabling district master will not make areas available until state is enabled.
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 self-start sm:self-center shrink-0">
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs font-bold text-white/70">
                        {district.isActive ? 'District Enabled' : 'District Disabled'}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={district.isActive}
                        disabled={toggleMasterMutation.isPending}
                        onClick={() => {
                          toggleMasterMutation.mutate({ isActive: !district.isActive });
                        }}
                        className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          district.isActive ? 'bg-emerald-500 hover:bg-emerald-400' : 'bg-white/20 hover:bg-white/30'
                        } ${toggleMasterMutation.isPending ? 'opacity-50 cursor-wait' : ''}`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg transition duration-200 ease-in-out ${
                            district.isActive ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Search & Filter Controls */}
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row items-center gap-2.5">
                  <div className="relative flex-1 w-full">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-white/30" />
                    <input
                      type="text"
                      placeholder="Search areas by name or PIN code..."
                      value={areaSearch}
                      onChange={(e) => setAreaSearch(e.target.value)}
                      className="w-full bg-white/[0.03] border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/30 outline-none focus:border-white/20 transition-all"
                    />
                    {areaSearch && (
                      <button onClick={() => setAreaSearch('')} className="absolute right-2.5 top-2 text-white/40 hover:text-white text-xs">✕</button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0">
                    {(['ALL', 'ACTIVE', 'DISABLED'] as const).map((filter) => {
                      const totalCount = (district.serviceAreas || []).length;
                      const activeCount = district.isActive
                        ? (district.serviceAreas || []).filter((a: any) => {
                            const town = (district.cityTowns || []).find((t: any) => t.id === a.cityTownId);
                            const isTownActive = town ? Boolean(town.isActive) : true;
                            return isTownActive && Boolean(a.isActive);
                          }).length
                        : 0;
                      const disabledCount = totalCount - activeCount;
                      return (
                        <button
                          key={filter}
                          onClick={() => setAreaStatusFilter(filter)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                            areaStatusFilter === filter
                              ? 'bg-white/15 text-white border border-white/20'
                              : 'bg-white/[0.02] text-white/40 hover:text-white/80 border border-white/5'
                          }`}
                        >
                          {filter === 'ALL' ? `All (${totalCount})` :
                           filter === 'ACTIVE' ? `Enabled (${activeCount})` :
                           `Disabled (${disabledCount})`}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Town Filter Pills */}
                {(district.cityTowns || []).length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                    <span className="text-[10px] text-white/40 font-bold uppercase tracking-wider shrink-0 mr-1">
                      Town:
                    </span>
                    <button
                      onClick={() => setAreaTownFilter('ALL')}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 transition-all ${
                        areaTownFilter === 'ALL'
                          ? 'bg-white/20 text-white'
                          : 'bg-white/5 text-white/40 hover:text-white/70'
                      }`}
                    >
                      All Towns
                    </button>
                    <button
                      onClick={() => setAreaTownFilter('ROOT')}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 transition-all ${
                        areaTownFilter === 'ROOT'
                          ? 'bg-white/20 text-white'
                          : 'bg-white/5 text-white/40 hover:text-white/70'
                      }`}
                    >
                      District Root
                    </button>
                    {district.cityTowns.map((t: any) => (
                      <button
                        key={t.id}
                        onClick={() => setAreaTownFilter(t.id)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 transition-all ${
                          areaTownFilter === t.id
                            ? 'bg-white/20 text-white'
                            : 'bg-white/5 text-white/40 hover:text-white/70'
                        }`}
                      >
                        {t.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Grouped Service Areas */}
              {(() => {
                const mappedAreas = (district.serviceAreas || []).filter((area: any) => {
                  const matchesSearch = !areaSearch.trim() ||
                    area.name.toLowerCase().includes(areaSearch.toLowerCase()) ||
                    (area.postalCodes || []).some((p: string) => p.includes(areaSearch.trim()));
                  const matchesTown =
                    areaTownFilter === 'ALL' ? true :
                    areaTownFilter === 'ROOT' ? !area.cityTownId :
                    area.cityTownId === areaTownFilter;
                  const town = (district.cityTowns || []).find((t: any) => t.id === area.cityTownId);
                  const isTownActive = town ? Boolean(town.isActive) : true;
                  const isEffectiveActive = district.isActive && isTownActive && Boolean(area.isActive);
                  const matchesStatus =
                    areaStatusFilter === 'ALL' ? true :
                    areaStatusFilter === 'ACTIVE' ? isEffectiveActive :
                    !isEffectiveActive;
                  return matchesSearch && matchesTown && matchesStatus;
                });

                if (mappedAreas.length === 0) {
                  return (
                    <div className="text-center py-12 border border-dashed border-white/10 rounded-2xl bg-white/[0.01] space-y-2">
                      <MapPin className="h-8 w-8 text-white/20 mx-auto" />
                      <p className="text-xs font-bold text-white/70">No service areas match your criteria</p>
                      <p className="text-[10px] text-white/40 max-w-sm mx-auto">
                        {areaSearch.trim() || areaTownFilter !== 'ALL' || areaStatusFilter !== 'ALL'
                          ? 'Try adjusting your search query or filters.'
                          : `No service areas registered for ${district.name}.`}
                      </p>
                    </div>
                  );
                }

                // Group by parent town/city (or 'District Root' if no town)
                const groupsMap = new Map<string, { townId?: string; townName: string; isTownActive: boolean; areas: any[] }>();
                
                // Initialize groups in town order if district has towns
                for (const town of (district.cityTowns || [])) {
                  groupsMap.set(town.id, {
                    townId: town.id,
                    townName: town.displayName || town.name,
                    isTownActive: Boolean(town.isActive),
                    areas: []
                  });
                }
                
                const rootGroup = {
                  townId: undefined,
                  townName: `${district.name} (District Root)`,
                  isTownActive: true,
                  areas: [] as any[]
                };

                for (const area of mappedAreas) {
                  if (area.cityTownId && groupsMap.has(area.cityTownId)) {
                    groupsMap.get(area.cityTownId)!.areas.push(area);
                  } else {
                    rootGroup.areas.push(area);
                  }
                }

                const groupsToRender = Array.from(groupsMap.values()).filter(g => g.areas.length > 0);
                if (rootGroup.areas.length > 0) {
                  groupsToRender.push(rootGroup);
                }

                return (
                  <div className="space-y-6">
                    {groupsToRender.map((group) => {
                      const isTownPending = toggleTownMutation.isPending &&
                        (toggleTownMutation.variables as any)?.townId === group.townId;

                      return (
                        <div key={group.townName} className="space-y-3">
                          <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
                            <div className="flex items-center gap-2">
                              <Building2 className="h-4 w-4 text-purple-400" />
                              <h4 className="text-xs font-bold text-white tracking-wide uppercase">{group.townName}</h4>
                              <Badge variant="outline" className="text-[9px]">
                                {group.areas.length} {group.areas.length === 1 ? 'Area' : 'Areas'}
                              </Badge>
                            </div>

                            {/* Town Master Toggle Switch (always configurable, clearly shows parent override when District is OFF) */}
                            {group.townId && (
                              <div className="flex items-center gap-2">
                                <span className={`text-[10px] font-bold ${
                                  !district.isActive && group.isTownActive
                                    ? 'text-amber-300'
                                    : !district.isActive
                                    ? 'text-white/40'
                                    : group.isTownActive
                                    ? 'text-purple-300'
                                    : 'text-white/40'
                                }`}>
                                  {!district.isActive && group.isTownActive
                                    ? 'Town ON (Blocked: District OFF)'
                                    : !district.isActive
                                    ? 'Town Disabled (District OFF)'
                                    : group.isTownActive
                                    ? 'Town Enabled'
                                    : 'Town Disabled'}
                                </span>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={group.isTownActive}
                                  disabled={isTownPending}
                                  onClick={() => {
                                    toggleTownMutation.mutate({
                                      townId: group.townId!,
                                      isActive: !group.isTownActive
                                    });
                                  }}
                                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                    group.isTownActive
                                      ? district.isActive
                                        ? 'bg-purple-600 hover:bg-purple-500 cursor-pointer'
                                        : 'bg-amber-500/70 hover:bg-amber-500 cursor-pointer'
                                      : 'bg-white/20 hover:bg-white/30 cursor-pointer'
                                  } ${isTownPending ? 'opacity-50 cursor-wait' : ''}`}
                                >
                                  <span
                                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                                      group.isTownActive ? 'translate-x-5' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {group.areas.map((area: any) => {
                              const effStatus = getAreaEffectiveStatus(area);
                              const isAreaPending = toggleAreaMutation.isPending &&
                                (toggleAreaMutation.variables as any)?.areaId === area.id;

                              return (
                                <div
                                  key={area.id}
                                  className="p-4 rounded-2xl border border-white/10 bg-white/[0.02] flex items-center justify-between gap-3 shadow-sm hover:border-white/20 transition-all"
                                >
                                  <div className="space-y-1 min-w-0 flex-1">
                                    <span className="text-sm font-bold text-white block truncate">
                                      {area.name}
                                    </span>
                                    <span className="text-[10px] text-white/40 block">
                                      Parent: {area.cityTown?.displayName || area.cityTown?.name || district.name}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1 py-0.5">
                                      {editingPinsAreaId === area.id ? (
                                        <div className="flex items-center gap-1 w-full">
                                          <input
                                            type="text"
                                            value={editingPinsValue}
                                            onChange={(e) => setEditingPinsValue(e.target.value)}
                                            placeholder="570017, 570018"
                                            className="bg-[#14141f] border border-white/20 rounded px-2 py-0.5 text-[10px] text-white flex-1 outline-none"
                                          />
                                          <button
                                            type="button"
                                            onClick={() => updateAreaPinsMutation.mutate({ areaId: area.id, postalCodes: editingPinsValue })}
                                            className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold"
                                          >
                                            Save
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEditingPinsAreaId(null)}
                                            className="px-1 py-0.5 text-white/40 text-[9px]"
                                          >
                                            ✕
                                          </button>
                                        </div>
                                      ) : (
                                        <>
                                          {(area.postalCodes || []).map((pin: string) => (
                                            <span key={pin} className="px-1.5 py-0.5 rounded bg-white/5 font-mono text-[9px] text-white/70 border border-white/5">
                                              {pin}
                                            </span>
                                          ))}
                                          {(!area.postalCodes || area.postalCodes.length === 0) && (
                                            <span className="text-[9px] text-white/30 italic">No PIN codes assigned</span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingPinsAreaId(area.id);
                                              setEditingPinsValue((area.postalCodes || []).join(', '));
                                            }}
                                            className="text-[9px] text-purple-300/80 hover:text-purple-200 underline ml-1"
                                          >
                                            Edit PINs
                                          </button>
                                        </>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5" title={effStatus.description}>
                                      <Badge variant={effStatus.variant} className="text-[9px] font-bold">
                                        {effStatus.label}
                                      </Badge>
                                      {effStatus.reason && (
                                        <span className="text-[10px] text-amber-400/90 font-medium">
                                          • {effStatus.reason}
                                        </span>
                                      )}
                                      {area.boundaries && (
                                        <span className="text-[9px] text-emerald-400/80 border border-emerald-500/20 rounded px-1">
                                          Boundary Mapped
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Individual Service Area Toggle Switch (independently saved even when parent is OFF) */}
                                  <div className="flex flex-col items-end gap-1 shrink-0 pl-2">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={Boolean(area.isActive)}
                                      disabled={isAreaPending}
                                      title={effStatus.description}
                                      onClick={() => {
                                        toggleAreaMutation.mutate({
                                          areaId: area.id,
                                          isActive: !area.isActive
                                        });
                                      }}
                                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                        area.isActive
                                          ? district.isActive && group.isTownActive && isParentStateActive
                                            ? 'bg-emerald-500 hover:bg-emerald-400'
                                            : 'bg-amber-500/80 hover:bg-amber-500'
                                          : 'bg-white/20 hover:bg-white/30'
                                      } ${isAreaPending ? 'opacity-50 cursor-wait' : ''}`}
                                    >
                                      <span
                                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                                          area.isActive ? 'translate-x-5' : 'translate-x-0'
                                        }`}
                                      />
                                    </button>
                                    <span className={`text-[9px] font-bold ${
                                      area.isActive
                                        ? district.isActive && group.isTownActive && isParentStateActive
                                          ? 'text-emerald-400'
                                          : 'text-amber-300'
                                        : 'text-white/40'
                                    }`}>
                                      {isAreaPending
                                        ? 'Updating...'
                                        : area.isActive
                                          ? (district.isActive && group.isTownActive && isParentStateActive ? 'Live' : 'ON (Parent OFF)')
                                          : 'Disabled'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB: LOCALITIES MANAGEMENT */}
          {activeTab === 'localities' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white">Localities & Hierarchy Aliases</h3>
                  <p className="text-[10px] text-white/40 mt-0.5">
                    Structured Localities (State → District → Town → Locality → ServiceArea). Enabling a town or district does not enable disabled localities.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-[10px] h-8 shrink-0"
                  onClick={() => setShowAddLocality(!showAddLocality)}
                >
                  <Plus className="h-3 w-3 mr-1" /> Add Locality Record
                </Button>
              </div>

              {showAddLocality && (
                <div className="p-3.5 rounded-xl border border-purple-500/20 bg-purple-500/5 grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-end">
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">Locality Name</label>
                    <Input value={newLocalityName} onChange={(e) => setNewLocalityName(e.target.value)} placeholder="e.g. Vijayanagar" className="text-xs" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">Parent Town</label>
                    <select
                      value={newLocalityTownId}
                      onChange={(e) => setNewLocalityTownId(e.target.value)}
                      className="w-full bg-[#14141f] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="">District Root</option>
                      {(district.cityTowns || []).map((t: any) => (
                        <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">PIN Codes</label>
                    <Input value={newLocalityPins} onChange={(e) => setNewLocalityPins(e.target.value)} placeholder="570017, 570016" className="text-xs" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-white/50 uppercase block mb-1">Aliases</label>
                    <Input value={newLocalityAliases} onChange={(e) => setNewLocalityAliases(e.target.value)} placeholder="Vijay Nagar 2nd Stage" className="text-xs" />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    isLoading={createLocalityMutation.isPending}
                    disabled={!newLocalityName.trim()}
                    onClick={() =>
                      createLocalityMutation.mutate({
                        name: newLocalityName.trim(),
                        cityTownId: newLocalityTownId || undefined,
                        postalCodes: newLocalityPins.split(',').map((s) => s.trim()).filter(Boolean),
                        aliases: newLocalityAliases.split(',').map((s) => s.trim()).filter(Boolean),
                      })
                    }
                  >
                    Create
                  </Button>
                </div>
              )}

              {isLocalitiesLoading ? (
                <Skeleton className="h-24" />
              ) : (localitiesData?.localities || []).length === 0 ? (
                <div className="text-center py-8 border border-dashed border-white/10 rounded-xl text-xs text-white/40">
                  No dedicated Locality records configured yet for {district.name}. Use "Add Locality Record" above to link stages/aliases to towns & service areas.
                </div>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {(localitiesData?.localities || []).map((loc: any) => (
                    <div key={loc.id} className="p-3 rounded-xl border border-white/5 bg-white/[0.015] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white">{loc.displayName || loc.name}</span>
                          {loc.cityTown && <Badge variant="outline" className="text-[9px]">{loc.cityTown.displayName || loc.cityTown.name}</Badge>}
                          <Badge variant={loc.isActive ? 'success' : 'secondary'} className="text-[9px]">{loc.isActive ? 'Enabled' : 'Disabled'}</Badge>
                        </div>
                        <p className="text-[10px] text-white/50 mt-0.5">
                          PINs: {(loc.postalCodes || []).join(', ') || 'None'} • Aliases: {(loc.aliases || []).join(', ') || 'None'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant={loc.isActive ? 'outline' : 'default'}
                          className="text-[10px] h-7"
                          onClick={() => toggleLocalityMutation.mutate({ localityId: loc.id, isActive: !loc.isActive })}
                        >
                          {loc.isActive ? 'Disable' : 'Enable'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-[10px] h-7 text-rose-400 hover:bg-rose-500/10"
                          onClick={() => deleteLocalityMutation.mutate(loc.id)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB: GOOGLE MAPS COVERAGE & BOUNDARY EDITOR */}
          {activeTab === 'map' && (
            <DistrictCoverageMap
              districtId={district.id}
              districtName={district.displayName || district.name}
              stateName={district.state}
              isDistrictActive={Boolean(district.isActive && !district.maintenanceMode)}
              isParentStateActive={Boolean(isParentStateActive)}
              serviceAreas={district.serviceAreas || []}
              cityTowns={district.cityTowns || []}
              overlappingPostalCodes={data?.coverageAnalysis?.overlappingPostalCodes || []}
              overlappingBoundaries={data?.coverageAnalysis?.overlappingBoundaries || []}
              unconfiguredRequests={data?.unconfiguredRequests || []}
              isSavingBoundary={saveBoundaryMutation.isPending || createAreaMutation.isPending}
              onSaveBoundary={async (payload) => {
                await saveBoundaryMutation.mutateAsync(payload);
              }}
              onCreateAreaWithBoundary={async (payload) => {
                return await createAreaMutation.mutateAsync(payload);
              }}
              onToggleAreaStatus={async (areaId, isActive) => {
                await toggleAreaMutation.mutateAsync({ areaId, isActive });
              }}
              onSelectUnconfiguredPin={(reqPin) => {
                setNewAreaName(reqPin.locality || reqPin.city || '');
                setNewAreaPins(reqPin.postalCode || '');
                setShowAddArea(true);
                setActiveTab('areas');
              }}
            />
          )}

          {/* TAB: COVERAGE DIAGNOSTICS */}
          {activeTab === 'diagnostics' && (
            <CoverageDiagnosticsTool
              defaultState={district.state}
              defaultDistrict={district.displayName || district.name}
            />
          )}

          {/* TAB 5: CUSTOMER AVAILABILITY */}
          {activeTab === 'customer' && (
            <div className="space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                  <div>
                    <span className="text-xs font-bold text-white block">Allow Customer Access</span>
                    <span className="text-[10px] text-white/40">Controls whether customers can select and view this district</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={customerForm.isCustomerEnabled}
                    onChange={(e) => setCustomerForm({ ...customerForm, isCustomerEnabled: e.target.checked })}
                    className="h-4 w-4 accent-purple-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                  <div>
                    <span className="text-xs font-bold text-white block">Allow Product Browsing</span>
                    <span className="text-[10px] text-white/40">Customers can view catalog even if checkout is temporarily restricted</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={customerForm.allowCustomerBrowsing}
                    onChange={(e) => setCustomerForm({ ...customerForm, allowCustomerBrowsing: e.target.checked })}
                    className="h-4 w-4 accent-purple-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                  <div>
                    <span className="text-xs font-bold text-white block">Allow Customer Ordering</span>
                    <span className="text-[10px] text-white/40">Permit checkout and order placement for delivery in this district</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={customerForm.allowCustomerOrdering}
                    onChange={(e) => setCustomerForm({ ...customerForm, allowCustomerOrdering: e.target.checked })}
                    className="h-4 w-4 accent-purple-500 cursor-pointer"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                  Customer-Facing Temporary Notice / Closure Message
                </label>
                <textarea
                  value={customerForm.customerNoticeMessage}
                  onChange={(e) => setCustomerForm({ ...customerForm, customerNoticeMessage: e.target.value })}
                  placeholder="e.g. Due to regional festivities, standard delivery will resume on Tuesday..."
                  className="w-full bg-[#14141f] border border-white/10 rounded-xl p-3 text-xs text-white outline-none min-h-[70px]"
                />
              </div>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  isLoading={updateCustomerMutation.isPending}
                  onClick={() => updateCustomerMutation.mutate(customerForm)}
                >
                  <Save className="mr-1.5 h-3.5 w-3.5" /> Save Customer Settings
                </Button>
              </div>
            </div>
          )}

          {/* TAB 6: SELLER AVAILABILITY */}
          {activeTab === 'seller' && (
            <div className="space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                  <div>
                    <span className="text-xs font-bold text-white block">Seller Platform Access</span>
                    <span className="text-[10px] text-white/40">Enable seller operations and portal access in this district</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={sellerForm.isSellerEnabled}
                    onChange={(e) => setSellerForm({ ...sellerForm, isSellerEnabled: e.target.checked })}
                    className="h-4 w-4 accent-purple-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                  <div>
                    <span className="text-xs font-bold text-white block">Allow New Seller Registrations</span>
                    <span className="text-[10px] text-white/40">Accept onboarding applications from merchants in this district</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={sellerForm.allowSellerRegistration}
                    onChange={(e) => setSellerForm({ ...sellerForm, allowSellerRegistration: e.target.checked })}
                    className="h-4 w-4 accent-purple-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                  <div>
                    <span className="text-xs font-bold text-white block">Allow Shop Creation Requests</span>
                    <span className="text-[10px] text-white/40">Permit existing sellers to create new storefronts in this district</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={sellerForm.allowShopCreation}
                    onChange={(e) => setSellerForm({ ...sellerForm, allowShopCreation: e.target.checked })}
                    className="h-4 w-4 accent-purple-500 cursor-pointer"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-purple-500/20 bg-purple-500/10 text-xs text-purple-200">
                <strong>Important:</strong> Serviceable location status does NOT automatically approve sellers or their storefronts.
                Admin review and agreement issuance remains strictly mandatory under platform onboarding rules.
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Seller-Facing Notice Message</label>
                <textarea
                  value={sellerForm.sellerNoticeMessage}
                  onChange={(e) => setSellerForm({ ...sellerForm, sellerNoticeMessage: e.target.value })}
                  placeholder="e.g. Courier pickup runs 3 times daily from central hub..."
                  className="w-full bg-[#14141f] border border-white/10 rounded-xl p-3 text-xs text-white outline-none min-h-[70px]"
                />
              </div>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  isLoading={updateSellerMutation.isPending}
                  onClick={() => updateSellerMutation.mutate(sellerForm)}
                >
                  <Save className="mr-1.5 h-3.5 w-3.5" /> Save Seller Settings
                </Button>
              </div>
            </div>
          )}

          {/* TAB 7: DELIVERY SETTINGS */}
          {activeTab === 'delivery' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3.5 rounded-xl border border-white/5 bg-white/[0.01]">
                <div>
                  <span className="text-xs font-bold text-white block">Delivery Enabled</span>
                  <span className="text-[10px] text-white/40">Dispatch and rider routing enabled for this district</span>
                </div>
                <input
                  type="checkbox"
                  checked={deliveryForm.isDeliveryEnabled}
                  onChange={(e) => setDeliveryForm({ ...deliveryForm, isDeliveryEnabled: e.target.checked })}
                  className="h-4 w-4 accent-purple-500 cursor-pointer"
                />
              </div>

              <div className="p-3.5 rounded-xl border border-white/10 bg-white/[0.02] text-xs text-white/60 space-y-2">
                <span className="font-bold text-white block">Central Delivery Architecture Integration</span>
                <p className="leading-relaxed text-[11px]">
                  AtlasBasket delivery pricing, carrier splits, and dispatch algorithms operate centrally via the
                  <a href="/delivery" className="underline font-bold text-white hover:text-white/80 ml-1">Delivery Management Panel</a>.
                  Toggling delivery off here suppresses courier dispatch for orders originating or terminating in {district.name} without altering central delivery rates.
                </p>
              </div>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  isLoading={updateDeliveryMutation.isPending}
                  onClick={() => updateDeliveryMutation.mutate(deliveryForm)}
                >
                  <Save className="mr-1.5 h-3.5 w-3.5" /> Save Delivery Settings
                </Button>
              </div>
            </div>
          )}

          {/* TAB 8: LAUNCH CONFIGURATION */}
          {activeTab === 'launch' && (
            <div className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                  Coming Soon Custom Message
                </label>
                <textarea
                  value={launchForm.comingSoonMessage}
                  onChange={(e) => setLaunchForm({ ...launchForm, comingSoonMessage: e.target.value })}
                  placeholder="e.g. AtlasBasket is arriving in Mysuru with 100+ local craft makers soon!"
                  className="w-full bg-[#14141f] border border-white/10 rounded-xl p-3 text-xs text-white outline-none min-h-[60px]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                  Launch Announcement Headline
                </label>
                <Input
                  value={launchForm.launchAnnouncement}
                  onChange={(e) => setLaunchForm({ ...launchForm, launchAnnouncement: e.target.value })}
                  placeholder="e.g. Launching November 2026 with free same-day regional delivery"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Expected Launch Date</label>
                  <Input
                    type="date"
                    value={launchForm.expectedLaunchDate}
                    onChange={(e) => setLaunchForm({ ...launchForm, expectedLaunchDate: e.target.value })}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <ImageUploadField
                    value={launchForm.bannerUrl}
                    folder="district-banners"
                    label="District Launch Banner / Landmark"
                    hint="Cloudinary-backed banner displayed on the Coming Soon screen and regional landing pages"
                    onChange={(result) => setLaunchForm((prev: any) => ({ ...prev, bannerUrl: result.url }))}
                    onRemove={() => setLaunchForm((prev: any) => ({ ...prev, bannerUrl: '' }))}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  isLoading={updateLaunchMutation.isPending}
                  onClick={() => updateLaunchMutation.mutate(launchForm)}
                >
                  <Save className="mr-1.5 h-3.5 w-3.5" /> Save Launch Config
                </Button>
              </div>
            </div>
          )}

          {/* TAB 9: LOCATION REQUESTS */}
          {activeTab === 'requests' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white">Requests for {district.name}</h3>
                  <p className="text-[10px] text-white/40">Customer and seller launch interest submissions</p>
                </div>
                <span className="text-xs font-bold text-white/60">
                  {requestsData?.requests?.length || 0} Total
                </span>
              </div>

              {isRequestsLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-10" />
                  <Skeleton className="h-10" />
                </div>
              ) : (requestsData?.requests || []).length === 0 ? (
                <div className="text-center py-8 border border-dashed border-white/10 rounded-xl text-xs text-white/40">
                  No location requests submitted for this district yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {requestsData.requests.map((req: any) => (
                    <div key={req.id} className="p-3 rounded-xl border border-white/5 bg-white/[0.01] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge variant={req.requestType === 'SELLER' ? 'warning' : 'default'} className="text-[8px]">
                            {req.requestType}
                          </Badge>
                          <span className="text-xs font-bold text-white">
                            {req.locality || req.city || req.district || 'Unknown Location'}
                          </span>
                          <span className="text-[10px] text-white/40">
                            {req.requesterLabel || req.name || 'Identity Protected'} • {req.occurrenceCount || 1}x
                          </span>
                        </div>
                        <div className="text-[10px] text-white/50 mt-1 flex flex-wrap items-center gap-3">
                          {req.address && <span className="truncate max-w-sm">{req.address}</span>}
                          {req.postalCode && <span>PIN: {req.postalCode}</span>}
                          <span>{new Date(req.createdAt).toLocaleDateString()}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={req.status}
                          onChange={(e) => updateRequestMutation.mutate({ id: req.id, status: e.target.value })}
                          className="bg-[#14141f] border border-white/10 rounded-lg px-2 py-1 text-[10px] text-white outline-none"
                        >
                          <option value="PENDING">PENDING</option>
                          <option value="REVIEWED">REVIEWED</option>
                          <option value="APPROVED">APPROVED</option>
                          <option value="APPROVED_FOR_FUTURE">APPROVED_FOR_FUTURE</option>
                          <option value="REJECTED">REJECTED</option>
                          <option value="DISMISSED">DISMISSED</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 10: ACTIVITY & AUDIT */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white">District Audit Trail</h3>
                  <p className="text-[10px] text-white/40">Authoritative log of administrative modifications</p>
                </div>
              </div>

              {isAuditLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-10" />
                  <Skeleton className="h-10" />
                </div>
              ) : (auditData?.logs || []).length === 0 ? (
                <div className="text-center py-8 border border-dashed border-white/10 rounded-xl text-xs text-white/40">
                  No administrative actions logged for this district yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {auditData.logs.map((log: any) => (
                    <div key={log.id} className="p-3 rounded-xl border border-white/5 bg-white/[0.01] text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white/90 text-[11px]">{log.action}</span>
                          {log.entityLabel && (
                            <Badge variant="outline" className="text-[9px]">
                              {log.entityType}: {log.entityLabel}
                            </Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-white/40">{new Date(log.createdAt).toLocaleString()}</span>
                      </div>
                      {log.newValues?.reason && (
                        <p className="text-[10px] text-purple-300/80">Reason: {log.newValues.reason}</p>
                      )}
                      <p className="text-[10px] text-white/50">
                        Admin: {log.adminName || log.adminEmail || log.adminId || 'System'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
