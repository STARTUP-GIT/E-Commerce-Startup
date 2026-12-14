import { Router } from "express";
import {
    createState,
    getStates,
    getStateDetail,
    syncIndiaStates,
    updateState,
    deleteState
} from "../controllers/stateController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = Router();

router.use(adminAuth);

router.post("/", requirePermission("locations.districts.manage", "catalog.manage"), createState);
router.post("/sync-india", requirePermission("locations.districts.manage", "catalog.manage"), syncIndiaStates);
router.get("/", requirePermission("locations.districts.view", "catalog.view"), getStates);
router.get("/:idOrName", requirePermission("locations.districts.view", "catalog.view"), getStateDetail);
router.put("/:id", requirePermission("locations.districts.manage", "catalog.manage"), updateState);
router.delete("/:id", requirePermission("locations.districts.manage", "catalog.manage"), deleteState);

export default router;
