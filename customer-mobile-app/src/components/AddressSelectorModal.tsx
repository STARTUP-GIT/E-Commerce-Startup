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
import { MapPin, X, Search } from 'lucide-react-native';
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
    setLocation,
    detectLocation,
    isCheckingLocation,
    setComingSoon,
    activeStates,
    allStates,
  } = useLocation();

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
    });
    setAddressSelectorOpen(false);
  };

  const handleSelectCustomState = (stateName: string) => {
    setCustomState(stateName);
    setCustomDistrict('');

    const stateObj = allStates.find((s) => s.name.toLowerCase() === stateName.toLowerCase());
    if (stateObj && !stateObj.isEnabled) {
      setAddressSelectorOpen(false);
      setComingSoon(true, stateName);
    }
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
                await detectLocation(true);
                setAddressSelectorOpen(false);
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
                <Text style={styles.gpsTitle}>Use Current Location</Text>
                <Text style={styles.gpsSubtitle}>Detect automatically via device GPS</Text>
              </View>
            </TouchableOpacity>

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
