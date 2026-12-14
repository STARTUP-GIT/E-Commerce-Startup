import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { DeliveryDispatchService } from "../services/deliveryDispatch.service.js";
import { DeliveryExecutionService } from "../services/deliveryExecution.service.js";
import { GoogleMapsService } from "../services/googleMaps.service.js";
import { DeliveryIncidentService } from "../services/deliveryIncident.service.js";
import { logger } from "../../../config/logger.js";

export const getOffers = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const offers = await prisma.deliveryAssignment.findMany({
      where: {
        deliveryPartnerId: riderId,
        status: "OFFERED",
        expiresAt: { gt: new Date() },
      },
      include: {
        delivery: {
          include: {
            externalShop: { select: { name: true, category: true } },
          },
        },
      },
      orderBy: { offeredAt: "desc" },
    });

    const formatted = offers.map((o) => {
      const now = Date.now();
      const expiresAtMs = new Date(o.expiresAt).getTime();
      const remainingSeconds = Math.max(0, Math.round((expiresAtMs - now) / 1000));

      return {
        assignmentId: o.id,
        deliveryId: o.delivery.id,
        deliveryNumber: o.delivery.deliveryNumber,
        distanceKm: Number(o.delivery.distanceKm || 0),
        estimatedDurationMins: o.delivery.estimatedDurationMins || 15,
        riderPayoutPaise: o.delivery.riderPayoutPaise,
        totalDeliveryFeePaise: o.delivery.deliveryFeePaise,
        pickupAddress: o.delivery.pickupAddressSnapshot,
        dropoffAddress: o.delivery.deliveryAddressSnapshot,
        remainingSeconds,
        offeredAt: o.offeredAt,
        expiresAt: o.expiresAt,
      };
    });

    return res.status(200).json({ success: true, offers: formatted });
  } catch (err: any) {
    return res.status(500).json({ message: "Failed to fetch offers" });
  }
};

export const acceptOffer = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const delivery = await DeliveryDispatchService.acceptOffer(id, riderId);

    return res.status(200).json({
      success: true,
      message: "Delivery accepted! Proceed to pickup location.",
      delivery,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Failed to accept offer" });
  }
};

export const rejectOffer = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const { reason } = req.body;

    await DeliveryDispatchService.rejectOffer(id, riderId, reason);
    return res.status(200).json({ success: true, message: "Delivery offer declined." });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Failed to decline offer" });
  }
};

export const getActiveDelivery = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const delivery = await prisma.delivery.findFirst({
      where: {
        deliveryPartnerId: riderId,
        status: {
          in: [
            "ASSIGNED",
            "ACCEPTED",
            "ARRIVING_AT_PICKUP",
            "ARRIVED_AT_PICKUP",
            "PICKUP_VERIFICATION",
            "PICKED_UP",
            "IN_TRANSIT",
            "ARRIVED_AT_DROPOFF",
            "DELIVERY_VERIFICATION",
          ],
        },
      },
      include: {
        externalShop: true,
        deliveryTimelineEvents: {
          orderBy: { timestamp: "asc" },
        },
      },
    });

    if (!delivery) {
      return res.status(200).json({ success: true, activeDelivery: null });
    }

    // Include external Google navigation URLs only when real coordinates exist (never fallback to Mysuru)
    const hasPickup = delivery.pickupLat != null && delivery.pickupLng != null && !isNaN(Number(delivery.pickupLat)) && !isNaN(Number(delivery.pickupLng));
    const hasDropoff = delivery.dropoffLat != null && delivery.dropoffLng != null && !isNaN(Number(delivery.dropoffLat)) && !isNaN(Number(delivery.dropoffLng));

    const pickupNavUrl = hasPickup ? GoogleMapsService.getNavigationUrl({ lat: Number(delivery.pickupLat), lng: Number(delivery.pickupLng) }) : null;
    const dropoffNavUrl = hasDropoff ? GoogleMapsService.getNavigationUrl({ lat: Number(delivery.dropoffLat), lng: Number(delivery.dropoffLng) }) : null;

    return res.status(200).json({
      success: true,
      activeDelivery: {
        ...delivery,
        pickupNavUrl,
        dropoffNavUrl,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ message: "Failed to fetch active delivery" });
  }
};

const TERMINAL_DELIVERY_STATUSES = new Set(["COMPLETED", "DELIVERED", "CANCELLED"]);

function sanitizeDeliveryForRider(delivery: any) {
  const { pickupOtpHash, deliveryOtpHash, pickupQrToken, ...safeDelivery } = delivery;
  if (TERMINAL_DELIVERY_STATUSES.has(delivery.status)) {
    const snap = (delivery.deliveryAddressSnapshot || {}) as Record<string, any>;
    return {
      ...safeDelivery,
      dropoffLat: null,
      dropoffLng: null,
      dropoffContactPhone: null,
      routePolyline: null,
      deliveryAddressSnapshot: {
        city: snap.city || snap.district || null,
        district: snap.district || snap.city || null,
        state: snap.state || null,
        postalCode: snap.postalCode || snap.pincode || null,
      },
    };
  }
  return safeDelivery;
}

export const getDeliveryById = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const delivery = await prisma.delivery.findUnique({
      where: { id },
      include: {
        deliveryPartner: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            vehicleType: true,
            avatarUrl: true,
            rating: true,
          },
        },
        externalShop: true,
        deliveryTimelineEvents: {
          orderBy: { timestamp: "asc" },
        },
        ratings: true,
      },
    });

    if (!delivery) return res.status(404).json({ message: "Delivery not found" });

    const isAssigned = delivery.deliveryPartnerId === riderId;
    let hasActiveOffer = false;
    if (!isAssigned && !delivery.deliveryPartnerId) {
      const offer = await prisma.deliveryAssignment.findFirst({
        where: {
          deliveryId: id,
          deliveryPartnerId: riderId,
          status: "OFFERED",
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      hasActiveOffer = Boolean(offer);
    }

    if (!isAssigned && !hasActiveOffer) {
      return res.status(403).json({ message: "Access denied for this delivery job" });
    }

    const isTerminal = TERMINAL_DELIVERY_STATUSES.has(delivery.status);
    const hasPickup = delivery.pickupLat != null && delivery.pickupLng != null && !isNaN(Number(delivery.pickupLat)) && !isNaN(Number(delivery.pickupLng));
    const hasDropoff = !isTerminal && delivery.dropoffLat != null && delivery.dropoffLng != null && !isNaN(Number(delivery.dropoffLat)) && !isNaN(Number(delivery.dropoffLng));

    return res.status(200).json({
      success: true,
      delivery: {
        ...sanitizeDeliveryForRider(delivery),
        pickupNavUrl: hasPickup ? GoogleMapsService.getNavigationUrl({ lat: Number(delivery.pickupLat), lng: Number(delivery.pickupLng) }) : null,
        dropoffNavUrl: hasDropoff ? GoogleMapsService.getNavigationUrl({ lat: Number(delivery.dropoffLat), lng: Number(delivery.dropoffLng) }) : null,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ message: "Failed to fetch delivery" });
  }
};

export const getDeliveryRoute = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const delivery = await prisma.delivery.findUnique({
      where: { id },
      select: { id: true, deliveryPartnerId: true, status: true },
    });

    if (!delivery) return res.status(404).json({ message: "Delivery not found" });
    if (delivery.deliveryPartnerId !== riderId) {
      return res.status(403).json({ message: "Unauthorized to access this delivery route" });
    }
    if (TERMINAL_DELIVERY_STATUSES.has(delivery.status)) {
      return res.status(403).json({ message: "Route coordinates are no longer available after delivery completion." });
    }

    const recalculate = req.query.recalculate === "true" || req.method === "POST";
    const stageParam = typeof req.query.stage === "string" ? req.query.stage.toUpperCase() : "AUTO";
    const stage =
      stageParam === "TO_PICKUP" || stageParam === "TO_DROPOFF" || stageParam === "FULL" ? stageParam : "AUTO";

    const route = await DeliveryDispatchService.getDeliveryRouteSummary(id, {
      recalculate,
      stage: stage as any,
    });

    return res.status(200).json({ success: true, route });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Failed to calculate delivery route" });
  }
};

export const startPickupNavigation = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const updated = await DeliveryExecutionService.startNavigationToPickup(id, riderId);
    return res.status(200).json({ success: true, delivery: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Operation failed" });
  }
};

export const arrivedAtPickup = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const updated = await DeliveryExecutionService.confirmArrivedAtPickup(id, riderId);
    return res.status(200).json({ success: true, delivery: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Operation failed" });
  }
};

export const verifyPickup = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const { otp, qrToken } = req.body;

    const updated = await DeliveryExecutionService.verifyPickupOtpOrQr(id, riderId, { otp, qrToken });
    return res.status(200).json({
      success: true,
      message: "Pickup verified successfully! Start delivery to customer.",
      delivery: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Verification failed" });
  }
};

export const startDropoffNavigation = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const updated = await DeliveryExecutionService.startNavigationToDropoff(id, riderId);
    return res.status(200).json({ success: true, delivery: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Operation failed" });
  }
};

export const arrivedAtDropoff = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const updated = await DeliveryExecutionService.confirmArrivedAtDropoff(id, riderId);
    return res.status(200).json({ success: true, delivery: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Operation failed" });
  }
};

export const verifyDropoff = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const { otp } = req.body;
    if (!otp) return res.status(400).json({ message: "Delivery OTP is required." });

    const updated = await DeliveryExecutionService.verifyDropoffOtp(id, riderId, otp);
    return res.status(200).json({
      success: true,
      message: "Delivery verified and completed! Your earnings have been credited.",
      delivery: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Delivery verification failed" });
  }
};

export const cancelJob = async (req: Request, res: Response) => {
  try {
    const riderId = req.deliveryPartnerId;
    if (!riderId) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const { reason } = req.body;

    const updated = await DeliveryExecutionService.cancelDelivery(id, "RIDER", riderId, reason || "Cancelled by rider");
    return res.status(200).json({ success: true, message: "Delivery cancelled.", delivery: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || "Failed to cancel delivery" });
  }
};

export const getTimeline = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const events = await prisma.deliveryTimelineEvent.findMany({
      where: { deliveryId: id },
      orderBy: { timestamp: "asc" },
    });
    return res.status(200).json({ success: true, timeline: events });
  } catch (err: any) {
    return res.status(500).json({ message: "Failed to fetch timeline" });
  }
};
