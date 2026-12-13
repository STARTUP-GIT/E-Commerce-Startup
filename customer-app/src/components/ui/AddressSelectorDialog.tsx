'use client';

import React, { useState, useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'framer-motion';
import { useLocationStore } from '@/lib/store/locationStore';
import { Button } from '@/shared/components/Button';
import { MapPin, X, ChevronRight, Check, Plus, Globe, Navigation, Loader2, AlertTriangle } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { profileApi } from '@/features/auth/profile/api/profileApi';
import { SearchableDropdown } from '@/components/ui/SearchableDropdown';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import axiosInstance from '@/lib/axios/axiosInstance';
import { ATLAS_DARK_MAP_STYLES, loadGoogleMapsBrowserApi } from '@/lib/googleMaps';

export function AddressSelectorDialog() {
  const queryClient = useQueryClient();
  const {
    addressSelectorOpen,
    setAddressSelectorOpen,
    selectedAddressId,
    selectedState,
    selectedDistrict,
    selectedLocality,
    selectedLatitude,
    selectedLongitude,
    accuracyMeters,
    locationConfidence,
    locationSource,
    locationError,
    availabilityStatus,
    serviceabilityDetails,
    setLocation,
    setComingSoon,
    detectLocation,
    isDetectingLocation,
  } = useLocationStore();

  const [customState, setCustomState] = useState('');
  const [customDistrict, setCustomDistrict] = useState('');
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<any[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [showPinMap, setShowPinMap] = useState(false);
  const [pinDraft, setPinDraft] = useState<{ lat: number; lng: number } | null>(null);
  const [isConfirmingPin, setIsConfirmingPin] = useState(false);
  const mapContainerRef = React.useRef<HTMLDivElement | null>(null);
  const mapObjRef = React.useRef<any>(null);
  const pinMarkerRef = React.useRef<any>(null);
  const accuracyCircleRef = React.useRef<any>(null);

  // Fetch customer profile for saved addresses
  const { data: session } = useSession();
  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileApi.getProfile,
    retry: false,
    enabled: !!session,
  });

  // Fetch operational states
  const { data: statesData } = useQuery({
    queryKey: ['location-states'],
    queryFn: profileApi.getLocationsStates,
  });

  // Fetch districts for selected custom state
  const { data: districtsData } = useQuery({
    queryKey: ['location-districts', customState],
    queryFn: () => profileApi.getLocationsDistricts(customState),
    enabled: !!customState,
  });

  const activeStates = statesData?.states || [];
  const allStates = statesData?.allStates || [];

  // Reset custom selectors when dialog opens, and open pin confirmation map automatically when verification is required
  useEffect(() => {
    if (addressSelectorOpen) {
      setCustomState('');
      setCustomDistrict('');
      setPlaceQuery('');
      setPlaceResults([]);
      if (availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED' && selectedLatitude != null && selectedLongitude != null) {
        setShowPinMap(true);
        setPinDraft({ lat: selectedLatitude, lng: selectedLongitude });
      } else {
        setShowPinMap(false);
      }
    }
  }, [addressSelectorOpen, availabilityStatus, selectedLatitude, selectedLongitude]);

  // Render interactive map + uncertainty circle for manual pin confirmation
  useEffect(() => {
    if (!addressSelectorOpen || !showPinMap) return;
    const centerLat = pinDraft?.lat ?? selectedLatitude ?? 12.2958;
    const centerLng = pinDraft?.lng ?? selectedLongitude ?? 76.6394;
    let active = true;

    loadGoogleMapsBrowserApi()
      .then((g) => {
        if (!active || !mapContainerRef.current) return;
        const gMaps = g.maps as any;
        const map = new gMaps.Map(mapContainerRef.current, {
          center: { lat: centerLat, lng: centerLng },
          zoom: 17,
          styles: ATLAS_DARK_MAP_STYLES,
          streetViewControl: false,
          mapTypeControl: false,
        });
        mapObjRef.current = map;

        const marker = new gMaps.Marker({
          position: { lat: centerLat, lng: centerLng },
          map,
          draggable: true,
        });
        pinMarkerRef.current = marker;
        marker.addListener('dragend', () => {
          const pos = marker.getPosition();
          if (pos) setPinDraft({ lat: pos.lat(), lng: pos.lng() });
        });
        map.addListener('click', (evt: any) => {
          if (!evt?.latLng) return;
          const next = { lat: evt.latLng.lat(), lng: evt.latLng.lng() };
          marker.setPosition(next);
          setPinDraft(next);
        });

        if (accuracyMeters && accuracyMeters > 0 && gMaps.Circle) {
          accuracyCircleRef.current = new gMaps.Circle({
            map,
            center: { lat: selectedLatitude ?? centerLat, lng: selectedLongitude ?? centerLng },
            radius: accuracyMeters,
            strokeColor: '#f59e0b',
            strokeOpacity: 0.85,
            strokeWeight: 1.5,
            fillColor: '#f59e0b',
            fillOpacity: 0.14,
            clickable: false,
          });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setMap(null);
        accuracyCircleRef.current = null;
      }
    };
  }, [addressSelectorOpen, showPinMap, accuracyMeters, selectedLatitude, selectedLongitude]);

  const handleConfirmManualPin = async () => {
    const target = pinDraft || (selectedLatitude != null && selectedLongitude != null ? { lat: selectedLatitude, lng: selectedLongitude } : null);
    if (!target) return;
    setIsConfirmingPin(true);
    try {
      const res = await fetch('/api/locations/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: target.lat,
          longitude: target.lng,
          originalLatitude: selectedLatitude ?? target.lat,
          originalLongitude: selectedLongitude ?? target.lng,
          accuracyMeters,
          locationSource: 'MAP_PIN_SELECTED',
          source: 'CUSTOMER_WEB',
          platform: 'WEB',
          userRole: 'CUSTOMER',
        }),
      });
      const data = await res.json().catch(() => ({}));
      const loc = data?.resolvedLocation || {};
      const svc = data?.serviceability || {};
      const stateVal = loc.state || svc.address?.state || '';
      const distVal = loc.district || svc.hierarchy?.district?.name || loc.city || '';
      const serviceable = await setLocation(
        null,
        stateVal,
        distVal,
        true,
        svc.hierarchy?.district?.id || loc.districtId || null,
        svc.hierarchy?.town?.id || loc.townId || null,
        svc.matchedArea?.id || loc.serviceAreaId || null,
        {
          city: loc.city,
          town: loc.town,
          locality: svc.matchedArea?.name || loc.locality || loc.area || '',
          postalCode: loc.postalCode || '',
          latitude: target.lat,
          longitude: target.lng,
          formattedAddress: loc.formattedAddress,
          locationSource: 'MAP_PIN_SELECTED',
          source: 'CUSTOMER_WEB',
        }
      );
      invalidateLocationQueries();
      const status = useLocationStore.getState().availabilityStatus;
      if (!serviceable && (status === 'DISABLED' || status === 'UNCONFIGURED' || status === 'COMING_SOON')) {
        setComingSoon(true, stateVal, distVal);
        return;
      }
      handleClose();
    } finally {
      setIsConfirmingPin(false);
    }
  };

  // Places search inside address selector
  useEffect(() => {
    const q = placeQuery.trim();
    if (q.length < 2) {
      setPlaceResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true);
      try {
        const res = await fetch(`/api/locations/search?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const data = await res.json();
          setPlaceResults(data?.results || []);
        }
      } catch {
        setPlaceResults([]);
      } finally {
        setIsSearchingPlaces(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [placeQuery]);

  const handleClose = () => {
    setAddressSelectorOpen(false);
  };

  const invalidateLocationQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['shops'] });
    queryClient.invalidateQueries({ queryKey: ['products'] });
    queryClient.invalidateQueries({ queryKey: ['nearby-shops'] });
    queryClient.invalidateQueries({ queryKey: ['recommendations'] });
    queryClient.invalidateQueries({ queryKey: ['delivery-availability'] });
  };

  const handleSelectAddress = async (addr: any) => {
    const serviceable = await setLocation(
      addr.id,
      addr.state,
      addr.district || addr.city,
      true,
      null,
      null,
      null,
      {
        city: addr.city,
        locality: addr.locality || addr.area || addr.sublocality || '',
        postalCode: addr.postalCode,
        latitude: addr.latitude !== undefined && addr.latitude !== null ? Number(addr.latitude) : undefined,
        longitude: addr.longitude !== undefined && addr.longitude !== null ? Number(addr.longitude) : undefined,
        formattedAddress: addr.formattedAddress || undefined,
        placeId: addr.placeId || undefined,
        accuracyMeters: addr.accuracyMeters !== undefined && addr.accuracyMeters !== null ? Number(addr.accuracyMeters) : null,
        locationSource: 'SAVED_ADDRESS',
        source: 'CUSTOMER_WEB',
      }
    );

    invalidateLocationQueries();
    const status = useLocationStore.getState().availabilityStatus;
    if (!serviceable && (status === 'DISABLED' || status === 'UNCONFIGURED' || status === 'COMING_SOON')) {
      setComingSoon(true, addr.state, addr.district || addr.city);
      return;
    }

    handleClose();
  };

  const handleSelectPlacePrediction = async (place: any) => {
    try {
      let resolved = place;
      let precomputedServiceability: any = null;
      if (place.placeId) {
        const detRes = await fetch(`/api/locations/place-details?placeId=${encodeURIComponent(place.placeId)}&role=CUSTOMER`, {
          cache: 'no-store',
        });
        if (detRes.ok) {
          const payload = await detRes.json();
          resolved = payload?.place || payload?.resolvedLocation || payload;
          precomputedServiceability = payload?.serviceability || null;
        }
      }
      const stateVal =
        resolved.state ||
        precomputedServiceability?.state ||
        precomputedServiceability?.address?.state ||
        '';
      const districtVal =
        resolved.district ||
        precomputedServiceability?.district ||
        precomputedServiceability?.hierarchy?.district?.name ||
        resolved.city ||
        '';
      const serviceable = await setLocation(
        null,
        stateVal,
        districtVal,
        true,
        precomputedServiceability?.hierarchy?.district?.id || null,
        precomputedServiceability?.hierarchy?.town?.id || null,
        precomputedServiceability?.matchedArea?.id || null,
        {
          city: resolved.city,
          town: resolved.town,
          locality: resolved.locality || resolved.area || resolved.sublocality || '',
          postalCode: resolved.postalCode || resolved.pincode || '',
          latitude: resolved.latitude ?? resolved.lat,
          longitude: resolved.longitude ?? resolved.lng,
          formattedAddress: resolved.formattedAddress || place.formattedAddress || place.description,
          placeId: resolved.placeId || place.placeId,
          locationSource: 'PLACE_SEARCH',
          source: 'CUSTOMER_WEB',
        }
      );
      invalidateLocationQueries();
      const status = useLocationStore.getState().availabilityStatus;
      if (!serviceable && (status === 'DISABLED' || status === 'UNCONFIGURED' || status === 'COMING_SOON')) {
        setComingSoon(true, stateVal, districtVal);
        return;
      }
      handleClose();
    } catch {
      // Ignore error cleanly
    }
  };

  const handleDetectLocation = async () => {
    const ok = await detectLocation(true);
    queryClient.invalidateQueries({ queryKey: ['shops'] });
    queryClient.invalidateQueries({ queryKey: ['products'] });
    queryClient.invalidateQueries({ queryKey: ['nearby-shops'] });
    queryClient.invalidateQueries({ queryKey: ['recommendations'] });
    queryClient.invalidateQueries({ queryKey: ['delivery-availability'] });
    const nextState = useLocationStore.getState();
    if (ok && nextState.availabilityStatus !== 'LOCATION_VERIFICATION_REQUIRED' && nextState.availabilityStatus !== 'LOCATION_REQUIRED') {
      handleClose();
    }
  };

  const handleStateChange = (stateName: string) => {
    if (!stateName) return;

    setCustomState(stateName);
    setCustomDistrict('');

    // Check if selected state is active
    const stateObj = allStates.find((s) => s.name === stateName);
    if (stateObj && !stateObj.isEnabled) {
      setComingSoon(true, stateName, undefined, () => {
        setCustomState('');
        setAddressSelectorOpen(true);
      });
      setAddressSelectorOpen(false);
    }
  };

  const handleDistrictChange = async (districtName: string) => {
    if (!districtName) return;

    setCustomDistrict(districtName);

    const districtsList = districtsData?.allDistricts || [];
    const matched = districtsList.find((d: any) => d.name === districtName);
    const serviceable = await setLocation(null, customState, districtName, true, matched?.id || null);

    queryClient.invalidateQueries({ queryKey: ['shops'] });
    queryClient.invalidateQueries({ queryKey: ['products'] });
    queryClient.invalidateQueries({ queryKey: ['nearby-shops'] });
    queryClient.invalidateQueries({ queryKey: ['recommendations'] });
    queryClient.invalidateQueries({ queryKey: ['delivery-availability'] });

    const status = useLocationStore.getState().availabilityStatus;
    if (!serviceable && (status === 'DISABLED' || status === 'UNCONFIGURED' || status === 'COMING_SOON')) {
      setComingSoon(true, customState, districtName);
      return;
    }

    handleClose();
  };


  const savedAddresses = profile?.user?.addresses || [];

  // Sort so the selected address is always at the top (first card)
  const activeAddr = selectedAddressId ? savedAddresses.find((a: any) => a.id === selectedAddressId) : null;
  const otherAddrs = selectedAddressId ? savedAddresses.filter((a: any) => a.id !== selectedAddressId) : savedAddresses;
  const orderedAddresses = activeAddr ? [activeAddr, ...otherAddrs] : savedAddresses;

  return (
    <AnimatePresence>
      {addressSelectorOpen && (
        <Dialog.Root open={addressSelectorOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md"
              />
            </Dialog.Overlay>

            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <Dialog.Content asChild>
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 10 }}
                  transition={{ type: 'spring', damping: 25, stiffness: 400 }}
                  className="relative overflow-hidden w-full max-w-[520px] rounded-3xl border border-white/10 bg-zinc-950/80 p-6 text-foreground shadow-2xl backdrop-blur-xl focus:outline-none flex flex-col max-h-[85vh]"
                >
                  {/* Subtle Glow */}
                  <div className="absolute -top-[30%] -right-[30%] h-48 w-48 rounded-full bg-white/5 blur-[50px] pointer-events-none" />

                  {/* Close icon */}
                  <Dialog.Close asChild>
                    <button
                      onClick={handleClose}
                      className="absolute top-4 right-4 rounded-full p-2 text-white/40 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
                      aria-label="Close"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </Dialog.Close>

                  <Dialog.Title className="text-xl font-bold tracking-tight text-white mb-1 pr-6 flex items-center gap-2">
                    <MapPin className="h-5 w-5 text-white/60" />
                    Select Delivery Location
                  </Dialog.Title>
                  <p className="text-xs text-white/40 mb-3">
                    Choose from your saved addresses or browse by region.
                  </p>

                  <div className="flex-1 overflow-y-auto space-y-5 pr-1 py-1">
                        {/* Current GPS Detection Option */}
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={handleDetectLocation}
                            disabled={isDetectingLocation}
                            className="w-full flex items-center justify-between p-3.5 rounded-2xl border border-purple-500/30 bg-purple-500/10 hover:bg-purple-500/15 text-white transition-all cursor-pointer group"
                          >
                            <div className="flex items-center gap-3">
                              <div className="h-8 w-8 rounded-xl bg-purple-500/20 flex items-center justify-center text-purple-300 group-hover:scale-105 transition-transform">
                                {isDetectingLocation ? (
                                  <Loader2 className="h-4 w-4 animate-spin text-purple-400" />
                                ) : (
                                  <Navigation className="h-4 w-4 text-purple-400" />
                                )}
                              </div>
                              <div className="text-left">
                                <span className="block text-xs font-bold text-white">
                                  {isDetectingLocation ? 'Refining High-Accuracy GPS...' : locationError ? 'Retry Current Location (GPS)' : 'Use Current Location'}
                                </span>
                                <span className="block text-[10px] text-white/50">
                                  {accuracyMeters !== null && locationSource === 'DEVICE_GPS'
                                    ? `Last GPS accuracy: ±${accuracyMeters}m (${locationConfidence || 'GOOD'})`
                                    : 'Detect automatically via device GPS'}
                                </span>
                              </div>
                            </div>
                            <ChevronRight className="h-4 w-4 text-white/40 group-hover:text-white transition-colors" />
                          </button>
                          {locationError && (
                            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-center justify-between gap-2">
                              <span>{locationError}</span>
                              <button
                                type="button"
                                onClick={handleDetectLocation}
                                className="shrink-0 font-bold underline hover:text-white cursor-pointer"
                              >
                                Retry
                              </button>
                            </div>
                          )}

                          {/* Boundary Uncertainty / Manual Map-Pin Confirmation */}
                          {(availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED' || showPinMap) && (
                            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2.5">
                              <div className="flex items-start gap-2 text-[11px] text-amber-200">
                                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                                <div>
                                  <p className="font-bold text-white">
                                    Confirm Exact Delivery Pin{accuracyMeters ? ` (±${accuracyMeters}m GPS uncertainty)` : ''}
                                  </p>
                                  <p className="text-white/75">
                                    {serviceabilityDetails?.message || 'Move the pin to your exact building/entrance and confirm.'}
                                  </p>
                                </div>
                              </div>
                              {!showPinMap ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => {
                                    setPinDraft(
                                      selectedLatitude != null && selectedLongitude != null
                                        ? { lat: selectedLatitude, lng: selectedLongitude }
                                        : { lat: 12.2958, lng: 76.6394 }
                                    );
                                    setShowPinMap(true);
                                  }}
                                >
                                  Adjust Pin on Map
                                </Button>
                              ) : (
                                <>
                                  <div ref={mapContainerRef} className="h-44 w-full rounded-xl overflow-hidden border border-white/10 bg-black/40" />
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-white/60">
                                    <span className="font-mono">
                                      {(pinDraft?.lat ?? selectedLatitude)?.toFixed(6)}, {(pinDraft?.lng ?? selectedLongitude)?.toFixed(6)}
                                    </span>
                                    <div className="flex gap-2">
                                      <Button type="button" size="sm" variant="ghost" onClick={handleDetectLocation}>
                                        Retry GPS
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        isLoading={isConfirmingPin}
                                        onClick={handleConfirmManualPin}
                                      >
                                        Confirm This Location
                                      </Button>
                                    </div>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          {!showPinMap && selectedLatitude != null && selectedLongitude != null && availabilityStatus !== 'LOCATION_VERIFICATION_REQUIRED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPinDraft({ lat: selectedLatitude, lng: selectedLongitude });
                                setShowPinMap(true);
                              }}
                              className="text-[11px] text-purple-300 hover:underline cursor-pointer"
                            >
                              Fine-tune exact pin on map
                            </button>
                          )}
                        </div>

                        {/* Places Search Input */}
                        <div className="space-y-2 relative">
                          <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                            Search Street, Locality, or PIN Code
                          </label>
                          <input
                            type="text"
                            value={placeQuery}
                            onChange={(e) => setPlaceQuery(e.target.value)}
                            placeholder="Search area, road, landmark, or 6-digit PIN..."
                            className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-xs text-white placeholder-white/35 outline-none focus:border-purple-400/50"
                          />
                          {isSearchingPlaces && (
                            <p className="text-[10px] text-white/45">Searching places...</p>
                          )}
                          {placeResults.length > 0 && (
                            <div className="rounded-xl border border-white/15 bg-[#12121a] divide-y divide-white/5 max-h-48 overflow-y-auto shadow-xl">
                              {placeResults.map((p: any, i: number) => (
                                <button
                                  key={p.placeId || i}
                                  type="button"
                                  onClick={() => handleSelectPlacePrediction(p)}
                                  className="w-full text-left px-3 py-2 text-xs text-white/85 hover:bg-white/[0.06] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span className="truncate">{p.formattedAddress || p.mainText}</span>
                                  <span className="text-[10px] text-purple-300 shrink-0 font-semibold">Select</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Saved Addresses Section */}
                        {orderedAddresses.length > 0 && (
                          <div className="space-y-2">
                            <h4 className="text-[10px] font-bold text-white/40 uppercase tracking-wider">
                              Saved Addresses
                            </h4>
                            <div className="grid gap-3">
                              {orderedAddresses.map((addr) => {
                                const isSelected = selectedAddressId === addr.id;
                                return (
                                  <button
                                    key={addr.id}
                                    onClick={() => handleSelectAddress(addr)}
                                    className={`relative w-full text-left p-4 rounded-2xl border transition-all cursor-pointer flex flex-col backdrop-blur-md ${
                                      isSelected
                                        ? 'bg-purple-500/12 border-purple-400/40 shadow-[0_0_24px_rgba(168,85,247,0.15)] text-white'
                                        : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/15 text-white/70'
                                    }`}
                                  >
                                    {/* Name and Type */}
                                    <div className="flex items-center gap-2 mb-1.5 pr-20">
                                      <span className="text-xs font-black capitalize text-white">
                                        {addr.fullName}
                                      </span>
                                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/50 uppercase tracking-wider font-semibold">
                                        {addr.type}
                                      </span>
                                    </div>

                                    {/* Checkmark & Default badge */}
                                    <div className="absolute top-4 right-4 flex items-center gap-1.5">
                                      {isSelected && (
                                        <div className="h-5 w-5 rounded-full bg-purple-500 flex items-center justify-center shadow-md">
                                          <Check className="h-3 w-3 text-white stroke-[3px]" />
                                        </div>
                                      )}
                                      {addr.isDefault && (
                                        <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/30 text-emerald-300">
                                          Default Address
                                        </span>
                                      )}
                                    </div>

                                    {/* Address Details */}
                                    <div className="text-[11px] leading-relaxed text-white/50 font-medium space-y-0.5">
                                      <p>{addr.addressLine1}</p>
                                      {addr.addressLine2 && <p>{addr.addressLine2}</p>}
                                      <p>{addr.city}, {addr.state} - <span className="font-bold text-white/80">{addr.postalCode}</span></p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Custom Location Section */}
                        <div className="space-y-3 pt-2 border-t border-white/5">
                          <h4 className="text-[10px] font-bold text-white/40 uppercase tracking-wider">
                            Or Choose Custom Location
                          </h4>

                          <div className="space-y-3">
                            {/* State Dropdown */}
                            <SearchableDropdown
                              options={allStates}
                              value={customState}
                              onChange={handleStateChange}
                              placeholder="Select State"
                              label="State"
                            />

                            {/* District Dropdown */}
                            {customState && (
                              <motion.div
                                initial={{ opacity: 0, y: -5 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="space-y-1.5"
                              >
                                <SearchableDropdown
                                  options={districtsData?.allDistricts || []}
                                  value={customDistrict}
                                  onChange={handleDistrictChange}
                                  placeholder="Select District"
                                  label="District / City"
                                  isLoading={!districtsData}
                                />
                              </motion.div>
                            )}
                          </div>
                        </div>
                  </div>

                  {/* Add New Address */}
                  {session && (
                    <div className="mt-3 pt-2 border-t border-white/5 flex justify-center">
                      <Link
                        href="/profile?tab=addresses&add=true"
                        onClick={handleClose}
                        className="flex items-center gap-1.5 text-xs text-purple-400 hover:text-purple-300 font-bold transition-colors cursor-pointer py-1"
                      >
                        <Plus className="h-4 w-4" />
                        Add New Address
                      </Link>
                    </div>
                  )}

                  {/* Current Active Location Display */}
                  <div className="mt-2 pt-3 border-t border-white/5 flex items-center justify-between text-xs gap-2">
                    <span className="text-white/40">
                      Current Active{locationSource ? ` (${locationSource.replace(/_/g, ' ').toLowerCase()})` : ''}:
                    </span>
                    <span className="font-bold text-white flex items-center gap-1 text-right">
                      <MapPin className="h-3.5 w-3.5 text-white/60 shrink-0" />
                      {[selectedLocality, selectedDistrict, selectedState].filter(Boolean).join(', ') || 'Not selected'}
                      {availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED' ? ' • Verify pin' : ''}
                    </span>
                  </div>
                </motion.div>
              </Dialog.Content>
            </div>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </AnimatePresence>
  );
}
