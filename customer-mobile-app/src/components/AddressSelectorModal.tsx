import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { MapPin, X, Search, AlertTriangle, Compass } from 'lucide-react-native';
import Svg, { Circle as SvgCircle, Line as SvgLine } from 'react-native-svg';
import { Linking } from 'react-native';
import { useLocation } from '../context/LocationContext';
import { useAuth } from '../context/AuthContext';
import { locationService, Address } from '../services/location.service';
import { colors } from '../theme/colors';

export const AddressSelectorModal: React.FC = () => {
  const {
    addressSelectorOpen,
    setAddressSelectorOpen,
    selectedAddressId,
    selectedState,
    selectedDistrict,
    selectedLatitude,
    selectedLongitude,
    accuracyMeters,
    availabilityStatus,
    locationError,
    serviceabilityDetails,
    setLocation,
    confirmPinLocation,
    detectLocation,
    isCheckingLocation,
    setComingSoon,
    activeStates,
    allStates,
  } = useLocation();

  const [pinLat, setPinLat] = useState<string>('');
  const [pinLng, setPinLng] = useState<string>('');
  const [showPinEditor, setShowPinEditor] = useState(false);

  useEffect(() => {
    if (selectedLatitude != null && selectedLongitude != null) {
      setPinLat(String(selectedLatitude));
      setPinLng(String(selectedLongitude));
    }
    if (availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED') {
      setShowPinEditor(true);
    }
  }, [selectedLatitude, selectedLongitude, availabilityStatus]);

  const { isAuthenticated } = useAuth();
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [isLoadingAddresses, setIsLoadingAddresses] = useState(false);

  const [customState, setCustomState] = useState('');
  const [customDistrict, setCustomDistrict] = useState('');
  const [districts, setDistricts] = useState<string[]>([]);
  const [isLoadingDistricts, setIsLoadingDistricts] = useState(false);

  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<any[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);

  useEffect(() => {
    const q = placeQuery.trim();
    if (q.length < 3) {
      setPlaceResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true);
      try {
        const results = await locationService.searchAddresses(q);
        setPlaceResults(results);
      } finally {
        setIsSearchingPlaces(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [placeQuery]);

  const handleSelectPrediction = async (prediction: any) => {
    let resolved = prediction;
    if (prediction.placeId) {
      const details = await locationService.getPlaceDetails(prediction.placeId);
      if (details?.place) {
        resolved = details.place;
      }
    }
    await setLocation(
      null,
      resolved.state || '',
      resolved.district || resolved.city || '',
      true,
      {
        city: resolved.city,
        town: resolved.town,
        locality: resolved.locality || resolved.area || '',
        postalCode: resolved.postalCode || resolved.pincode || '',
        latitude: resolved.latitude ?? resolved.lat,
        longitude: resolved.longitude ?? resolved.lng,
        formattedAddress: resolved.formattedAddress || prediction.formattedAddress || prediction.description,
        placeId: resolved.placeId || prediction.placeId,
        locationSource: 'GOOGLE_PLACES',
      }
    );
    setPlaceQuery('');
    setPlaceResults([]);
    setAddressSelectorOpen(false);
  };

  useEffect(() => {
    if (addressSelectorOpen && isAuthenticated) {
      setIsLoadingAddresses(true);
      locationService
        .getAddresses()
        .then((res) => setAddresses(res))
        .catch(() => {})
        .finally(() => setIsLoadingAddresses(false));
    }
  }, [addressSelectorOpen, isAuthenticated]);

  useEffect(() => {
    if (customState) {
      setIsLoadingDistricts(true);
      locationService
        .getDistricts(customState)
        .then((res) => {
          setDistricts(res.districts.map((d) => d.name));
        })
        .catch(() => setDistricts([]))
        .finally(() => setIsLoadingDistricts(false));
    } else {
      setDistricts([]);
    }
  }, [customState]);

  const handleSelectAddress = (addr: Address) => {
    setLocation(addr.id, addr.state, (addr as any).district || addr.city, true, {
      city: addr.city,
      locality: (addr as any).area || (addr as any).sublocality,
      postalCode: addr.postalCode,
      latitude: (addr as any).latitude !== undefined && (addr as any).latitude !== null ? Number((addr as any).latitude) : undefined,
      longitude: (addr as any).longitude !== undefined && (addr as any).longitude !== null ? Number((addr as any).longitude) : undefined,
      formattedAddress: (addr as any).formattedAddress,
      placeId: (addr as any).placeId,
      accuracyMeters: (addr as any).accuracyMeters ?? null,
      locationSource: 'SAVED_ADDRESS',
    });
    setAddressSelectorOpen(false);
  };

  const handleSelectCustomState = (stateName: string) => {
    setCustomState(stateName);
    setCustomDistrict('');
  };

  const handleConfirmCustomDistrict = (districtName: string) => {
    setLocation(null, customState, districtName);
    setAddressSelectorOpen(false);
  };

  return (
    <Modal
      visible={addressSelectorOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setAddressSelectorOpen(false)}
    >
      <View style={styles.overlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <MapPin size={18} color={colors.primary} />
              <Text style={styles.title}>Select Delivery Location</Text>
            </View>
            <TouchableOpacity
              onPress={() => setAddressSelectorOpen(false)}
              style={styles.closeBtn}
            >
              <X size={18} color={colors.foregroundMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.contentScroll} showsVerticalScrollIndicator={false}>
            {/* Google Places Address / Locality Search */}
            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Search Street, Locality or PIN</Text>
              <View style={styles.searchBox}>
                <Search size={15} color={colors.foregroundMuted} />
                <TextInput
                  value={placeQuery}
                  onChangeText={setPlaceQuery}
                  placeholder="e.g. Vivekananda Nagar, Mysuru"
                  placeholderTextColor={colors.foregroundDim}
                  style={styles.searchInput}
                />
                {isSearchingPlaces && <ActivityIndicator size="small" color={colors.primary} />}
              </View>
              {placeResults.length > 0 && (
                <View style={styles.resultsList}>
                  {placeResults.map((pred, idx) => (
                    <TouchableOpacity
                      key={pred.placeId || idx}
                      onPress={() => handleSelectPrediction(pred)}
                      style={styles.resultRow}
                      activeOpacity={0.7}
                    >
                      <MapPin size={14} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultTitle}>{pred.mainText || pred.description}</Text>
                        {pred.secondaryText ? (
                          <Text style={styles.resultSub}>{pred.secondaryText}</Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            {/* Use Current GPS Location Button */}
            <TouchableOpacity
              onPress={async () => {
                const ok = await detectLocation(true);
                if (ok) {
                  setAddressSelectorOpen(false);
                }
              }}
              style={styles.gpsBtn}
              activeOpacity={0.8}
            >
              <View style={styles.gpsIconCircle}>
                {isCheckingLocation ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <MapPin size={16} color={colors.primary} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.gpsTitle}>
                  {isCheckingLocation ? 'Refining High-Accuracy GPS...' : locationError ? 'Retry Current Location (GPS)' : 'Use Current Location'}
                </Text>
                <Text style={styles.gpsSubtitle}>
                  {accuracyMeters !== null
                    ? `Reported GPS uncertainty: ±${accuracyMeters}m`
                    : 'Detect automatically via device GPS'}
                </Text>
              </View>
            </TouchableOpacity>

            {locationError ? (
              <View style={{ padding: 10, borderRadius: 10, backgroundColor: 'rgba(245, 158, 11, 0.12)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.35)', marginBottom: 14 }}>
                <Text style={{ color: '#fde68a', fontSize: 11 }}>{locationError}</Text>
              </View>
            ) : null}

            {(availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED' || showPinEditor) && selectedLatitude != null && selectedLongitude != null ? (
              <View style={{ padding: 12, borderRadius: 14, backgroundColor: 'rgba(245, 158, 11, 0.08)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.3)', marginBottom: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <AlertTriangle size={15} color="#fbbf24" />
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700', flex: 1 }}>
                    Confirm Exact Delivery Pin{accuracyMeters ? ` (±${accuracyMeters}m uncertainty)` : ''}
                  </Text>
                </View>
                <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11, marginBottom: 8 }}>
                  {serviceabilityDetails?.message || 'Fine-tune your delivery pin or confirm exact coordinates.'}
                </Text>
                <View style={{ alignItems: 'center', marginBottom: 8 }}>
                  <Svg width={120} height={80} viewBox="0 0 120 80">
                    <SvgCircle cx={60} cy={40} r={Math.min(34, Math.max(10, Math.round((accuracyMeters || 20) / 4)))} fill="rgba(245,158,11,0.18)" stroke="#f59e0b" strokeWidth={1.5} />
                    <SvgLine x1={60} y1={10} x2={60} y2={70} stroke="rgba(255,255,255,0.15)" strokeWidth={1} />
                    <SvgLine x1={20} y1={40} x2={100} y2={40} stroke="rgba(255,255,255,0.15)" strokeWidth={1} />
                    <SvgCircle cx={60} cy={40} r={5} fill="#a855f7" stroke="#fff" strokeWidth={1.5} />
                  </Svg>
                </View>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                  <TextInput value={pinLat} onChangeText={setPinLat} keyboardType="numeric" style={[styles.searchInput, { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, fontSize: 11 }]} />
                  <TextInput value={pinLng} onChangeText={setPinLng} keyboardType="numeric" style={[styles.searchInput, { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, fontSize: 11 }]} />
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {[
                    { label: '↑ N', dLat: 0.0001, dLng: 0 },
                    { label: '↓ S', dLat: -0.0001, dLng: 0 },
                    { label: '← W', dLat: 0, dLng: -0.0001 },
                    { label: '→ E', dLat: 0, dLng: 0.0001 },
                  ].map((b) => (
                    <TouchableOpacity
                      key={b.label}
                      onPress={() => {
                        setPinLat(String(Number(((Number(pinLat) || selectedLatitude) + b.dLat).toFixed(7))));
                        setPinLng(String(Number(((Number(pinLng) || selectedLongitude) + b.dLng).toFixed(7))));
                      }}
                      style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)' }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '600' }}>{b.label}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${pinLat},${pinLng}`)}
                    style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: 'rgba(56,189,248,0.16)' }}
                  >
                    <Text style={{ color: '#7dd3fc', fontSize: 11, fontWeight: '600' }}>Preview Map</Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  onPress={async () => {
                    const nLat = Number(pinLat);
                    const nLng = Number(pinLng);
                    if (Number.isFinite(nLat) && Number.isFinite(nLng)) {
                      const ok = await confirmPinLocation(nLat, nLng);
                      if (ok) setAddressSelectorOpen(false);
                    }
                  }}
                  style={{ backgroundColor: colors.primary, paddingVertical: 10, borderRadius: 10, alignItems: 'center' }}
                >
                  <Text style={{ color: colors.primaryForeground, fontSize: 12, fontWeight: '700' }}>
                    Confirm This Exact Location
                  </Text>
                </TouchableOpacity>
              </View>
            ) : selectedLatitude != null && selectedLongitude != null ? (
              <TouchableOpacity onPress={() => setShowPinEditor(true)} style={{ marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Compass size={13} color={colors.primary} />
                <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '600' }}>Adjust exact delivery pin coordinates</Text>
              </TouchableOpacity>
            ) : null}

            {/* User Saved Addresses */}
            {isAuthenticated && (
              <View style={styles.section}>
                <Text style={styles.sectionHeader}>Saved Addresses</Text>
                {isLoadingAddresses ? (
                  <ActivityIndicator color={colors.primary} style={{ marginVertical: 12 }} />
                ) : addresses.length > 0 ? (
                  addresses.map((addr) => {
                    const isSelected = selectedAddressId === addr.id;
                    return (
                      <TouchableOpacity
                        key={addr.id}
                        onPress={() => handleSelectAddress(addr)}
                        style={[styles.addressItem, isSelected && styles.addressItemSelected]}
                        activeOpacity={0.7}
                      >
                        <View style={styles.radio}>
                          {isSelected && <View style={styles.radioInner} />}
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.addrName}>{addr.fullName}</Text>
                          <Text style={styles.addrDetails}>
                            {addr.addressLine1}, {addr.city}, {addr.state} - {addr.postalCode}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })
                ) : (
                  <Text style={styles.emptyNotice}>No saved addresses found.</Text>
                )}
              </View>
            )}

            {/* Custom Location Picker */}
            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Browse by State & District</Text>
              <Text style={styles.subtext}>
                Select an operational state to view products and shops in your area.
              </Text>

              {/* State Pills */}
              <View style={styles.pillsWrap}>
                {allStates.map((st) => {
                  const isSelected = customState === st.name || (!customState && selectedState === st.name);
                  return (
                    <TouchableOpacity
                      key={st.name}
                      onPress={() => handleSelectCustomState(st.name)}
                      style={[styles.pill, isSelected && styles.pillSelected]}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.pillText, isSelected && styles.pillTextSelected]}>
                        {st.name} {!st.isEnabled && '(Soon)'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Districts Pills (if available) */}
              {customState !== '' && (
                <View style={{ marginTop: 14 }}>
                  <Text style={styles.sectionHeader}>Select District in {customState}</Text>
                  {isLoadingDistricts ? (
                    <ActivityIndicator color={colors.primary} style={{ marginVertical: 10 }} />
                  ) : districts.length > 0 ? (
                    <View style={styles.pillsWrap}>
                      {districts.map((dst) => {
                        const isSelected = selectedDistrict === dst;
                        return (
                          <TouchableOpacity
                            key={dst}
                            onPress={() => handleConfirmCustomDistrict(dst)}
                            style={[styles.pill, isSelected && styles.pillSelected]}
                            activeOpacity={0.7}
                          >
                            <Text style={[styles.pillText, isSelected && styles.pillTextSelected]}>
                              {dst}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={styles.emptyNotice}>No districts listed for this state.</Text>
                  )}
                </View>
              )}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxHeight: '80%',
    backgroundColor: colors.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    color: colors.foreground,
    fontSize: 15,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 6,
  },
  contentScroll: {
    padding: 16,
  },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(168, 85, 247, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.3)',
    marginBottom: 16,
  },
  gpsIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(168, 85, 247, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsTitle: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  gpsSubtitle: {
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: 10,
    marginTop: 2,
  },
  section: {
    marginBottom: 20,
  },
  sectionHeader: {
    color: colors.foregroundMuted,
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  subtext: {
    color: colors.foregroundDim,
    fontSize: 12,
    marginBottom: 10,
  },
  addressItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1,
    borderColor: colors.cardBorder,
    marginBottom: 8,
  },
  addressItemSelected: {
    borderColor: colors.primary,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.foregroundMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: colors.primary,
  },
  addrName: {
    color: colors.foreground,
    fontSize: 13,
    fontWeight: '700',
  },
  addrDetails: {
    color: colors.foregroundMuted,
    fontSize: 11,
    marginTop: 2,
    lineHeight: 16,
  },
  pillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  pillSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  pillText: {
    color: colors.foregroundMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  pillTextSelected: {
    color: colors.primaryForeground,
    fontWeight: '700',
  },
  emptyNotice: {
    color: colors.foregroundDim,
    fontSize: 12,
    fontStyle: 'italic',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  searchInput: {
    flex: 1,
    color: colors.foreground,
    fontSize: 13,
  },
  resultsList: {
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    overflow: 'hidden',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  resultTitle: {
    color: colors.foreground,
    fontSize: 12,
    fontWeight: '600',
  },
  resultSub: {
    color: colors.foregroundMuted,
    fontSize: 10,
    marginTop: 2,
  },
});
