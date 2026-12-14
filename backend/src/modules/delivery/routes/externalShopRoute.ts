import express from "express";
import {
  createExternalShop,
  listExternalShops,
  getExternalShop,
  updateExternalShop,
  requestShopDelivery,
  trackDelivery,
} from "../controllers/externalShopController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";
import { polymorphicAuth } from "../../../middleware/polymorphicAuth.js";
import { writeLimiter } from "../../../middleware/rateLimiter.js";

const router = express.Router();

// Authenticated delivery tracking (ownership verified in controller)
router.get("/api/delivery/track/:id", polymorphicAuth, writeLimiter, trackDelivery);

// Admin-managed external shop endpoints
router.post("/api/delivery/external/shops", adminAuth, requirePermission("delivery.manage"), writeLimiter, createExternalShop);
router.get("/api/delivery/external/shops", adminAuth, requirePermission("delivery.view"), listExternalShops);
router.get("/api/delivery/external/shops/:id", adminAuth, requirePermission("delivery.view"), getExternalShop);
router.patch("/api/delivery/external/shops/:id", adminAuth, requirePermission("delivery.manage"), writeLimiter, updateExternalShop);
router.post("/api/delivery/external/shops/:id/request", adminAuth, requirePermission("delivery.manage"), writeLimiter, requestShopDelivery);

export default router;
