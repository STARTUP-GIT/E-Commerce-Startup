const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${name}:`, err?.stack || err?.message || err);
  }
}

async function run() {
  const ROOT = path.resolve(__dirname, '../..');
  const distSrc = path.resolve(__dirname, '../dist/src');

  const { prisma } = await import(pathToFileURL(path.join(distSrc, 'config/prisma.js')).href);
  const { cacheStore } = await import(pathToFileURL(path.join(distSrc, 'services/cache/cache.service.js')).href);
  const { LocationAcquisitionEngine } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/acquisition/LocationAcquisitionEngine.js')).href
  );
  const { AddressResolutionEngine, mapGoogleComponentsToStructuredAddress } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/address/AddressResolutionEngine.js')).href
  );
  const { RegionalServiceabilityEngine } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/serviceability/RegionalServiceabilityEngine.js')).href
  );
  const { ConfigurationVersionService } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/config/ConfigurationVersionService.js')).href
  );
  const { LocationDiagnosticsEngine } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/diagnostics/LocationDiagnosticsEngine.js')).href
  );
  const { normalizePolygonInput, evaluateGeoJsonCoversPoint } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/spatial/SpatialGeometryEngine.js')).href
  );
  const {
    acquireLocation,
    resolveLocation,
    checkCanonicalServiceability,
    getLocationConfigVersion,
  } = await import(
    pathToFileURL(path.join(distSrc, 'modules/general/controllers/sharedLocationController.js')).href
  );

  // Backup originals
  const origStateFindMany = prisma.state.findMany;
  const origCityFindFirst = prisma.city.findFirst;
  const origServiceAreaFindMany = prisma.serviceArea.findMany;
  const origServiceAreaFindUnique = prisma.serviceArea.findUnique;
  const origSagModel = prisma.serviceAreaGeometry;
  const origLocReqFindMany = prisma.locationRequest.findMany;
  const origLocReqCreate = prisma.locationRequest.create;
  const origResolve = AddressResolutionEngine.resolve;

  let configVersion = 500;
  ConfigurationVersionService.resetInMemoryForTest(configVersion);
  ConfigurationVersionService.getVersion = async () => configVersion;

  const statesDb = [
    { id: 'st-ka', name: 'Karnataka', isActive: true },
    { id: 'st-kl', name: 'Kerala', isActive: false },
  ];

  const mysuruDistrict = {
    id: 'dist-mys',
    name: 'Mysuru',
    displayName: 'Mysuru',
    state: 'Karnataka',
    isActive: true,
    isCustomerEnabled: true,
    isSellerEnabled: true,
    isDeliveryEnabled: true,
    allowCustomerBrowsing: true,
    allowCustomerOrdering: true,
    allowSellerRegistration: true,
    allowShopCreation: true,
    maintenanceMode: false,
    launchStatus: 'LAUNCHED',
  };

  const mandyaDistrict = {
    id: 'dist-mdy',
    name: 'Mandya',
    displayName: 'Mandya',
    state: 'Karnataka',
    isActive: false,
    isCustomerEnabled: false,
    isSellerEnabled: false,
    isDeliveryEnabled: false,
    maintenanceMode: false,
    launchStatus: 'COMING_SOON',
  };

  const kochiDistrict = {
    id: 'dist-koc',
    name: 'Ernakulam',
    displayName: 'Ernakulam',
    state: 'Kerala',
    isActive: true,
    isCustomerEnabled: true,
    isSellerEnabled: true,
    isDeliveryEnabled: true,
    maintenanceMode: false,
    launchStatus: 'LAUNCHED',
  };

  const mysuruTown = { id: 'town-mys', name: 'Mysuru', displayName: 'Mysuru', isActive: true, launchStatus: 'LAUNCHED' };
  const disabledTown = { id: 'town-dis', name: 'Nanjangud', displayName: 'Nanjangud', isActive: false, launchStatus: 'LAUNCHED' };
  const enabledLoc = { id: 'loc-vij', name: 'Vijayanagar', displayName: 'Vijayanagar', isActive: true };
  const disabledLoc = { id: 'loc-dis', name: 'Disabled Locality', displayName: 'Disabled Locality', isActive: false };

  // Enabled polygon B: Vijayanagar [lat 12.325..12.340, lng 76.605..76.625]
  const polyB = normalizePolygonInput([
    { lat: 12.325, lng: 76.605 },
    { lat: 12.325, lng: 76.625 },
    { lat: 12.34, lng: 76.625 },
    { lat: 12.34, lng: 76.605 },
  ]);

  // High-priority sub-polygon inside Vijayanagar (Disabled Exclusion Zone) [lat 12.336..12.339, lng 76.610..76.615]
  const exclusionPoly = normalizePolygonInput([
    { lat: 12.336, lng: 76.61 },
    { lat: 12.336, lng: 76.615 },
    { lat: 12.339, lng: 76.615 },
    { lat: 12.339, lng: 76.61 },
  ]);

  // Disabled polygon in Kuvempunagar [lat 12.280..12.292, lng 76.620..76.632]
  const disabledPoly = normalizePolygonInput([
    { lat: 12.28, lng: 76.62 },
    { lat: 12.28, lng: 76.632 },
    { lat: 12.292, lng: 76.632 },
    { lat: 12.292, lng: 76.62 },
  ]);

  // Enabled child under disabled parent state Kerala
  const kochiPoly = normalizePolygonInput([
    { lat: 9.96, lng: 76.27 },
    { lat: 9.96, lng: 76.31 },
    { lat: 10.0, lng: 76.31 },
    { lat: 10.0, lng: 76.27 },
  ]);

  // Enabled polygon under disabled Locality
  const disabledLocPoly = normalizePolygonInput([
    { lat: 12.35, lng: 76.64 },
    { lat: 12.35, lng: 76.65 },
    { lat: 12.36, lng: 76.65 },
    { lat: 12.36, lng: 76.64 },
  ]);

  // Boundaryless legacy ServiceArea sharing Vijayanagar's PIN 570017 & name "Agrahara"
  const boundarylessLegacyArea = {
    id: 'sa-boundaryless',
    name: 'Agrahara',
    districtId: 'dist-mys',
    district: mysuruDistrict,
    cityTownId: 'town-mys',
    cityTown: mysuruTown,
    localityId: null,
    locality: null,
    postalCodes: ['570017'],
    geometryType: 'NONE',
    polygonGeoJson: null,
    priority: 1,
    isActive: true,
    deliveryEligible: true,
  };

  let geometriesDb = [
    {
      id: 'geom-vij',
      serviceAreaId: 'sa-vij',
      geometryType: 'POLYGON',
      geoJson: polyB.geoJson,
      minLat: polyB.minLat,
      maxLat: polyB.maxLat,
      minLng: polyB.minLng,
      maxLng: polyB.maxLng,
      areaSqMeters: polyB.areaSqMeters,
      priority: 10,
      isActive: true,
      isDraft: false,
      serviceArea: {
        id: 'sa-vij',
        name: 'Vijayanagar',
        districtId: 'dist-mys',
        district: mysuruDistrict,
        cityTownId: 'town-mys',
        cityTown: mysuruTown,
        localityId: 'loc-vij',
        locality: enabledLoc,
        postalCodes: ['570017'],
        priority: 10,
        isActive: true,
        deliveryEligible: true,
      },
    },
    {
      id: 'geom-excl',
      serviceAreaId: 'sa-excl',
      geometryType: 'POLYGON',
      geoJson: exclusionPoly.geoJson,
      minLat: exclusionPoly.minLat,
      maxLat: exclusionPoly.maxLat,
      minLng: exclusionPoly.minLng,
      maxLng: exclusionPoly.maxLng,
      areaSqMeters: exclusionPoly.areaSqMeters,
      priority: 50, // Higher priority than Vijayanagar!
      isActive: true,
      isDraft: false,
      serviceArea: {
        id: 'sa-excl',
        name: 'Restricted Industrial Pocket',
        districtId: 'dist-mys',
        district: mysuruDistrict,
        cityTownId: 'town-mys',
        cityTown: mysuruTown,
        localityId: 'loc-vij',
        locality: enabledLoc,
        postalCodes: ['570017'],
        priority: 50,
        isActive: false, // Disabled exclusion polygon
        deliveryEligible: false,
      },
    },
    {
      id: 'geom-kuv',
      serviceAreaId: 'sa-kuv',
      geometryType: 'POLYGON',
      geoJson: disabledPoly.geoJson,
      minLat: disabledPoly.minLat,
      maxLat: disabledPoly.maxLat,
      minLng: disabledPoly.minLng,
      maxLng: disabledPoly.maxLng,
      areaSqMeters: disabledPoly.areaSqMeters,
      priority: 5,
      isActive: true,
      isDraft: false,
      serviceArea: {
        id: 'sa-kuv',
        name: 'Kuvempunagar',
        districtId: 'dist-mys',
        district: mysuruDistrict,
        cityTownId: 'town-mys',
        cityTown: mysuruTown,
        postalCodes: ['570023'],
        priority: 5,
        isActive: false,
        deliveryEligible: false,
      },
    },
    {
      id: 'geom-koc',
      serviceAreaId: 'sa-koc',
      geometryType: 'POLYGON',
      geoJson: kochiPoly.geoJson,
      minLat: kochiPoly.minLat,
      maxLat: kochiPoly.maxLat,
      minLng: kochiPoly.minLng,
      maxLng: kochiPoly.maxLng,
      areaSqMeters: kochiPoly.areaSqMeters,
      priority: 10,
      isActive: true,
      isDraft: false,
      serviceArea: {
        id: 'sa-koc',
        name: 'Fort Kochi',
        districtId: 'dist-koc',
        district: kochiDistrict,
        cityTownId: null,
        cityTown: null,
        localityId: null,
        locality: null,
        postalCodes: ['682001'],
        priority: 10,
        isActive: true,
        deliveryEligible: true,
      },
    },
    {
      id: 'geom-disloc',
      serviceAreaId: 'sa-disloc',
      geometryType: 'POLYGON',
      geoJson: disabledLocPoly.geoJson,
      minLat: disabledLocPoly.minLat,
      maxLat: disabledLocPoly.maxLat,
      minLng: disabledLocPoly.minLng,
      maxLng: disabledLocPoly.maxLng,
      areaSqMeters: disabledLocPoly.areaSqMeters,
      priority: 10,
      isActive: true,
      isDraft: false,
      serviceArea: {
        id: 'sa-disloc',
        name: 'Sub-Zone Under Disabled Locality',
        districtId: 'dist-mys',
        district: mysuruDistrict,
        cityTownId: 'town-mys',
        cityTown: mysuruTown,
        localityId: 'loc-dis',
        locality: disabledLoc,
        postalCodes: ['570018'],
        priority: 10,
        isActive: true,
        deliveryEligible: true,
      },
    },
  ];

  const districtsDb = [mysuruDistrict, mandyaDistrict, kochiDistrict];

  prisma.state.findMany = async () => statesDb;
  prisma.city.findFirst = async (args) => {
    const orList = args?.where?.OR || [];
    for (const d of districtsDb) {
      for (const cond of orList) {
        const v = cond.name?.equals || cond.displayName?.equals;
        if (v && d.name.toLowerCase() === v.toLowerCase()) return d;
      }
    }
    return null;
  };
  prisma.serviceArea.findMany = async () => [boundarylessLegacyArea];
  prisma.serviceArea.findUnique = async ({ where }) =>
    geometriesDb.find((g) => g.serviceAreaId === where.id)?.serviceArea || null;
  prisma.serviceAreaGeometry = {
    findMany: async ({ where }) => {
      return geometriesDb.filter((g) => {
        if (where?.isDraft === false && g.isDraft) return false;
        if (where?.minLat?.lte !== undefined) {
          const lat = where.minLat.lte;
          const lng = where.minLng.lte;
          return lat >= g.minLat && lat <= g.maxLat && lng >= g.minLng && lng <= g.maxLng;
        }
        return true;
      });
    },
  };
  prisma.locationRequest.findMany = async () => [];
  prisma.locationRequest.create = async ({ data }) => ({ id: 'lr-test', ...data });

  // Stub AddressResolutionEngine.resolve so tests run deterministically offline
  let addressStub = async ({ latitude, longitude }) => ({
    latitude,
    longitude,
    placeId: 'place-stub-1',
    addressResolutionStatus: 'RESOLVED',
    geocodeStatus: 'OK',
    address: {
      street: 'MG Road',
      locality: 'Agrahara', // Same name as boundarylessLegacyArea!
      city: 'Mysuru',
      district: 'Mysuru',
      state: 'Karnataka',
      pincode: '570017', // Same PIN as Vijayanagar!
      country: 'India',
      formattedAddress: 'MG Road, Agrahara, Mysuru, Karnataka 570017',
    },
  });
  AddressResolutionEngine.resolve = async (input) => addressStub(input);

  // ── 1. CRITICAL REGRESSION TEST: Location A (Outside Polygons) vs Location B (Nearby Enabled) ──
  await test('CRITICAL REGRESSION: Location A outside polygons never substitutes nearby enabled Location B even with matching PIN/locality', async () => {
    const locALat = 12.30521234567;
    const locALng = 76.65529876543;
    const resA = await RegionalServiceabilityEngine.check({
      latitude: locALat,
      longitude: locALng,
      accuracyMeters: 12,
      source: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
      appSource: 'CUSTOMER_WEB',
    });

    assert.strictEqual(resA.serviceable, false);
    assert.strictEqual(resA.status, 'UNCONFIGURED');
    assert.strictEqual(resA.matchedArea, null);
    // Exact unrounded coordinates preserved!
    assert.strictEqual(resA.location.originalLatitude, locALat);
    assert.strictEqual(resA.location.originalLongitude, locALng);
    assert.strictEqual(resA.location.selectedLatitude, locALat);
    assert.strictEqual(resA.location.selectedLongitude, locALng);

    // Meanwhile Location B inside enabled polygon returns AVAILABLE with exact coords
    const locBLat = 12.33351234;
    const locBLng = 76.61515678;
    const resB = await RegionalServiceabilityEngine.check({
      latitude: locBLat,
      longitude: locBLng,
      accuracyMeters: 12,
      source: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(resB.serviceable, true);
    assert.strictEqual(resB.status, 'AVAILABLE');
    assert.strictEqual(resB.matchedArea.name, 'Vijayanagar');
    assert.strictEqual(resB.location.selectedLatitude, locBLat);
    assert.strictEqual(resB.location.selectedLongitude, locBLng);
  });

  // ── 2. Polygon Boundary (ST_Covers) & Overlapping Priority ──
  await test('Polygon boundary point is covered (ST_Covers) & overlapping high-priority disabled zone wins deterministically', async () => {
    const onEdge = await RegionalServiceabilityEngine.check({
      latitude: 12.325,
      longitude: 76.615,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(onEdge.serviceable, true);
    assert.strictEqual(onEdge.status, 'AVAILABLE');
    assert.strictEqual(onEdge.matchedArea.boundaryPolicy, 'ST_COVERS');

    // Inside both Vijayanagar (prio 10, active) AND Restricted Industrial Pocket (prio 50, disabled)
    const overlap = await RegionalServiceabilityEngine.check({
      latitude: 12.3375,
      longitude: 76.6125,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(overlap.serviceable, false);
    assert.strictEqual(overlap.status, 'DISABLED');
    assert.strictEqual(overlap.matchedArea.name, 'Restricted Industrial Pocket');
    assert.strictEqual(overlap.overlappingAreas.length, 2);
  });

  // ── 3. Hierarchy Rules: Disabled Parent Blocks Enabled Child ──
  await test('Hierarchy: Disabled State & Disabled Locality block enabled child polygons', async () => {
    const keralaRes = await RegionalServiceabilityEngine.check({
      latitude: 9.98,
      longitude: 76.29,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(keralaRes.serviceable, false);
    assert.strictEqual(keralaRes.status, 'DISABLED');
    assert.strictEqual(keralaRes.reason, 'DISABLED_BY_STATE');

    const disLocRes = await RegionalServiceabilityEngine.check({
      latitude: 12.355,
      longitude: 76.645,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(disLocRes.serviceable, false);
    assert.strictEqual(disLocRes.status, 'DISABLED');
    assert.strictEqual(disLocRes.reason, 'DISABLED_BY_LOCALITY');

    // Disabled District (Mandya)
    addressStub = async ({ latitude, longitude }) => ({
      latitude,
      longitude,
      placeId: null,
      addressResolutionStatus: 'RESOLVED',
      geocodeStatus: 'OK',
      address: {
        city: 'Mandya',
        district: 'Mandya',
        state: 'Karnataka',
        pincode: '571401',
      },
    });
    const mandyaRes = await RegionalServiceabilityEngine.check({
      latitude: 12.5218,
      longitude: 76.8951,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(mandyaRes.serviceable, false);
    assert.strictEqual(mandyaRes.status, 'DISABLED');
    assert.strictEqual(mandyaRes.reason, 'DISABLED_BY_DISTRICT');
  });

  // ── 4. Config Version Bump & Cache Invalidation ──
  await test('Config change bumps version and updates active region availability immediately', async () => {
    // Kuvempunagar disabled at v500
    const before = await RegionalServiceabilityEngine.check({
      latitude: 12.286,
      longitude: 76.626,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(before.status, 'DISABLED');
    assert.strictEqual(before.configVersion, 500);

    // Enable Kuvempunagar and bump version to 501
    geometriesDb[2].serviceArea.isActive = true;
    geometriesDb[2].serviceArea.deliveryEligible = true;
    configVersion = 501;

    const after = await RegionalServiceabilityEngine.check({
      latitude: 12.286,
      longitude: 76.626,
      source: 'MAP_PIN',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(after.status, 'AVAILABLE');
    assert.strictEqual(after.serviceable, true);
    assert.strictEqual(after.configVersion, 501);
  });

  // ── 5. GPS Acquisition Engine: Accuracy Tiers, Freshness & Permissions ──
  await test('LocationAcquisitionEngine handles accuracy tiers, stale readings, permission errors, and rejects (0,0)', async () => {
    const exc = await LocationAcquisitionEngine.acquire({
      latitude: 12.33351234,
      longitude: 76.61512345,
      accuracyMeters: 15,
      capturedAt: Date.now() - 2000,
      source: 'DEVICE_GPS',
      platform: 'WEB',
    });
    assert.strictEqual(exc.acquisitionValid, true);
    assert.strictEqual(exc.accuracyTier, 'EXCELLENT');
    assert.strictEqual(exc.originalLatitude, 12.33351234);

    const poor = await LocationAcquisitionEngine.acquire({
      latitude: 12.3335,
      longitude: 76.6151,
      accuracyMeters: 85,
      capturedAt: Date.now() - 2000,
      source: 'DEVICE_GPS',
    });
    assert.strictEqual(poor.acquisitionValid, false);
    assert.strictEqual(poor.accuracyTier, 'POOR');
    assert.strictEqual(poor.status, 'LOCATION_VERIFICATION_REQUIRED');

    const stale = await LocationAcquisitionEngine.acquire({
      latitude: 12.3335,
      longitude: 76.6151,
      accuracyMeters: 12,
      capturedAt: Date.now() - 120_000,
      source: 'DEVICE_GPS',
    });
    assert.strictEqual(stale.isStale, true);
    assert.strictEqual(stale.status, 'LOCATION_VERIFICATION_REQUIRED');

    const denied = await LocationAcquisitionEngine.acquire({
      permissionState: 'PERMANENTLY_DENIED',
      platform: 'ANDROID',
    });
    assert.strictEqual(denied.status, 'LOCATION_UNAVAILABLE');
    assert.strictEqual(denied.reason, 'PERMISSION_PERMANENTLY_DENIED');

    const nullIsland = await LocationAcquisitionEngine.acquire({
      latitude: 0,
      longitude: 0,
      source: 'DEVICE_GPS',
    });
    assert.strictEqual(nullIsland.status, 'LOCATION_UNAVAILABLE');
    assert.strictEqual(nullIsland.reason, 'NULL_ISLAND_REJECTED');
  });

  // ── 6. Poor GPS Outside Polygons -> LOCATION_VERIFICATION_REQUIRED (Never False UNCONFIGURED) ──
  await test('Poor GPS (>50m) outside polygons returns LOCATION_VERIFICATION_REQUIRED instead of false UNCONFIGURED', async () => {
    const poorOutside = await RegionalServiceabilityEngine.check({
      latitude: 12.3052,
      longitude: 76.6552,
      accuracyMeters: 120,
      source: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(poorOutside.status, 'LOCATION_VERIFICATION_REQUIRED');
    assert.strictEqual(poorOutside.serviceable, false);
  });

  // ── 7. Strict Google Address Mapping (Zero Fabrication) ──
  await test('Address component mapping maps exact Google types and never fabricates missing street', async () => {
    const comps = [
      { long_name: '42', types: ['street_number'] },
      { long_name: 'Kalidasa Road', types: ['route'] },
      { long_name: 'Flat 3B', types: ['subpremise'] },
      { long_name: 'Sapphire Heights', types: ['premise'] },
      { long_name: 'Gokulam', types: ['sublocality_level_1', 'sublocality'] },
      { long_name: 'Vani Vilas Mohalla', types: ['neighborhood'] },
      { long_name: 'Mysuru', types: ['locality'] },
      { long_name: 'Mysore Division', types: ['administrative_area_level_2'] },
      { long_name: 'Karnataka', types: ['administrative_area_level_1'] },
      { long_name: '570002', types: ['postal_code'] },
      { long_name: 'India', types: ['country'] },
    ];
    const mapped = mapGoogleComponentsToStructuredAddress(comps);
    assert.strictEqual(mapped.houseNumber, '42');
    assert.strictEqual(mapped.street, 'Kalidasa Road');
    assert.strictEqual(mapped.apartment, 'Flat 3B');
    assert.strictEqual(mapped.buildingName, 'Sapphire Heights');
    assert.strictEqual(mapped.locality, 'Gokulam');
    assert.strictEqual(mapped.neighborhood, 'Vani Vilas Mohalla');
    assert.strictEqual(mapped.city, 'Mysuru');
    assert.strictEqual(mapped.district, 'Mysuru');
    assert.strictEqual(mapped.state, 'Karnataka');
    assert.strictEqual(mapped.pincode, '570002');
    assert.strictEqual(mapped.country, 'India');

    // Missing route must remain undefined (never copied from locality/neighborhood!)
    const noRoute = mapGoogleComponentsToStructuredAddress([
      { long_name: 'Gokulam', types: ['sublocality_level_1', 'sublocality'] },
      { long_name: 'Mysuru', types: ['locality'] },
      { long_name: 'Karnataka', types: ['administrative_area_level_1'] },
    ]);
    assert.strictEqual(noRoute.street, undefined);
    assert.strictEqual(noRoute.locality, 'Gokulam');
  });

  // ── 8. HTTP Controllers (/api/locations/acquire, /resolve, /api/serviceability/check) ──
  await test('HTTP endpoints preserve exact coordinates & return canonical serviceability contract', async () => {
    let body = null;
    const mockRes = () => ({
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status() { return this; },
      json(b) { body = b; return this; },
    });

    await acquireLocation(
      { body: { latitude: 12.3335123, longitude: 76.6151234, accuracyMeters: 14, source: 'DEVICE_GPS', platform: 'WEB' } },
      mockRes()
    );
    assert.strictEqual(body.originalLatitude, 12.3335123);
    assert.strictEqual(body.selectedLongitude, 76.6151234);

    await checkCanonicalServiceability(
      { method: 'POST', body: { latitude: 12.3335123, longitude: 76.6151234, accuracyMeters: 14, source: 'DEVICE_GPS' } },
      mockRes()
    );
    assert.strictEqual(body.serviceable, true);
    assert.strictEqual(body.status, 'AVAILABLE');
    assert.strictEqual(body.location.latitude, 12.3335123);
    assert.strictEqual(body.location.longitude, 76.6151234);
    assert.strictEqual(body.configVersion, 501);
  });

  // ── 9. Codebase Structural Audit: No Mysuru Default, No Coordinate Fallback-to-0, Mobile Permissions Present ──
  await test('Static audit across web, mobile, and backend verifies zero Mysuru defaults & full mobile permissions', async () => {
    const reqPage = fs.readFileSync(path.join(ROOT, 'admin/src/app/(protected)/location-requests/page.tsx'), 'utf8');
    assert(!reqPage.includes('12.2958'), 'Admin location-requests still hardcodes Mysuru lat');

    const covMap = fs.readFileSync(path.join(ROOT, 'admin/src/features/cities/ui/DistrictCoverageMap.tsx'), 'utf8');
    assert(!covMap.includes('12.9716'), 'DistrictCoverageMap still hardcodes Bengaluru lat');

    const dispatchSvc = fs.readFileSync(path.join(ROOT, 'backend/src/modules/delivery/services/deliveryDispatch.service.ts'), 'utf8');
    assert(!dispatchSvc.includes('resolvedLocation.latitude || 0'), 'deliveryDispatch still falls back to 0');

    const custAppJson = fs.readFileSync(path.join(ROOT, 'customer-mobile-app/app.json'), 'utf8');
    assert(custAppJson.includes('expo-location'), 'customer-mobile-app/app.json missing expo-location plugin');
    assert(custAppJson.includes('ACCESS_FINE_LOCATION'), 'customer-mobile-app/app.json missing ACCESS_FINE_LOCATION');

    const sellerAppJson = fs.readFileSync(path.join(ROOT, 'seller-mobile-app/app.json'), 'utf8');
    assert(sellerAppJson.includes('expo-location'), 'seller-mobile-app/app.json missing expo-location plugin');
    assert(sellerAppJson.includes('ACCESS_FINE_LOCATION'), 'seller-mobile-app/app.json missing ACCESS_FINE_LOCATION');
  });

  // Restore originals
  prisma.state.findMany = origStateFindMany;
  prisma.city.findFirst = origCityFindFirst;
  prisma.serviceArea.findMany = origServiceAreaFindMany;
  prisma.serviceArea.findUnique = origServiceAreaFindUnique;
  prisma.serviceAreaGeometry = origSagModel;
  prisma.locationRequest.findMany = origLocReqFindMany;
  prisma.locationRequest.create = origLocReqCreate;
  AddressResolutionEngine.resolve = origResolve;

  console.log(`\nGround-Up Location Platform Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
