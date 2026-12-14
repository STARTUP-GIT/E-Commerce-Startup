import express from "express";
import type { Request, Response, NextFunction } from "express";
import { verifyAccessToken } from "../../../config/token.js";
import { requirePermission } from "../../../middleware/requirePermission.js";
import {
    togglePackingFee,
    approvePackingFee,
    revokePackingFee,
    createPayment,
    verifyPayment,
    refundPayment,
    reconcilePhonePeRefund,
    phonepeRefundCallback,
    paymentWebhook,
    getPayment,
    getPaymentHistory,
    downloadInvoice
} from "../controllers/paymentController.js";
import { sellerAuth } from "../../../middleware/sellerAuth.js";
import { customerAuth } from "../../../middleware/customerAuth.js";
import { adminAuth } from "../../../middleware/adminAuth.js";
import {
    paymentLimiter,
    adminLimiter,
    adminFinancialLimiter,
    publicReadLimiter,
    webhookLimiter,
    writeLimiter,
} from "../../../middleware/rateLimiter.js";
import { prisma } from "../../../config/prisma.js";
import {
    validateCreatePaymentReq,
    validateVerifyPaymentReq,
    validateRefundPaymentReq
} from "../validators/paymentValidator.js";

const router = express.Router();

interface JwtPayload {
    id: string;
}

// Polymorphic authentication supporting customers, sellers, or administrative headers
const paymentAuth = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const customerToken = req.cookies.customer_session;
        const sellerToken = req.cookies.seller_session;
        const adminToken = req.cookies.admin_session || (req.headers.authorization?.toString().startsWith("Bearer ") ? req.headers.authorization.toString().split(" ")[1] : undefined);

        if (customerToken) {
            const decoded = verifyAccessToken(customerToken) as JwtPayload;
            const customer = await prisma.customer.findUnique({ where: { id: decoded.id } });
            if (!customer || customer.isBanned || customer.isDeactivated || customer.scheduledDeleteAt !== null) {
                return res.status(401).json({ message: "Unauthorized" });
            }
            req.customerId = decoded.id;
            return next();
        }

        if (sellerToken) {
            const decoded = verifyAccessToken(sellerToken) as JwtPayload;
            const seller = await prisma.seller.findUnique({ where: { id: decoded.id } });
            if (!seller || seller.isBanned || seller.isDeactivated || seller.status !== "ACTIVE" || seller.scheduledDeleteAt !== null) {
                return res.status(401).json({ message: "Unauthorized" });
            }
            req.sellerId = decoded.id;
            return next();
        }

        if (adminToken) {
            const decoded = verifyAccessToken(adminToken) as JwtPayload;
            const admin = await prisma.admin.findUnique({ where: { id: decoded.id } });
            if (!admin || !admin.isActive || (admin.status && admin.status !== "ACTIVE")) {
                return res.status(401).json({ message: "Unauthorized" });
            }
            req.adminId = decoded.id;
            return next();
        }

        return res.status(401).json({ message: "Unauthorized" });
    } catch (error) {
        return res.status(401).json({ message: "Invalid token" });
    }
};

// Seller packing fee configurations
router.patch("/api/payment/shop/packing-fee", sellerAuth, writeLimiter, togglePackingFee);

// Admin packing fee approvals/revocations
router.patch("/api/payment/admin/shops/:shopId/packing-fee/approve", adminAuth, adminLimiter, approvePackingFee);
router.patch("/api/payment/admin/shops/:shopId/packing-fee/revoke", adminAuth, adminLimiter, revokePackingFee);

// Core payment flows
router.post("/api/payment/create", customerAuth, paymentLimiter, validateCreatePaymentReq, createPayment);
router.post("/api/payment/verify", customerAuth, paymentLimiter, validateVerifyPaymentReq, verifyPayment);
router.post("/api/payment/refund", adminAuth, requirePermission("payments.refund"), adminFinancialLimiter, validateRefundPaymentReq, refundPayment);
router.post("/api/payment/refund/reconcile", adminAuth, requirePermission("payments.refund"), adminFinancialLimiter, reconcilePhonePeRefund);

// Payment history & Invoices
router.get("/api/payment/history", paymentAuth, publicReadLimiter, getPaymentHistory);
router.get("/api/payment/invoice/:paymentId", paymentAuth, publicReadLimiter, downloadInvoice);
router.get("/api/payment/:paymentId", paymentAuth, publicReadLimiter, getPayment);

// Payment webhooks & PhonePe signed callbacks
router.post("/api/payment/webhook", webhookLimiter, paymentWebhook);
router.post("/api/payment/phonepe/refund-callback", webhookLimiter, phonepeRefundCallback);

export default router;
