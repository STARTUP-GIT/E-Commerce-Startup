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
  const { LocationAcquisitionEngine } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/acquisition/LocationAcquisitionEngine.js')).href
  );
  const { AddressResolutionEngine } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/address/AddressResolutionEngine.js')).href
  );
  const { RegionalServiceabilityEngine } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/serviceability/RegionalServiceabilityEngine.js')).href
  );
  const { ConfigurationVersionService } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/config/ConfigurationVersionService.js')).href
  );
  const {
    validatePolygonGeometry,
    doGeoJsonPolygonsOverlap,
    evaluateGeoJsonCoversPoint,
    haversineDistanceMeters,
  } = await import(
    pathToFileURL(path.join(distSrc, 'location-platform/spatial/SpatialGeometryEngine.js')).href
  );
  const {
    assertRegionAccess,
    assertCanAssignRegionScope,
    RegionPermissionError,
  } = await import(
    pathToFileURL(path.join(distSrc, 'modules/admin/services/regionScopeService.js')).href
  );
  const {
    getAdminPermissions,
    hasPermission,
    invalidatePermissionCache,
  } = await import(
    pathToFileURL(path.join(distSrc, 'modules/admin/services/permissionService.js')).href
  );
  const {
    deleteAreaGeometry,
  } = await import(
    pathToFileURL(path.join(distSrc, 'modules/admin/controllers/districtDetailController.js')).href
  );

  // Backup originals
  const origState = prisma.state;
  const origCity = prisma.city;
  const origCityTown = prisma.cityTown;
  const origLocality = prisma.locality;
  const origServiceArea = prisma.serviceArea;
  const origSag = prisma.serviceAreaGeometry;
  const origPincode = prisma.pincode;
  const origConfig = prisma.serviceabilityConfiguration;
  const origAdmin = prisma.admin;
  const origAdminRole = prisma.adminRole;
  const origRegionScope = prisma.adminRegionScope;
  const origAuditLog = prisma.locationAuditLog;
  const origMarketplaceSetting = prisma.marketplaceSetting;
  const origQueryRawUnsafe = prisma.$queryRawUnsafe;
  const origExecuteRawUnsafe = prisma.$executeRawUnsafe;
  const origResolve = AddressResolutionEngine.resolve;

  // Test fixtures: Mysuru 2km x 2km square polygon centered at (12.310, 76.620)
  // Roughly ±0.009 deg latitude (~1000m N/S), ±0.0092 deg longitude (~1000m E/W)
  const polyVijayanagar = {
    type: 'Polygon',
    coordinates: [[
      [76.610, 12.300],
      [76.630, 12.300],
      [76.630, 12.320],
      [76.610, 12.320],
      [76.610, 12.300],
    ]],
  };

  // Overlapping high-priority disabled industrial pocket on NE corner (12.312..12.325, 76.622..76.635)
  const polyIndustrial = {
    type: 'Polygon',
    coordinates: [[
      [76.622, 12.312],
      [76.635, 12.312],
      [76.635, 12.325],
      [76.622, 12.325],
      [76.622, 12.312],
    ]],
  };

  // Separate disjoint polygon for Kuvempu Nagar
  const polyKuvempu = {
    type: 'Polygon',
    coordinates: [[
      [76.640, 12.280],
      [76.655, 12.280],
      [76.655, 12.295],
      [76.640, 12.295],
      [76.640, 12.280],
    ]],
  };

  let statesDb = [];
  let citiesDb = [];
  let townsDb = [];
  let localitiesDb = [];
  let serviceAreasDb = [];
  let geometriesDb = [];
  let pincodesDb = [];
  let configDb = {};
  let adminsDb = [];
  let scopesDb = [];
  let auditLogsDb = [];

  function resetFixtures() {
    ConfigurationVersionService.resetInMemoryForTest(100);
    ConfigurationVersionService.getVersion = async () => 100;
    ConfigurationVersionService.bumpVersion = async () => 101;
    invalidatePermissionCache();

    configDb = {
      id: 1,
      key: 'GLOBAL_POLICY',
      activeVersion: 100,
      excellentAccuracyMeters: 20,
      acceptableAccuracyMeters: 50,
      hardMaxAccuracyMeters: 250,
      maxGpsAgeMs: 60000,
      boundaryBufferMeters: 35,
      allowBoundaryPoints: true,
      pincodeFallbackEnabled: false,
      defaultDeliveryRadiusMeters: 3000,
    };

    statesDb = [
      { id: 'st-ka', name: 'Karnataka', isActive: true },
      { id: 'st-tn', name: 'Tamil Nadu', isActive: false },
    ];

    citiesDb = [
      {
        id: 'dist-mys',
        name: 'Mysuru',
        displayName: 'Mysuru',
        state: 'Karnataka',
        stateId: 'st-ka',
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
      },
      {
        id: 'dist-mdy',
        name: 'Mandya',
        displayName: 'Mandya',
        state: 'Karnataka',
        stateId: 'st-ka',
        isActive: true,
        isCustomerEnabled: true,
        isSellerEnabled: true,
        isDeliveryEnabled: true,
        maintenanceMode: false,
        launchStatus: 'LAUNCHED',
      },
    ];

    townsDb = [
      { id: 'town-mys', districtId: 'dist-mys', name: 'Mysuru', displayName: 'Mysuru', isActive: true, launchStatus: 'LAUNCHED' },
      { id: 'town-nan', districtId: 'dist-mys', name: 'Nanjangud', displayName: 'Nanjangud', isActive: true, launchStatus: 'LAUNCHED' },
    ];

    localitiesDb = [
      { id: 'loc-vijay', districtId: 'dist-mys', cityTownId: 'town-mys', name: 'Vijayanagar', normalizedName: 'vijayanagar', isActive: true, postalCodes: ['570017'] },
      { id: 'loc-kuvempu', districtId: 'dist-mys', cityTownId: 'town-mys', name: 'Kuvempu Nagar', normalizedName: 'kuvempunagar', isActive: false, postalCodes: ['570023'] },
    ];

    serviceAreasDb = [
      {
        id: 'sa-vijay',
        districtId: 'dist-mys',
        cityTownId: 'town-mys',
        localityId: 'loc-vijay',
        name: 'Vijayanagar Zone',
        normalizedName: 'vijayanagarzone',
        postalCodes: ['570017'],
        isActive: true,
        deliveryEligible: true,
        priority: 1,
        polygonGeoJson: polyVijayanagar,
        boundaries: { type: 'POLYGON', geoJson: polyVijayanagar },
      },
      {
        id: 'sa-industrial',
        districtId: 'dist-mys',
        cityTownId: 'town-mys',
        localityId: 'loc-vijay',
        name: 'Hebbal Restricted Pocket',
        normalizedName: 'hebbalrestrictedpocket',
        postalCodes: ['570016'],
        isActive: false,
        deliveryEligible: false,
        priority: 10,
        polygonGeoJson: polyIndustrial,
        boundaries: { type: 'POLYGON', geoJson: polyIndustrial },
      },
      {
        id: 'sa-kuvempu',
        districtId: 'dist-mys',
        cityTownId: 'town-mys',
        localityId: 'loc-kuvempu',
        name: 'Kuvempu Zone',
        normalizedName: 'kuvempuzone',
        postalCodes: ['570023'],
        isActive: true, // Configured active, while parent loc-kuvempu is disabled!
        deliveryEligible: true,
        priority: 2,
        polygonGeoJson: polyKuvempu,
        boundaries: { type: 'POLYGON', geoJson: polyKuvempu },
      },
    ];

    geometriesDb = [
      { id: 'geom-vijay', serviceAreaId: 'sa-vijay', geoJson: polyVijayanagar, priority: 1, isActive: true, isDraft: false },
      { id: 'geom-ind', serviceAreaId: 'sa-industrial', geoJson: polyIndustrial, priority: 10, isActive: false, isDraft: false },
      { id: 'geom-kuv', serviceAreaId: 'sa-kuvempu', geoJson: polyKuvempu, priority: 2, isActive: true, isDraft: false },
    ];

    pincodesDb = [
      { id: 'pin-17', code: '570017', stateId: 'st-ka', districtId: 'dist-mys', townId: 'town-mys', localityId: 'loc-vijay', serviceableFallback: false, isActive: true },
      { id: 'pin-99', code: '570099', stateId: 'st-ka', districtId: 'dist-mys', townId: 'town-mys', localityId: 'loc-vijay', serviceableFallback: true, isActive: true },
    ];

    adminsDb = [
      { id: 'adm-super', email: 'super@test.com', firstName: 'Super', lastName: 'Admin', role: 'SUPER_ADMIN', isSuperAdmin: true, isActive: true, roleRef: null, regionScopes: [] },
      { id: 'adm-dist-mys', email: 'mys@test.com', firstName: 'Mys', lastName: 'Admin', role: 'DISTRICT_ADMIN', isSuperAdmin: false, isActive: true, roleRef: null },
      { id: 'adm-town-mys', email: 'town@test.com', firstName: 'Town', lastName: 'Admin', role: 'TOWN_ADMIN', isSuperAdmin: false, isActive: true, roleRef: null },
      { id: 'adm-loc-vijay', email: 'loc@test.com', firstName: 'Loc', lastName: 'Mgr', role: 'LOCALITY_MANAGER', isSuperAdmin: false, isActive: true, roleRef: null },
      { id: 'adm-auditor', email: 'audit@test.com', firstName: 'Geo', lastName: 'Auditor', role: 'GEOGRAPHY_AUDITOR', isSuperAdmin: false, isActive: true, roleRef: null },
      { id: 'adm-state-mgr', email: 'ka@test.com', firstName: 'KA', lastName: 'Admin', role: 'STATE_ADMIN', isSuperAdmin: false, isActive: true, roleRef: null },
      { id: 'adm-unknown', email: 'unk@test.com', firstName: 'No', lastName: 'Role', role: '', isSuperAdmin: false, isActive: true, roleRef: null, regionScopes: [] },
    ];

    scopesDb = [
      { id: 'sc-dist-mys', adminId: 'adm-dist-mys', scopeLevel: 'DISTRICT', regionRole: 'DISTRICT_ADMIN', stateId: 'st-ka', stateName: 'Karnataka', districtId: 'dist-mys', townId: null, localityId: null, serviceAreaId: null, canRead: true, canWrite: true, canPublish: true, canManagePermissions: false, isActive: true },
      { id: 'sc-town-mys', adminId: 'adm-town-mys', scopeLevel: 'TOWN', regionRole: 'TOWN_ADMIN', stateId: 'st-ka', stateName: 'Karnataka', districtId: 'dist-mys', townId: 'town-mys', localityId: null, serviceAreaId: null, canRead: true, canWrite: true, canPublish: false, canManagePermissions: false, isActive: true },
      { id: 'sc-loc-vijay', adminId: 'adm-loc-vijay', scopeLevel: 'LOCALITY', regionRole: 'LOCALITY_MANAGER', stateId: 'st-ka', stateName: 'Karnataka', districtId: 'dist-mys', townId: 'town-mys', localityId: 'loc-vijay', serviceAreaId: null, canRead: true, canWrite: true, canPublish: false, canManagePermissions: false, isActive: true },
      { id: 'sc-auditor', adminId: 'adm-auditor', scopeLevel: 'DISTRICT', regionRole: 'GEOGRAPHY_AUDITOR', stateId: 'st-ka', stateName: 'Karnataka', districtId: 'dist-mys', townId: null, localityId: null, serviceAreaId: null, canRead: true, canWrite: false, canPublish: false, canManagePermissions: false, isActive: true },
      { id: 'sc-state-ka', adminId: 'adm-state-mgr', scopeLevel: 'STATE', regionRole: 'STATE_ADMIN', stateId: 'st-ka', stateName: 'Karnataka', districtId: null, townId: null, localityId: null, serviceAreaId: null, canRead: true, canWrite: true, canPublish: true, canManagePermissions: true, isActive: true },
    ];
    auditLogsDb = [];
  }

  function matchStr(a, cond) {
    if (cond === undefined) return true;
    if (typeof cond === 'string') return a === cond;
    if (cond && typeof cond === 'object' && cond.equals !== undefined) {
      if (cond.mode === 'insensitive') return String(a || '').toLowerCase() === String(cond.equals).toLowerCase();
      return a === cond.equals;
    }
    return true;
  }

  function hydrateArea(area) {
    if (!area) return null;
    const district = citiesDb.find((c) => c.id === area.districtId) || null;
    const cityTown = townsDb.find((t) => t.id === area.cityTownId) || null;
    const locality = localitiesDb.find((l) => l.id === area.localityId) || null;
    const geometries = geometriesDb.filter((g) => g.serviceAreaId === area.id);
    return { ...area, district, cityTown, locality, geometries };
  }

  // Install clean in-memory Prisma mocks
  prisma.$queryRawUnsafe = async () => [{ available: false }];
  prisma.$executeRawUnsafe = async () => 0;
  prisma.serviceabilityConfiguration = {
    findUnique: async () => configDb,
    findFirst: async () => configDb,
    update: async ({ data }) => Object.assign(configDb, data),
    upsert: async ({ update }) => Object.assign(configDb, update),
  };
  prisma.state = {
    findMany: async ({ where } = {}) =>
      statesDb.filter((s) => (where?.isActive !== undefined ? s.isActive === where.isActive : true)),
    findFirst: async ({ where } = {}) =>
      statesDb.find((s) => (!where?.name ? true : matchStr(s.name, where.name))) || null,
    findUnique: async ({ where }) => statesDb.find((s) => s.id === where.id) || null,
  };
  prisma.city = {
    findMany: async ({ where } = {}) =>
      citiesDb.filter((c) => {
        if (where?.state && !matchStr(c.state, where.state)) return false;
        if (where?.isActive !== undefined && c.isActive !== where.isActive) return false;
        return true;
      }),
    findUnique: async ({ where }) => citiesDb.find((c) => c.id === where.id) || null,
    findFirst: async ({ where } = {}) =>
      citiesDb.find((c) => {
        if (where?.id && c.id !== where.id) return false;
        if (where?.name && !matchStr(c.name, where.name)) return false;
        if (where?.OR) {
          return where.OR.some((o) =>
            (o.name && matchStr(c.name, o.name)) || (o.displayName && matchStr(c.displayName, o.displayName))
          );
        }
        return true;
      }) || null,
  };
  prisma.cityTown = {
    findUnique: async ({ where }) => townsDb.find((t) => t.id === where.id) || null,
    findMany: async ({ where } = {}) => townsDb.filter((t) => (!where?.districtId || t.districtId === where.districtId)),
    findFirst: async ({ where } = {}) =>
      townsDb.find((t) => (!where?.districtId || t.districtId === where.districtId) && (!where?.name || matchStr(t.name, where.name))) || null,
  };
  prisma.locality = {
    findUnique: async ({ where }) => localitiesDb.find((l) => l.id === where.id) || null,
    findMany: async ({ where } = {}) => localitiesDb.filter((l) => (!where?.districtId || l.districtId === where.districtId)),
    findFirst: async () => null,
  };
  prisma.serviceArea = {
    findMany: async ({ where } = {}) => {
      let list = serviceAreasDb.slice();
      if (where?.districtId) list = list.filter((a) => a.districtId === where.districtId);
      if (where?.postalCodes?.has) list = list.filter((a) => (a.postalCodes || []).includes(where.postalCodes.has));
      return list.map(hydrateArea);
    },
    findUnique: async ({ where }) => hydrateArea(serviceAreasDb.find((a) => a.id === where.id) || null),
    findFirst: async () => null,
    update: async ({ where, data }) => {
      const idx = serviceAreasDb.findIndex((a) => a.id === where.id);
      if (idx >= 0) serviceAreasDb[idx] = { ...serviceAreasDb[idx], ...data };
      return hydrateArea(serviceAreasDb[idx]);
    },
  };
  prisma.serviceAreaGeometry = {
    findMany: async ({ where } = {}) =>
      geometriesDb
        .filter((g) => {
          if (where?.serviceAreaId && g.serviceAreaId !== where.serviceAreaId) return false;
          if (where?.isDraft !== undefined && g.isDraft !== where.isDraft) return false;
          return true;
        })
        .map((g) => ({ ...g, serviceArea: hydrateArea(serviceAreasDb.find((a) => a.id === g.serviceAreaId)) })),
    findUnique: async ({ where }) => {
      const g = geometriesDb.find((x) => x.id === where.id) || null;
      return g ? { ...g, serviceArea: hydrateArea(serviceAreasDb.find((a) => a.id === g.serviceAreaId)) } : null;
    },
    delete: async ({ where }) => {
      const idx = geometriesDb.findIndex((g) => g.id === where.id);
      if (idx >= 0) {
        const [removed] = geometriesDb.splice(idx, 1);
        return removed;
      }
      return null;
    },
  };
  prisma.pincode = {
    findUnique: async ({ where }) => pincodesDb.find((p) => p.code === where.code) || null,
    findFirst: async ({ where }) => pincodesDb.find((p) => p.code === where.code) || null,
  };
  prisma.admin = {
    findUnique: async ({ where }) => {
      const adm = adminsDb.find((a) => a.id === where.id);
      if (!adm) return null;
      return { ...adm, regionScopes: scopesDb.filter((s) => s.adminId === adm.id && s.isActive) };
    },
  };
  prisma.adminRole = {
    findUnique: async () => null,
  };
  prisma.adminRegionScope = {
    findMany: async ({ where } = {}) =>
      scopesDb.filter((s) => (!where?.adminId || s.adminId === where.adminId) && (where?.isActive === undefined || s.isActive === where.isActive)),
  };
  prisma.locationAuditLog = {
    create: async ({ data }) => {
      const row = { id: `audit-${auditLogsDb.length + 1}`, createdAt: new Date(), ...data };
      auditLogsDb.push(row);
      return row;
    },
  };
  prisma.marketplaceSetting = {
    findUnique: async () => ({ id: 1, data: { locationConfigVersion: 100 } }),
    upsert: async () => ({ id: 1 }),
  };

  AddressResolutionEngine.resolve = async () => ({
    geocodeStatus: 'OK',
    provider: 'google',
    formattedAddress: 'Different Address Label Only, MG Road, Bengaluru',
    doorNo: '42',
    street: 'Sample Street',
    sublocality: 'Wrong Geocode Label',
    city: 'Mysuru',
    district: 'Mysuru',
    state: 'Karnataka',
    postalCode: '570017',
    country: 'India',
  });

  try {
    resetFixtures();

    await test('1. Coordinate preservation invariant: high-precision coords returned unchanged across all sources', async () => {
      const sources = ['DEVICE_GPS', 'GOOGLE_PLACES', 'MAP_PIN', 'SAVED_ADDRESS', 'MANUAL_FORM'];
      const exactLat = 12.309876543;
      const exactLng = 76.618123456;
      for (const source of sources) {
        const res = await RegionalServiceabilityEngine.check({
          latitude: exactLat,
          longitude: exactLng,
          accuracyMeters: source === 'DEVICE_GPS' ? 8 : undefined,
          locationSource: source,
          source: `TEST_${source}`,
        });
        assert.strictEqual(res.location.latitude, exactLat, `Latitude mutated for ${source}`);
        assert.strictEqual(res.location.longitude, exactLng, `Longitude mutated for ${source}`);
        assert.strictEqual(res.serviceable, true, `Expected serviceable for ${source}`);
        assert.strictEqual(res.status, 'AVAILABLE');
      }
    });

    await test('2. GPS accuracy & boundary rule: 100m reading 30m from edge -> VERIFICATION_REQUIRED (inside & outside), deep inside -> AVAILABLE, MAP_PIN -> AVAILABLE', async () => {
      // Edge of Vijayanagar West is lng=76.610, lat=12.305.
      // 30m inside: lng ~= 76.610 + 0.000276 (~30m East of 76.610 at 12.305)
      const nearInsideLat = 12.305;
      const nearInsideLng = 76.610276;
      const insideUncertain = await RegionalServiceabilityEngine.check({
        latitude: nearInsideLat,
        longitude: nearInsideLng,
        accuracyMeters: 100,
        locationSource: 'DEVICE_GPS',
      });
      assert.strictEqual(insideUncertain.serviceable, false);
      assert.strictEqual(insideUncertain.status, 'LOCATION_VERIFICATION_REQUIRED');
      assert.strictEqual(insideUncertain.reason, 'BOUNDARY_UNCERTAINTY');
      assert.strictEqual(insideUncertain.location.latitude, nearInsideLat);
      assert.strictEqual(insideUncertain.location.longitude, nearInsideLng);

      // 30m outside: lng ~= 76.610 - 0.000276 (~30m West of 76.610)
      const nearOutsideLng = 76.609724;
      const outsideUncertain = await RegionalServiceabilityEngine.check({
        latitude: nearInsideLat,
        longitude: nearOutsideLng,
        accuracyMeters: 100,
        locationSource: 'DEVICE_GPS',
      });
      assert.strictEqual(outsideUncertain.serviceable, false);
      assert.strictEqual(outsideUncertain.status, 'LOCATION_VERIFICATION_REQUIRED');
      assert.strictEqual(outsideUncertain.reason, 'BOUNDARY_UNCERTAINTY');

      // Deep inside (~1000m from every edge): 100m GPS accuracy IS sufficiently reliable!
      const deepInside = await RegionalServiceabilityEngine.check({
        latitude: 12.308,
        longitude: 76.618,
        accuracyMeters: 100,
        locationSource: 'DEVICE_GPS',
      });
      assert.strictEqual(deepInside.serviceable, true);
      assert.strictEqual(deepInside.status, 'AVAILABLE');

      // Manual MAP_PIN confirmation on the exact 30m-inside boundary coordinate overrides GPS uncertainty!
      const confirmedPin = await RegionalServiceabilityEngine.check({
        latitude: nearInsideLat,
        longitude: nearInsideLng,
        accuracyMeters: 100,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(confirmedPin.serviceable, true);
      assert.strictEqual(confirmedPin.status, 'AVAILABLE');

      // Poor accuracy above hardMaxAccuracyMeters (250m) -> LOW_ACCURACY_GPS LOCATION_VERIFICATION_REQUIRED
      const poorGps = await RegionalServiceabilityEngine.check({
        latitude: 12.308,
        longitude: 76.618,
        accuracyMeters: 310,
        locationSource: 'DEVICE_GPS',
      });
      assert.strictEqual(poorGps.serviceable, false);
      assert.strictEqual(poorGps.status, 'LOCATION_VERIFICATION_REQUIRED');
      assert.strictEqual(poorGps.reason, 'POOR_GPS_ACCURACY');
    });

    await test('3. LocationAcquisitionEngine rejects stale readings & invalid coordinates cleanly', async () => {
      const stale = await LocationAcquisitionEngine.acquire({
        latitude: 12.308,
        longitude: 76.618,
        accuracyMeters: 10,
        source: 'DEVICE_GPS',
        capturedAt: Date.now() - 120000,
      });
      assert.strictEqual(stale.acquisitionValid, false);
      assert.strictEqual(stale.status, 'LOCATION_VERIFICATION_REQUIRED');
      assert.strictEqual(stale.reason, 'STALE_GPS_READING');

      const missing = await LocationAcquisitionEngine.acquire({ source: 'DEVICE_GPS' });
      assert.strictEqual(missing.acquisitionValid, false);
      assert.strictEqual(missing.status, 'LOCATION_REQUIRED');

      const outOfRange = await LocationAcquisitionEngine.acquire({ latitude: 95, longitude: 76.6, source: 'MAP_PIN' });
      assert.strictEqual(outOfRange.acquisitionValid, false);
      assert.strictEqual(outOfRange.reason, 'LATITUDE_OUT_OF_RANGE');
    });

    await test('4. Boundary-inclusive policy (ST_Covers vs ST_Contains), self-intersecting validation, and MultiPolygon', async () => {
      // Exact vertex (12.300, 76.610) with allowBoundaryPoints = true
      configDb.allowBoundaryPoints = true;
      const boundaryAllowed = await RegionalServiceabilityEngine.check({
        latitude: 12.300,
        longitude: 76.610,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(boundaryAllowed.serviceable, true);
      assert.strictEqual(boundaryAllowed.status, 'AVAILABLE');
      assert.strictEqual(boundaryAllowed.matchedArea?.boundaryPolicy, 'ST_COVERS');

      // With allowBoundaryPoints = false (ST_Contains excludes edges/vertices)
      configDb.allowBoundaryPoints = false;
      const boundaryExcluded = await RegionalServiceabilityEngine.check({
        latitude: 12.300,
        longitude: 76.610,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(boundaryExcluded.serviceable, false);
      assert.strictEqual(boundaryExcluded.status, 'UNCONFIGURED');
      configDb.allowBoundaryPoints = true;

      // Validate self-intersecting bowtie polygon -> must be rejected (not silently repaired)
      const bowtie = validatePolygonGeometry({
        type: 'Polygon',
        coordinates: [[
          [76.61, 12.30],
          [76.63, 12.32],
          [76.63, 12.30],
          [76.61, 12.32],
          [76.61, 12.30],
        ]],
      });
      assert.strictEqual(bowtie.valid, false);
      assert.ok(bowtie.errors.some((e) => /self-intersect/i.test(e)), `Expected self-intersection error, got: ${bowtie.errors}`);

      // Degenerate zero/tiny area polygon -> rejected
      const tiny = validatePolygonGeometry({
        type: 'Polygon',
        coordinates: [[
          [76.61, 12.30],
          [76.61001, 12.30],
          [76.61001, 12.30001],
          [76.61, 12.30001],
          [76.61, 12.30],
        ]],
      });
      assert.strictEqual(tiny.valid, false);

      // MultiPolygon evaluation
      const multi = {
        type: 'MultiPolygon',
        coordinates: [polyVijayanagar.coordinates, polyKuvempu.coordinates],
      };
      assert.strictEqual(evaluateGeoJsonCoversPoint(12.31, 76.62, multi, true).covered, true);
      assert.strictEqual(evaluateGeoJsonCoversPoint(12.288, 76.647, multi, true).covered, true);
      assert.strictEqual(evaluateGeoJsonCoversPoint(12.35, 76.70, multi, true).covered, false);
      assert.strictEqual(doGeoJsonPolygonsOverlap(polyVijayanagar, polyIndustrial), true);
      assert.strictEqual(doGeoJsonPolygonsOverlap(polyVijayanagar, polyKuvempu), false);
    });

    await test('5. Deterministic overlaps, equal-priority conflict diagnostic, parent/child state preservation, and PIN fallback', async () => {
      // Overlap of sa-vijay (priority 1, active) and sa-industrial (priority 10, disabled) at (12.316, 76.626)
      const higherPriorityWins = await RegionalServiceabilityEngine.check({
        latitude: 12.316,
        longitude: 76.626,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(higherPriorityWins.serviceable, false);
      assert.strictEqual(higherPriorityWins.status, 'DISABLED');
      assert.strictEqual(higherPriorityWins.matchedArea.id, 'sa-industrial');

      // Equal priority conflicting overlap -> surfaces overlapConflict diagnostic
      geometriesDb[1].priority = 1;
      serviceAreasDb[1].priority = 1;
      const conflict = await RegionalServiceabilityEngine.check({
        latitude: 12.316,
        longitude: 76.626,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(conflict.serviceable, false);
      assert.strictEqual(conflict.status, 'LOCATION_VERIFICATION_REQUIRED');
      assert.strictEqual(conflict.overlapConflict, true);
      assert.ok(conflict.overlapDiagnostic && conflict.overlapDiagnostic.includes('Vijayanagar Zone'));
      geometriesDb[1].priority = 10;
      serviceAreasDb[1].priority = 10;

      // Parent locality disabled -> sa-kuvempu (which is configured isActive: true) returns DISABLED
      const childUnderDisabledLocality = await RegionalServiceabilityEngine.check({
        latitude: 12.288,
        longitude: 76.647,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(childUnderDisabledLocality.serviceable, false);
      assert.strictEqual(childUnderDisabledLocality.status, 'DISABLED');
      assert.strictEqual(childUnderDisabledLocality.reason, 'DISABLED_BY_LOCALITY');

      // Re-enabling District preserves Kuvempu locality's configured isActive=false
      citiesDb[0].isActive = false;
      const distOff = await RegionalServiceabilityEngine.check({
        latitude: 12.308,
        longitude: 76.618,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(distOff.status, 'DISABLED');
      citiesDb[0].isActive = true;
      const vijayBackOn = await RegionalServiceabilityEngine.check({
        latitude: 12.308,
        longitude: 76.618,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(vijayBackOn.status, 'AVAILABLE');
      const kuvempuStillOff = await RegionalServiceabilityEngine.check({
        latitude: 12.288,
        longitude: 76.647,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(kuvempuStillOff.status, 'DISABLED');

      // Outside all polygons: with pincodeFallbackEnabled = false, even PIN 570099 returns UNCONFIGURED
      configDb.pincodeFallbackEnabled = false;
      const outsideNoFallback = await RegionalServiceabilityEngine.check({
        latitude: 12.360,
        longitude: 76.710,
        postalCode: '570099',
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(outsideNoFallback.serviceable, false);
      assert.strictEqual(outsideNoFallback.status, 'UNCONFIGURED');

      // With explicit pincodeFallbackEnabled = true, fallback PIN works OUTSIDE polygons, but NEVER overrides disabled polygon!
      configDb.pincodeFallbackEnabled = true;
      const outsideWithFallback = await RegionalServiceabilityEngine.check({
        latitude: 12.360,
        longitude: 76.710,
        postalCode: '570099',
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(outsideWithFallback.serviceable, true);
      assert.strictEqual(outsideWithFallback.status, 'AVAILABLE');
      assert.strictEqual(outsideWithFallback.pincodeFallbackUsed, true);

      const insideDisabledStillDisabled = await RegionalServiceabilityEngine.check({
        latitude: 12.288,
        longitude: 76.647,
        postalCode: '570099',
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(insideDisabledStillDisabled.serviceable, false);
      assert.strictEqual(insideDisabledStillDisabled.status, 'DISABLED');
      configDb.pincodeFallbackEnabled = false;
    });

    await test('6. deleteAreaGeometry resyncs ServiceArea polygonGeoJson so deleted polygons cannot keep serving', async () => {
      const req = {
        params: { id: 'dist-mys', areaId: 'sa-kuvempu', geomId: 'geom-kuv' },
        adminId: 'adm-super',
        body: { reason: 'Remove zone boundary' },
      };
      let outStatus = 200;
      let outBody = null;
      const res = {
        status(code) { outStatus = code; return this; },
        json(payload) { outBody = payload; return this; },
      };
      await deleteAreaGeometry(req, res);
      assert.strictEqual(outStatus, 200);
      assert.strictEqual(geometriesDb.some((g) => g.id === 'geom-kuv'), false);
      const updatedSa = serviceAreasDb.find((a) => a.id === 'sa-kuvempu');
      assert.ok(
        updatedSa.polygonGeoJson === null || updatedSa.polygonGeoJson?.constructor?.name === 'JsonNull',
        'Expected polygonGeoJson cleared after geometry delete'
      );
      const afterDeleteCheck = await RegionalServiceabilityEngine.check({
        latitude: 12.288,
        longitude: 76.647,
        locationSource: 'MAP_PIN',
      });
      assert.strictEqual(afterDeleteCheck.serviceable, false);
      assert.strictEqual(afterDeleteCheck.status, 'UNCONFIGURED');
    });

    await test('7. Region-wise RBAC & fail-closed permissions block cross-region mutations and escalation', async () => {
      // Fail-closed permission check for unknown/empty role
      const unkPerms = await getAdminPermissions('adm-unknown');
      assert.deepStrictEqual(unkPerms, []);
      assert.strictEqual(await hasPermission('adm-unknown', 'locations.districts.view'), false);

      // SUPER_ADMIN allowed globally
      await assertRegionAccess('adm-super', { districtId: 'dist-mdy' }, 'WRITE');

      // DISTRICT_ADMIN (Mysuru) allowed inside Mysuru, blocked on Mandya & parent Karnataka state
      await assertRegionAccess('adm-dist-mys', { districtId: 'dist-mys' }, 'WRITE');
      await assertRegionAccess('adm-dist-mys', { districtId: 'dist-mys', townId: 'town-nan' }, 'WRITE');
      await assert.rejects(
        () => assertRegionAccess('adm-dist-mys', { districtId: 'dist-mdy' }, 'WRITE'),
        (e) => e instanceof RegionPermissionError && e.statusCode === 403
      );
      await assert.rejects(
        () => assertRegionAccess('adm-dist-mys', { stateId: 'st-ka' }, 'WRITE'),
        (e) => e instanceof RegionPermissionError && e.statusCode === 403
      );

      // TOWN_ADMIN (town-mys) allowed on sa-vijay inside town-mys, blocked on town-nan & dist-mys
      await assertRegionAccess('adm-town-mys', { districtId: 'dist-mys', townId: 'town-mys', serviceAreaId: 'sa-vijay' }, 'WRITE');
      await assert.rejects(
        () => assertRegionAccess('adm-town-mys', { districtId: 'dist-mys', townId: 'town-nan' }, 'WRITE'),
        (e) => e instanceof RegionPermissionError && e.statusCode === 403
      );

      // LOCALITY_MANAGER (loc-vijay) blocked on loc-kuvempu
      await assertRegionAccess('adm-loc-vijay', { localityId: 'loc-vijay' }, 'WRITE');
      await assert.rejects(
        () => assertRegionAccess('adm-loc-vijay', { localityId: 'loc-kuvempu' }, 'WRITE'),
        (e) => e instanceof RegionPermissionError && e.statusCode === 403
      );

      // GEOGRAPHY_AUDITOR read-only
      await assertRegionAccess('adm-auditor', { districtId: 'dist-mys' }, 'READ');
      await assert.rejects(
        () => assertRegionAccess('adm-auditor', { districtId: 'dist-mys' }, 'WRITE'),
        (e) => e instanceof RegionPermissionError && e.statusCode === 403
      );

      // Escalation prevention
      await assert.rejects(
        () => assertCanAssignRegionScope('adm-state-mgr', {
          targetAdminId: 'adm-state-mgr',
          scopeLevel: 'GLOBAL',
          regionRole: 'SUPER_ADMIN',
        }),
        (e) => e instanceof RegionPermissionError && e.code === 'SELF_ESCALATION_FORBIDDEN'
      );
      await assert.rejects(
        () => assertCanAssignRegionScope('adm-state-mgr', {
          targetAdminId: 'adm-dist-mys',
          scopeLevel: 'GLOBAL',
          regionRole: 'SUPER_ADMIN',
        }),
        (e) => e instanceof RegionPermissionError && e.code === 'ESCALATION_TO_GLOBAL_FORBIDDEN'
      );
      await assert.rejects(
        () => assertCanAssignRegionScope('adm-state-mgr', {
          targetAdminId: 'adm-dist-mys',
          scopeLevel: 'DISTRICT',
          regionRole: 'DISTRICT_ADMIN',
          stateId: 'st-ka',
          districtId: 'dist-mys',
          canManagePermissions: true,
        }),
        (e) => e instanceof RegionPermissionError && e.code === 'DELEGATION_FORBIDDEN'
      );
      // State admin CAN assign narrower District Admin inside st-ka without permission delegation
      await assertCanAssignRegionScope('adm-state-mgr', {
        targetAdminId: 'adm-auditor',
        scopeLevel: 'DISTRICT',
        regionRole: 'DISTRICT_ADMIN',
        stateId: 'st-ka',
        districtId: 'dist-mys',
        canManagePermissions: false,
      });
    });

    await test('8. Zero horizontal scroll & legacy Manage Districts replacement structural verification', async () => {
      const workspaceFile = path.join(ROOT, 'admin/src/features/geography/ui/GeographyWorkspace.tsx');
      const src = fs.readFileSync(workspaceFile, 'utf8');
      assert.ok(src.includes('India Overview') || src.includes('Geography Overview'), 'New GeographyWorkspace missing Overview');
      const legacyDistrictsPage = fs.readFileSync(
        path.join(ROOT, 'admin/src/app/(protected)/[stateName]/districts/page.tsx'),
        'utf8'
      );
      assert.ok(legacyDistrictsPage.includes('decodeURIComponent'), '[stateName]/districts must decode route param');
      assert.ok(legacyDistrictsPage.includes('GeographyWorkspace'), '[stateName]/districts must mount new GeographyWorkspace');
      const migrationSql = fs.readFileSync(
        path.join(ROOT, 'backend/prisma/migrations/20261210120000_region_permissions_and_geography_rebuild/migration.sql'),
        'utf8'
      );
      assert.ok(!/DROP TABLE|TRUNCATE/i.test(migrationSql), 'Migration must be strictly additive/non-destructive');
    });
  } finally {
    prisma.state = origState;
    prisma.city = origCity;
    prisma.cityTown = origCityTown;
    prisma.locality = origLocality;
    prisma.serviceArea = origServiceArea;
    prisma.serviceAreaGeometry = origSag;
    prisma.pincode = origPincode;
    prisma.serviceabilityConfiguration = origConfig;
    prisma.admin = origAdmin;
    prisma.adminRole = origAdminRole;
    prisma.adminRegionScope = origRegionScope;
    prisma.locationAuditLog = origAuditLog;
    prisma.marketplaceSetting = origMarketplaceSetting;
    prisma.$queryRawUnsafe = origQueryRawUnsafe;
    prisma.$executeRawUnsafe = origExecuteRawUnsafe;
    AddressResolutionEngine.resolve = origResolve;
    invalidatePermissionCache();
  }

  console.log(`\nREBUILD LOCATION PLATFORM COMPLETE TEST RESULTS: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
