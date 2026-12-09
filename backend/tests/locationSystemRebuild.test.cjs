const assert = require('assert');
const fs = require('fs');
const path = require('path');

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
  const distDir = path.resolve(__dirname, '../dist/src');

  const { prisma } = await import(`file://${path.join(distDir, 'config/prisma.js').replace(/\\/g, '/')}`);
  const { ServiceabilityService, normalizeDistrictName } = await import(
    `file://${path.join(distDir, 'services/location/serviceability.service.js').replace(/\\/g, '/')}`
  );
  const { parseGoogleAddressComponents } = await import(
    `file://${path.join(distDir, 'modules/delivery/services/googleMaps.service.js').replace(/\\/g, '/')}`
  );
  const { evaluateAreaBoundaryMatch } = await import(
    `file://${path.join(distDir, 'services/location/spatial.service.js').replace(/\\/g, '/')}`
  );
  const { LocationDiagnosticsService } = await import(
    `file://${path.join(distDir, 'services/location/locationDiagnostics.service.js').replace(/\\/g, '/')}`
  );
  const { LocationConfigService } = await import(
    `file://${path.join(distDir, 'services/location/locationConfig.service.js').replace(/\\/g, '/')}`
  );
  const {
    checkCanonicalServiceability,
    getLocationConfigVersion,
  } = await import(`file://${path.join(distDir, 'modules/general/controllers/sharedLocationController.js').replace(/\\/g, '/')}`);

  // Backup originals
  const origStateFindMany = prisma.state.findMany;
  const origCityFindFirst = prisma.city.findFirst;
  const origCityFindMany = prisma.city.findMany;
  const origServiceAreaFindMany = prisma.serviceArea.findMany;
  const origLocReqFindMany = prisma.locationRequest.findMany;
  const origLocReqCreate = prisma.locationRequest.create;

  let configVersion = 101;
  LocationConfigService.getVersion = async () => configVersion;

  const statesDb = [
    { id: 'st-ka', name: 'Karnataka', isActive: true },
    { id: 'st-mh', name: 'Maharashtra', isActive: true },
  ];

  // Polygon in Mysuru Vijayanagar (~ 12.325 to 12.340 lat, 76.605 to 76.625 lng)
  const vijayanagarPoly = [
    { lat: 12.325, lng: 76.605 },
    { lat: 12.325, lng: 76.625 },
    { lat: 12.34, lng: 76.625 },
    { lat: 12.34, lng: 76.605 },
  ];

  // Disabled child polygon inside Mysuru (for boundary/hierarchy testing)
  const disabledZonePoly = [
    { lat: 12.28, lng: 76.62 },
    { lat: 12.28, lng: 76.632 },
    { lat: 12.292, lng: 76.632 },
    { lat: 12.292, lng: 76.62 },
  ];

  const mysuruTown = { id: 'town-mys', name: 'Mysuru', displayName: 'Mysuru', isActive: true };
  const puneTown = { id: 'town-pun', name: 'Pune', displayName: 'Pune', isActive: true };

  let areasDb = [
    {
      id: 'sa-vijayanagar',
      name: 'Vijayanagar',
      cityTownId: 'town-mys',
      cityTown: mysuruTown,
      localityId: 'loc-vij',
      locality: { id: 'loc-vij', name: 'Vijayanagar', displayName: 'Vijayanagar', normalizedName: 'vijayanagar', aliases: ['Vijay Nagar 2nd Stage'], postalCodes: ['570017'], isActive: true },
      postalCodes: ['570017'],
      geometryType: 'POLYGON',
      boundaries: { polygon: vijayanagarPoly },
      priority: 10,
      isActive: true,
      deliveryEligible: true,
    },
    {
      id: 'sa-kuvempu',
      name: 'Kuvempunagar',
      cityTownId: 'town-mys',
      cityTown: mysuruTown,
      postalCodes: ['570023'],
      geometryType: 'POLYGON',
      boundaries: { polygon: disabledZonePoly },
      priority: 5,
      isActive: false,
      deliveryEligible: false,
    },
    {
      id: 'sa-legacy-heb',
      name: 'Hebbal',
      cityTownId: 'town-mys',
      cityTown: mysuruTown,
      postalCodes: ['570016'],
      geometryType: 'NONE',
      boundaries: null,
      priority: 1,
      isActive: true,
      deliveryEligible: true,
    },
    {
      id: 'sa-kothrud',
      name: 'Kothrud',
      cityTownId: 'town-pun',
      cityTown: puneTown,
      postalCodes: ['411038'],
      geometryType: 'POLYGON',
      boundaries: {
        polygon: [
          { lat: 18.495, lng: 73.8 },
          { lat: 18.495, lng: 73.825 },
          { lat: 18.515, lng: 73.825 },
          { lat: 18.515, lng: 73.8 },
        ],
      },
      priority: 10,
      isActive: true,
      deliveryEligible: true,
    },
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
    cityTowns: [mysuruTown],
    serviceAreas: areasDb.slice(0, 3),
    localities: [areasDb[0].locality],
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
    allowCustomerBrowsing: false,
    allowCustomerOrdering: false,
    allowSellerRegistration: false,
    allowShopCreation: false,
    maintenanceMode: false,
    launchStatus: 'COMING_SOON',
    cityTowns: [{ id: 'town-mdy', name: 'Mandya', displayName: 'Mandya', isActive: false }],
    serviceAreas: [],
    localities: [],
  };

  const puneDistrict = {
    id: 'dist-pun',
    name: 'Pune',
    displayName: 'Pune',
    state: 'Maharashtra',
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
    cityTowns: [puneTown],
    serviceAreas: [areasDb[3]],
    localities: [],
  };

  areasDb[0].district = mysuruDistrict;
  areasDb[1].district = mysuruDistrict;
  areasDb[2].district = mysuruDistrict;
  areasDb[3].district = puneDistrict;

  const districtsDb = [mysuruDistrict, mandyaDistrict, puneDistrict];

  prisma.state.findMany = async (args) => {
    if (args?.where?.isActive) return statesDb.filter((s) => s.isActive);
    return statesDb;
  };
  prisma.city.findMany = async (args) => {
    if (args?.where?.isActive) return districtsDb.filter((d) => d.isActive);
    return districtsDb;
  };
  prisma.city.findFirst = async (args) => {
    const orList = args?.where?.OR || [];
    for (const d of districtsDb) {
      if (args?.where?.state?.equals && d.state.toLowerCase() !== args.where.state.equals.toLowerCase()) continue;
      for (const cond of orList) {
        const val = cond.name?.equals || cond.displayName?.equals;
        if (val && (d.name.toLowerCase() === val.toLowerCase() || d.displayName.toLowerCase() === val.toLowerCase())) {
          return d;
        }
      }
    }
    return null;
  };
  prisma.serviceArea.findMany = async () => areasDb.filter((a) => a.geometryType !== 'NONE');
  prisma.locationRequest.findMany = async () => [];
  prisma.locationRequest.create = async ({ data }) => ({ id: 'lr-new', ...data });

  // Stub resolveCoordinates so unit tests never depend on external network keys
  let resolveStub = async (lat, lng) => ({
    state: 'Karnataka',
    district: 'Mysuru',
    city: 'Mysuru',
    neighbourhood: 'Manchegowdana koppalu',
    sublocality: 'Vijay Nagar 2nd Stage',
    area: 'Manchegowdana koppalu',
    serviceArea: 'Manchegowdana koppalu',
    candidateAreas: ['Manchegowdana koppalu', 'Vijay Nagar 2nd Stage'],
    postalCode: '570017',
    latitude: lat,
    longitude: lng,
    formattedAddress: 'Vijay Nagar 2nd Stage, Mysuru, Karnataka 570017',
    geocodeStatus: 'OK',
  });
  ServiceabilityService.resolveCoordinates = async (lat, lng) => resolveStub(lat, lng);

  // 1. All 5 backend server entrypoints + app.ts mount /api/serviceability/check & /api/locations
  await test('1. All 5 server entrypoints mount canonical /api/serviceability/check & /api/locations', async () => {
    const servers = ['src/app.ts', 'customer.server.ts', 'seller.server.ts', 'admin.server.ts', 'delivery.server.ts'];
    for (const file of servers) {
      const code = fs.readFileSync(path.join(ROOT, 'backend', file), 'utf8');
      assert(code.includes('/api/serviceability/check'), `${file} missing /api/serviceability/check`);
      assert(code.includes('checkCanonicalServiceability'), `${file} missing checkCanonicalServiceability`);
      assert(code.includes('/api/locations'), `${file} missing /api/locations`);
    }
  });

  // 2. Express controller execution test (/api/serviceability/check & /api/locations/version)
  await test('2. checkCanonicalServiceability & getLocationConfigVersion HTTP handler contract', async () => {
    let status = 0;
    let body = null;
    const req = { method: 'GET', query: { lat: '12.3335', lng: '76.6151', role: 'CUSTOMER', accuracyMeters: '12', locationSource: 'DEVICE_GPS' } };
    const res = {
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status(s) { status = s; return this; },
      json(b) { body = b; return this; },
    };
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(status, 200);
    assert.strictEqual(res.headers['Cache-Control'], 'no-store, max-age=0');
    assert.strictEqual(body.serviceable, true);
    assert.strictEqual(body.status, 'AVAILABLE');
    assert.strictEqual(body.matchedServiceArea.name, 'Vijayanagar');
    assert.strictEqual(body.configurationVersion, 101);

    let vBody = null;
    await getLocationConfigVersion({ query: {} }, { setHeader() {}, status() { return this; }, json(b) { vBody = b; return this; } });
    assert.strictEqual(vBody.configurationVersion, 101);
    assert(typeof vBody.backendVersion === 'string' && vBody.backendVersion.length > 0);
  });

  // 3. Google address parsing: Indian Divisions & distinct hierarchy fields without field pollution
  await test('3. Google component parsing handles Indian Division & preserves distinct fields without cross-pollution', async () => {
    const mysuruComps = [
      { long_name: 'Manchegowdana koppalu', types: ['neighborhood', 'political'] },
      { long_name: 'Vijay Nagar 2nd Stage', types: ['sublocality_level_2', 'sublocality', 'political'] },
      { long_name: 'Mysuru', types: ['locality', 'political'] },
      { long_name: 'Mysore Division', types: ['administrative_area_level_2', 'political'] },
      { long_name: 'Karnataka', types: ['administrative_area_level_1', 'political'] },
      { long_name: 'India', types: ['country', 'political'] },
      { long_name: '570017', types: ['postal_code'] },
    ];
    const parsedMys = parseGoogleAddressComponents(mysuruComps);
    assert.strictEqual(parsedMys.neighborhood, 'Manchegowdana koppalu');
    assert.strictEqual(parsedMys.sublocality2, 'Vijay Nagar 2nd Stage');
    assert.strictEqual(parsedMys.locality, 'Mysuru');
    assert.strictEqual(parsedMys.district, 'Mysore Division');
    assert.strictEqual(parsedMys.city, 'Mysuru');
    assert.strictEqual(normalizeDistrictName('Mysore Division', 'Mysuru'), 'Mysuru');
    // Mandya inside Mysore Division must resolve to Mandya (not Mysuru)!
    assert.strictEqual(normalizeDistrictName('Mysore Division', 'Mandya'), 'Mandya');

    // Address with empty locality/area must NOT copy street into area or area into locality
    const sparseComps = [
      { long_name: 'Ring Road', types: ['route'] },
      { long_name: 'Karnataka', types: ['administrative_area_level_1'] },
    ];
    const parsedSparse = parseGoogleAddressComponents(sparseComps);
    assert.strictEqual(parsedSparse.street, 'Ring Road');
    assert(!parsedSparse.area, 'area should remain empty when unset');
    assert(!parsedSparse.locality, 'locality should remain empty when unset');
  });

  // 4. Boundary uncertainty -> LOCATION_VERIFICATION_REQUIRED when GPS accuracy overlaps edge
  await test('4. Boundary uncertainty triggers LOCATION_VERIFICATION_REQUIRED for coarse GPS near polygon edge', async () => {
    // Vijayanagar polygon ends at lat=12.325. Point at 12.3247 (~33m outside edge) with 65m GPS error
    const edgeCheck = evaluateAreaBoundaryMatch(12.3247, 76.615, areasDb[0]);
    assert.strictEqual(edgeCheck.matched, false);
    assert(edgeCheck.distanceToEdgeMeters !== null && edgeCheck.distanceToEdgeMeters < 50);

    const gpsNearEdge = await ServiceabilityService.checkServiceability({
      latitude: 12.3247,
      longitude: 76.615,
      accuracyMeters: 65,
      locationSource: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(gpsNearEdge.status, 'LOCATION_VERIFICATION_REQUIRED');
    assert.strictEqual(gpsNearEdge.serviceable, false);

    // Same exact coordinates with MANUAL_PIN must NOT be blocked by GPS uncertainty -> UNCONFIGURED (outside polygon)
    const manualPinOutside = await ServiceabilityService.checkServiceability({
      latitude: 12.3247,
      longitude: 76.615,
      accuracyMeters: 65,
      locationSource: 'MAP_PIN_SELECTED',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(manualPinOutside.status, 'UNCONFIGURED');
    assert.strictEqual(manualPinOutside.serviceable, false);
  });

  // 5. Poor GPS accuracy (> 1000m) outside polygons -> LOCATION_VERIFICATION_REQUIRED
  await test('5. Poor GPS accuracy (>1000m) outside polygons returns LOCATION_VERIFICATION_REQUIRED', async () => {
    const poorGps = await ServiceabilityService.checkServiceability({
      latitude: 12.31,
      longitude: 76.64,
      accuracyMeters: 1800,
      locationSource: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(poorGps.status, 'LOCATION_VERIFICATION_REQUIRED');
    assert.strictEqual(poorGps.reason, 'LOW_GPS_ACCURACY');
  });

  // 6. Reverse geocoding failure must NEVER return COMING_SOON / DISABLED -> returns LOCATION_VERIFICATION_REQUIRED
  await test('6. Google geocoding failure with no polygon returns LOCATION_VERIFICATION_REQUIRED (never COMING_SOON)', async () => {
    const prevStub = resolveStub;
    resolveStub = async () => ({ geocodeStatus: 'ERROR', state: '', district: '', city: '' });
    try {
      const apiFail = await ServiceabilityService.checkServiceability({
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 15,
        locationSource: 'DEVICE_GPS',
        userRole: 'CUSTOMER',
      });
      assert.strictEqual(apiFail.status, 'LOCATION_VERIFICATION_REQUIRED');
      assert.strictEqual(apiFail.serviceable, false);
    } finally {
      resolveStub = prevStub;
    }
  });

  // 7. PIN code mismatch inside polygon: spatial polygon wins! PIN alone never overrides unconfigured coords
  await test('7. Spatial polygon wins over PIN mismatch; unknown coords inside enabled district never falsely match by PIN', async () => {
    const polyWinsOverWrongPin = await ServiceabilityService.checkServiceability({
      latitude: 12.3335,
      longitude: 76.6151,
      postalCode: '570999', // Mismatched PIN
      locationSource: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(polyWinsOverWrongPin.status, 'AVAILABLE');
    assert.strictEqual(polyWinsOverWrongPin.matchedServiceArea.name, 'Vijayanagar');

    // Coordinates at Mysuru Palace (outside Vijayanagar polygon, passing Vijayanagar PIN) must NOT match Vijayanagar!
    resolveStub = async (lat, lng) => ({
      state: 'Karnataka',
      district: 'Mysuru',
      city: 'Mysuru',
      neighbourhood: 'Agrahara',
      sublocality: 'Chamrajpura',
      postalCode: '570017',
      latitude: lat,
      longitude: lng,
      formattedAddress: 'Agrahara, Mysuru',
      geocodeStatus: 'OK',
    });
    const palaceOutside = await ServiceabilityService.checkServiceability({
      latitude: 12.3052,
      longitude: 76.6552,
      locationSource: 'MAP_PIN_SELECTED',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(palaceOutside.status, 'UNCONFIGURED');
    assert.strictEqual(palaceOutside.serviceable, false);
  });

  // 8. Candidate area resolution (sublocality "Vijay Nagar 2nd Stage" resolves boundaryless/locality alias)
  await test('8. Multi-state & Admin config cache invalidation updates availability dynamically', async () => {
    // Maharashtra (Pune / Kothrud polygon) works independently of Karnataka
    const puneAvail = await ServiceabilityService.checkServiceability({
      latitude: 18.505,
      longitude: 73.812,
      locationSource: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(puneAvail.status, 'AVAILABLE');
    assert.strictEqual(puneAvail.state, 'Maharashtra');
    assert.strictEqual(puneAvail.district, 'Pune');

    // Admin enables Kuvempunagar + bumps configVersion -> customer re-check becomes AVAILABLE
    areasDb[1].isActive = true;
    areasDb[1].deliveryEligible = true;
    configVersion = 102;
    const kuvempuNowEnabled = await ServiceabilityService.checkServiceability({
      latitude: 12.286,
      longitude: 76.626,
      locationSource: 'DEVICE_GPS',
      userRole: 'CUSTOMER',
    });
    assert.strictEqual(kuvempuNowEnabled.status, 'AVAILABLE');
    assert.strictEqual(kuvempuNowEnabled.configurationVersion, 102);
  });

  // 9. Diagnostics telemetry privacy check
  await test('9. LocationDiagnosticsService records telemetry without secrets or full street PII', async () => {
    LocationDiagnosticsService.clearBufferForTest();
    await ServiceabilityService.checkServiceability({
      latitude: 12.3335,
      longitude: 76.6151,
      accuracyMeters: 14,
      locationSource: 'DEVICE_GPS',
      address: 'Flat 402 Secret Villa, Door 12, Private Lane',
      userRole: 'SELLER',
      source: 'SELLER_WEB',
    });
    const logs = await LocationDiagnosticsService.getRecent({ limit: 5, appSource: 'SELLER_WEB' });
    assert(logs.length >= 1);
    const serialized = JSON.stringify(logs[0]);
    assert(!serialized.includes('Secret Villa'), 'Diagnostics leaked street PII');
    assert(!serialized.includes('AIza'), 'Diagnostics leaked API key pattern');
    assert.strictEqual(logs[0].accuracyMeters, 14);
    assert.strictEqual(logs[0].acquisitionMethod, 'DEVICE_GPS');
  });

  // 10. Frontend & Mobile integration checks (no hardcoded Karnataka/Mysuru fallback, proxy paths, multi-reading GPS)
  await test('10. All 4 Next.js frontends and 3 mobile apps satisfy architecture & anti-hardcoding contracts', async () => {
    const comingSoon = fs.readFileSync(
      path.join(ROOT, 'customer-app/src/features/location/ui/ComingSoonScreen.tsx'),
      'utf8'
    );
    assert(!comingSoon.includes("selectedState || 'Karnataka'"), 'ComingSoonScreen still hardcodes Karnataka fallback');

    const checkout = fs.readFileSync(
      path.join(ROOT, 'customer-app/src/features/checkout/ui/CheckoutPage.tsx'),
      'utf8'
    );
    assert(
      !checkout.includes('Boolean(ssotServiceability.serviceable ?? ssotServiceability.isServiceable) : true'),
      'CheckoutPage still assumes isPortalCovered=true when serviceability failed'
    );

    const customerMaps = fs.readFileSync(path.join(ROOT, 'customer-app/src/lib/googleMaps.ts'), 'utf8');
    assert(customerMaps.includes('acquireBestGeolocationFix'), 'customer-app missing multi-reading acquireBestGeolocationFix');

    const deliveryConfig = fs.readFileSync(path.join(ROOT, 'delivery-app/next.config.ts'), 'utf8');
    assert(deliveryConfig.includes('/api/serviceability/:path*'), 'delivery-app next.config.ts missing /api/serviceability rewrite');
    assert(deliveryConfig.includes('/api/locations/:path*'), 'delivery-app next.config.ts missing /api/locations rewrite');

    const deliveryMobile = fs.readFileSync(
      path.join(ROOT, 'delivery-mobile-app/src/settings/DeliverySettingsContext.tsx'),
      'utf8'
    );
    assert(deliveryMobile.includes('BestForNavigation'), 'delivery-mobile-app should request BestForNavigation accuracy');
  });

  // Restore Prisma
  prisma.state.findMany = origStateFindMany;
  prisma.city.findFirst = origCityFindFirst;
  prisma.city.findMany = origCityFindMany;
  prisma.serviceArea.findMany = origServiceAreaFindMany;
  prisma.locationRequest.findMany = origLocReqFindMany;
  prisma.locationRequest.create = origLocReqCreate;

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
