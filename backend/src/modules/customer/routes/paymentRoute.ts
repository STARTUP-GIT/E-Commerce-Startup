import express from "express";
import {
    createPayment,
    verifyPayment,
} from "../controllers/paymentController.js";
import {
    refundPayment,
    reconcilePhonePeRefund,
    paymentWebhook,
    phonepeRefundCallback
} from "../../payments/controllers/paymentController.js";
import { customerAuth } from "../../../middleware/customerAuth.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import { requirePermission } from "../../../middleware/requirePermission.js";
import { adminFinancialLimiter, paymentLimiter, webhookLimiter } from "../../../middleware/rateLimiter.js";

const router = express.Router();

router.post("/api/payment/create", customerAuth, paymentLimiter, createPayment);
router.post("/api/payment/verify", customerAuth, paymentLimiter, verifyPayment);
router.post("/api/payment/refund", adminAuth, requirePermission("payments.refund"), adminFinancialLimiter, refundPayment);
router.post("/api/payment/refund/reconcile", adminAuth, requirePermission("payments.refund"), adminFinancialLimiter, reconcilePhonePeRefund);
router.post("/api/payment/webhook", webhookLimiter, paymentWebhook); // No authentication for webhook callback
router.post("/api/payment/phonepe/refund-callback", webhookLimiter, phonepeRefundCallback);

export default router;
