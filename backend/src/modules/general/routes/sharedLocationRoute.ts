import express from "express";
import {
    acquireLocation,
    resolveLocation,
    searchLocations,
    getPlaceDetails,
    checkServiceability,
    checkCanonicalServiceability,
    getLocationConfigVersion,
    getLocationDiagnostics,
    getAvailableCities,
    submitLocationRequest,
    getStatesList,
    getDistrictsList
} from "../controllers/sharedLocationController.js";
import { publicReadLimiter, writeLimiter } from "../../../middleware/rateLimiter.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = express.Router();

// Location acquisition, search and resolution
router.post("/acquire", acquireLocation);
router.post("/resolve", resolveLocation);
router.get("/search", publicReadLimiter, searchLocations);
router.get("/place-details", publicReadLimiter, getPlaceDetails);

// Serviceability checks & config sync version
router.post("/check-serviceability", checkServiceability);
router.get("/check-serviceability", checkServiceability);
router.get("/serviceability/check", checkCanonicalServiceability);
router.post("/serviceability/check", checkCanonicalServiceability);
router.get("/version", publicReadLimiter, getLocationConfigVersion);
router.get("/diagnostics", adminAuth, requirePermission("locations.diagnostics.view", "locations.districts.view"), getLocationDiagnostics);

// Available cities dynamically loaded from backend (no stale HTTP cache)
router.get("/available-cities", publicReadLimiter, getAvailableCities);

// Location requests (customers / sellers / guests)
router.post("/request", writeLimiter, submitLocationRequest);

// Operational lists
router.get("/states", publicReadLimiter, getStatesList);
router.get("/districts", publicReadLimiter, getDistrictsList);

export default router;
