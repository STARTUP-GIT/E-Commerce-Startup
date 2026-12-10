import express from "express";
import {
  getAllDeliveries,
  getDelivery,
  cancelDelivery,
  reassignDelivery,
  deliveryAnalytics,
  getLiveDeliveries,
  changeDeliveryShare,
} from "../controllers/adminDeliveryController.js";
import {
  getOverviewStats,
  getSettings,
  getOperationalCoverage,
  updateSettings,
  getSettingsAuditLogs,
  listRiders,
  getRiderDetail,
  verifyRider,
  updateRiderStatus,
  deleteRider,
  deleteRiderAadhaar,
  issueRiderStrike,
  revokeRiderStrike,
  verifyRiderDocument,
  listJobs,
  getJobDetail,
  getAdminDeliveryRoute,
  manualAssignRider,
  adminCancelDelivery,
  getPayoutOverview,
  processPayout,
  listIncidents,
  resolveIncident,
  reviewStrikeAppeal,
  getRiderConversations,
} from "../controllers/adminDeliveryOpsController.js";
import {
  createExternalShop,
  listExternalShops,
  getExternalShop,
  updateExternalShop,
  requestShopDelivery,
} from "../controllers/externalShopController.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";

const router = express.Router();

// ─── Legacy Deliveries Endpoints (Preserved for compatibility) ──────────────────
router.get("/deliveries/analytics", adminAuth, requirePermission("delivery.view"), deliveryAnalytics);
router.get("/deliveries/live", adminAuth, requirePermission("delivery.view"), getLiveDeliveries);
router.get("/deliveries", adminAuth, requirePermission("delivery.view"), getAllDeliveries);
router.get("/deliveries/:id", adminAuth, requirePermission("delivery.view"), getDelivery);
router.patch("/deliveries/:id/cancel", adminAuth, requirePermission("delivery.manage"), cancelDelivery);
router.patch("/deliveries/:id/reassign", adminAuth, requirePermission("delivery.manage"), reassignDelivery);
router.patch("/delivery-share", adminAuth, requirePermission("delivery.manage"), changeDeliveryShare);

// ─── Central Admin Delivery Platform Operations ─────────────────────────────────

// 1. Overview & Stats
router.get("/delivery/stats", adminAuth, requirePermission("delivery.view"), getOverviewStats);

// 2. Global Delivery Settings & Audit Logs (Single Source of Truth)
router.get("/delivery/settings", adminAuth, requirePermission("delivery.view"), getSettings);
router.get("/delivery/operational-coverage", adminAuth, requirePermission("delivery.view"), getOperationalCoverage);
router.put("/delivery/settings", adminAuth, requirePermission("delivery.manage"), updateSettings);
router.get("/delivery/settings/logs", adminAuth, requirePermission("delivery.view"), getSettingsAuditLogs);

// 3. Rider Verification & Management
router.get("/delivery/riders", adminAuth, requirePermission("delivery.view"), listRiders);
router.get("/delivery/riders/:id", adminAuth, requirePermission("delivery.view"), getRiderDetail);
router.post("/delivery/riders/:id/verify", adminAuth, requirePermission("delivery.manage"), verifyRider);
router.post("/delivery/riders/:id/status", adminAuth, requirePermission("delivery.manage"), updateRiderStatus);
router.post("/delivery/riders/:id/strikes", adminAuth, requirePermission("delivery.manage"), issueRiderStrike);
router.post("/delivery/strikes/:id/revoke", adminAuth, requirePermission("delivery.manage"), revokeRiderStrike);
router.post("/delivery/documents/:id/verify", adminAuth, requirePermission("delivery.manage"), verifyRiderDocument);
router.delete("/delivery/riders/:id/aadhaar", adminAuth, requirePermission("delivery.manage"), deleteRiderAadhaar);
router.delete("/delivery/riders/:id", adminAuth, requirePermission("delivery.manage"), deleteRider);
router.delete("/riders/:id", adminAuth, requirePermission("delivery.manage"), deleteRider);

// 4. Delivery Job Lifecycle Management
router.get("/delivery/jobs", adminAuth, requirePermission("delivery.view"), listJobs);
router.get("/delivery/jobs/:id", adminAuth, requirePermission("delivery.view"), getJobDetail);
router.get("/delivery/jobs/:id/route", adminAuth, requirePermission("delivery.view"), getAdminDeliveryRoute);
router.post("/delivery/jobs/:id/assign", adminAuth, requirePermission("delivery.manage"), manualAssignRider);
router.post("/delivery/jobs/:id/cancel", adminAuth, requirePermission("delivery.manage"), adminCancelDelivery);

// 5. Payout Management (Auditable financial ledger)
router.get("/delivery/payouts", adminAuth, requirePermission("payments.view"), getPayoutOverview);
router.post("/delivery/payouts/process", adminAuth, requirePermission("commissions.manage"), processPayout);

// 6. Incidents, Damage Disputes & Strikes
router.get("/delivery/incidents", adminAuth, requirePermission("delivery.view"), listIncidents);
router.post("/delivery/incidents/:id/resolve", adminAuth, requirePermission("delivery.manage"), resolveIncident);
router.post("/delivery/strikes/:id/appeal", adminAuth, requirePermission("delivery.manage"), reviewStrikeAppeal);

// 7. Rider Support Chat Inbox
router.get("/delivery/conversations", adminAuth, requirePermission("delivery.view"), getRiderConversations);

// 8. External Local Shops Management
router.get("/delivery/shops", adminAuth, requirePermission("delivery.view"), listExternalShops);
router.post("/delivery/shops", adminAuth, requirePermission("delivery.manage"), createExternalShop);
router.get("/delivery/shops/:id", adminAuth, requirePermission("delivery.view"), getExternalShop);
router.patch("/delivery/shops/:id", adminAuth, requirePermission("delivery.manage"), updateExternalShop);
router.post("/delivery/shops/:id/request-delivery", adminAuth, requirePermission("delivery.manage"), requestShopDelivery);

export default router;
