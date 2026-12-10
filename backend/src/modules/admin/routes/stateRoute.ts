import { Router } from "express";
import {
    createState,
    getStates,
    updateState,
    deleteState
} from "../controllers/stateController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = Router();

router.use(adminAuth);

router.post("/", requirePermission("locations.districts.manage", "catalog.manage"), createState);
router.get("/", requirePermission("locations.districts.view", "catalog.view"), getStates);
router.put("/:id", requirePermission("locations.districts.manage", "catalog.manage"), updateState);
router.delete("/:id", requirePermission("locations.districts.manage", "catalog.manage"), deleteState);

export default router;
