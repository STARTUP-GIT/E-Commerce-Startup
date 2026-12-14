import type { Request , Response } from "express"
import { prisma } from "../../../config/prisma.js";
import { getObjectUrl, isValidS3Key, headObjectExists } from '../../../config/storage.js';
import { SellerStatus } from "@prisma/client";
import { SellerOrderStatus } from "@prisma/client";
import { generateShippingLabelPdf } from "../utils/generateShippingLabelPdf.js";
import { generateSellerInvoicePdf } from "../utils/generateSellerInvoicePdf.js";
import { safe } from "../../shared/utils/pdfHelpers.js";
import { notificationService } from "../../../services/notification/notification.service.js";

export const getOrders = async ( req: Request,res: Response) => {

    try {
        const sellerId = req.sellerId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        const shop = await prisma.shop.findUnique({
            where: {
                sellerId
            }
        });

        if (!shop) {
            return res.status(404).json({
                message: "Shop does not exist"
            });
        }

        const orders = await prisma.sellerOrder.findMany({
            where: {
                sellerId
            },
            include: {
                seller: {
                    include: {
                        shop: true
                    }
                },
                order: {
                    include: {
                        payments: true,
                        packagingSnapshots: true
                    }
                },
                items: {
                    include: {
                        product: true
                    }
                },
                packingProof: true,
                packagingSnapshots: true,
                delivery: true
            },
            orderBy: {
                createdAt: "desc"
            },
            take: 1000
        });

        const mappedOrders = orders.map(o => {
            const deadline = o.targetReadyDate || o.readyByAt;
            const isPendingOrProcessing = ["PENDING", "ACCEPTED", "PROCESSING"].includes(o.status);
            const isOverdue = Boolean(deadline && isPendingOrProcessing && new Date() > new Date(deadline));
            const isApproachingDeadline = Boolean(
                deadline &&
                isPendingOrProcessing &&
                !isOverdue &&
                (new Date(deadline).getTime() - Date.now() <= 24 * 60 * 60 * 1000)
            );
            const hasMadeToOrder = o.items?.some((i: any) => i.fulfilmentType === "MADE_TO_ORDER" || i.product?.fulfilmentType === "MADE_TO_ORDER");

            return {
                ...o,
                delivery: o.delivery
                    ? {
                        ...o.delivery,
                        pickupOtpHash: undefined,
                        deliveryOtpHash: undefined,
                        pickupQrToken: undefined,
                    }
                    : null,
                totalPrice: Number(o.subtotal) + Number(o.shippingAmount) + Number(o.taxAmount) + Number(o.packingFee),
                isOverdue,
                isApproachingDeadline,
                hasMadeToOrder,
            };
        });

        return res.status(200).json({
            count: mappedOrders.length,
            orders: mappedOrders
        });

    } catch (error) {

        console.error(
            "GET ORDERS ERROR:",
            error
        );

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const seeOrders = async (
    req: Request,
    res: Response
) => {
    try {

        const sellerId = req.sellerId;
        const sellerOrderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!sellerOrderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: sellerOrderId as string,
                sellerId
            },
            include: {
                seller: {
                    include: {
                        shop: true
                    }
                },
                order: {
                    include: {
                        payments: true
                    }
                },

                items: {
                    include: {
                        product: true
                    }
                },

                packingProof: true,

                delivery: true,

                pickupSellerAddress: true,

                timelineEvents: {
                    orderBy: {
                        createdAt: "asc"
                    }
                }
            }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        const deadline = order.targetReadyDate || order.readyByAt;
        const isPendingOrProcessing = ["PENDING", "ACCEPTED", "PROCESSING"].includes(order.status);
        const isOverdue = Boolean(deadline && isPendingOrProcessing && new Date() > new Date(deadline));
        const isApproachingDeadline = Boolean(
            deadline &&
            isPendingOrProcessing &&
            !isOverdue &&
            (new Date(deadline).getTime() - Date.now() <= 24 * 60 * 60 * 1000)
        );
        const hasMadeToOrder = order.items?.some((i: any) => i.fulfilmentType === "MADE_TO_ORDER" || i.product?.fulfilmentType === "MADE_TO_ORDER");

        const mappedOrder = {
            ...order,
            delivery: order.delivery
                ? {
                    ...order.delivery,
                    pickupOtpHash: undefined,
                    deliveryOtpHash: undefined,
                    pickupQrToken: undefined,
                }
                : null,
            totalPrice: Number(order.subtotal) + Number(order.shippingAmount) + Number(order.taxAmount) + Number(order.packingFee),
            isOverdue,
            isApproachingDeadline,
            hasMadeToOrder,
        };

        return res.status(200).json({
            order: mappedOrder
        });

    } catch (error) {

        console.error(
            "SEE ORDER ERROR:",
            error
        );

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const acceptOrders = async (
    req: Request,
    res: Response
) => {
    try {

        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            },
            include: { order: true, items: { include: { product: true } } }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        if (order.status !== "PENDING") {
            return res.status(400).json({
                message: "Order has already been processed"
            });
        }

        const hasMadeToOrder = order.items?.some((i: any) => i.fulfilmentType === "MADE_TO_ORDER" || i.product?.fulfilmentType === "MADE_TO_ORDER");

        const updatedOrder = await prisma.sellerOrder.update({
            where: {
                id: orderId as string
            },
            data: {
                status: "PROCESSING",
                acceptedAt: new Date(),
                preparationStartedAt: new Date(),
            }
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "SELLER_ORDER",
                sellerOrderId: orderId as string,
                orderId: order.orderId,
                status: "PROCESSING",
                title: hasMadeToOrder ? "Preparation Started" : "Order Accepted",
                description: hasMadeToOrder
                    ? "Seller has accepted the order and started preparation of made-to-order items."
                    : "Seller has accepted the order and started processing for dispatch."
            }
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: hasMadeToOrder ? ("ORDER_PREPARATION_STARTED" as any) : "ORDER_CONFIRMED",
                title: hasMadeToOrder ? "Preparation Started" : "Order Processing",
                body: hasMadeToOrder
                    ? `Preparation for your made-to-order item(s) in order #${order.order.orderNumber} has begun! Expected completion: ${order.targetReadyDate ? new Date(order.targetReadyDate).toLocaleDateString() : 'Soon'}.`
                    : `Your order #${order.order.orderNumber} is now being processed by the seller.`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Accept order notify error:", err));
        }

        return res.status(200).json({
            message: "Order accepted successfully",
            order: updatedOrder
        });

    } catch (error) {

        console.error(
            "ACCEPT ORDER ERROR:",
            error
        );

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const rejectOrders = async (
    req: Request,
    res: Response
) => {
    try {

        const sellerId = req.sellerId;
        const orderId = req.params.orderId;
        const { reason } = req.body;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        if (!reason?.trim()) {
            return res.status(400).json({
                message: "Rejection reason is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            },
            include: { order: true, items: true }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        if (order.status !== "PENDING") {
            return res.status(400).json({
                message: "Order has already been processed"
            });
        }

        const updatedOrder = await prisma.$transaction(async (tx) => {
            const updated = await tx.sellerOrder.update({
                where: {
                    id: orderId as string
                },
                data: {
                    status: "CANCELLED",
                    rejectedAt: new Date(),
                    rejectionReason: reason.trim()
                }
            });

            // Restore capacity or stock
            for (const item of order.items || []) {
                if (item.fulfilmentType === "MADE_TO_ORDER") {
                    await tx.product.updateMany({
                        where: { id: item.productId, activeProductionOrders: { gt: 0 } },
                        data: { activeProductionOrders: { decrement: item.quantity } }
                    });
                } else {
                    if (item.productVariantId) {
                        await tx.productVariant.updateMany({
                            where: { id: item.productVariantId },
                            data: { stockQuantity: { increment: item.quantity } }
                        });
                    } else {
                        await tx.product.updateMany({
                            where: { id: item.productId },
                            data: { stockQuantity: { increment: item.quantity } }
                        });
                    }
                }
            }

            await tx.orderTimelineEvent.create({
                data: {
                    entityType: "SELLER_ORDER",
                    sellerOrderId: orderId as string,
                    orderId: order.orderId,
                    status: "CANCELLED",
                    title: "Order Rejected",
                    description: `Seller rejected the order: ${reason.trim()}`
                }
            });

            return updated;
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: "ORDER_CANCELLED",
                title: "Order Item Cancelled",
                body: `An item in your order #${order.order.orderNumber} was cancelled by the seller. Reason: ${reason.trim()}`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Reject order notify error:", err));
        }

        return res.status(200).json({
            message: "Order rejected successfully",
            order: updatedOrder
        });

    } catch (error) {

        console.error(
            "REJECT ORDER ERROR:",
            error
        );

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};


export const setReadyTime = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const { readyByAt } = req.body;
        if (!readyByAt) {
            return res.status(400).json({
                message: "Ready by time is required"
            });
        }

        const readyDate = new Date(readyByAt);
        if (isNaN(readyDate.getTime()) || readyDate <= new Date()) {
            return res.status(400).json({
                message: "Ready by time must be a valid future date"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            },
            include: { order: true }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        const updatedOrder = await prisma.sellerOrder.update({
            where: {
                id: orderId as string
            },
            data: {
                readyByAt: readyDate,
                targetReadyDate: readyDate
            }
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "SELLER_ORDER",
                sellerOrderId: orderId as string,
                orderId: order.orderId,
                status: order.status,
                title: "Preparation Schedule Updated",
                description: `Seller updated expected completion date to ${readyDate.toLocaleDateString()}.`
            }
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: "ORDER_PREPARATION_DELAY" as any,
                title: "Preparation Schedule Update",
                body: `The estimated ready date for order #${order.order.orderNumber} has been updated to ${readyDate.toLocaleDateString()}.`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Preparation delay notify error:", err));
        }

        return res.status(200).json({
            message: "Ready by time updated successfully",
            order: updatedOrder
        });

    } catch (error) {
        console.error("SET READY TIME ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const markReadyForPickup = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) return res.status(401).json({ message: "Unauthorized" });
        if (!orderId) return res.status(400).json({ message: "Order ID is required" });

        const order = await prisma.sellerOrder.findFirst({
            where: { id: orderId as string, sellerId },
            include: { order: true, items: { include: { product: true } } }
        });

        if (!order) return res.status(404).json({ message: "Order not found" });

        const validStatuses = ["PENDING", "ACCEPTED", "PROCESSING"];
        if (!validStatuses.includes(order.status)) {
            return res.status(400).json({ message: `Order cannot be marked ready for pickup from status ${order.status}` });
        }

        const now = new Date();
        const updatedOrder = await prisma.$transaction(async (tx) => {
            const updated = await tx.sellerOrder.update({
                where: { id: orderId as string },
                data: {
                    status: "READY_FOR_PICKUP",
                    readyByAt: now
                }
            });

            // Decrement activeProductionOrders for made-to-order items to release capacity
            for (const item of order.items) {
                if (item.fulfilmentType === "MADE_TO_ORDER" && item.product.maxConcurrentOrders) {
                    await tx.product.updateMany({
                        where: { id: item.productId, activeProductionOrders: { gt: 0 } },
                        data: { activeProductionOrders: { decrement: item.quantity } }
                    });
                }
            }

            await tx.orderTimelineEvent.create({
                data: {
                    entityType: "SELLER_ORDER",
                    sellerOrderId: orderId as string,
                    orderId: order.orderId,
                    status: "READY_FOR_PICKUP",
                    title: "Product Ready for Pickup",
                    description: "Product preparation has completed and is ready for pickup/delivery."
                }
            });

            return updated;
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: "ORDER_READY_FOR_PICKUP" as any,
                title: "Product Ready for Pickup",
                body: `Good news! Your order #${order.order.orderNumber} items are prepared and ready for pickup/delivery.`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Mark ready notify error:", err));
        }

        return res.status(200).json({
            message: "Order marked ready for pickup successfully",
            order: updatedOrder
        });

    } catch (error) {
        console.error("SET READY TIME ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const uploadPackingProof = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const { imageUrls, notes } = req.body;

        if (!imageUrls || !Array.isArray(imageUrls) || imageUrls.length === 0) {
            return res.status(400).json({
                message: "Packing proof image URLs must be a non-empty array"
            });
        }

        // Normalize image URLs/keys to S3 object URLs when possible
        const normalized: string[] = [];
        for (const v of imageUrls) {
            if (!v) {
                normalized.push(v);
                continue;
            }
            if (isValidS3Key(v)) {
                // if key reference, ensure object exists
                const exists = await headObjectExists(v);
                if (!exists) return res.status(400).json({ message: `S3 object not found for ${v}` });
                if (v.startsWith('uploads/')) normalized.push(getObjectUrl(v));
                else normalized.push(v);
                continue;
            }
            // allow external URLs as-is
            normalized.push(v);
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        const existingProof = await prisma.packingProof.findUnique({
            where: {
                sellerOrderId: orderId as string
            }
        });

        let proof;
        if (existingProof) {
            proof = await prisma.packingProof.update({
                where: {
                    sellerOrderId: orderId as string
                },
                data: {
                    imageUrls,
                    notes: notes?.trim() || null,
                    packedAt: new Date()
                }
            });
        } else {
            proof = await prisma.packingProof.create({
                data: {
                    sellerOrderId: orderId as string,
                    sellerId,
                    imageUrls: normalized,
                    notes: notes?.trim() || null,
                    packedAt: new Date()
                }
            });
        }

        return res.status(200).json({
            message: "Packing proof uploaded successfully",
            packingProof: proof
        });

    } catch (error) {
        console.error("UPLOAD PACKING PROOF ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const markPacked = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            },
            include: { order: true }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        if (order.status !== "PROCESSING" && order.status !== "ACCEPTED") {
            return res.status(400).json({
                message: "Order status must be ACCEPTED or PROCESSING to mark as packed"
            });
        }

        const proof = await prisma.packingProof.findUnique({
            where: {
                sellerOrderId: orderId as string
            }
        });

        if (!proof) {
            return res.status(400).json({
                message: "Please upload packing proof before marking as packed"
            });
        }

        const updatedOrder = await prisma.sellerOrder.update({
            where: {
                id: orderId as string
            },
            data: {
                status: "PACKED",
                packedAt: new Date()
            }
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "SELLER_ORDER",
                sellerOrderId: orderId as string,
                orderId: order.orderId,
                status: "PACKED",
                title: "Order Packed",
                description: "Seller has packed the items and verified the packing proof."
            }
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: "ORDER_CONFIRMED",
                title: "Order Packed",
                body: `Your order #${order.order.orderNumber} items have been packed and prepared for dispatch.`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Mark packed notify error:", err));
        }

        return res.status(200).json({
            message: "Order marked as packed successfully",
            order: updatedOrder
        });

    } catch (error) {
        console.error("MARK PACKED ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const markShipped = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            },
            include: { order: true }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        const allowedStatuses: string[] = ["PACKED", "READY_TO_SHIP", "READY_FOR_PICKUP", "PROCESSING"];
        if (!allowedStatuses.includes(order.status)) {
            return res.status(400).json({
                message: "Order status must be PACKED or READY_TO_SHIP to mark as shipped"
            });
        }

        const updatedOrder = await prisma.sellerOrder.update({
            where: {
                id: orderId as string
            },
            data: {
                status: "SHIPPED",
                shippedAt: new Date()
            }
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "SELLER_ORDER",
                sellerOrderId: orderId as string,
                orderId: order.orderId,
                status: "SHIPPED",
                title: "Order Shipped",
                description: "Order has been shipped and is in transit."
            }
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: "ORDER_SHIPPED",
                title: "Order Shipped",
                body: `Your order #${order.order.orderNumber} has been shipped and is in transit!`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Mark shipped notify error:", err));
        }

        return res.status(200).json({
            message: "Order marked as shipped successfully",
            order: updatedOrder
        });

    } catch (error) {
        console.error("MARK SHIPPED ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const markDelivered = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            },
            include: { order: true }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        if (order.status !== "SHIPPED") {
            return res.status(400).json({
                message: "Order must be in SHIPPED status to mark as delivered"
            });
        }

        if (order.deliveryMode === "PLATFORM") {
            return res.status(403).json({
                message: "Platform-managed deliveries must be completed by the assigned delivery partner via customer OTP verification."
            });
        }

        const updatedOrder = await prisma.sellerOrder.update({
            where: {
                id: orderId as string
            },
            data: {
                status: "DELIVERED",
                deliveredAt: new Date()
            }
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "SELLER_ORDER",
                sellerOrderId: orderId as string,
                orderId: order.orderId,
                status: "DELIVERED",
                title: "Order Delivered",
                description: "Order has been successfully delivered to the customer."
            }
        });

        if (order.order?.customerId) {
            notificationService.createNotification({
                recipientType: "CUSTOMER",
                recipientId: order.order.customerId,
                type: "ORDER_DELIVERED",
                title: "Order Delivered",
                body: `Your order #${order.order.orderNumber} has been delivered successfully!`,
                data: { route: "/orders", entityType: "ORDER", entityId: order.orderId }
            }).catch(err => console.error("Mark delivered notify error:", err));
        }

        return res.status(200).json({
            message: "Order marked as delivered successfully",
            order: updatedOrder
        });

    } catch (error) {
        console.error("MARK DELIVERED ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const getOrderTimeline = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        if (!orderId) {
            return res.status(400).json({
                message: "Order ID is required"
            });
        }

        const order = await prisma.sellerOrder.findFirst({
            where: {
                id: orderId as string,
                sellerId
            }
        });

        if (!order) {
            return res.status(404).json({
                message: "Order not found"
            });
        }

        const timeline = await prisma.orderTimelineEvent.findMany({
            where: {
                sellerOrderId: orderId as string
            },
            orderBy: {
                occurredAt: "asc"
            }
        });

        return res.status(200).json({
            count: timeline.length,
            timeline
        });

    } catch (error) {
        console.error("GET ORDER TIMELINE ERROR:", error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export const markCodCollected = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        if (!orderId) {
            return res.status(400).json({ message: "Order ID is required" });
        }

        const sellerOrder = await prisma.sellerOrder.findFirst({
            where: { id: orderId as string, sellerId },
            include: { order: { include: { payments: true } } }
        });

        if (!sellerOrder) {
            return res.status(404).json({ message: "Order not found" });
        }

        if (sellerOrder.status !== "DELIVERED") {
            return res.status(400).json({ message: "Order must be in DELIVERED status to mark COD as collected" });
        }

        const paymentMethod = sellerOrder.paymentMethod || sellerOrder.order.paymentMethod;
        if (paymentMethod !== "COD") {
            return res.status(400).json({ message: "Order payment method is not Cash on Delivery" });
        }

        if (sellerOrder.order.codCollected) {
            return res.status(400).json({ message: "COD has already been collected for this order" });
        }

        const payment = await prisma.payment.findFirst({
            where: { orderId: sellerOrder.orderId }
        });

        if (!payment) {
            return res.status(400).json({ message: "No payment record found for this order" });
        }

        const now = new Date();

        const updatedOrder = await prisma.$transaction(async (tx) => {
            await tx.payment.update({
                where: { id: payment.id },
                data: {
                    status: "PAID",
                    paidAt: now
                }
            });

            const order = await tx.order.update({
                where: { id: sellerOrder.orderId },
                data: {
                    codCollected: true,
                    codCollectedAt: now,
                    codCollectedBy: sellerId
                }
            });

            await tx.orderTimelineEvent.create({
                data: {
                    entityType: "SELLER_ORDER",
                    sellerOrderId: sellerOrder.id,
                    orderId: sellerOrder.orderId,
                    status: sellerOrder.status,
                    title: "COD Payment Collected",
                    description: `Cash on delivery payment of ₹${sellerOrder.order.grandTotal} collected by seller.`
                }
            });

            return order;
        });

        return res.status(200).json({
            message: "COD payment marked as collected successfully",
            paymentStatus: "PAID",
            order: updatedOrder
        });
    } catch (error) {
        console.error("MARK COD COLLECTED ERROR:", error);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

export const assignDeliveryMethod = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;
        const { deliveryMethod } = req.body;

        if (!sellerId) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        if (!orderId) {
            return res.status(400).json({ message: "Order ID is required" });
        }

        if (!deliveryMethod || typeof deliveryMethod !== "string") {
            return res.status(400).json({ message: "Delivery method is required" });
        }

        const normalizedMethod = deliveryMethod.trim().toUpperCase();

        // Validate method exists and is enabled
        const methodSetting = await prisma.deliveryMethodSetting.findFirst({
            where: {
                code: normalizedMethod,
                enabled: true,
            },
        });

        if (!methodSetting) {
            return res.status(400).json({
                message: `Delivery method '${normalizedMethod}' does not exist or is not enabled`,
            });
        }

        // Also check alternate code for SELLER_DELIVERY / SELF_DELIVERY
        const validCodes = [methodSetting.code.toUpperCase()];
        if (methodSetting.code.toUpperCase() === "SELLER_DELIVERY") {
            validCodes.push("SELF_DELIVERY");
        } else if (methodSetting.code.toUpperCase() === "SELF_DELIVERY") {
            validCodes.push("SELLER_DELIVERY");
        }

        const sellerOrder = await prisma.sellerOrder.findFirst({
            where: { id: orderId as string, sellerId },
        });

        if (!sellerOrder) {
            return res.status(404).json({ message: "Order not found" });
        }

        if (sellerOrder.selectedDeliveryMethod) {
            return res.status(400).json({ message: "Delivery method has already been assigned to this order" });
        }

        const code = methodSetting.code.toUpperCase();
        let displayMethod = code;
        let titleName = methodSetting.name;
        if (code === "ATLASBASKET_DELIVERY" || code === "PORTAL_DELIVERY") {
            displayMethod = "ATLASBASKET_DELIVERY";
            titleName = "AtlasBasket Delivery";
        } else if (code === "SELLER_DELIVERY" || code === "SELF_DELIVERY") {
            displayMethod = "SELLER_DELIVERY";
            titleName = "Seller Delivery";
        } else if (code === "THIRD_PARTY_DELIVERY" || code === "THIRD_PARTY_ONLINE") {
            displayMethod = "THIRD_PARTY_DELIVERY";
            titleName = "Third-Party Online Delivery";
        }

        const isSelf = displayMethod === "SELLER_DELIVERY" || displayMethod === "SELF_DELIVERY";

        const updatedOrder = await prisma.sellerOrder.update({
            where: { id: orderId as string },
            data: {
                selectedDeliveryMethod: displayMethod,
                deliveryMode: isSelf ? "SELF" : "PLATFORM",
                deliveryAssignedAt: new Date(),
                deliveryAssignedBy: "SELLER",
            },
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "SELLER_ORDER",
                sellerOrderId: orderId as string,
                orderId: sellerOrder.orderId,
                status: sellerOrder.status,
                title: "Delivery Method Assigned",
                description: `Delivery method set to ${titleName}.`,
            },
        });

        return res.status(200).json({
            message: "Delivery method assigned successfully",
            order: updatedOrder,
        });
    } catch (error) {
        console.error("ASSIGN DELIVERY METHOD ERROR:", error);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

export const getAllowedDeliveryMethods = async (req: Request, res: Response) => {
    try {
        const { ensureDefaultDeliveryMethods, isThirdPartyDeliveryConfigured } = await import("../../admin/controllers/deliveryMethodController.js");
        await ensureDefaultDeliveryMethods();
        const methods = await prisma.deliveryMethodSetting.findMany({
            where: { enabled: true },
            orderBy: { displayOrder: "asc" },
        });

        const isThirdPartyConfigured = isThirdPartyDeliveryConfigured();
        const filtered = methods.filter((m) => {
            const code = m.code.toUpperCase();
            if (code === "THIRD_PARTY_DELIVERY" || code === "THIRD_PARTY_ONLINE") {
                return isThirdPartyConfigured;
            }
            return true;
        });

        return res.status(200).json({ deliveryMethods: filtered });
    } catch (error: any) {
        console.error("GET ALLOWED DELIVERY METHODS ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const downloadShippingLabel = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        if (!orderId) {
            return res.status(400).json({ message: "Order ID is required" });
        }

        const sellerOrder = await prisma.sellerOrder.findFirst({
            where: { id: orderId as string, sellerId },
            include: {
                seller: {
                    include: {
                        shop: true,
                    },
                },
                order: {
                    include: {
                        shippingAddress: true,
                        customer: true,
                        payments: {
                            orderBy: { createdAt: "desc" },
                            take: 1,
                        },
                    },
                },
                pickupSellerAddress: true,
                delivery: {
                    include: {
                        deliveryPartner: true,
                    },
                },
            },
        });

        if (!sellerOrder) {
            return res.status(404).json({ message: "Order not found" });
        }

        const allowedStatuses: string[] = [
            "ACCEPTED",
            "PROCESSING",
            "READY_TO_SHIP",
            "READY_FOR_PICKUP",
            "PACKED",
            "SHIPPED",
            "DELIVERED",
        ];

        if (!allowedStatuses.includes(sellerOrder.status)) {
            return res.status(400).json({
                message: "Shipping label is only available for accepted or beyond orders",
            });
        }

        const shippingAddress = sellerOrder.order.shippingAddress;
        const customer = sellerOrder.order.customer;
        const seller = sellerOrder.seller;
        const shop = seller.shop;
        const pickupAddress = sellerOrder.pickupSellerAddress;
        const payment = sellerOrder.order.payments?.[0];
        const isPaid = payment?.status === "PAID" || payment?.status === "COMPLETED";

        const deliveryType = sellerOrder.deliveryMode === "SELF" ? "SELF" : "PLATFORM";
        const deliveryProvider = sellerOrder.delivery?.deliveryPartner
            ? `${sellerOrder.delivery.deliveryPartner.firstName} ${sellerOrder.delivery.deliveryPartner.lastName}`
            : null;

        const trackingId = sellerOrder.delivery?.deliveryNumber || `TRK${sellerOrder.order.orderNumber}`;

        const labelData = {
            order: {
                orderNumber: sellerOrder.order.orderNumber,
                trackingId,
                orderDate: sellerOrder.order.placedAt || sellerOrder.order.createdAt,
            },
            customer: {
                fullName: shippingAddress.fullName || `${safe(customer.firstName)} ${safe(customer.lastName)}`.trim(),
                phone: shippingAddress.phone || safe(customer.phone),
                addressLine1: shippingAddress.addressLine1,
                addressLine2: shippingAddress.addressLine2,
                city: shippingAddress.city,
                state: shippingAddress.state,
                postalCode: shippingAddress.postalCode,
            },
            seller: {
                shopName: shop?.name || `${seller.firstName} ${seller.lastName}`,
                city: pickupAddress?.city || "",
                state: pickupAddress?.state || "",
            },
            deliveryType,
            deliveryProvider: deliveryProvider || sellerOrder.selectedDeliveryMethod || null,
            isPaid,
            grandTotal: Number(sellerOrder.order.grandTotal),
        };

        const doc = await generateShippingLabelPdf(labelData);

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="shipping-label-${sellerOrder.order.orderNumber}.pdf"`);

        doc.pipe(res);
        doc.end();

    } catch (error) {
        console.error("DOWNLOAD SHIPPING LABEL ERROR:", error);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

export const downloadInvoice = async (req: Request, res: Response) => {
    try {
        const sellerId = req.sellerId;
        const orderId = req.params.orderId;

        if (!sellerId) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        if (!orderId) {
            return res.status(400).json({ message: "Order ID is required" });
        }

        const sellerOrder = await prisma.sellerOrder.findFirst({
            where: { id: orderId as string, sellerId },
            include: {
                seller: {
                    include: {
                        shop: true,
                    },
                },
                order: {
                    include: {
                        shippingAddress: true,
                        customer: true,
                        payments: {
                            orderBy: { createdAt: "desc" },
                            take: 1,
                        },
                    },
                },
                items: {
                    include: {
                        product: {
                            include: {
                                category: true,
                            },
                        },
                    },
                },
                pickupSellerAddress: true,
                delivery: {
                    include: {
                        deliveryPartner: true,
                    },
                },
            },
        });

        if (!sellerOrder) {
            return res.status(404).json({ message: "Order not found" });
        }

        const allowedStatuses: string[] = [
            "ACCEPTED",
            "PROCESSING",
            "READY_TO_SHIP",
            "READY_FOR_PICKUP",
            "PACKED",
            "SHIPPED",
            "DELIVERED",
        ];

        if (!allowedStatuses.includes(sellerOrder.status)) {
            return res.status(400).json({
                message: "Invoice is only available for accepted or beyond orders",
            });
        }

        const shippingAddress = sellerOrder.order.shippingAddress;
        const customer = sellerOrder.order.customer;
        const shop = sellerOrder.seller.shop;
        const pickupAddress = sellerOrder.pickupSellerAddress;
        const payment = sellerOrder.order.payments?.[0];

        const invoiceData = {
            invoiceNumber: `INV-${sellerOrder.order.orderNumber}`,
            orderNumber: sellerOrder.order.orderNumber,
            orderDate: sellerOrder.order.placedAt || sellerOrder.order.createdAt,
            status: sellerOrder.status,
            paymentMethod: sellerOrder.paymentMethod || sellerOrder.order.paymentMethod,
            selectedDeliveryMethod: sellerOrder.selectedDeliveryMethod || sellerOrder.order.selectedDeliveryMethod,
            deliveryMode: sellerOrder.deliveryMode,
            seller: {
                shopName: shop?.name || `${sellerOrder.seller.firstName} ${sellerOrder.seller.lastName}`,
                businessName: shop?.businessName,
                gstNumber: shop?.gstNumber,
                gstRegistered: shop?.gstRegistered,
                supportEmail: shop?.supportEmail,
                supportPhone: shop?.supportPhone,
                logoUrl: shop?.logoUrl,
                city: pickupAddress?.city || "",
                state: pickupAddress?.state || "",
            },
            customer: {
                fullName: shippingAddress.fullName || `${safe(customer.firstName)} ${safe(customer.lastName)}`.trim(),
                phone: shippingAddress.phone || safe(customer.phone),
                email: customer.email,
                addressLine1: shippingAddress.addressLine1,
                addressLine2: shippingAddress.addressLine2,
                city: shippingAddress.city,
                state: shippingAddress.state,
                postalCode: shippingAddress.postalCode,
                country: shippingAddress.country,
            },
            items: sellerOrder.items.map((item) => ({
                productName: item.productName,
                productSku: item.productSku,
                variantName: item.variantName,
                quantity: item.quantity,
                unitPrice: Number(item.unitPrice),
                totalPrice: Number(item.totalPrice),
                taxAmount: Number(item.taxAmount),
                discountAmount: Number(item.discountAmount),
                categoryName: item.product.category?.name || null,
            })),
            subtotal: Number(sellerOrder.subtotal),
            packingFee: Number(sellerOrder.packingFee),
            shippingAmount: Number(sellerOrder.shippingAmount),
            taxAmount: Number(sellerOrder.taxAmount),
            platformCommission: Number(sellerOrder.platformCommission),
            grandTotal: Number(sellerOrder.order.grandTotal),
            paymentStatus: payment?.status || "PENDING",
            trackingId: sellerOrder.delivery?.deliveryNumber || null,
            deliveryProvider: sellerOrder.delivery?.deliveryPartner
                ? `${sellerOrder.delivery.deliveryPartner.firstName} ${sellerOrder.delivery.deliveryPartner.lastName}`
                : null,
        };

        const doc = await generateSellerInvoicePdf(invoiceData);

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="invoice-${sellerOrder.order.orderNumber}.pdf"`);

        doc.pipe(res);
        doc.end();

    } catch (error) {
        console.error("DOWNLOAD INVOICE ERROR:", error);
        if (!res.headersSent) {
            return res.status(500).json({ message: "Internal Server Error" });
        }
    }
};
