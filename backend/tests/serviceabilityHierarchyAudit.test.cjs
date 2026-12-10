/**
 * Comprehensive Audit Test Suite: Hierarchical Serviceability & Location Management
 *
 * Tests all 17 mandatory production bug & hierarchy scenarios directly against the
 * compiled backend SSOT (`ServiceabilityService`, `DeliveryLocationService`,
 * `LocationConfigService`, `sharedLocationController`, `districtDetailController`,
 * `stateController`) using an in-memory stateful Prisma harness.
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

async function runTests() {
  console.log("================================================================================");
  console.log("RUNNING TEST SUITE: Hierarchical Serviceability & Location Coverage Audit");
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
  const { DeliveryLocationService } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/delivery/services/deliveryLocation.service.js")).href
  );
  const { checkCanonicalServiceability, getLocationConfigVersion } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/general/controllers/sharedLocationController.js")).href
  );
  const {
    toggleDistrictMaster,
    updateCityTown,
    updateServiceArea,
    getDistrictDetails,
    getDistrictAuditLogs,
  } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/admin/controllers/districtDetailController.js")).href
  );
  const { updateState } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/admin/controllers/stateController.js")).href
  );
  const { DeliverySettingsService } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/delivery/services/deliverySettings.service.js")).href
  );

  // Stub DeliverySettingsService.getOperationalDeliveryCoverage so DeliveryLocationService doesn't hit DB
  const origGetOperationalCoverage = DeliverySettingsService.getOperationalDeliveryCoverage;
  DeliverySettingsService.getOperationalDeliveryCoverage = async () => ({
    primaryActiveCity: "Mysuru",
    totalOperationalDistricts: 1,
    activeLocations: [{ id: "dist-mysuru", name: "Mysuru", state: "Karnataka" }],
  });

  // In-memory stateful store mimicking Prisma tables
  const store = {
    states: [],
    cities: [],
    cityTowns: [],
    serviceAreas: [],
    auditLogs: [],
    settings: [{ id: 1, data: { locationConfigVersion: 1 } }],
  };

  function seedDefaultHierarchy() {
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
        displayOrder: 1,
      },
      {
        id: "dist-vijayanagara",
        name: "Vijayanagara",
        displayName: "Vijayanagara",
        state: "Karnataka",
        isActive: false,
        maintenanceMode: false,
        launchStatus: "COMING_SOON",
        isCustomerEnabled: false,
        isSellerEnabled: false,
        isDeliveryEnabled: false,
        allowCustomerBrowsing: false,
        allowCustomerOrdering: false,
        allowSellerRegistration: false,
        allowShopCreation: false,
        displayOrder: 2,
      },
    ];
    store.cityTowns = [
      { id: "town-mysuru", districtId: "dist-mysuru", name: "Mysuru", displayName: "Mysuru City", isActive: true, launchStatus: "LAUNCHED", displayOrder: 1 },
      { id: "town-nanjangud", districtId: "dist-mysuru", name: "Nanjangud", displayName: "Nanjangud", isActive: true, launchStatus: "COMING_SOON", displayOrder: 2 },
      { id: "town-hunsur", districtId: "dist-mysuru", name: "Hunsur", displayName: "Hunsur", isActive: false, launchStatus: "COMING_SOON", displayOrder: 3 },
    ];
    store.serviceAreas = [
      {
        id: "sa-vijayanagar",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Vijayanagar",
        postalCodes: ["570017", "570018"],
        isActive: true,
        deliveryEligible: true,
        boundaries: {
          polygon: [
            { lat: 12.330, lng: 76.600 },
            { lat: 12.330, lng: 76.630 },
            { lat: 12.350, lng: 76.630 },
            { lat: 12.350, lng: 76.600 },
          ],
          center: { lat: 12.340, lng: 76.615 },
          radiusMeters: 2000,
        },
      },
      {
        id: "sa-hebbal-disabled",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Hebbal Industrial",
        postalCodes: ["570017"], // Shares PIN 570017 with Vijayanagar!
        isActive: false,
        deliveryEligible: false,
        boundaries: {
          polygon: [
            { lat: 12.360, lng: 76.590 },
            { lat: 12.360, lng: 76.620 },
            { lat: 12.380, lng: 76.620 },
            { lat: 12.380, lng: 76.590 },
          ],
          center: { lat: 12.370, lng: 76.605 },
          radiusMeters: 1500,
        },
      },
      {
        id: "sa-kuvempunagar",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Kuvempu Nagar",
        postalCodes: ["570023"],
        isActive: true,
        deliveryEligible: true,
        boundaries: { center: { lat: 12.285, lng: 76.628 }, radiusMeters: 1500 },
      },
      {
        id: "sa-bhogadi",
        districtId: "dist-mysuru",
        cityTownId: "town-mysuru",
        name: "Bhogadi",
        postalCodes: ["570026"],
        isActive: true,
        deliveryEligible: true,
        boundaries: null,
      },
      {
        id: "sa-nanjangud-town",
        districtId: "dist-mysuru",
        cityTownId: "town-nanjangud",
        name: "Nanjangud Main",
        postalCodes: ["571301"],
        isActive: true,
        deliveryEligible: true,
        boundaries: null,
      },
      {
        id: "sa-hunsur-town",
        districtId: "dist-mysuru",
        cityTownId: "town-hunsur",
        name: "Hunsur Main",
        postalCodes: ["571105"],
        isActive: true, // Individual toggle is ON, but parent Hunsur town is OFF!
        deliveryEligible: true,
        boundaries: null,
      },
    ];
    store.auditLogs = [];
    store.settings = [{ id: 1, data: { locationConfigVersion: 1 } }];
    LocationConfigService.resetInMemoryForTest(1);
  }

  function matchWhereName(fieldVal, cond) {
    if (cond === undefined) return true;
    if (typeof cond === "string") return fieldVal === cond;
    if (cond && typeof cond === "object" && cond.equals !== undefined) {
      if (cond.mode === "insensitive") {
        return String(fieldVal || "").toLowerCase() === String(cond.equals).toLowerCase();
      }
      return fieldVal === cond.equals;
    }
    return true;
  }

  function hydrateDistrict(city) {
    if (!city) return null;
    return {
      ...city,
      cityTowns: store.cityTowns.filter((t) => t.districtId === city.id),
      serviceAreas: store.serviceAreas.filter((a) => a.districtId === city.id),
    };
  }

  function hydrateArea(area) {
    if (!area) return null;
    return {
      ...area,
      cityTown: store.cityTowns.find((t) => t.id === area.cityTownId) || null,
      district: hydrateDistrict(store.cities.find((c) => c.id === area.districtId) || null),
    };
  }

  // Save originals to restore on finish
  const origState = prisma.state;
  const origCity = prisma.city;
  const origCityTown = prisma.cityTown;
  const origServiceArea = prisma.serviceArea;
  const origAuditLog = prisma.locationAuditLog;
  const origSetting = prisma.marketplaceSetting;
  const origAdmin = prisma.admin;
  const origCustomerAddress = prisma.customerAddress;
  const origSellerAddress = prisma.sellerAddress;
  const origShop = prisma.shop;
  const origOrder = prisma.order;
  const origLocReq = prisma.locationRequest;
  const origTx = prisma.$transaction;
  const origResolveCoords = ServiceabilityService.resolveCoordinates;

  prisma.$transaction = async (fn) => fn(prisma);
  prisma.admin = {
    findUnique: async () => ({
      id: "adm-1",
      email: "admin@test.com",
      firstName: "Super",
      lastName: "Admin",
      isActive: true,
      isSuperAdmin: true,
      role: "SUPER_ADMIN",
      roleId: null,
      roleRef: null,
      regionScopes: [],
    }),
  };
  prisma.customerAddress = { count: async () => 12, findMany: async () => [] };
  prisma.sellerAddress = { count: async () => 3, findMany: async () => [] };
  prisma.shop = { count: async () => 4 };
  prisma.order = { count: async () => 8 };
  prisma.locationRequest = { count: async () => 1 };

  prisma.marketplaceSetting = {
    findUnique: async ({ where }) => store.settings.find((s) => s.id === where.id) || null,
    update: async ({ where, data }) => {
      const idx = store.settings.findIndex((s) => s.id === where.id);
      if (idx >= 0) store.settings[idx] = { ...store.settings[idx], ...data };
      return store.settings[idx];
    },
    create: async ({ data }) => {
      store.settings.push(data);
      return data;
    },
  };

  prisma.state = {
    findMany: async ({ where } = {}) =>
      store.states.filter((s) => (where?.isActive !== undefined ? s.isActive === where.isActive : true)),
    findFirst: async ({ where } = {}) =>
      store.states.find((s) => (!where?.name ? true : matchWhereName(s.name, where.name))) || null,
    findUnique: async ({ where }) => store.states.find((s) => s.id === where.id) || null,
    update: async ({ where, data }) => {
      const s = store.states.find((x) => x.id === where.id);
      Object.assign(s, data);
      return s;
    },
  };

  prisma.city = {
    findMany: async ({ where, include } = {}) => {
      const list = store.cities.filter((c) => {
        if (where?.isActive !== undefined && c.isActive !== where.isActive) return false;
        if (where?.maintenanceMode !== undefined && c.maintenanceMode !== where.maintenanceMode) return false;
        if (where?.launchStatus && c.launchStatus !== where.launchStatus) return false;
        if (where?.state?.in && !where.state.in.includes(c.state)) return false;
        return true;
      });
      return include ? list.map(hydrateDistrict) : list;
    },
    findUnique: async ({ where, include, select }) => {
      const c = store.cities.find((x) => x.id === where.id) || null;
      return c && (include || select?.cityTowns || select?.serviceAreas) ? hydrateDistrict(c) : c;
    },
    findFirst: async ({ where, include } = {}) => {
      const c = store.cities.find((x) => {
        if (where?.state && !matchWhereName(x.state, where.state)) return false;
        if (where?.OR) {
          return where.OR.some(
            (cond) =>
              (cond.name && matchWhereName(x.name, cond.name)) ||
              (cond.displayName && matchWhereName(x.displayName, cond.displayName))
          );
        }
        return true;
      });
      return c ? (include ? hydrateDistrict(c) : c) : null;
    },
    update: async ({ where, data }) => {
      const c = store.cities.find((x) => x.id === where.id);
      Object.assign(c, data);
      return c;
    },
  };

  prisma.cityTown = {
    findMany: async ({ where } = {}) =>
      store.cityTowns.filter((t) => (!where?.districtId || t.districtId === where.districtId)),
    findUnique: async ({ where, include }) => {
      const t = store.cityTowns.find((x) => x.id === where.id) || null;
      if (!t) return null;
      return include?.district ? { ...t, district: hydrateDistrict(store.cities.find((c) => c.id === t.districtId)) } : t;
    },
    findFirst: async ({ where, include } = {}) => {
      const t = store.cityTowns.find((x) => {
        if (where?.districtId && x.districtId !== where.districtId) return false;
        if (where?.OR) {
          return where.OR.some(
            (cond) =>
              (cond.name && matchWhereName(x.name, cond.name)) ||
              (cond.displayName && matchWhereName(x.displayName, cond.displayName))
          );
        }
        return true;
      });
      if (!t) return null;
      return include?.district ? { ...t, district: hydrateDistrict(store.cities.find((c) => c.id === t.districtId)) } : t;
    },
    update: async ({ where, data }) => {
      const t = store.cityTowns.find((x) => x.id === where.id);
      Object.assign(t, data);
      return t;
    },
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const t of store.cityTowns) {
        if (!where?.districtId || t.districtId === where.districtId) {
          Object.assign(t, data);
          count++;
        }
      }
      return { count };
    },
  };

  prisma.serviceArea = {
    findUnique: async ({ where, include }) => {
      const a = store.serviceAreas.find((x) => x.id === where.id) || null;
      return a && include ? hydrateArea(a) : a;
    },
    findMany: async ({ where, include } = {}) => {
      const list = store.serviceAreas.filter((a) => {
        if (where?.districtId && a.districtId !== where.districtId) return false;
        if (where?.postalCodes?.has && !(a.postalCodes || []).includes(where.postalCodes.has)) return false;
        if (where?.name && !matchWhereName(a.name, where.name)) return false;
        if (where?.boundaries?.not === null && (a.boundaries === null || a.boundaries === undefined)) return false;
        return true;
      });
      return include ? list.map(hydrateArea) : list;
    },
    update: async ({ where, data }) => {
      const a = store.serviceAreas.find((x) => x.id === where.id);
      Object.assign(a, data);
      return a;
    },
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const a of store.serviceAreas) {
        if (where?.districtId && a.districtId !== where.districtId) continue;
        if (where?.cityTownId && a.cityTownId !== where.cityTownId) continue;
        Object.assign(a, data);
        count++;
      }
      return { count };
    },
  };

  prisma.locationAuditLog = {
    create: async ({ data }) => {
      const row = { id: `log-${store.auditLogs.length + 1}`, createdAt: new Date(), ...data };
      store.auditLogs.unshift(row);
      return row;
    },
    findMany: async ({ where } = {}) => {
      const ids = where?.entityId?.in;
      return store.auditLogs.filter((l) => (Array.isArray(ids) ? ids.includes(l.entityId) : true));
    },
  };

  function makeMockRes() {
    const out = { statusCode: 200, headers: {}, body: null };
    return {
      out,
      setHeader(k, v) { out.headers[k] = v; },
      status(code) { out.statusCode = code; return this; },
      json(data) { out.body = data; return this; },
    };
  }

  // Run Scenarios 1-17
  seedDefaultHierarchy();

  await test("1. Enabled District -> Enabled Town -> Enabled Locality + PIN -> AVAILABLE", async () => {
    const res = await ServiceabilityService.checkServiceability({
      state: "Karnataka",
      district: "Mysuru",
      town: "Mysuru",
      serviceArea: "Vijayanagar",
      postalCode: "570017",
    });
    assert.strictEqual(res.isServiceable, true);
    assert.strictEqual(res.availabilityStatus, "AVAILABLE");
    assert.strictEqual(res.district, "Mysuru");
    assert.strictEqual(res.serviceArea, "Vijayanagar");
  });

  await test("2. Customer passes Town name (city: 'Nanjangud') even when Town launchStatus is COMING_SOON -> AVAILABLE when Town.isActive=true", async () => {
    const res = await ServiceabilityService.checkServiceability({
      state: "Karnataka",
      city: "Nanjangud",
    });
    assert.strictEqual(res.isServiceable, true);
    assert.strictEqual(res.availabilityStatus, "AVAILABLE");
    assert.strictEqual(res.district, "Mysuru");
    assert.strictEqual(res.town, "Nanjangud");
  });

  await test("3. Customer enters Locality name in city ('Vijayanagar') + PIN '570017' -> resolves Mysuru District (NOT Vijayanagara District!) -> AVAILABLE", async () => {
    const res = await ServiceabilityService.checkServiceability({
      state: "Karnataka",
      city: "Vijayanagar",
      postalCode: "570017",
    });
    assert.strictEqual(res.isServiceable, true);
    assert.strictEqual(res.district, "Mysuru");
    assert.strictEqual(res.serviceArea, "Vijayanagar");
  });

  await test("4. Disabled District -> DISABLED regardless of active towns/localities", async () => {
    store.cities[0].isActive = false;
    const req = { method: "GET", query: { district: "Mysuru", serviceArea: "Vijayanagar" } };
    const res = makeMockRes();
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
    assert.strictEqual(res.out.body.detailStatus, "DISTRICT_DISABLED");
    store.cities[0].isActive = true;
  });

  await test("5. Enabled District -> Disabled Town (Hunsur) -> Individually Enabled Locality -> DISABLED (DISABLED_BY_CITY)", async () => {
    const req = { method: "GET", query: { district: "Mysuru", postalCode: "571105" } };
    const res = makeMockRes();
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
    assert.strictEqual(res.out.body.detailStatus, "TOWN_DISABLED");
    assert.strictEqual(res.out.body.inheritedStatus, "DISABLED_BY_CITY");
  });

  await test("6. Enabled District -> Enabled Town -> Disabled Locality (Hebbal Industrial) -> DISABLED (SERVICE_AREA_DISABLED)", async () => {
    const req = { method: "GET", query: { district: "Mysuru", locality: "Hebbal Industrial" } };
    const res = makeMockRes();
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
    assert.strictEqual(res.out.body.detailStatus, "SERVICE_AREA_DISABLED");
  });

  await test("7. Rule 2B & 2E.5: Disabling and re-enabling a Town must NOT overwrite child Locality disabled toggle", async () => {
    // Enable Hunsur town, keep Hebbal disabled under Mysuru, disable then re-enable Mysuru town
    await updateCityTown(
      { params: { id: "dist-mysuru", townId: "town-mysuru" }, body: { isActive: false, reason: "Temp pause" }, adminId: "adm-1" },
      makeMockRes()
    );
    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-vijayanagar").isActive, true, "Vijayanagar individual toggle preserved");
    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-hebbal-disabled").isActive, false, "Hebbal individual toggle preserved");

    await updateCityTown(
      { params: { id: "dist-mysuru", townId: "town-mysuru" }, body: { isActive: true, reason: "Resumed" }, adminId: "adm-1" },
      makeMockRes()
    );
    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-vijayanagar").isActive, true);
    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-hebbal-disabled").isActive, false, "Disabled locality must remain disabled!");
  });

  await test("8. Rule 2E.5: Toggling District OFF and back ON preserves disabled Town (Hunsur) and disabled Locality (Hebbal)", async () => {
    await toggleDistrictMaster(
      { params: { id: "dist-mysuru" }, body: { isActive: false }, adminId: "adm-1" },
      makeMockRes()
    );
    await toggleDistrictMaster(
      { params: { id: "dist-mysuru" }, body: { isActive: true }, adminId: "adm-1" },
      makeMockRes()
    );
    assert.strictEqual(store.cityTowns.find((t) => t.id === "town-hunsur").isActive, false, "Hunsur must remain disabled");
    assert.strictEqual(store.serviceAreas.find((a) => a.id === "sa-hebbal-disabled").isActive, false, "Hebbal must remain disabled");
  });

  await test("9. Shared PIN 570017 + Coordinates resolve by Polygon boundary (Vijayanagar enabled vs Hebbal disabled)", async () => {
    ServiceabilityService.resolveCoordinates = async () => ({ geocodeStatus: "ERROR", state: "", district: "", city: "", country: "", latitude: 0, longitude: 0 });
    // Point inside Vijayanagar polygon (12.34, 76.615)
    const insideEnabled = await ServiceabilityService.checkServiceability({ lat: 12.340, lng: 76.615, postalCode: "570017" });
    assert.strictEqual(insideEnabled.isServiceable, true);
    assert.strictEqual(insideEnabled.matchedServiceArea.name, "Vijayanagar");
    assert.strictEqual(insideEnabled.matchedServiceArea.boundaryMatchType, "POLYGON");

    // Point inside Hebbal Industrial polygon (12.37, 76.605) sharing same PIN 570017!
    const insideDisabled = await ServiceabilityService.checkServiceability({ lat: 12.370, lng: 76.605, postalCode: "570017" });
    assert.strictEqual(insideDisabled.isServiceable, false);
    assert.strictEqual(insideDisabled.status, "DISABLED");
    assert.strictEqual(insideDisabled.detailStatus, "SERVICE_AREA_DISABLED");
    assert.strictEqual(insideDisabled.matchedServiceArea.name, "Hebbal Industrial");
  });

  await test("10. Circle radius boundary matching when only coords provided (Kuvempu Nagar 1.5km radius)", async () => {
    const insideCircle = await ServiceabilityService.checkServiceability({ lat: 12.286, lng: 76.629 });
    assert.strictEqual(insideCircle.isServiceable, true);
    assert.strictEqual(insideCircle.matchedServiceArea.name, "Kuvempu Nagar");
    assert.strictEqual(insideCircle.matchedServiceArea.boundaryMatchType, "CIRCLE");
  });

  await test("11. Fuzzy / transliteration variants ('Mysore', 'Kuvempunagar', 'Bogadi') match cleanly -> AVAILABLE", async () => {
    const r1 = await ServiceabilityService.checkServiceability({ state: "Karnataka", district: "Mysore", locality: "Kuvempunagar" });
    assert.strictEqual(r1.isServiceable, true);
    assert.strictEqual(r1.district, "Mysuru");
    assert.strictEqual(r1.serviceArea, "Kuvempu Nagar");

    const r2 = await ServiceabilityService.checkServiceability({ state: "Karnataka", district: "Mysuru", locality: "Bogadi" });
    assert.strictEqual(r2.isServiceable, true);
    assert.strictEqual(r2.serviceArea, "Bhogadi");
  });

  await test("12. Google Geocoding failure when PIN / structured fields exist does NOT falsely mark Coming Soon", async () => {
    ServiceabilityService.resolveCoordinates = async () => { throw new Error("Simulated Google Quota Exhaustion"); };
    const res = await ServiceabilityService.checkServiceability({
      lat: 12.300,
      lng: 76.650,
      postalCode: "570026",
    });
    assert.strictEqual(res.isServiceable, true);
    assert.strictEqual(res.serviceArea, "Bhogadi");
  });

  await test("13. Google Geocoding failure with ONLY raw outside-polygon coords -> UNCONFIGURED with FAILED address resolution (never Coming Soon or fallback)", async () => {
    ServiceabilityService.resolveCoordinates = async () => ({ geocodeStatus: "ERROR", state: "", district: "", city: "", country: "", latitude: 19.0, longitude: 72.8 });
    const req = { method: "GET", query: { lat: "19.076", lng: "72.877" } };
    const res = makeMockRes();
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "UNCONFIGURED");
    assert.strictEqual(res.out.body.addressResolutionStatus, "FAILED");
    assert.strictEqual(res.out.body.location.selectedLatitude, 19.076);
    assert.strictEqual(res.out.body.location.selectedLongitude, 72.877);
  });

  await test("14. Empty inputs -> LOCATION_REQUIRED on /api/serviceability/check and SSOT", async () => {
    const legacy = await ServiceabilityService.checkServiceability({});
    assert.strictEqual(legacy.status, "LOCATION_REQUIRED");
    assert.strictEqual(legacy.availabilityStatus, "LOCATION_REQUIRED");

    const req = { method: "GET", query: {} };
    const res = makeMockRes();
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(res.out.body.status, "LOCATION_REQUIRED");
    assert.strictEqual(res.out.body.serviceable, false);
  });

  await test("15. Disabled Parent State disables all Districts/Towns/Localities -> DISABLED (DISABLED_BY_STATE)", async () => {
    await updateState({ params: { id: "state-ka" }, body: { isActive: false }, adminId: "adm-1" }, makeMockRes());
    const req = { method: "GET", query: { state: "Karnataka", district: "Mysuru", serviceArea: "Vijayanagar" } };
    const res = makeMockRes();
    await checkCanonicalServiceability(req, res);
    assert.strictEqual(res.out.body.serviceable, false);
    assert.strictEqual(res.out.body.status, "DISABLED");
    assert.strictEqual(res.out.body.reason, "DISABLED_BY_STATE");
    await updateState({ params: { id: "state-ka" }, body: { isActive: true }, adminId: "adm-1" }, makeMockRes());
  });

  await test("16. Role separation (SELLER vs DELIVERY) via unified SSOT + DeliveryLocationService delegation", async () => {
    store.cities[0].isDeliveryEnabled = false;
    const delCheck = await DeliveryLocationService.checkDeliveryEligibility({ district: "Mysuru", serviceArea: "Vijayanagar" });
    assert.strictEqual(delCheck.isDeliveryEligible, false);
    assert.strictEqual(delCheck.status, "DISTRICT_DISABLED");

    const custCheck = await ServiceabilityService.checkServiceability({ district: "Mysuru", serviceArea: "Vijayanagar", userRole: "CUSTOMER" });
    assert.strictEqual(custCheck.isServiceable, true);
    store.cities[0].isDeliveryEnabled = true;
  });

  await test("17. Config Version monotonically increments & District Details + Audit Logs cover entire hierarchy", async () => {
    const vRes1 = makeMockRes();
    await getLocationConfigVersion({}, vRes1);
    const v1 = vRes1.out.body.version;

    const areaUpdateRes = makeMockRes();
    await updateServiceArea(
      {
        params: { id: "dist-mysuru", areaId: "sa-bhogadi" },
        body: { boundaries: { center: { lat: 12.31, lng: 76.59 }, radiusMeters: 1800 }, reason: "Mapped Bhogadi perimeter" },
        adminId: "adm-1",
      },
      areaUpdateRes
    );
    assert.strictEqual(areaUpdateRes.out.statusCode, 200);
    assert.ok(areaUpdateRes.out.body.configurationVersion > v1, "Version must increment on coverage save");

    const detailsRes = makeMockRes();
    await getDistrictDetails({ params: { id: "dist-mysuru" }, adminId: "adm-1" }, detailsRes);
    assert.ok(detailsRes.out.body.overview.uniquePostalCodesCount >= 4, "Unique PIN codes summary computed");
    assert.ok(detailsRes.out.body.coverageAnalysis.overlappingPostalCodes.some((p) => p.postalCode === "570017"), "Overlapping PIN 570017 detected");

    const auditRes = makeMockRes();
    await getDistrictAuditLogs({ params: { id: "dist-mysuru" }, adminId: "adm-1" }, auditRes);
    assert.ok(
      auditRes.out.body.logs.some((l) => l.entityType === "SERVICE_AREA" && l.entityLabel === "Bhogadi" && l.newValues?.reason === "Mapped Bhogadi perimeter"),
      "Audit logs include child locality events + reason"
    );
  });

  // Restore all originals cleanly
  prisma.state = origState;
  prisma.city = origCity;
  prisma.cityTown = origCityTown;
  prisma.serviceArea = origServiceArea;
  prisma.locationAuditLog = origAuditLog;
  prisma.marketplaceSetting = origSetting;
  prisma.admin = origAdmin;
  prisma.customerAddress = origCustomerAddress;
  prisma.sellerAddress = origSellerAddress;
  prisma.shop = origShop;
  prisma.order = origOrder;
  prisma.locationRequest = origLocReq;
  prisma.$transaction = origTx;
  ServiceabilityService.resolveCoordinates = origResolveCoords;
  DeliverySettingsService.getOperationalDeliveryCoverage = origGetOperationalCoverage;

  console.log(`\n================================================================================`);
  console.log(`SERVICEABILITY AUDIT RESULTS: ${passed}/${total} passed`);
  console.log(`================================================================================`);
}

runTests().catch((err) => {
  console.error("FATAL TEST ERROR:", err);
  process.exit(1);
});
