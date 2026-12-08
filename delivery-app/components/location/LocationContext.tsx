"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/apiClient";

export interface ResolvedLocation {
  state?: string;
  district?: string;
  districtId?: string;
  town?: string;
  townId?: string;
  serviceArea?: string;
  serviceAreaId?: string;
  locality?: string;
  postalCode?: string;
  formattedAddress?: string;
  placeId?: string;
  latitude?: number;
  longitude?: number;
  configurationVersion?: number;
  isEligible?: boolean;
  status?: string;
  message?: string;
  comingSoonMessage?: string | null;
}

export interface LocationCatalogueDistrict {
  id: string;
  name: string;
  displayName: string;
  state: string;
  isDeliveryEnabled: boolean;
  towns: Array<{ id: string; name: string; displayName: string }>;
  serviceAreas: Array<{ id: string; name: string; postalCodes: string[]; cityTownId?: string | null }>;
}

export interface LocationCatalogue {
  states: Array<{ id: string; name: string }>;
  districts: LocationCatalogueDistrict[];
}

interface LocationContextType {
  userLocation: ResolvedLocation | null;
  catalogue: LocationCatalogue | null;
  loading: boolean;
  isDetecting: boolean;
  isSelectorOpen: boolean;
  isRequestModalOpen: boolean;
  detectGpsLocation: () => Promise<void>;
  selectLocation: (loc: ResolvedLocation) => void;
  openSelectorModal: () => void;
  closeSelectorModal: () => void;
  openRequestModal: () => void;
  closeRequestModal: () => void;
  refreshCatalogue: () => Promise<void>;
}

const LocationContext = createContext<LocationContextType | undefined>(undefined);

const STORAGE_KEY = "atlasbasket_delivery_user_location";

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [userLocation, setUserLocation] = useState<ResolvedLocation | null>(null);
  const [catalogue, setCatalogue] = useState<LocationCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isSelectorOpen, setIsSelectorOpen] = useState(false);
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);

  // Fetch Authoritative Catalogue from backend
  const refreshCatalogue = useCallback(async () => {
    try {
      const res = await apiClient.get("/api/delivery/locations/catalogue");
      if (res.data?.catalogue) {
        setCatalogue(res.data.catalogue);
      }
    } catch (err) {
      console.error("[LocationProvider] Failed to fetch catalogue", err);
    }
  }, []);

  // Detect GPS Location
  const detectGpsLocation = useCallback(async () => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setIsSelectorOpen(true);
      return;
    }

    setIsDetecting(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const ageMs =
            typeof pos.timestamp === "number" ? Date.now() - pos.timestamp : 0;
          if (ageMs > 60_000) {
            console.warn("[LocationProvider] Rejected stale GPS reading", ageMs);
            return;
          }
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
            return;
          }
          const res = await apiClient.get(
            `/api/delivery/serviceability/resolve-gps?lat=${lat}&lng=${lng}&source=DELIVERY_WEB`
          );

          if (res.data) {
            const loc: ResolvedLocation = {
              state: res.data.resolvedLocation?.state,
              district: res.data.resolvedLocation?.district,
              districtId: res.data.resolvedLocation?.districtId,
              town: res.data.resolvedLocation?.town,
              townId: res.data.resolvedLocation?.townId,
              serviceArea: res.data.resolvedLocation?.serviceArea,
              serviceAreaId: res.data.resolvedLocation?.serviceAreaId,
              locality: res.data.locality || res.data.resolvedLocation?.locality,
              postalCode: res.data.resolvedLocation?.postalCode,
              formattedAddress: res.data.resolvedLocation?.formattedAddress,
              latitude: lat,
              longitude: lng,
              configurationVersion: res.data.configurationVersion,
              isEligible: res.data.isDeliveryEligible,
              status: res.data.status,
              message: res.data.message,
              comingSoonMessage: res.data.comingSoonMessage,
            };

            setUserLocation(loc);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(loc));
          }
        } catch (err: any) {
          console.warn("[LocationProvider] GPS resolve error", err?.message);
        } finally {
          setIsDetecting(false);
        }
      },
      (err) => {
        console.warn("[LocationProvider] Geolocation permission denied or failed", err.message);
        setIsDetecting(false);
      },
      { timeout: 12000, enableHighAccuracy: true, maximumAge: 0 }
    );
  }, []);

  // Manual Selection
  const selectLocation = useCallback((loc: ResolvedLocation) => {
    setUserLocation(loc);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(loc));
    }
    setIsSelectorOpen(false);
  }, []);

  // Revalidate saved location against backend SSOT
  const revalidateLocation = useCallback(async (loc: ResolvedLocation) => {
    try {
      const res = await apiClient.post("/api/delivery/serviceability/check", {
        state: loc.state,
        district: loc.district,
        districtId: loc.latitude === undefined ? loc.districtId : undefined,
        town: loc.town,
        townId: loc.latitude === undefined ? loc.townId : undefined,
        serviceArea: loc.serviceArea,
        serviceAreaId: loc.latitude === undefined ? loc.serviceAreaId : undefined,
        locality: loc.locality,
        postalCode: loc.postalCode,
        latitude: loc.latitude,
        longitude: loc.longitude,
        placeId: loc.placeId,
        formattedAddress: loc.formattedAddress,
        source: "DELIVERY_WEB",
      });
      if (res?.data) {
        const updated: ResolvedLocation = {
          ...loc,
          state: res.data.resolvedLocation?.state || loc.state,
          district: res.data.resolvedLocation?.district || loc.district,
          districtId: res.data.resolvedLocation?.districtId ?? null,
          town: res.data.resolvedLocation?.town || loc.town,
          townId: res.data.resolvedLocation?.townId ?? null,
          serviceArea: res.data.resolvedLocation?.serviceArea || loc.serviceArea,
          serviceAreaId: res.data.resolvedLocation?.serviceAreaId ?? null,
          locality: res.data.locality || res.data.resolvedLocation?.locality || loc.locality,
          postalCode: res.data.resolvedLocation?.postalCode || loc.postalCode,
          configurationVersion: res.data.configurationVersion ?? loc.configurationVersion,
          isEligible: Boolean(res.data.isDeliveryEligible),
          status: res.data.status,
          message: res.data.message,
          comingSoonMessage: res.data.comingSoonMessage,
        };
        setUserLocation(updated);
        if (typeof window !== "undefined") {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        }
      }
    } catch {
      // Non-blocking revalidation
    }
  }, []);

  // Initial Load & Window Focus Revalidation
  useEffect(() => {
    refreshCatalogue();

    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        try {
          const parsed = JSON.parse(saved) as ResolvedLocation;
          setUserLocation(parsed);
          setLoading(false);
          void revalidateLocation(parsed);
          const onFocus = () => {
            refreshCatalogue();
            void revalidateLocation(parsed);
          };
          window.addEventListener("focus", onFocus);
          return () => window.removeEventListener("focus", onFocus);
        } catch (e) {}
      }
      setLoading(false);
      // Auto-detect if no saved location
      detectGpsLocation();
    }
  }, [refreshCatalogue, detectGpsLocation, revalidateLocation]);

  return (
    <LocationContext.Provider
      value={{
        userLocation,
        catalogue,
        loading,
        isDetecting,
        isSelectorOpen,
        isRequestModalOpen,
        detectGpsLocation,
        selectLocation,
        openSelectorModal: () => setIsSelectorOpen(true),
        closeSelectorModal: () => setIsSelectorOpen(false),
        openRequestModal: () => setIsRequestModalOpen(true),
        closeRequestModal: () => setIsRequestModalOpen(false),
        refreshCatalogue,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
}

export function useLocation() {
  const context = useContext(LocationContext);
  if (!context) {
    throw new Error("useLocation must be used within a LocationProvider");
  }
  return context;
}
