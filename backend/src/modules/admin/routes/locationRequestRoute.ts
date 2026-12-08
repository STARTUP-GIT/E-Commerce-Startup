import express from "express";
import {
    listLocationRequests,
    updateLocationRequest,
    getLocationRequestsSummary,
    createServiceAreaFromRequest,
    assignRequestToServiceArea,
    dismissDuplicateRequests,
} from "../controllers/locationRequestController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = express.Router();

router.use(adminAuth);

router.get("/summary", requirePermission("catalog.view"), getLocationRequestsSummary);
router.get("/", requirePermission("catalog.view"), listLocationRequests);
router.patch("/:id", requirePermission("catalog.manage"), updateLocationRequest);
router.post("/:id/create-service-area", requirePermission("catalog.manage"), createServiceAreaFromRequest);
router.post("/:id/assign-area", requirePermission("catalog.manage"), assignRequestToServiceArea);
router.post("/:id/dismiss-duplicates", requirePermission("catalog.manage"), dismissDuplicateRequests);

export default router;
