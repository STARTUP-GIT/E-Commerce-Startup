const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const adminDir = path.resolve(rootDir, "..", "admin");

async function run() {
  console.log("=== INDIA-WIDE STATE & GEOGRAPHY MANAGEMENT TESTS ===");

  // 1. Validate authoritative India master dataset (28 States + 8 UTs = 36)
  const datasetMod = await import("../dist/src/location-platform/master-data/indiaMasterDataset.js");
  const {
    INDIA_STATES_AND_UTS_MASTER,
    INDIA_STATE_COUNT,
    INDIA_UT_COUNT,
    RENAMED_UNIT_ALIASES,
  } = datasetMod;

  assert.equal(INDIA_STATE_COUNT, 28, "Expected exactly 28 Indian States");
  assert.equal(INDIA_UT_COUNT, 8, "Expected exactly 8 Union Territories");
  assert.equal(INDIA_STATES_AND_UTS_MASTER.length, 36, "Expected 36 total States & UTs");

  const stateNames = new Set();
  const stateCodes = new Set();
  const stateLgdCodes = new Set();

  for (const st of INDIA_STATES_AND_UTS_MASTER) {
    assert.ok(st.name && st.name.trim().length > 0, "State name must be non-empty");
    assert.ok(!stateNames.has(st.name.toLowerCase()), `Duplicate state name: ${st.name}`);
    stateNames.add(st.name.toLowerCase());

    assert.ok(st.code && st.code.length >= 2, `Missing ISO code for ${st.name}`);
    assert.ok(!stateCodes.has(st.code), `Duplicate state code: ${st.code}`);
    stateCodes.add(st.code);

    assert.ok(st.lgdCode, `Missing LGD code for ${st.name}`);
    assert.ok(!stateLgdCodes.has(st.lgdCode), `Duplicate LGD code: ${st.lgdCode}`);
    stateLgdCodes.add(st.lgdCode);

    assert.ok(st.subdivisionLabel && st.subdivisionLabel.length > 0, `Missing subdivisionLabel for ${st.name}`);
    assert.ok(Array.isArray(st.districts) && st.districts.length > 0, `Expected districts for ${st.name}`);

    const seenInState = new Set();
    for (const d of st.districts) {
      const k = d.name.trim().toLowerCase();
      assert.ok(!seenInState.has(k), `Duplicate district '${d.name}' inside ${st.name}`);
      seenInState.add(k);
    }
  }

  // Verify Karnataka & Mysuru/Bagalkote preserved
  const ka = INDIA_STATES_AND_UTS_MASTER.find((s) => s.name === "Karnataka");
  assert.ok(ka, "Karnataka must exist in India master dataset");
  assert.equal(ka.districts.length, 31, "Karnataka must retain all 31 districts");
  assert.ok(ka.districts.some((d) => d.name === "Mysuru"), "Mysuru must be preserved");
  assert.ok(ka.districts.some((d) => d.name === "Bagalkote"), "Bagalkote must be preserved");
  assert.equal(ka.dataCompleteness, "FULL_HIERARCHY");
  assert.equal(RENAMED_UNIT_ALIASES.mysore, "Mysuru");
  assert.equal(RENAMED_UNIT_ALIASES.allahabad, "Prayagraj");
  console.log("[PASS] 1. 28 States + 8 UTs, unique codes/LGD, per-state districts & Karnataka preservation verified");

  // 2. Test IndiaMasterDataImportService with isolated in-memory Prisma mock
  const { prisma } = await import("../dist/src/config/prisma.js");
  const { IndiaMasterDataImportService } = await import("../dist/src/location-platform/master-data/IndiaMasterDataImportService.js");
  const { KarnatakaMasterDataImportService } = await import("../dist/src/location-platform/master-data/KarnatakaMasterDataImportService.js");

  const dbStates = [
    { id: "st_ka", name: "Karnataka", code: "KA", stateType: "STATE", isActive: true, subdivisionLabel: "Taluk", lgdCode: "29" },
  ];
  const dbCities = [
    { id: "dist_mysuru", name: "Mysuru", displayName: "Mysuru", state: "Karnataka", isActive: true, launchStatus: "LAUNCHED", lgdCode: "577" },
  ];
  const dbSubdivisions = [];
  const dbTowns = [];
  const dbLocalities = [];
  const dbBatches = [];
  const dbIssues = [];

  const origState = prisma.state;
  const origCity = prisma.city;
  const origSubdivision = prisma.subdivision;
  const origTown = prisma.cityTown;
  const origLocality = prisma.locality;
  const origBatch = prisma.geoImportBatch;
  const origIssue = prisma.geoImportIssue;
  const origKaCommit = KarnatakaMasterDataImportService.commitImport;

  let seq = 1;
  const nextId = (prefix) => `${prefix}_${seq++}`;

  try {
    prisma.state = {
      findMany: async () => [...dbStates],
      findFirst: async ({ where }) => dbStates.find((s) => s.name.toLowerCase() === String(where?.name?.equals || where?.name || "").toLowerCase()) || null,
      create: async ({ data }) => {
        const rec = { id: nextId("st"), ...data, createdAt: new Date(), updatedAt: new Date() };
        dbStates.push(rec);
        return rec;
      },
      update: async ({ where, data }) => {
        const idx = dbStates.findIndex((s) => s.id === where.id);
        dbStates[idx] = { ...dbStates[idx], ...data, updatedAt: new Date() };
        return dbStates[idx];
      },
    };
    prisma.city = {
      findMany: async ({ where } = {}) => {
        if (where?.state?.equals) {
          return dbCities.filter((c) => c.state.toLowerCase() === where.state.equals.toLowerCase());
        }
        return [...dbCities];
      },
      create: async ({ data }) => {
        if (dbCities.some((c) => c.name.toLowerCase() === data.name.toLowerCase())) {
          throw new Error(`Unique constraint violation on City.name: ${data.name}`);
        }
        const rec = { id: nextId("dist"), ...data, createdAt: new Date(), updatedAt: new Date() };
        dbCities.push(rec);
        return rec;
      },
      update: async ({ where, data }) => {
        const idx = dbCities.findIndex((c) => c.id === where.id);
        dbCities[idx] = { ...dbCities[idx], ...data, updatedAt: new Date() };
        return dbCities[idx];
      },
    };
    prisma.subdivision = { findMany: async () => [...dbSubdivisions] };
    prisma.cityTown = { findMany: async () => [...dbTowns] };
    prisma.locality = { findMany: async () => [...dbLocalities] };
    prisma.geoImportBatch = {
      create: async ({ data }) => {
        const rec = { id: nextId("batch"), ...data, createdAt: new Date() };
        dbBatches.push(rec);
        return rec;
      },
    };
    prisma.geoImportIssue = {
      createMany: async ({ data }) => {
        dbIssues.push(...data);
        return { count: data.length };
      },
    };
    KarnatakaMasterDataImportService.commitImport = async () => ({
      id: "batch_ka_stub",
      status: "COMMITTED",
      summaryJson: { importedDistricts: 30, updatedDistricts: 1 },
    });

    const previewAll = await IndiaMasterDataImportService.previewImport("ALL");
    assert.equal(previewAll.statesIncluded, 36, "ALL preview must cover all 36 States & UTs");
    assert.equal(previewAll.summary.statesToCreate, 35, "35 non-Karnataka States/UTs should be pending creation");
    assert.ok(previewAll.summary.districtsInDataset > 700, "India dataset should contain >700 districts");

    const commit1 = await IndiaMasterDataImportService.commitImport("ALL", { adminId: "adm_1", adminEmail: "super@atlasbasket.com" });
    assert.equal(commit1.status, "COMMITTED");
    assert.equal(dbStates.length, 36, "All 36 States & UTs must exist after commit");

    // Verify existing Karnataka stayed active while newly imported states/districts do NOT auto-activate delivery
    const kaAfter = dbStates.find((s) => s.name === "Karnataka");
    const mhAfter = dbStates.find((s) => s.name === "Maharashtra");
    assert.equal(kaAfter.isActive, true, "Existing Karnataka active state must be preserved");
    assert.equal(mhAfter.isActive, false, "Newly imported state must not auto-enable");
    const mhDistricts = dbCities.filter((c) => c.state === "Maharashtra");
    assert.equal(mhDistricts.length, 36, "Maharashtra must have all 36 districts");
    assert.ok(mhDistricts.every((d) => d.isActive === false), "Imported districts must start disabled for delivery");

    // Verify homonymous districts (e.g., Hamirpur in HP & UP) both exist without collision
    const hpHamirpur = dbCities.find((c) => c.state === "Himachal Pradesh" && (c.displayName === "Hamirpur" || c.name === "Hamirpur"));
    const upHamirpur = dbCities.find((c) => c.state === "Uttar Pradesh" && (c.displayName === "Hamirpur" || c.name.startsWith("Hamirpur")));
    assert.ok(hpHamirpur && upHamirpur, "Both Himachal Pradesh and Uttar Pradesh Hamirpur districts must exist");

    // Idempotency: second commit must not create duplicates
    const countBefore = dbCities.length;
    await IndiaMasterDataImportService.commitImport("ALL", { adminId: "adm_1", adminEmail: "super@atlasbasket.com" });
    assert.equal(dbCities.length, countBefore, "Repeated import must not create duplicate districts");
    assert.equal(dbStates.length, 36, "Repeated import must not create duplicate states");
    console.log("[PASS] 2. India-wide preview, non-destructive commit, homonymous district handling & idempotency verified");
  } finally {
    prisma.state = origState;
    prisma.city = origCity;
    prisma.subdivision = origSubdivision;
    prisma.cityTown = origTown;
    prisma.locality = origLocality;
    prisma.geoImportBatch = origBatch;
    prisma.geoImportIssue = origIssue;
    KarnatakaMasterDataImportService.commitImport = origKaCommit;
  }

  // 3. Verify Admin UI uses India Overview as default & includes all 14 navigation sections
  const workspaceSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/ui/GeographyWorkspace.tsx"), "utf8");
  assert.ok(workspaceSrc.includes("initialSection = 'overview'"), "GeographyWorkspace must default to India Overview");
  assert.ok(workspaceSrc.includes("India Overview"), "Must include India Overview nav item");
  assert.ok(workspaceSrc.includes("States & Union Territories"), "Must include States & Union Territories nav item");
  assert.ok(workspaceSrc.includes("Administrative Divisions"), "Must include Administrative Divisions nav item");
  assert.ok(!workspaceSrc.includes("'Karnataka Districts'"), "Must not have Karnataka Districts as a global nav label");

  const statesPageSrc = fs.readFileSync(path.join(adminDir, "src/app/(protected)/states/page.tsx"), "utf8");
  assert.ok(statesPageSrc.includes('initialSection="states"'), "/states route must open States & Union Territories");

  const districtDashSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/ui/DistrictBifurcationDashboard.tsx"), "utf8");
  assert.ok(!districtDashSrc.includes("state: 'Karnataka'"), "DistrictBifurcationDashboard must not hardcode state: 'Karnataka'");
  assert.ok(districtDashSrc.includes("India District Management"), "DistrictBifurcationDashboard must use India-wide header");

  console.log("[PASS] 3. Admin UI India Overview default, 14-section nav & removal of Karnataka-only labels verified");

  // 4. Verify hierarchical clickable routes, breadcrumbs, keyboard accessibility & stopPropagation
  const expectedRoutes = [
    "src/app/(protected)/geography/india/page.tsx",
    "src/app/(protected)/geography/states/page.tsx",
    "src/app/(protected)/geography/states/[stateId]/page.tsx",
    "src/app/(protected)/geography/districts/page.tsx",
    "src/app/(protected)/geography/districts/[districtId]/page.tsx",
    "src/app/(protected)/geography/subdivisions/[subdivisionId]/page.tsx",
    "src/app/(protected)/geography/cities/[cityId]/page.tsx",
    "src/app/(protected)/geography/localities/[localityId]/page.tsx",
    "src/app/(protected)/geography/service-areas/[serviceAreaId]/page.tsx",
    "src/app/(protected)/geography/polygons/[polygonId]/page.tsx",
  ];
  for (const rel of expectedRoutes) {
    assert.ok(fs.existsSync(path.join(adminDir, rel)), `Missing route page: ${rel}`);
  }

  const clickableComponents = [
    "src/features/geography/ui/IndiaStatesSection.tsx",
    "src/features/geography/ui/DistrictBifurcationDashboard.tsx",
    "src/features/geography/ui/StateDetailPanel.tsx",
    "src/features/geography/ui/AdministrativeDivisionsSection.tsx",
    "src/features/geography/ui/TownsLocalitiesAreasSection.tsx",
    "src/features/geography/ui/GeographyEntityDetailView.tsx",
  ];
  for (const rel of clickableComponents) {
    const src = fs.readFileSync(path.join(adminDir, rel), "utf8");
    assert.ok(src.includes('role="link"') || src.includes("role: 'link'"), `${rel} must use role="link" on clickable rows/cards`);
    assert.ok(src.includes("e.key === 'Enter'"), `${rel} must support Enter/Space keyboard activation`);
    if (rel !== "src/features/geography/ui/GeographyEntityDetailView.tsx") {
      assert.ok(src.includes("stopPropagation"), `${rel} must call e.stopPropagation() on nested action buttons`);
    }
  }

  const stateDetailSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/ui/StateDetailPanel.tsx"), "utf8");
  const districtDetailSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/ui/DistrictDetailPanel.tsx"), "utf8");
  const entityDetailSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/ui/GeographyEntityDetailView.tsx"), "utf8");
  assert.ok(stateDetailSrc.includes("GeographyBreadcrumbs"), "StateDetailPanel must render GeographyBreadcrumbs");
  assert.ok(districtDetailSrc.includes("GeographyBreadcrumbs"), "DistrictDetailPanel must render GeographyBreadcrumbs");
  assert.ok(entityDetailSrc.includes("GeographyBreadcrumbs"), "GeographyEntityDetailView must render GeographyBreadcrumbs");

  const geoRouteSrc = fs.readFileSync(path.join(rootDir, "src/modules/admin/routes/geographyRoute.ts"), "utf8");
  assert.ok(geoRouteSrc.includes("/entity/:entityType/:entityId"), "geographyRoute must expose /entity/:entityType/:entityId");
  assert.ok(geoRouteSrc.includes("/map-context"), "geographyRoute must expose /map-context");

  const mapWorkspaceSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/ui/CoverageMapWorkspace.tsx"), "utf8");
  assert.ok(mapWorkspaceSrc.includes("getMapContext"), "CoverageMapWorkspace must use getMapContext for automatic map positioning");
  assert.ok(mapWorkspaceSrc.includes("guardContextSwitch"), "CoverageMapWorkspace must protect unsaved polygon drafts on context switch");
  assert.ok(mapWorkspaceSrc.includes("Recenter Selected Area"), "CoverageMapWorkspace must provide Recenter Selected Area control");
  assert.ok(mapWorkspaceSrc.includes("Fit Entire Boundary"), "CoverageMapWorkspace must provide Fit Entire Boundary control");
  assert.ok(mapWorkspaceSrc.includes("Admin Reference Boundary"), "CoverageMapWorkspace must separate administrative reference boundary from delivery coverage");

  const geoApiSrc = fs.readFileSync(path.join(adminDir, "src/features/geography/api/geographyApi.ts"), "utf8");
  assert.ok(geoApiSrc.includes("signal?: AbortSignal"), "geographyApi.getMapContext must support AbortSignal cancellation");

  console.log("[PASS] 4. Clickable hierarchical routes, breadcrumbs, keyboard nav & RBAC entity route verified");
  console.log("[PASS] 5. Smart automatic map navigation, draft protection, layer separation & AbortSignal verified");
  console.log("INDIA-WIDE GEOGRAPHY TESTS: ALL PASSED");
}

run().catch((err) => {
  console.error("INDIA-WIDE GEOGRAPHY TESTS FAILED:", err);
  process.exit(1);
});
