/**
 * Comprehensive Phase 12 Test Suite: Complete Rebuild of District & Geographic Serviceability
 *
 * Tests all 20 required scenarios across SpatialService, LocationRequestService,
 * ServiceabilityService, LocationConfigService, sharedLocationController,
 * districtDetailController, locationRequestController, and DeliveryLocationService.
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

async function runTests() {
  console.log("================================================================================");
  console.log("RUNNING TEST SUITE: Geographic Serviceability Architecture Rebuild (20 Tests)");
  console.log("================================================================================\n");

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`[PASS] #${total}: ${name}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] #${total}: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  const distRoot = path.resolve(__dirname, "../dist");
  const { prisma } = await import(pathToFileURL(path.join(distRoot, "src/config/prisma.js")).href);
  const { ServiceabilityService } = await import(
    pathToFileURL(path.join(distRoot, "src/services/location/serviceability.service.js")).href
  );
  const { LocationConfigService } = await import(
    pathToFileURL(path.join(distRoot, "src/services/location/locationConfig.service.js")).href
  );
  const { LocationRequestService } = await import(
    pathToFileURL(path.join(distRoot, "src/services/location/locationRequest.service.js")).href
  );
  const { DeliveryLocationService } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/delivery/services/deliveryLocation.service.js")).href
  );
  const { DeliverySettingsService } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/delivery/services/deliverySettings.service.js")).href
  );
  const { checkCanonicalServiceability, getLocationConfigVersion } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/general/controllers/sharedLocationController.js")).href
  );
  const {
    createServiceArea,
    updateServiceArea,
    toggleDistrictMaster,
    updateCityTown,
    updateLocality,
    diagnoseCoverage,
  } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/admin/controllers/districtDetailController.js")).href
  );
  const {
    listLocationRequests,
    createServiceAreaFromRequest,
    assignRequestToServiceArea,
    dismissDuplicateRequests,
  } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/admin/controllers/locationRequestController.js")).href
  );

  // Stub external operational coverage query in DeliverySettingsService
  const origGetOperationalCoverage = DeliverySettingsService.getOperationalDeliveryCoverage;
  DeliverySettingsService.getOperationalDeliveryCoverage = async () => ({
    primaryActiveCity: "Mysuru",
    totalOperationalDistricts: 1,
    activeLocations: [{ id: "dist-mysuru", name: "Mysuru", state: "Karnataka" }],
  });

  // In-memory stateful Prisma harness
  const store = {
    states: [],
    cities: [],
    cityTowns: [],
    localities: [],
    serviceAreas: [],
    locationRequests: [],
    auditLogs: [],
    admins: [{ id: "adm-1", name: "Admin Test", email: "admin@atlasbasket.in", role: "SUPER_ADMIN", isActive: true, isSuperAdmin: true, regionScopes: [] }],
    settings: [{ id: 1, data: { locationConfigVersion: 1 } }],
  };

  let seq = 1;
  const nextId = (prefix) => `${prefix}-${seq++}`;

  function matchWhere(row, where) {
    if (!where) return true;
    if (where.OR) {
      if (!where.OR.some((sub) => matchWhere(row, sub))) return false;
    }
    if (where.AND) {
      if (!where.AND.every((sub) => matchWhere(row, sub))) return false;
    }
    for (const [key, val] of Object.entries(where)) {
      if (key === "OR" || key === "AND") continue;
      if (val && typeof val === "object" && !Array.isArray(val) && !(val instanceof Date)) {
        if ("equals" in val) {
          const mode = val.mode;
          const a = row[key];
          const b = val.equals;
          if (mode === "insensitive") {
            if (String(a || "").toLowerCase() !== String(b || "").toLowerCase()) return false;
          } else if (a !== b) return false;
        }
        if ("in" in val) {
          if (!val.in.includes(row[key])) return false;
        }
        if ("not" in val) {
          if (row[key] === val.not) return false;
        }
        if ("has" in val) {
          if (!Array.isArray(row[key]) || !row[key].includes(val.has)) return false;
        }
        if ("gte" in val) {
          if (row[key] === null || row[key] === undefined || new Date(row[key]) < new Date(val.gte)) return false;
        }
        if ("lte" in val) {
          if (row[key] === null || row[key] === undefined || new Date(row[key]) > new Date(val.lte)) return false;
        }
      } else {
        if (row[key] !== val) return false;
      }
    }
    return true;
  }

  function applySelectOrInclude(row, tableName, args) {
    if (!row) return null;
    const copy = { ...row };
    if (args?.include) {
      if (tableName === "city" && args.include.cityTowns) {
        copy.cityTowns = store.cityTowns.filter((t) => t.districtId === row.id);
      }
      if (tableName === "city" && args.include.serviceAreas) {
        copy.serviceAreas = store.serviceAreas.filter((a) => a.districtId === row.id);
      }
      if (tableName === "city" && args.include.localities) {
        copy.localities = store.localities.filter((l) => l.districtId === row.id);
      }
      if (tableName === "serviceArea" && args.include.district) {
        copy.district = store.cities.find((c) => c.id === row.districtId) || null;
      }
      if (tableName === "serviceArea" && args.include.cityTown) {
        copy.cityTown = store.cityTowns.find((t) => t.id === row.cityTownId) || null;
      }
      if (tableName === "serviceArea" && args.include.locality) {
        copy.locality = store.localities.find((l) => l.id === row.localityId) || null;
      }
      if (tableName === "locality" && args.include.district) {
        copy.district = store.cities.find((c) => c.id === row.districtId) || null;
      }
      if (tableName === "locality" && args.include.cityTown) {
        copy.cityTown = store.cityTowns.find((t) => t.id === row.cityTownId) || null;
      }
      if (tableName === "locality" && args.include._count) {
        copy._count = { serviceAreas: store.serviceAreas.filter((a) => a.localityId === row.id).length };
      }
    }
    return copy;
  }

  function makeTableMock(key, tableName) {
    return {
      findMany: async (args = {}) => {
        let rows = store[key].filter((r) => matchWhere(r, args.where));
        if (args.take) rows = rows.slice(0, args.take);
        return rows.map((r) => applySelectOrInclude(r, tableName, args));
      },
      findFirst: async (args = {}) => {
        const row = store[key].find((r) => matchWhere(r, args.where)) || null;
        return applySelectOrInclude(row, tableName, args);
      },
      findUnique: async (args = {}) => {
        const row = store[key].find((r) => matchWhere(r, args.where)) || null;
        return applySelectOrInclude(row, tableName, args);
      },
      count: async (args = {}) => store[key].filter((r) => matchWhere(r, args.where)).length,
      create: async (args) => {
        const now = new Date();
        const row = {
          id: args.data.id || nextId(tableName),
          createdAt: now,
          updatedAt: now,
          ...args.data,
        };
        store[key].push(row);
        return applySelectOrInclude(row, tableName, args);
      },
      update: async (args) => {
        const idx = store[key].findIndex((r) => matchWhere(r, args.where));
        if (idx === -1) throw new Error(`Record not found in ${key}`);
        const next = { ...store[key][idx] };
        for (const [k, v] of Object.entries(args.data || {})) {
          if (v && typeof v === "object" && "increment" in v) {
            next[k] = Number(next[k] || 0) + Number(v.increment);
          } else {
            next[k] = v;
          }
        }
        next.updatedAt = new Date();
        store[key][idx] = next;
        return applySelectOrInclude(next, tableName, args);
      },
      updateMany: async (args) => {
        let count = 0;
        store[key] = store[key].map((r) => {
          if (matchWhere(r, args.where)) {
            count++;
            return { ...r, ...args.data, updatedAt: new Date() };
          }
          return r;
        });
        return { count };
      },
      upsert: async (args) => {
        const idx = store[key].findIndex((r) => matchWhere(r, args.where));
        if (idx >= 0) {
          store[key][idx] = { ...store[key][idx], ...args.update };
          return store[key][idx];
        }
        const row = { id: nextId(tableName), ...args.create };
        store[key].push(row);
        return row;
      },
      delete: async (args) => {
        const idx = store[key].findIndex((r) => matchWhere(r, args.where));
        if (idx === -1) throw new Error("Not found");
        const [removed] = store[key].splice(idx, 1);
        return removed;
      },
      groupBy: async () => [],
    };
  }

  const origModels = {
    state: prisma.state,
    city: prisma.city,
    cityTown: prisma.cityTown,
    locality: prisma.locality,
    serviceArea: prisma.serviceArea,
    locationRequest: prisma.locationRequest,
    districtAuditLog: prisma.districtAuditLog,
    admin: prisma.admin,
    marketplaceSetting: prisma.marketplaceSetting,
    $transaction: prisma.$transaction,
  };

  Object.defineProperty(prisma, "state", { value: makeTableMock("states", "state"), configurable: true });
  Object.defineProperty(prisma, "city", { value: makeTableMock("cities", "city"), configurable: true });
  Object.defineProperty(prisma, "cityTown", { value: makeTableMock("cityTowns", "cityTown"), configurable: true });
  Object.defineProperty(prisma, "locality", { value: makeTableMock("localities", "locality"), configurable: true });
  Object.defineProperty(prisma, "serviceArea", { value: makeTableMock("serviceAreas", "serviceArea"), configurable: true });
  Object.defineProperty(prisma, "locationRequest", { value: makeTableMock("locationRequests", "locationRequest"), configurable: true });
  Object.defineProperty(prisma, "districtAuditLog", { value: makeTableMock("auditLogs", "districtAuditLog"), configurable: true });
  Object.defineProperty(prisma, "admin", { value: makeTableMock("admins", "admin"), configurable: true });
  Object.defineProperty(prisma, "marketplaceSetting", { value: makeTableMock("settings", "marketplaceSetting"), configurable: true });
  Object.defineProperty(prisma, "$transaction", {
    value: async (fnOrArray) => (typeof fnOrArray === "function" ? fnOrArray(prisma) : Promise.all(fnOrArray)),
    configurable: true,
  });

  // Seed Vivekananda Nagar, Central Mysuru, and overlapping zone scenario
  function resetStore() {
    store.states = [{ id: "state-ka", name: "Karnataka", isActive: true }];
    store.cities = [
      {
        id: "dist-mysuru",
        name: "Mysuru",
        displayName: "Mysuru",
        state: "Karnataka",
        isActive: true,
        maintenanceMode: false,
        launchStatus: "LAUNCHED",
        isCustomerEnabled: true,
        isSellerEnabled: true,
        isDeliveryEnabled: true,
        allowCustomerBrowsing: true,
        allowCustomerOrdering: true,
        allowSellerRegistration: true,
        allowShopCreation: true,
      },
    ];
    store.cityTowns = [
      {
        id: "town-mysuru",
        districtId: "dist-mysuru",
        name: "Mysuru",
        displayName: "Mysuru City",
        isActive: true,
        launchStatus: "LAUNCHED",
        displayOrder: 1,
      },
    ];
    store.localities = [
      {
        id: "loc-vivekananda",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Vivekananda Nagar",
        normalizedName: "vivekanandanagar",
        displayName: "Vivekananda Nagar",
        postalCodes: ["570023"],
        isActive: true,
      },
      {
        id: "loc-central",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Central Mysuru",
        normalizedName: "centralmysuru",
        displayName: "Central Mysuru",
        postalCodes: ["570001"],
        isActive: true,
      },
      {
        id: "loc-hebbal",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Hebbal Industrial",
        normalizedName: "hebbalindustrial",
        displayName: "Hebbal Industrial",
        postalCodes: ["570016", "570017"],
        isActive: true,
      },
    ];

    // Vivekananda Nagar square polygon: lat [12.280, 12.300], lng [76.615, 76.635]
    const vivekPoly = [
      { lat: 12.280, lng: 76.615 },
      { lat: 12.280, lng: 76.635 },
      { lat: 12.300, lng: 76.635 },
      { lat: 12.300, lng: 76.615 },
    ];
    // Central Mysuru polygon: lat [12.302, 12.320], lng [76.645, 76.665]
    const centralPoly = [
      { lat: 12.302, lng: 76.645 },
      { lat: 12.302, lng: 76.665 },
      { lat: 12.320, lng: 76.665 },
      { lat: 12.320, lng: 76.645 },
    ];
    // Disabled Hebbal Industrial polygon sharing PIN 570017: lat [12.350, 12.370], lng [76.590, 76.610]
    const hebbalPoly = [
      { lat: 12.350, lng: 76.590 },
      { lat: 12.350, lng: 76.610 },
      { lat: 12.370, lng: 76.610 },
      { lat: 12.370, lng: 76.590 },
    ];

    store.serviceAreas = [
      {
        id: "sa-vivekananda",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        localityId: "loc-vivekananda",
        name: "Vivekananda Nagar",
        slug: "vivekananda-nagar",
        postalCodes: ["570023"],
        isActive: true,
        deliveryEligible: true,
        priority: 10,
        geometryType: "POLYGON",
        minLat: 12.280,
        maxLat: 12.300,
        minLng: 76.615,
        maxLng: 76.635,
        centerLat: 12.290,
        centerLng: 76.625,
        boundaries: { polygon: vivekPoly, center: { lat: 12.290, lng: 76.625 } },
      },
      {
        id: "sa-central",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        localityId: "loc-central",
        name: "Central Mysuru",
        slug: "central-mysuru",
        postalCodes: ["570001", "570017"],
        isActive: true,
        deliveryEligible: true,
        priority: 5,
        geometryType: "POLYGON",
        minLat: 12.302,
        maxLat: 12.320,
        minLng: 76.645,
        maxLng: 76.665,
        centerLat: 12.311,
        centerLng: 76.655,
        boundaries: { polygon: centralPoly, center: { lat: 12.311, lng: 76.655 } },
      },
      {
        id: "sa-hebbal",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        localityId: "loc-hebbal",
        name: "Hebbal Industrial",
        slug: "hebbal-industrial",
        postalCodes: ["570016", "570017"],
        isActive: false,
        deliveryEligible: false,
        priority: 5,
        geometryType: "POLYGON",
        minLat: 12.350,
        maxLat: 12.370,
        minLng: 76.590,
        maxLng: 76.610,
        centerLat: 12.360,
        centerLng: 76.600,
        boundaries: { polygon: hebbalPoly, center: { lat: 12.360, lng: 76.600 } },
      },
    ];
    store.locationRequests = [];
    store.auditLogs = [];
    store.settings = [{ id: 1, data: { locationConfigVersion: 1 } }];
    LocationConfigService.resetInMemoryForTest(1);
  }

  function makeMockRes() {
    const out = { statusCode: 200, body: null, headers: {} };
    return {
      out,
      setHeader(k, v) { out.headers[k] = v; },
      status(code) { out.statusCode = code; return this; },
      json(data) { out.body = data; return this; },
    };
  }

  const origResolveCoords = ServiceabilityService.resolveCoordinates;
  // Stub reverse geocoding to avoid external Google HTTP calls during deterministic unit tests
  ServiceabilityService.resolveCoordinates = async (lat, lng) => ({
    geocodeStatus: "OK",
    state: "Karnataka",
    district: "Mysuru",
    city: "Mysuru",
    area: "Bogadi",
    locality: "Bogadi Outer",
    postalCode: "570026",
    country: "India",
    latitude: lat,
    longitude: lng,
    formattedAddress: `Pin ${lat.toFixed(4)}, ${lng.toFixed(4)}, Mysuru, Karnataka`,
  });

  // ── Execute 20 Tests ──────────────────────────────────────────────────────

  await test("1. Vivekananda Nagar, Mysuru -> enabled polygon -> AVAILABLE", async () => {
    resetStore();
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.290", lng: "76.625", locality: "Vivekananda Nagar", district: "Mysuru", state: "Karnataka" } },
      res
    );
    assert.strictEqual(res.out.body.serviceable, true);
    assert.strictEqual(res.out.body.status, "AVAILABLE");
    assert.strictEqual(res.out.body.matchedServiceArea.name, "Vivekananda Nagar");
    assert.strictEqual(res.out.body.locality, "Vivekananda Nagar");
  });

  await test("2. Vivekananda Nagar, Mysuru -> disabled polygon -> DISABLED", async () => {
    resetStore();
    store.serviceAreas[0].isActive = false;
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.290", lng: "76.625" } },
      res
    );
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
    assert.strictEqual(res.out.body.detailStatus, "SERVICE_AREA_DISABLED");
  });

  await test("3. Vivekananda Nagar -> unknown (not in ServiceArea) with valid coords -> UNCONFIGURED + records LocationRequest", async () => {
    resetStore();
    store.serviceAreas = store.serviceAreas.filter((a) => a.id !== "sa-vivekananda");
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.290", lng: "76.625", locality: "Vivekananda Nagar", district: "Mysuru", state: "Karnataka", postalCode: "570023", source: "CUSTOMER_WEB" } },
      res
    );
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "UNCONFIGURED");
    assert.strictEqual(res.out.body.unknownRequestRecorded, true);
    assert.strictEqual(store.locationRequests.length, 1);
    assert.strictEqual(store.locationRequests[0].classification, "UNCONFIGURED");
    assert.strictEqual(store.locationRequests[0].locality, "Vivekananda Nagar");
  });

  await test("4. Spelling mismatch ('Mysore', 'Vivekanand Nagar') inside enabled polygon -> AVAILABLE", async () => {
    resetStore();
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.291", lng: "76.624", district: "Mysore", locality: "Vivekanand Nagar", state: "Karnataka" } },
      res
    );
    assert.strictEqual(res.out.body.serviceable, true);
    assert.strictEqual(res.out.body.status, "AVAILABLE");
    assert.strictEqual(res.out.body.matchedServiceArea.name, "Vivekananda Nagar");
  });

  await test("5. Coordinates outside all polygons -> UNCONFIGURED (never silently falls back to Mysuru Central)", async () => {
    resetStore();
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.250", lng: "76.550", district: "Mysuru", state: "Karnataka" } },
      res
    );
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "UNCONFIGURED");
    assert.strictEqual(res.out.body.matchedServiceArea, null);
  });

  await test("6. Coordinates right on polygon boundary edge vs just outside boundary", async () => {
    resetStore();
    const onBoundary = await ServiceabilityService.checkServiceability({ lat: 12.280, lng: 76.625 });
    assert.strictEqual(onBoundary.isServiceable, true);
    assert.strictEqual(onBoundary.matchedServiceArea.name, "Vivekananda Nagar");

    const outsideBoundary = await ServiceabilityService.checkServiceability({ lat: 12.275, lng: 76.625 });
    assert.strictEqual(outsideBoundary.isServiceable, false);
    assert.strictEqual(outsideBoundary.status, "UNCONFIGURED");
  });

  await test("7. Overlapping service areas -> deterministic priority & smaller-area tie-breaker", async () => {
    resetStore();
    // Add a wider overlapping polygon over Vivekananda Nagar with lower priority (priority 2) vs narrow polygon (priority 10)
    store.serviceAreas.push({
      id: "sa-wider-polygon",
      districtId: "dist-mysuru",
      cityTownId: "town-mysuru",
      localityId: "loc-central",
      name: "South Mysuru Wide",
      postalCodes: ["570023"],
      isActive: true,
      deliveryEligible: true,
      priority: 2,
      geometryType: "POLYGON",
      centerLat: 12.290,
      centerLng: 76.625,
      boundaries: {
        polygon: [
          { lat: 12.270, lng: 76.605 },
          { lat: 12.270, lng: 76.645 },
          { lat: 12.310, lng: 76.645 },
          { lat: 12.310, lng: 76.605 },
        ],
      },
    });
    const res = makeMockRes();
    await checkCanonicalServiceability({ method: "GET", query: { lat: "12.290", lng: "76.625" } }, res);
    assert.strictEqual(res.out.body.serviceable, true);
    assert.strictEqual(res.out.body.matchedServiceArea.name, "Vivekananda Nagar");
    assert.ok(Array.isArray(res.out.body.overlappingServiceAreas) && res.out.body.overlappingServiceAreas.length === 2);
  });

  await test("8. Disabled district blocks enabled children", async () => {
    resetStore();
    store.cities[0].isActive = false;
    const res = await ServiceabilityService.checkServiceability({ lat: 12.290, lng: 76.625 });
    assert.strictEqual(res.isServiceable, false);
    assert.strictEqual(res.status, "DISABLED");
    assert.strictEqual(res.detailStatus, "DISTRICT_DISABLED");
    assert.strictEqual(res.hierarchyStatus.districtActive, false);
  });

  await test("9. Disabled town blocks enabled children", async () => {
    resetStore();
    store.cityTowns[0].isActive = false;
    const res = await ServiceabilityService.checkServiceability({ lat: 12.290, lng: 76.625 });
    assert.strictEqual(res.isServiceable, false);
    assert.strictEqual(res.status, "DISABLED");
    assert.strictEqual(res.detailStatus, "TOWN_DISABLED");
    assert.strictEqual(res.hierarchyStatus.townActive, false);
  });

  await test("10. Disabled locality blocks enabled service area polygon", async () => {
    resetStore();
    store.localities[0].isActive = false;
    const res = await ServiceabilityService.checkServiceability({ lat: 12.290, lng: 76.625 });
    assert.strictEqual(res.isServiceable, false);
    assert.strictEqual(res.status, "DISABLED");
    assert.strictEqual(res.detailStatus, "LOCALITY_DISABLED");
    assert.strictEqual(res.hierarchyStatus.localityActive, false);
  });

  await test("11. Disabled service area remains DISABLED after parent district/town/locality toggled off & back on", async () => {
    resetStore();
    await updateServiceArea(
      { params: { id: "dist-mysuru", areaId: "sa-vivekananda" }, body: { isActive: false }, adminId: "adm-1" },
      makeMockRes()
    );
    await toggleDistrictMaster({ params: { id: "dist-mysuru" }, body: { isActive: false }, adminId: "adm-1" }, makeMockRes());
    await toggleDistrictMaster({ params: { id: "dist-mysuru" }, body: { isActive: true }, adminId: "adm-1" }, makeMockRes());

    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-vivekananda").isActive, false);
    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-central").isActive, true);
  });

  await test("12. PIN code mismatch with polygon boundary (PIN matches Central, coords inside disabled Hebbal) -> Polygon wins", async () => {
    resetStore();
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.360", lng: "76.600", postalCode: "570017" } },
      res
    );
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
    assert.strictEqual(res.out.body.matchedServiceArea.name, "Hebbal Industrial");
  });

  await test("13. Admin enables disabled area -> config version increments -> immediately AVAILABLE", async () => {
    resetStore();
    store.serviceAreas[0].isActive = false;
    const before = await ServiceabilityService.checkServiceability({ lat: 12.290, lng: 76.625 });
    assert.strictEqual(before.isServiceable, false);

    const v1 = before.configurationVersion;
    await updateServiceArea(
      { params: { id: "dist-mysuru", areaId: "sa-vivekananda" }, body: { isActive: true, reason: "Launch open" }, adminId: "adm-1" },
      makeMockRes()
    );
    const after = await ServiceabilityService.checkServiceability({ lat: 12.290, lng: 76.625 });
    assert.strictEqual(after.isServiceable, true);
    assert.ok(after.configurationVersion > v1);
  });

  await test("14. Admin disables enabled area -> immediately returns DISABLED", async () => {
    resetStore();
    await updateServiceArea(
      { params: { id: "dist-mysuru", areaId: "sa-vivekananda" }, body: { isActive: false, reason: "Temporary pause" }, adminId: "adm-1" },
      makeMockRes()
    );
    const res = makeMockRes();
    await checkCanonicalServiceability({ method: "GET", query: { lat: "12.290", lng: "76.625" } }, res);
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
  });

  await test("15. Customer canonical check response sets no-store header & complete structured metadata for refresh persistence", async () => {
    resetStore();
    const res = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.290", lng: "76.625", role: "CUSTOMER" } },
      res
    );
    assert.strictEqual(res.out.headers["Cache-Control"], "no-store, max-age=0");
    assert.ok(res.out.body.coordinates && res.out.body.coordinates.lat === 12.29);
    assert.ok(res.out.body.matchedServiceArea && res.out.body.matchedServiceArea.id === "sa-vivekananda");
    assert.ok(typeof res.out.body.configurationVersion === "number");
  });

  await test("16. Seller address coordinate check evaluates SELLER role rules accurately", async () => {
    resetStore();
    store.cities[0].isSellerEnabled = false;
    const blockedRes = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.290", lng: "76.625", userRole: "SELLER", source: "SELLER_WEB" } },
      blockedRes
    );
    assert.strictEqual(blockedRes.out.body.serviceable, false);
    assert.strictEqual(blockedRes.out.body.status, "DISABLED");

    store.cities[0].isSellerEnabled = true;
    const okRes = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "12.290", lng: "76.625", userRole: "SELLER", source: "SELLER_WEB" } },
      okRes
    );
    assert.strictEqual(okRes.out.body.serviceable, true);
    assert.strictEqual(okRes.out.body.status, "AVAILABLE");
  });

  await test("17. Location request deduplication within ~250m & privacy protection in Admin listing", async () => {
    resetStore();
    await LocationRequestService.recordLocationRequest({
      latitude: 12.260,
      longitude: 76.610,
      locality: "JP Nagar Outer",
      district: "Mysuru",
      state: "Karnataka",
      email: "private.user@example.com",
      phone: "9876543210",
      name: "Private Shopper",
      source: "CUSTOMER_WEB",
    });
    await LocationRequestService.recordLocationRequest({
      latitude: 12.2604, // ~45m away
      longitude: 76.6104,
      locality: "JP Nagar Outer",
      district: "Mysuru",
      state: "Karnataka",
      source: "CUSTOMER_MOBILE",
    });
    assert.strictEqual(store.locationRequests.length, 1);
    assert.strictEqual(store.locationRequests[0].occurrenceCount, 2);

    const listRes = makeMockRes();
    await listLocationRequests({ query: {}, adminId: "adm-1" }, listRes);
    assert.strictEqual(listRes.out.body.requests.length, 1);
    const adminRow = listRes.out.body.requests[0];
    assert.ok(!String(adminRow.requesterEmail || "").includes("private.user@example.com"), "Email must be masked for admin");
    assert.ok(!String(adminRow.requesterPhone || "").includes("9876543210"), "Phone must be masked for admin");
  });

  await test("18. Admin creates service area from LocationRequest -> APPROVED + subsequent check becomes AVAILABLE", async () => {
    resetStore();
    const rec = await LocationRequestService.recordLocationRequest({
      latitude: 12.265,
      longitude: 76.605,
      locality: "Dattagalli Extension",
      district: "Mysuru",
      state: "Karnataka",
      postalCode: "570022",
      source: "SELLER_WEB",
    });
    assert.strictEqual(rec.request.status, "PENDING");

    const createRes = makeMockRes();
    await createServiceAreaFromRequest(
      {
        params: { id: rec.request.id },
        body: {
          districtId: "dist-mysuru",
          cityTownId: "town-mysuru",
          name: "Dattagalli Extension",
          postalCodes: ["570022"],
          isActive: true,
          boundaries: {
            polygon: [
              { lat: 12.260, lng: 76.600 },
              { lat: 12.260, lng: 76.610 },
              { lat: 12.270, lng: 76.610 },
              { lat: 12.270, lng: 76.600 },
            ],
          },
        },
        adminId: "adm-1",
      },
      createRes
    );
    assert.strictEqual(createRes.out.statusCode, 201);
    const afterReq = store.locationRequests.find((r) => r.id === rec.request.id);
    assert.strictEqual(afterReq.status, "APPROVED");

    const checkAfter = await ServiceabilityService.checkServiceability({ lat: 12.265, lng: 76.605 });
    assert.strictEqual(checkAfter.isServiceable, true);
    assert.strictEqual(checkAfter.matchedServiceArea.name, "Dattagalli Extension");
  });

  await test("19. Mobile & Delivery serviceability delegation respects role rules consistently", async () => {
    resetStore();
    store.cities[0].isDeliveryEnabled = false;
    const delBlocked = await DeliveryLocationService.checkDeliveryEligibility({
      latitude: 12.290,
      longitude: 76.625,
    });
    assert.strictEqual(delBlocked.isDeliveryEligible, false);

    store.cities[0].isDeliveryEnabled = true;
    const delAllowed = await DeliveryLocationService.checkDeliveryEligibility({
      latitude: 12.290,
      longitude: 76.625,
    });
    assert.strictEqual(delAllowed.isDeliveryEligible, true);
    assert.strictEqual(delAllowed.resolvedLocation.locality, "Vivekananda Nagar");
  });

  await test("20. Stale config invalidation & invalid/missing GPS coordinates never fall back to defaults", async () => {
    resetStore();
    // Simulate remote config bump arriving via Redis Pub/Sub
    LocationConfigService.syncVersionFromRemote(42);
    const vRes = makeMockRes();
    await getLocationConfigVersion({}, vRes);
    assert.strictEqual(vRes.out.body.version, 42);

    // Invalid out-of-range coordinates -> LOCATION_UNAVAILABLE (never substitutes defaults)
    const invalidRes = makeMockRes();
    await checkCanonicalServiceability(
      { method: "GET", query: { lat: "999", lng: "200" } },
      invalidRes
    );
    assert.strictEqual(invalidRes.out.body.serviceable, false);
    assert.strictEqual(invalidRes.out.body.status, "LOCATION_UNAVAILABLE");

    // Empty input -> LOCATION_REQUIRED
    const emptyRes = makeMockRes();
    await checkCanonicalServiceability({ method: "GET", query: {} }, emptyRes);
    assert.strictEqual(emptyRes.out.body.serviceable, false);
    assert.strictEqual(emptyRes.out.body.status, "LOCATION_REQUIRED");

    // Coverage diagnostics tool returns full breakdown
    const diagRes = makeMockRes();
    await diagnoseCoverage({ method: "GET", query: { lat: "12.290", lng: "76.625" } }, diagRes);
    assert.strictEqual(diagRes.out.body.serviceable, true);
    assert.strictEqual(diagRes.out.body.hierarchyStatus.localityActive, true);
  });

  // Restore globals
  DeliverySettingsService.getOperationalDeliveryCoverage = origGetOperationalCoverage;
  ServiceabilityService.resolveCoordinates = origResolveCoords;
  for (const [k, v] of Object.entries(origModels)) {
    Object.defineProperty(prisma, k, { value: v, configurable: true });
  }

  console.log(`\nSUMMARY: ${passed}/${total} Geographic Serviceability Rebuild tests passed.`);
  if (passed !== total) process.exit(1);
}

runTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
