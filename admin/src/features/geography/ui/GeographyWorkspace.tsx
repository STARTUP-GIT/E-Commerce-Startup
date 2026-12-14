'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { GeographyOverviewSection } from './GeographyOverviewSection';
import { IndiaStatesSection } from './IndiaStatesSection';
import { StateDetailPanel } from './StateDetailPanel';
import { AdministrativeDivisionsSection } from './AdministrativeDivisionsSection';
import { GeographyEntityDetailView, type GeographyEntityType } from './GeographyEntityDetailView';
import { geographyRoutes } from './geographyNavigation';
import { StatesDistrictsSection } from './StatesDistrictsSection';
import { DistrictBifurcationDashboard } from './DistrictBifurcationDashboard';
import { KarnatakaImportPanel } from './KarnatakaImportPanel';
import type { DistrictSectionTab } from './DistrictDetailPanel';
import { TownsLocalitiesAreasSection } from './TownsLocalitiesAreasSection';
import { CoverageMapWorkspace } from './CoverageMapWorkspace';
import { LocationDiagnosticsSection } from './LocationDiagnosticsSection';
import { RegionPermissionsSection } from './RegionPermissionsSection';
import { PincodeManagementSection } from './PincodeManagementSection';
import { UnconfiguredRequestsSection } from './UnconfiguredRequestsSection';
import { AuditHistorySection } from './AuditHistorySection';
import { GeographySettingsSection } from './GeographySettingsSection';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import {
  Activity,
  Building2,
  Compass,
  Database,
  Flag,
  Globe,
  History,
  Layers,
  Map as MapIcon,
  MapPin,
  Menu,
  Network,
  Pin,
  Settings,
  Shield,
  X,
} from 'lucide-react';

export type GeographySectionId =
  | 'overview'
  | 'states'
  | 'districts'
  | 'subdivisions'
  | 'towns'
  | 'localities'
  | 'areas'
  | 'map'
  | 'import'
  | 'diagnostics'
  | 'pincodes'
  | 'requests'
  | 'permissions'
  | 'audit'
  | 'settings';

const NAV_SECTIONS: Array<{ id: GeographySectionId; label: string; icon: any }> = [
  { id: 'overview', label: 'India Overview', icon: Globe },
  { id: 'states', label: 'States & Union Territories', icon: Flag },
  { id: 'districts', label: 'District Management', icon: Activity },
  { id: 'subdivisions', label: 'Administrative Divisions', icon: Network },
  { id: 'towns', label: 'Cities, Towns & Villages', icon: Building2 },
  { id: 'localities', label: 'Locality Management', icon: Layers },
  { id: 'areas', label: 'Service Areas', icon: MapPin },
  { id: 'map', label: 'Coverage Map', icon: MapIcon },
  { id: 'import', label: 'Master Data Import', icon: Database },
  { id: 'diagnostics', label: 'Location Diagnostics', icon: Compass },
  { id: 'pincodes', label: 'PIN Code Management', icon: Pin },
  { id: 'permissions', label: 'Region Permissions', icon: Shield },
  { id: 'audit', label: 'Audit History', icon: History },
  { id: 'settings', label: 'Geography Settings', icon: Settings },
];

export function GeographyWorkspace({
  initialSection = 'overview',
  initialStateFilter = '',
  initialStateId = '',
  initialDistrictId = '',
  initialEntity = null,
}: {
  initialSection?: GeographySectionId;
  initialStateFilter?: string;
  initialStateId?: string;
  initialDistrictId?: string;
  initialEntity?: { type: GeographyEntityType; id: string } | null;
}) {
  const router = useRouter();
  const { canAny } = usePermissions();
  const { regionAccess, isReadOnly } = useRegionPermissions();

  const [activeSection, setActiveSection] = useState<GeographySectionId>(initialSection);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedStateIdOrName, setSelectedStateIdOrName] = useState<string | null>(
    initialStateId || initialStateFilter || null
  );
  const [importStateName, setImportStateName] = useState<string>('ALL');
  const [selectedDistrictId, setSelectedDistrictId] = useState<string | null>(initialDistrictId || null);
  const [activeEntity, setActiveEntity] = useState<{ type: GeographyEntityType; id: string } | null>(initialEntity);
  const [selectedDistrictSection, setSelectedDistrictSection] = useState<DistrictSectionTab>('overview');
  const [selectedDistrictTownId, setSelectedDistrictTownId] = useState<string>('');
  const [mapDistrictId, setMapDistrictId] = useState<string>('');
  const [mapAreaId, setMapAreaId] = useState<string>('');
  const [mapTownId, setMapTownId] = useState<string>('');
  const [mapLocalityId, setMapLocalityId] = useState<string>('');

  const canViewGeography = canAny('locations.districts.view', 'catalog.view');
  if (!canViewGeography) {
    return (
      <div className="p-6 rounded-2xl border border-rose-500/20 bg-rose-500/10 text-xs text-rose-200">
        You do not have permission to access Geography Management.
      </div>
    );
  }

  const navigateSection = (section: string) => {
    setActiveEntity(null);
    if (section === 'overview') {
      router.push(geographyRoutes.india());
    } else if (section === 'states') {
      setSelectedStateIdOrName(null);
      router.push(geographyRoutes.states());
    } else if (section === 'districts') {
      setSelectedDistrictId(null);
      router.push(geographyRoutes.districts());
    }
    setActiveSection(section as GeographySectionId);
    setMobileNavOpen(false);
  };

  const openDistrict = (districtId: string, section: DistrictSectionTab = 'overview', townId = '') => {
    setActiveEntity(null);
    setSelectedDistrictId(districtId);
    setSelectedDistrictSection(section);
    setSelectedDistrictTownId(townId);
    setActiveSection('districts');
    setMobileNavOpen(false);
    router.push(geographyRoutes.district(districtId));
  };

  const openMap = (districtId: string, areaId = '', townId = '', localityId = '') => {
    setMapDistrictId(districtId);
    setMapAreaId(areaId);
    setMapTownId(townId);
    setMapLocalityId(localityId);
    setActiveSection('map');
    setMobileNavOpen(false);
  };

  const currentNav = NAV_SECTIONS.find((n) => n.id === activeSection) || NAV_SECTIONS[0];

  return (
    <div className="w-full max-w-full overflow-x-hidden min-w-0 space-y-4">
      {/* Header & Mobile Section Drawer Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              Geography & Serviceability
            </h1>
            {isReadOnly && (
              <Badge variant="warning" className="text-[10px]">READ-ONLY AUDITOR</Badge>
            )}
            {regionAccess && !regionAccess.isGlobal && (
              <Badge variant="outline" className="text-[10px]">
                Scoped Access ({regionAccess.scopes.length})
              </Badge>
            )}
          </div>
          <p className="text-xs text-white/45">
            {currentNav.label} — India → State / UT → District → Subdivision → City / Town / Village → Locality → Service Area → Polygon
          </p>
        </div>

        <div className="lg:hidden shrink-0">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setMobileNavOpen((v) => !v)}
          >
            {mobileNavOpen ? <X className="h-4 w-4 mr-1.5" /> : <Menu className="h-4 w-4 mr-1.5" />}
            {currentNav.label}
          </Button>
        </div>
      </div>

      {/* Mobile Collapsible Vertical Navigation Drawer (Zero horizontal scrolling!) */}
      {mobileNavOpen && (
        <div className="lg:hidden rounded-2xl border border-white/10 bg-[#0d0d14] p-2 space-y-1">
          {NAV_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = sec.id === activeSection;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => navigateSection(sec.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-left cursor-pointer transition-colors ${
                  active
                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30'
                    : 'text-white/65 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Split Workspace: Vertical Sidebar + Responsive Content */}
      <div className="flex flex-col lg:flex-row gap-5 items-start min-w-0">
        {/* Desktop Vertical Navigation Sidebar */}
        <aside className="hidden lg:flex flex-col w-60 shrink-0 rounded-2xl border border-white/10 bg-white/[0.02] p-2 space-y-1 sticky top-4">
          {NAV_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = sec.id === activeSection;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => navigateSection(sec.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-left cursor-pointer transition-colors ${
                  active
                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30'
                    : 'text-white/60 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Active Section Body */}
        <div className="flex-1 w-full min-w-0">
          {activeEntity ? (
            <GeographyEntityDetailView
              entityType={activeEntity.type}
              entityId={activeEntity.id}
              onOpenMap={(distId, areaId, townId, locId) => {
                setActiveEntity(null);
                openMap(distId, areaId || '', townId || '', locId || '');
              }}
            />
          ) : (
            <>
          {activeSection === 'overview' && (
            <GeographyOverviewSection onNavigate={navigateSection} />
          )}
          {activeSection === 'states' && !selectedStateIdOrName && (
            <IndiaStatesSection
              onSelectState={(idOrName) => {
                setSelectedStateIdOrName(idOrName);
                router.push(geographyRoutes.state(idOrName));
              }}
              onOpenImport={(stName) => {
                setImportStateName(stName || 'ALL');
                navigateSection('import');
              }}
            />
          )}
          {activeSection === 'states' && selectedStateIdOrName && (
            <StateDetailPanel
              stateIdOrName={selectedStateIdOrName}
              onBack={() => {
                setSelectedStateIdOrName(null);
                router.push(geographyRoutes.states());
              }}
              onSelectDistrict={(distId) => openDistrict(distId, 'overview', '')}
              onOpenMap={(distId, areaId) => openMap(distId, areaId || '')}
              onOpenImport={(stName) => {
                setImportStateName(stName);
                navigateSection('import');
              }}
            />
          )}
          {activeSection === 'districts' && !selectedDistrictId && (
            <DistrictBifurcationDashboard
              onSelectDistrict={(id) => openDistrict(id, 'overview', '')}
              onOpenDistrictSection={(distId, sec, townId) =>
                openDistrict(distId, (sec as DistrictSectionTab) || 'overview', townId || '')
              }
              onOpenMap={openMap}
              onOpenImport={() => {
                setImportStateName('ALL');
                navigateSection('import');
              }}
            />
          )}
          {activeSection === 'districts' && selectedDistrictId && (
            <StatesDistrictsSection
              initialStateFilter={initialStateFilter}
              selectedDistrictId={selectedDistrictId}
              initialDistrictSection={selectedDistrictSection}
              initialDistrictTownId={selectedDistrictTownId}
              onSelectDistrict={(id) => setSelectedDistrictId(id)}
              onOpenMapForDistrict={(distId, areaId, townId, locId) =>
                openMap(distId, areaId || '', townId || '', locId || '')
              }
              onNavigate={navigateSection}
            />
          )}
          {activeSection === 'subdivisions' && (
            <AdministrativeDivisionsSection
              onSelectDistrict={(id) => openDistrict(id, 'subdivisions', '')}
            />
          )}
          {activeSection === 'import' && (
            <KarnatakaImportPanel
              initialStateName={importStateName}
              onImportComplete={() => navigateSection('states')}
            />
          )}
          {activeSection === 'towns' && (
            <TownsLocalitiesAreasSection
              mode="towns"
              onOpenMapForArea={(distId, areaId) => openMap(distId, areaId)}
            />
          )}
          {activeSection === 'localities' && (
            <TownsLocalitiesAreasSection
              mode="localities"
              onOpenMapForArea={(distId, areaId) => openMap(distId, areaId)}
            />
          )}
          {activeSection === 'areas' && (
            <TownsLocalitiesAreasSection
              mode="areas"
              onOpenMapForArea={(distId, areaId) => openMap(distId, areaId)}
            />
          )}
          {activeSection === 'map' && (
            <CoverageMapWorkspace
              initialDistrictId={mapDistrictId}
              initialAreaId={mapAreaId}
              initialTownId={mapTownId}
              initialLocalityId={mapLocalityId}
            />
          )}
          {activeSection === 'diagnostics' && <LocationDiagnosticsSection />}
          {activeSection === 'permissions' && <RegionPermissionsSection />}
          {activeSection === 'pincodes' && <PincodeManagementSection />}
          {activeSection === 'requests' && (
            <UnconfiguredRequestsSection
              onOpenMapForDistrict={(distId) => openMap(distId)}
            />
          )}
          {activeSection === 'audit' && <AuditHistorySection />}
          {activeSection === 'settings' && <GeographySettingsSection />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
