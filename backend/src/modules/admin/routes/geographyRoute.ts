import express from "express";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";
import {
    assignRegionPermission,
    deletePincode,
    getGeographyOverview,
    getGeographySettings,
    getMasterGeographyTable,
    getMyRegionPermissions,
    listAssignableAdmins,
    listGeographyAuditLogs,
    listPincodes,
    listRegionPermissions,
    previewConfigurationImpact,
    revokeRegionPermission,
    updateGeographySettings,
    updateRegionPermission,
    upsertPincode,
    validatePolygonPayload,
    getDistrictsSummary,
    globalGeographySearch,
    getMasterDataImportSources,
    previewMasterDataImport,
    commitMasterDataImport,
    listMasterDataImportBatches,
    getMasterDataImportBatch,
    getGeographyEntityDetail,
    getMapContext,
    listAllSubdivisions,
} from "../controllers/geographyController.js";

const router = express.Router();

router.use(adminAuth);

const VIEW_PERMS = ["locations.districts.view", "catalog.view"] as const;
const MANAGE_PERMS = [
    "locations.districts.manage",
    "locations.towns.manage",
    "locations.localities.manage",
    "locations.areas.manage",
    "locations.polygons.manage",
    "locations.availability.manage",
    "catalog.manage",
] as const;

router.get("/overview", requirePermission(...VIEW_PERMS), getGeographyOverview);
router.get("/master-table", requirePermission(...VIEW_PERMS), getMasterGeographyTable);
router.get("/districts-summary", requirePermission(...VIEW_PERMS), getDistrictsSummary);
router.get("/map-context", requirePermission(...VIEW_PERMS), getMapContext);
router.get("/entity/:entityType/:entityId", requirePermission(...VIEW_PERMS), getGeographyEntityDetail);
router.get("/subdivisions", requirePermission(...VIEW_PERMS), listAllSubdivisions);
router.get("/search", requirePermission(...VIEW_PERMS), globalGeographySearch);
router.get("/import/sources", requirePermission(...VIEW_PERMS), getMasterDataImportSources);
router.post("/import/preview", requirePermission(...VIEW_PERMS), previewMasterDataImport);
router.post("/import/commit", requirePermission("locations.districts.manage", "locations.settings.manage", "catalog.manage"), commitMasterDataImport);
router.get("/import/batches", requirePermission(...VIEW_PERMS), listMasterDataImportBatches);
router.get("/import/batches/:batchId", requirePermission(...VIEW_PERMS), getMasterDataImportBatch);
router.post("/preview-impact", requirePermission(...VIEW_PERMS), previewConfigurationImpact);
router.post("/polygons/validate", requirePermission(...VIEW_PERMS), validatePolygonPayload);

// PIN Code Management
router.get("/pincodes", requirePermission(...VIEW_PERMS), listPincodes);
router.post("/pincodes", requirePermission("locations.pincodes.manage", ...MANAGE_PERMS), upsertPincode);
router.put("/pincodes", requirePermission("locations.pincodes.manage", ...MANAGE_PERMS), upsertPincode);
router.delete("/pincodes/:id", requirePermission("locations.pincodes.manage", ...MANAGE_PERMS), deletePincode);

// Audit History
router.get("/audit-logs", requirePermission("locations.audit.view", "audit_logs.view", ...VIEW_PERMS), listGeographyAuditLogs);

// Geography Settings (Accuracy & PIN fallback policy)
router.get("/settings", requirePermission(...VIEW_PERMS), getGeographySettings);
router.put("/settings", requirePermission("locations.settings.manage", "locations.districts.manage", "catalog.manage"), updateGeographySettings);

// Region-Wise Administrator Permissions
router.get("/permissions/me", getMyRegionPermissions);
router.get("/admins", requirePermission("locations.permissions.view", "locations.permissions.manage", "admin.users.view", ...VIEW_PERMS), listAssignableAdmins);
router.get("/permissions", requirePermission("locations.permissions.view", "locations.permissions.manage", ...VIEW_PERMS), listRegionPermissions);
router.post("/permissions", requirePermission("locations.permissions.manage", "admin.roles.manage", "locations.districts.manage"), assignRegionPermission);
router.patch("/permissions/:id", requirePermission("locations.permissions.manage", "admin.roles.manage", "locations.districts.manage"), updateRegionPermission);
router.delete("/permissions/:id", requirePermission("locations.permissions.manage", "admin.roles.manage", "locations.districts.manage"), revokeRegionPermission);

export default router;
