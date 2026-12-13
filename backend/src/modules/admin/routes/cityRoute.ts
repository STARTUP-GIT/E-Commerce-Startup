import express from "express";
import { createCity, getCities, updateCity, deleteCity } from "../controllers/cityController.js";
import {
    getDistrictDetails,
    updateDistrictGeneralSettings,
    toggleDistrictMaster,
    updateDistrictCustomerSettings,
    updateDistrictSellerSettings,
    updateDistrictDeliverySettings,
    updateDistrictLaunchConfig,
    listSubdivisions,
    createSubdivision,
    updateSubdivision,
    deleteSubdivision,
    listCityTowns,
    createCityTown,
    updateCityTown,
    deleteCityTown,
    listServiceAreas,
    createServiceArea,
    updateServiceArea,
    deleteServiceArea,
    getDistrictRequests,
    getDistrictAuditLogs,
    getCatalogueTowns,
    getCatalogueAreas,
    listLocalities,
    createLocality,
    updateLocality,
    deleteLocality,
    getServiceAreaDirectory,
    diagnoseCoverage,
    getLocationDiagnosticLogs,
    getHierarchyTree,
    listAreaGeometries,
    createAreaGeometry,
    updateAreaGeometry,
    deleteAreaGeometry,
    publishConfiguration,
    getConfigVersions,
    updateAccuracyPolicy,
    validateServiceAreaPolygon
} from "../controllers/districtDetailController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = express.Router();

router.use(adminAuth);

const VIEW_PERMS = ["locations.districts.view", "catalog.view"] as const;
const DISTRICT_MANAGE_PERMS = ["locations.districts.manage", "catalog.manage"] as const;
const TOWN_MANAGE_PERMS = ["locations.towns.manage", "locations.districts.manage", "catalog.manage"] as const;
const LOCALITY_MANAGE_PERMS = ["locations.localities.manage", "locations.towns.manage", "locations.districts.manage", "catalog.manage"] as const;
const AREA_MANAGE_PERMS = ["locations.areas.manage", "locations.polygons.manage", "locations.towns.manage", "locations.districts.manage", "catalog.manage"] as const;

// Coverage Diagnostics, Hierarchy Dashboard, Publishing & Service Area Directory (static paths before /:id)
router.get("/hierarchy", requirePermission(...VIEW_PERMS), getHierarchyTree);
router.get("/config/versions", requirePermission(...VIEW_PERMS), getConfigVersions);
router.post("/config/publish", requirePermission(...AREA_MANAGE_PERMS, "locations.availability.manage"), publishConfiguration);
router.put("/config/policy", requirePermission("locations.settings.manage", ...DISTRICT_MANAGE_PERMS), updateAccuracyPolicy);
router.get("/diagnostics", requirePermission("locations.diagnostics.view", ...VIEW_PERMS), diagnoseCoverage);
router.post("/diagnostics", requirePermission("locations.diagnostics.view", ...VIEW_PERMS), diagnoseCoverage);
router.get("/location-diagnostics", requirePermission("locations.diagnostics.view", ...VIEW_PERMS), getLocationDiagnosticLogs);
router.get("/service-areas/directory", requirePermission(...VIEW_PERMS), getServiceAreaDirectory);

// Basic District CRUD
router.post("/", requirePermission(...DISTRICT_MANAGE_PERMS), createCity);
router.get("/", requirePermission(...VIEW_PERMS), getCities);
router.put("/:id", requirePermission(...DISTRICT_MANAGE_PERMS, "locations.availability.manage"), updateCity);
router.delete("/:id", requirePermission(...DISTRICT_MANAGE_PERMS), deleteCity);

// Detailed District Management
router.get("/:id/details", requirePermission(...VIEW_PERMS), getDistrictDetails);
router.put("/:id/general-settings", requirePermission(...DISTRICT_MANAGE_PERMS), updateDistrictGeneralSettings);
router.put("/:id/master-toggle", requirePermission(...DISTRICT_MANAGE_PERMS, "locations.availability.manage"), toggleDistrictMaster);
router.put("/:id/customer-settings", requirePermission(...DISTRICT_MANAGE_PERMS, "locations.availability.manage"), updateDistrictCustomerSettings);
router.put("/:id/seller-settings", requirePermission(...DISTRICT_MANAGE_PERMS, "locations.availability.manage"), updateDistrictSellerSettings);
router.put("/:id/delivery-settings", requirePermission(...DISTRICT_MANAGE_PERMS, "locations.availability.manage"), updateDistrictDeliverySettings);
router.put("/:id/launch-config", requirePermission(...DISTRICT_MANAGE_PERMS), updateDistrictLaunchConfig);

// Child Subdivisions / Taluks / Tehsils
router.get("/:id/subdivisions", requirePermission(...VIEW_PERMS), listSubdivisions);
router.post("/:id/subdivisions", requirePermission(...TOWN_MANAGE_PERMS), createSubdivision);
router.put("/:id/subdivisions/:subdivisionId", requirePermission(...TOWN_MANAGE_PERMS), updateSubdivision);
router.delete("/:id/subdivisions/:subdivisionId", requirePermission(...TOWN_MANAGE_PERMS), deleteSubdivision);

// Child Cities / Towns
router.get("/:id/towns", requirePermission(...VIEW_PERMS), listCityTowns);
router.post("/:id/towns", requirePermission(...TOWN_MANAGE_PERMS), createCityTown);
router.put("/:id/towns/:townId", requirePermission(...TOWN_MANAGE_PERMS, "locations.availability.manage"), updateCityTown);
router.delete("/:id/towns/:townId", requirePermission(...TOWN_MANAGE_PERMS), deleteCityTown);

// Child Localities
router.get("/:id/localities", requirePermission(...VIEW_PERMS), listLocalities);
router.post("/:id/localities", requirePermission(...LOCALITY_MANAGE_PERMS), createLocality);
router.put("/:id/localities/:localityId", requirePermission(...LOCALITY_MANAGE_PERMS, "locations.availability.manage"), updateLocality);
router.delete("/:id/localities/:localityId", requirePermission(...LOCALITY_MANAGE_PERMS), deleteLocality);

// Child Service Areas & Multi-Polygon Geometries
router.get("/:id/service-areas", requirePermission(...VIEW_PERMS), listServiceAreas);
router.post("/:id/service-areas", requirePermission(...AREA_MANAGE_PERMS), createServiceArea);
router.put("/:id/service-areas/:areaId", requirePermission(...AREA_MANAGE_PERMS, "locations.availability.manage"), updateServiceArea);
router.delete("/:id/service-areas/:areaId", requirePermission(...AREA_MANAGE_PERMS), deleteServiceArea);
router.post("/:id/service-areas/:areaId/validate", requirePermission(...VIEW_PERMS), validateServiceAreaPolygon);
router.get("/:id/service-areas/:areaId/geometries", requirePermission(...VIEW_PERMS), listAreaGeometries);
router.post("/:id/service-areas/:areaId/geometries", requirePermission(...AREA_MANAGE_PERMS), createAreaGeometry);
router.put("/:id/service-areas/:areaId/geometries/:geomId", requirePermission(...AREA_MANAGE_PERMS), updateAreaGeometry);
router.delete("/:id/service-areas/:areaId/geometries/:geomId", requirePermission(...AREA_MANAGE_PERMS), deleteAreaGeometry);

// Requests & Audit Trail
router.get("/:id/requests", requirePermission(...VIEW_PERMS), getDistrictRequests);
router.get("/:id/audit-logs", requirePermission("locations.audit.view", ...VIEW_PERMS), getDistrictAuditLogs);

// Authoritative Location Catalogue
router.get("/:id/catalogue-towns", requirePermission(...VIEW_PERMS), getCatalogueTowns);
router.get("/:id/catalogue-areas", requirePermission(...VIEW_PERMS), getCatalogueAreas);

export default router;
