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
    updateAccuracyPolicy
} from "../controllers/districtDetailController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = express.Router();

router.use(adminAuth);

// Coverage Diagnostics, Hierarchy Dashboard, Publishing & Service Area Directory (static paths before /:id)
router.get("/hierarchy", requirePermission("catalog.view"), getHierarchyTree);
router.get("/config/versions", requirePermission("catalog.view"), getConfigVersions);
router.post("/config/publish", requirePermission("catalog.manage"), publishConfiguration);
router.put("/config/policy", requirePermission("catalog.manage"), updateAccuracyPolicy);
router.get("/diagnostics", requirePermission("catalog.view"), diagnoseCoverage);
router.post("/diagnostics", requirePermission("catalog.view"), diagnoseCoverage);
router.get("/location-diagnostics", requirePermission("catalog.view"), getLocationDiagnosticLogs);
router.get("/service-areas/directory", requirePermission("catalog.view"), getServiceAreaDirectory);

// Basic District CRUD
router.post("/", requirePermission("catalog.manage"), createCity);
router.get("/", requirePermission("catalog.view"), getCities);
router.put("/:id", requirePermission("catalog.manage"), updateCity);
router.delete("/:id", requirePermission("catalog.manage"), deleteCity);

// Detailed District Management (Tabs)
router.get("/:id/details", requirePermission("catalog.view"), getDistrictDetails);
router.put("/:id/general-settings", requirePermission("catalog.manage"), updateDistrictGeneralSettings);
router.put("/:id/master-toggle", requirePermission("catalog.manage"), toggleDistrictMaster);
router.put("/:id/customer-settings", requirePermission("catalog.manage"), updateDistrictCustomerSettings);
router.put("/:id/seller-settings", requirePermission("catalog.manage"), updateDistrictSellerSettings);
router.put("/:id/delivery-settings", requirePermission("catalog.manage"), updateDistrictDeliverySettings);
router.put("/:id/launch-config", requirePermission("catalog.manage"), updateDistrictLaunchConfig);

// Child Cities / Towns
router.get("/:id/towns", requirePermission("catalog.view"), listCityTowns);
router.post("/:id/towns", requirePermission("catalog.manage"), createCityTown);
router.put("/:id/towns/:townId", requirePermission("catalog.manage"), updateCityTown);
router.delete("/:id/towns/:townId", requirePermission("catalog.manage"), deleteCityTown);

// Child Localities
router.get("/:id/localities", requirePermission("catalog.view"), listLocalities);
router.post("/:id/localities", requirePermission("catalog.manage"), createLocality);
router.put("/:id/localities/:localityId", requirePermission("catalog.manage"), updateLocality);
router.delete("/:id/localities/:localityId", requirePermission("catalog.manage"), deleteLocality);

// Child Service Areas & Multi-Polygon Geometries
router.get("/:id/service-areas", requirePermission("catalog.view"), listServiceAreas);
router.post("/:id/service-areas", requirePermission("catalog.manage"), createServiceArea);
router.put("/:id/service-areas/:areaId", requirePermission("catalog.manage"), updateServiceArea);
router.delete("/:id/service-areas/:areaId", requirePermission("catalog.manage"), deleteServiceArea);
router.get("/:id/service-areas/:areaId/geometries", requirePermission("catalog.view"), listAreaGeometries);
router.post("/:id/service-areas/:areaId/geometries", requirePermission("catalog.manage"), createAreaGeometry);
router.put("/:id/service-areas/:areaId/geometries/:geomId", requirePermission("catalog.manage"), updateAreaGeometry);
router.delete("/:id/service-areas/:areaId/geometries/:geomId", requirePermission("catalog.manage"), deleteAreaGeometry);

// Requests & Audit Trail
router.get("/:id/requests", requirePermission("catalog.view"), getDistrictRequests);
router.get("/:id/audit-logs", requirePermission("catalog.view"), getDistrictAuditLogs);

// Authoritative Location Catalogue
router.get("/:id/catalogue-towns", requirePermission("catalog.view"), getCatalogueTowns);
router.get("/:id/catalogue-areas", requirePermission("catalog.view"), getCatalogueAreas);

export default router;
