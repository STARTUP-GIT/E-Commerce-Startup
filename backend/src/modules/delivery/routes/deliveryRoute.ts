import express from "express";
import {
  createDelivery,
  cancelDelivery,
  getDelivery,
  getDeliveries,
  trackDelivery,
  getTrackedDeliveryRoute,
  assignDeliveryPartner,
  updateDeliveryStatus,
  markPickedUp,
  markOutForDelivery,
  markDelivered,
  uploadDeliveryProof,
  getDeliveryTimeline,
  calculateDeliveryCharge
} from "../controllers/deliveryController.js";
import {
  validateCreateDelivery,
  validateAssignDriver,
  validateUpdateStatus,
  validatePickup,
  validateProof,
  validateCalculate
} from "../validators/deliveryValidator.js";
import { customerAuth } from "../../../middleware/customerAuth.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";
import { polymorphicAuth } from "../../../middleware/polymorphicAuth.js";
import { writeLimiter, uploadLimiter } from "../../../middleware/rateLimiter.js";

const router = express.Router();

router.post("/api/delivery/create", adminAuth, requirePermission("delivery.manage"), writeLimiter, validateCreateDelivery, createDelivery);
router.get("/api/delivery/:id", adminAuth, requirePermission("delivery.view"), writeLimiter, getDelivery);
router.get("/api/deliveries", adminAuth, requirePermission("delivery.view"), writeLimiter, getDeliveries);
router.get("/api/delivery/track/:id", polymorphicAuth, writeLimiter, trackDelivery);
router.get("/api/delivery/track/:id/route", polymorphicAuth, writeLimiter, getTrackedDeliveryRoute);
router.patch("/api/delivery/:id/assign", adminAuth, requirePermission("delivery.manage"), writeLimiter, validateAssignDriver, assignDeliveryPartner);
router.patch("/api/delivery/:id/status", adminAuth, requirePermission("delivery.manage"), writeLimiter, validateUpdateStatus, updateDeliveryStatus);
router.patch("/api/delivery/pickup", adminAuth, requirePermission("delivery.manage"), writeLimiter, validatePickup, markPickedUp);
router.patch("/api/delivery/out-for-delivery", adminAuth, requirePermission("delivery.manage"), writeLimiter, validatePickup, markOutForDelivery);
router.patch("/api/delivery/delivered", adminAuth, requirePermission("delivery.manage"), writeLimiter, validatePickup, markDelivered);
router.post("/api/delivery/proof", adminAuth, requirePermission("delivery.manage"), uploadLimiter, validateProof, uploadDeliveryProof);
router.get("/api/delivery/:id/timeline", polymorphicAuth, writeLimiter, getDeliveryTimeline);
router.post("/api/delivery/calculate", adminAuth, requirePermission("delivery.view"), writeLimiter, validateCalculate, calculateDeliveryCharge);

export default router;
