import crypto from "crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { prisma } from "../../../config/prisma.js";
import { getJwtSecret } from "../../../config/token.js";
import { logger } from "../../../config/logger.js";
import { GoogleMapsService, haversineDistanceKm, type RouteResult } from "./googleMaps.service.js";
import { RiderAvailabilityService } from "./riderAvailability.service.js";
import { DeliverySettingsService } from "./deliverySettings.service.js";
import { DeliveryLocationService } from "./deliveryLocation.service.js";
import { Prisma } from "@prisma/client";

export class DeliveryDispatchService {
  private static generateOtp(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  private static generateQrToken(deliveryId: string, secret: string): string {
    return jwt.sign(
      { deliveryId, purpose: "PICKUP_VERIFICATION", salt: crypto.randomBytes(8).toString("hex") },
      secret,
      { expiresIn: "48h" }
    );
  }

  static async recordTimelineEvent(
    deliveryId: string,
    status: string,
    title: string,
    actorType: "ADMIN" | "RIDER" | "SELLER" | "CUSTOMER" | "SYSTEM" | "EXTERNAL_SHOP",
    actorId?: string,
    actorName?: string,
    description?: string,
    metadata?: any
  ) {
    try {
      await prisma.deliveryTimelineEvent.create({
        data: {
          deliveryId,
          status,
          title,
          actorType,
          actorId: actorId || null,
          actorName: actorName || null,
          description: description || null,
          metadata: metadata || undefined,
          timestamp: new Date(),
        },
      });
    } catch (err: any) {
      logger.warn(`[Timeline] Error logging timeline event: ${err?.message}`);
    }
  }

  static async createDeliveryForMarketplaceOrder(sellerOrderId: string) {
    // Prevent duplicate delivery creation
    const existing = await prisma.delivery.findUnique({
      where: { sellerOrderId },
    });
    if (existing) {
      return existing;
    }

    const sellerOrder = await prisma.sellerOrder.findUnique({
      where: { id: sellerOrderId },
      include: {
        order: { include: { customer: true } },
        seller: true,
        pickupSellerAddress: true,
      },
    });

    if (!sellerOrder) {
      throw new Error("Seller order not found.");
    }

    const pickupAddress = sellerOrder.pickupSellerAddress;
    const dropoffAddress = await prisma.customerAddress.findUnique({
      where: { id: sellerOrder.order.shippingAddressId },
    });

    if (!pickupAddress) {
      throw new Error("Seller pickup address is missing.");
    }
    if (!dropoffAddress) {
      throw new Error("Customer shipping address is missing.");
    }

    // Authoritatively validate pickup and dropoff locations against operational delivery rules
    const pickupLoc = {
      state: (pickupAddress as any).state,
      district: (pickupAddress as any).district || (pickupAddress as any).city,
      city: (pickupAddress as any).city,
      postalCode: (pickupAddress as any).postalCode,
      latitude: pickupAddress.latitude ? Number(pickupAddress.latitude) : undefined,
      longitude: pickupAddress.longitude ? Number(pickupAddress.longitude) : undefined,
    };
    const dropoffLoc = {
      state: (dropoffAddress as any).state,
      district: (dropoffAddress as any).district || (dropoffAddress as any).city,
      city: (dropoffAddress as any).city,
      postalCode: (dropoffAddress as any).postalCode,
      latitude: dropoffAddress.latitude ? Number(dropoffAddress.latitude) : undefined,
      longitude: dropoffAddress.longitude ? Number(dropoffAddress.longitude) : undefined,
    };

    const { pickupCheck, dropoffCheck } = await DeliveryLocationService.validateDeliveryJobLocations(pickupLoc, dropoffLoc);

    const rawPickupLat = pickupAddress.latitude != null ? Number(pickupAddress.latitude) : pickupCheck.resolvedLocation.latitude;
    const rawPickupLng = pickupAddress.longitude != null ? Number(pickupAddress.longitude) : pickupCheck.resolvedLocation.longitude;
    const rawDropoffLat = dropoffAddress.latitude != null ? Number(dropoffAddress.latitude) : dropoffCheck.resolvedLocation.latitude;
    const rawDropoffLng = dropoffAddress.longitude != null ? Number(dropoffAddress.longitude) : dropoffCheck.resolvedLocation.longitude;

    if (
      rawPickupLat == null || !Number.isFinite(rawPickupLat) ||
      rawPickupLng == null || !Number.isFinite(rawPickupLng) ||
      (rawPickupLat === 0 && rawPickupLng === 0)
    ) {
      throw new Error("Exact seller pickup coordinates are missing or invalid; cannot dispatch delivery.");
    }
    if (
      rawDropoffLat == null || !Number.isFinite(rawDropoffLat) ||
      rawDropoffLng == null || !Number.isFinite(rawDropoffLng) ||
      (rawDropoffLat === 0 && rawDropoffLng === 0)
    ) {
      throw new Error("Exact customer drop-off coordinates are missing or invalid; cannot dispatch delivery.");
    }

    const pickupLat = rawPickupLat;
    const pickupLng = rawPickupLng;
    const dropoffLat = rawDropoffLat;
    const dropoffLng = rawDropoffLng;

    const route = await GoogleMapsService.calculateRoute(
      { lat: pickupLat, lng: pickupLng },
      { lat: dropoffLat, lng: dropoffLng }
    );

    const financials = await DeliverySettingsService.calculateQuote(route.distanceKm);

    const pickupOtp = this.generateOtp();
    const deliveryOtp = this.generateOtp();
    const pickupOtpHash = await bcrypt.hash(pickupOtp, 8);
    const deliveryOtpHash = await bcrypt.hash(deliveryOtp, 8);

    const jwtSecret = getJwtSecret();
    const tempDeliveryNumber = `AB_${Date.now()}`;
    const pickupQrToken = this.generateQrToken(tempDeliveryNumber, jwtSecret);

    const now = new Date();
    const otpExpiry = new Date(now.getTime() + 48 * 3600 * 1000); // 48h validity

    const delivery = await prisma.delivery.create({
      data: {
        deliveryNumber: tempDeliveryNumber,
        sellerOrderId,
        status: "REQUESTED",
        pickupSellerAddressId: pickupAddress.id,
        dropoffCustomerAddressId: dropoffAddress.id,
        pickupAddressSnapshot: pickupAddress as any,
        deliveryAddressSnapshot: dropoffAddress as any,
        pickupContactName: `${sellerOrder.seller.firstName} ${sellerOrder.seller.lastName}`,
        pickupContactPhone: sellerOrder.seller.phone,
        dropoffContactName: `${sellerOrder.order.customer.firstName} ${sellerOrder.order.customer.lastName}`,
        dropoffContactPhone: sellerOrder.order.customer.phone,
        pickupLat: new Prisma.Decimal(pickupLat),
        pickupLng: new Prisma.Decimal(pickupLng),
        dropoffLat: new Prisma.Decimal(dropoffLat),
        dropoffLng: new Prisma.Decimal(dropoffLng),
        pickupLocationSource: (pickupAddress as any).locationSource || "SAVED_ADDRESS",
        dropoffLocationSource: (dropoffAddress as any).locationSource || "SAVED_ADDRESS",
        distanceKm: new Prisma.Decimal(route.distanceKm),
        estimatedDurationMins: route.durationMins,
        routePolyline: route.polyline || null,
        routeTravelMode: route.travelModeUsed || null,
        routeComputedAt: new Date(),
        baseChargePaise: financials.baseChargePaise,
        distanceChargePaise: financials.distanceChargePaise,
        additionalChargePaise: financials.additionalChargePaise,
        deliveryFeePaise: financials.deliveryFeePaise,
        riderPayoutPercentage: new Prisma.Decimal(financials.riderPayoutPercentage),
        riderPayoutPaise: financials.riderPayoutPaise,
        platformCommissionPaise: financials.platformCommissionPaise,
        pickupOtpHash,
        pickupOtpExpiresAt: otpExpiry,
        pickupQrToken,
        deliveryOtpHash,
        deliveryOtpExpiresAt: otpExpiry,
        requestedAt: now,
        notes: JSON.stringify({
          pickupOtpPlainForSeller: pickupOtp,
          deliveryOtpPlainForCustomer: deliveryOtp,
          routeSource: route.source,
          routeStatus: route.routeStatus,
          roadDistanceKm: route.roadDistanceKm,
          isEstimatedFallback: Boolean(route.isEstimatedFallback),
          routeDescription: route.routeDescription || null,
          steps: route.steps || [],
        }),
      },
    });

    await this.recordTimelineEvent(
      delivery.id,
      "REQUESTED",
      "Delivery Request Created",
      "SELLER",
      sellerOrder.sellerId,
      `${sellerOrder.seller.firstName} ${sellerOrder.seller.lastName}`,
      `Delivery job created from seller order ${sellerOrder.id}. Distance: ${route.distanceKm} km. Fee: ₹${(
        financials.deliveryFeePaise / 100
      ).toFixed(2)}.`
    );

    // Trigger automatic assignment dispatch
    this.dispatchToNextEligibleRider(delivery.id).catch((err) => {
      logger.error(`[Dispatch] Auto-dispatch error: ${err?.message}`);
    });

    return delivery;
  }

  static async createDeliveryForExternalShop(input: {
    externalShopId: string;
    dropoffAddress: {
      addressLine1: string;
      addressLine2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      latitude?: number;
      longitude?: number;
    };
    customerName: string;
    customerPhone: string;
    packageDescription?: string;
    additionalChargesPaise?: number;
  }) {
    const shop = await prisma.externalDeliveryShop.findUnique({
      where: { id: input.externalShopId },
    });
    if (!shop) throw new Error("External shop not found.");

    // Authoritatively validate external shop pickup and customer dropoff locations
    const shopLoc = {
      state: shop.state,
      district: shop.city,
      city: shop.city,
      postalCode: shop.postalCode,
      latitude: shop.latitude ? Number(shop.latitude) : undefined,
      longitude: shop.longitude ? Number(shop.longitude) : undefined,
    };
    const dropoffLoc = {
      state: input.dropoffAddress.state,
      district: input.dropoffAddress.city,
      city: input.dropoffAddress.city,
      postalCode: input.dropoffAddress.postalCode,
      latitude: input.dropoffAddress.latitude,
      longitude: input.dropoffAddress.longitude,
    };

    const { pickupCheck, dropoffCheck } = await DeliveryLocationService.validateDeliveryJobLocations(shopLoc, dropoffLoc);

    const rawPickupLat = shop.latitude != null ? Number(shop.latitude) : pickupCheck.resolvedLocation.latitude;
    const rawPickupLng = shop.longitude != null ? Number(shop.longitude) : pickupCheck.resolvedLocation.longitude;
    const rawDropoffLat = input.dropoffAddress.latitude != null ? Number(input.dropoffAddress.latitude) : dropoffCheck.resolvedLocation.latitude;
    const rawDropoffLng = input.dropoffAddress.longitude != null ? Number(input.dropoffAddress.longitude) : dropoffCheck.resolvedLocation.longitude;

    if (
      rawPickupLat == null || !Number.isFinite(rawPickupLat) ||
      rawPickupLng == null || !Number.isFinite(rawPickupLng) ||
      (rawPickupLat === 0 && rawPickupLng === 0)
    ) {
      throw new Error("Exact external shop pickup coordinates are missing or invalid.");
    }
    if (
      rawDropoffLat == null || !Number.isFinite(rawDropoffLat) ||
      rawDropoffLng == null || !Number.isFinite(rawDropoffLng) ||
      (rawDropoffLat === 0 && rawDropoffLng === 0)
    ) {
      throw new Error("Exact customer drop-off coordinates are missing or invalid.");
    }

    const pickupLat = rawPickupLat;
    const pickupLng = rawPickupLng;
    const dropoffLat = rawDropoffLat;
    const dropoffLng = rawDropoffLng;

    const route = await GoogleMapsService.calculateRoute(
      { lat: pickupLat, lng: pickupLng },
      { lat: dropoffLat, lng: dropoffLng }
    );

    const financials = await DeliverySettingsService.calculateQuote(
      route.distanceKm,
      input.additionalChargesPaise || 0
    );

    const pickupOtp = this.generateOtp();
    const deliveryOtp = this.generateOtp();
    const pickupOtpHash = await bcrypt.hash(pickupOtp, 8);
    const deliveryOtpHash = await bcrypt.hash(deliveryOtp, 8);

    const jwtSecret = getJwtSecret();
    const tempDeliveryNumber = `EXT_${Date.now()}`;
    const pickupQrToken = this.generateQrToken(tempDeliveryNumber, jwtSecret);

    const now = new Date();
    const otpExpiry = new Date(now.getTime() + 48 * 3600 * 1000);

    const pickupSnapshot = {
      name: shop.name,
      contactPerson: shop.contactPerson,
      phone: shop.phone,
      addressLine1: shop.addressLine1,
      addressLine2: shop.addressLine2,
      city: shop.city,
      state: shop.state,
      postalCode: shop.postalCode,
      latitude: pickupLat,
      longitude: pickupLng,
    };

    const dropoffSnapshot = {
      name: input.customerName,
      phone: input.customerPhone,
      addressLine1: input.dropoffAddress.addressLine1,
      addressLine2: input.dropoffAddress.addressLine2,
      city: input.dropoffAddress.city || dropoffCheck.resolvedLocation.district || "",
      state: input.dropoffAddress.state || dropoffCheck.resolvedLocation.state || "",
      postalCode: input.dropoffAddress.postalCode,
      latitude: dropoffLat,
      longitude: dropoffLng,
    };

    const delivery = await prisma.delivery.create({
      data: {
        deliveryNumber: tempDeliveryNumber,
        externalShopId: shop.id,
        status: "REQUESTED",
        pickupAddressSnapshot: pickupSnapshot as any,
        deliveryAddressSnapshot: dropoffSnapshot as any,
        pickupContactName: shop.contactPerson,
        pickupContactPhone: shop.phone,
        dropoffContactName: input.customerName,
        dropoffContactPhone: input.customerPhone,
        pickupLat: new Prisma.Decimal(pickupLat),
        pickupLng: new Prisma.Decimal(pickupLng),
        dropoffLat: new Prisma.Decimal(dropoffLat),
        dropoffLng: new Prisma.Decimal(dropoffLng),
        pickupLocationSource: "SAVED_ADDRESS",
        dropoffLocationSource: "MANUAL_SELECTION",
        distanceKm: new Prisma.Decimal(route.distanceKm),
        estimatedDurationMins: route.durationMins,
        routePolyline: route.polyline || null,
        routeTravelMode: route.travelModeUsed || null,
        routeComputedAt: new Date(),
        baseChargePaise: financials.baseChargePaise,
        distanceChargePaise: financials.distanceChargePaise,
        additionalChargePaise: financials.additionalChargePaise,
        deliveryFeePaise: financials.deliveryFeePaise,
        riderPayoutPercentage: new Prisma.Decimal(financials.riderPayoutPercentage),
        riderPayoutPaise: financials.riderPayoutPaise,
        platformCommissionPaise: financials.platformCommissionPaise,
        pickupOtpHash,
        pickupOtpExpiresAt: otpExpiry,
        pickupQrToken,
        deliveryOtpHash,
        deliveryOtpExpiresAt: otpExpiry,
        requestedAt: now,
        notes: JSON.stringify({
          packageDescription: input.packageDescription,
          pickupOtpPlainForShop: pickupOtp,
          deliveryOtpPlainForCustomer: deliveryOtp,
          routeSource: route.source,
          routeStatus: route.routeStatus,
          roadDistanceKm: route.roadDistanceKm,
          isEstimatedFallback: Boolean(route.isEstimatedFallback),
          routeDescription: route.routeDescription || null,
          steps: route.steps || [],
        }),
      },
    });

    await this.recordTimelineEvent(
      delivery.id,
      "REQUESTED",
      "External Shop Delivery Created",
      "SELLER",
      shop.id,
      shop.name,
      `External delivery job requested by ${shop.name}. Distance: ${route.distanceKm} km. Fee: ₹${(
        financials.deliveryFeePaise / 100
      ).toFixed(2)}.`
    );

    this.dispatchToNextEligibleRider(delivery.id).catch((err) => {
      logger.error(`[Dispatch] Auto-dispatch error: ${err?.message}`);
    });

    return delivery;
  }

  static async findEligibleRiders(delivery: any, searchRadiusMeters = 5000) {
    if (
      delivery.pickupLat == null ||
      delivery.pickupLng == null ||
      isNaN(Number(delivery.pickupLat)) ||
      isNaN(Number(delivery.pickupLng))
    ) {
      logger.warn(`[Dispatch] Cannot find eligible riders for delivery ${delivery?.id}: pickup coordinates are missing.`);
      return [];
    }
    const pickupLat = Number(delivery.pickupLat);
    const pickupLng = Number(delivery.pickupLng);

    // 1. Find all online, approved, active riders
    const candidateRiders = await prisma.deliveryPartner.findMany({
      where: {
        status: "ACTIVE",
        verificationStatus: "APPROVED",
        isAvailable: true,
        currentLat: { not: null },
        currentLng: { not: null },
      },
      include: {
        // Count active deliveries to ensure max 1 active delivery rule
        deliveries: {
          where: {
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
        },
        assignments: {
          where: {
            deliveryId: delivery.id,
            status: { in: ["REJECTED", "TIMEOUT", "EXPIRED"] },
          },
        },
      },
    });

    // Filter riders who already rejected this specific delivery or currently have active delivery
    // and ensure rider's current location is fresh and within operational delivery coverage
    const eligibleRiders = [];
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;

    for (const r of candidateRiders) {
      if (r.deliveries.length > 0) continue; // 1 active job per rider rule
      if (r.assignments.length > 0) continue; // Already rejected/timed out on this job

      // Stale location check: must have reported location recently
      if (r.lastLocationUpdatedAt && new Date(r.lastLocationUpdatedAt).getTime() < twoHoursAgo) {
        continue;
      }

      // Check rider's current coordinates against authoritative delivery coverage
      const rLat = Number(r.currentLat);
      const rLng = Number(r.currentLng);
      const riderLocCheck = await DeliveryLocationService.checkDeliveryEligibility({
        latitude: rLat,
        longitude: rLng,
      });

      if (!riderLocCheck.isDeliveryEligible) {
        // Rider is physically outside active delivery coverage; cannot receive dispatch offers
        continue;
      }

      eligibleRiders.push(r);
    }

    // Pre-filter candidates using generous straight-line bound (1.6x) before calling Routes API Compute Route Matrix
    const prefilteredRiders = eligibleRiders.filter((rider) => {
      const rLat = Number(rider.currentLat);
      const rLng = Number(rider.currentLng);
      const approxMeters = haversineDistanceKm(
        { lat: rLat, lng: rLng },
        { lat: pickupLat, lng: pickupLng }
      ) * 1000;
      return approxMeters <= searchRadiusMeters * 1.6;
    });

    if (prefilteredRiders.length === 0) {
      return [];
    }

    // Compute actual road distance & traffic-aware travel time using Google Routes API Compute Route Matrix
    const origins = prefilteredRiders.map((r) => ({
      lat: Number(r.currentLat),
      lng: Number(r.currentLng),
    }));
    const matrixEntries = await GoogleMapsService.computeRouteMatrix(
      origins,
      [{ lat: pickupLat, lng: pickupLng }],
      { vehicleType: "TWO_WHEELER" }
    );

    const matrixByOrigin = new Map<number, { distanceMeters: number; durationSeconds: number; travelModeUsed: string }>();
    for (const entry of matrixEntries) {
      if (entry.destinationIndex === 0) {
        matrixByOrigin.set(entry.originIndex, {
          distanceMeters: entry.distanceMeters,
          durationSeconds: entry.durationSeconds,
          travelModeUsed: entry.travelModeUsed,
        });
      }
    }

    // Rank riders by real road travel time, road distance, and rating
    const rankedRiders = prefilteredRiders
      .map((rider, idx) => {
        const rLat = Number(rider.currentLat);
        const rLng = Number(rider.currentLng);
        const matrix = matrixByOrigin.get(idx);
        const fallbackDistKm = haversineDistanceKm(
          { lat: rLat, lng: rLng },
          { lat: pickupLat, lng: pickupLng }
        );

        const distMeters = matrix ? matrix.distanceMeters : Math.round(fallbackDistKm * 1000);
        const distKm = Math.round((distMeters / 1000) * 100) / 100;
        const durationSeconds = matrix ? matrix.durationSeconds : Math.round((distKm / 25) * 3600);
        const etaMinutes = Math.max(1, Math.round(durationSeconds / 60));

        // Score: prioritize shorter road travel time & distance, plus rider rating
        const rating = rider.rating || 5.0;
        const score = 100 - etaMinutes * 2.5 - distKm * 3 + rating * 4;

        return {
          rider,
          distanceMeters: Math.round(distMeters),
          distanceKm: distKm,
          etaMinutes,
          travelModeUsed: matrix?.travelModeUsed || "FALLBACK",
          score,
        };
      })
      .filter((r) => r.distanceMeters <= searchRadiusMeters)
      .sort((a, b) => b.score - a.score);

    return rankedRiders;
  }

  static async dispatchToNextEligibleRider(deliveryId: string) {
    const settings = await DeliverySettingsService.getEffectiveSettings();
    const timeoutSeconds = Number(settings.assignmentTimeoutSeconds || 30);
    const searchRadiusMeters = Number(settings.searchRadiusMeters || 5000);
    const maxAttempts = Number(settings.maxAssignmentAttempts || 3);

    const delivery = await prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: { assignments: true },
    });

    if (!delivery) return;

    if (
      delivery.status !== "REQUESTED" &&
      delivery.status !== "SEARCHING_FOR_RIDER" &&
      delivery.status !== "REASSIGNMENT_REQUIRED"
    ) {
      return; // Already assigned or in progress
    }

    const previousAttemptsCount = delivery.assignments.length;
    if (previousAttemptsCount >= maxAttempts) {
      await prisma.delivery.update({
        where: { id: deliveryId },
        data: { status: "REASSIGNMENT_REQUIRED" },
      });
      await this.recordTimelineEvent(
        deliveryId,
        "REASSIGNMENT_REQUIRED",
        "Max Assignment Attempts Reached",
        "SYSTEM",
        undefined,
        undefined,
        `No riders accepted after ${previousAttemptsCount} attempts. Delivery marked for manual admin assignment.`
      );
      return;
    }

    // Revalidate delivery location availability immediately before offering to riders
    const pickupLoc = (delivery.pickupAddressSnapshot as any) || {};
    const dropoffLoc = (delivery.deliveryAddressSnapshot as any) || {};
    const [pickupCheck, dropoffCheck] = await Promise.all([
      DeliveryLocationService.checkDeliveryEligibility({
        state: pickupLoc.state,
        district: pickupLoc.district || pickupLoc.city,
        postalCode: pickupLoc.postalCode,
        latitude: delivery.pickupLat ? Number(delivery.pickupLat) : undefined,
        longitude: delivery.pickupLng ? Number(delivery.pickupLng) : undefined,
      }),
      DeliveryLocationService.checkDeliveryEligibility({
        state: dropoffLoc.state,
        district: dropoffLoc.district || dropoffLoc.city,
        postalCode: dropoffLoc.postalCode,
        latitude: delivery.dropoffLat ? Number(delivery.dropoffLat) : undefined,
        longitude: delivery.dropoffLng ? Number(delivery.dropoffLng) : undefined,
      }),
    ]);

    if (!pickupCheck.isDeliveryEligible || !dropoffCheck.isDeliveryEligible) {
      logger.warn(
        `[Dispatch] Delivery ${deliveryId} location is no longer operational (pickup: ${pickupCheck.isDeliveryEligible}, dropoff: ${dropoffCheck.isDeliveryEligible}). Pausing automated dispatch.`
      );
      await this.recordTimelineEvent(
        delivery.id,
        "DISPATCH_PAUSED",
        "Dispatch Paused - Location Disabled",
        "SYSTEM",
        undefined,
        "AtlasBasket Dispatch System",
        `Automated dispatch paused because location availability was disabled in Admin location settings. Active jobs remain preserved.`
      );
      return;
    }

    const eligible = await this.findEligibleRiders(delivery, searchRadiusMeters);

    if (eligible.length === 0) {
      await prisma.delivery.update({
        where: { id: deliveryId },
        data: { status: "SEARCHING_FOR_RIDER" },
      });
      await this.recordTimelineEvent(
        deliveryId,
        "SEARCHING_FOR_RIDER",
        "Searching for Nearby Riders",
        "SYSTEM",
        undefined,
        undefined,
        `No available online riders within ${searchRadiusMeters / 1000} km. Will retry automatically.`
      );
      return;
    }

    const chosen = eligible[0];
    const now = new Date();
    const expiresAt = new Date(now.getTime() + timeoutSeconds * 1000);

    // Atomic transaction: create assignment offer and update delivery state
    await prisma.$transaction(async (tx) => {
      await tx.deliveryAssignment.create({
        data: {
          deliveryId,
          deliveryPartnerId: chosen.rider.id,
          status: "OFFERED",
          offeredAt: now,
          expiresAt,
        },
      });

      await tx.delivery.update({
        where: { id: deliveryId },
        data: {
          status: "OFFERED_TO_RIDER",
          searchStartedAt: delivery.searchStartedAt || now,
          offeredAt: now,
        },
      });
    });

    await this.recordTimelineEvent(
      deliveryId,
      "OFFERED_TO_RIDER",
      "Delivery Offer Sent to Rider",
      "SYSTEM",
      chosen.rider.id,
      `${chosen.rider.firstName} ${chosen.rider.lastName}`,
      `Offer dispatched to rider ${chosen.rider.firstName} (${chosen.distanceKm} km away). Timer: ${timeoutSeconds}s.`
    );

    logger.info(
      `[Dispatch] Delivery ${delivery.deliveryNumber} offered to rider ${chosen.rider.id}. Expires at ${expiresAt.toISOString()}`
    );

    // Schedule automated timeout check
    setTimeout(async () => {
      try {
        await DeliveryDispatchService.checkAssignmentTimeout(deliveryId, chosen.rider.id);
      } catch (err: any) {
        logger.error(`[Dispatch] Timeout handler error: ${err?.message}`);
      }
    }, (timeoutSeconds + 2) * 1000);
  }

  static async checkAssignmentTimeout(deliveryId: string, riderId: string) {
    const assignment = await prisma.deliveryAssignment.findFirst({
      where: {
        deliveryId,
        deliveryPartnerId: riderId,
        status: "OFFERED",
      },
    });

    if (!assignment) return; // Already accepted or rejected

    if (new Date() >= assignment.expiresAt) {
      await prisma.deliveryAssignment.update({
        where: { id: assignment.id },
        data: {
          status: "TIMEOUT",
          respondedAt: new Date(),
          rejectionReason: "Acceptance window expired",
        },
      });

      await this.recordTimelineEvent(
        deliveryId,
        "OFFERED_TO_RIDER",
        "Offer Timed Out",
        "SYSTEM",
        riderId,
        undefined,
        "Rider did not accept offer within configured timer. Attempting next eligible rider."
      );

      // Re-trigger dispatch for next candidate
      await this.dispatchToNextEligibleRider(deliveryId);
    }
  }

  static async acceptOffer(deliveryId: string, riderId: string) {
    const now = new Date();

    const result = await prisma.$transaction(async (tx) => {
      // 1. Verify assignment offer is valid
      const assignment = await tx.deliveryAssignment.findFirst({
        where: {
          deliveryId,
          deliveryPartnerId: riderId,
          status: "OFFERED",
          expiresAt: { gt: now },
        },
      });

      if (!assignment) {
        throw new Error("This delivery offer has expired or is no longer available.");
      }

      // 2. Verify delivery status
      const delivery = await tx.delivery.findUnique({
        where: { id: deliveryId },
      });

      if (!delivery || delivery.status !== "OFFERED_TO_RIDER") {
        throw new Error("This delivery has already been assigned or cancelled.");
      }

      // 3. Verify location availability is still operational before accepting
      const pickupLoc = (delivery.pickupAddressSnapshot as any) || {};
      const dropoffLoc = (delivery.deliveryAddressSnapshot as any) || {};
      const [pCheck, dCheck] = await Promise.all([
        DeliveryLocationService.checkDeliveryEligibility({
          state: pickupLoc.state,
          district: pickupLoc.district || pickupLoc.city,
          postalCode: pickupLoc.postalCode,
          latitude: delivery.pickupLat ? Number(delivery.pickupLat) : undefined,
          longitude: delivery.pickupLng ? Number(delivery.pickupLng) : undefined,
        }),
        DeliveryLocationService.checkDeliveryEligibility({
          state: dropoffLoc.state,
          district: dropoffLoc.district || dropoffLoc.city,
          postalCode: dropoffLoc.postalCode,
          latitude: delivery.dropoffLat ? Number(delivery.dropoffLat) : undefined,
          longitude: delivery.dropoffLng ? Number(delivery.dropoffLng) : undefined,
        }),
      ]);

      if (!pCheck.isDeliveryEligible || !dCheck.isDeliveryEligible) {
        throw new Error(
          "This delivery cannot be accepted because delivery operations in this area have been paused by admin."
        );
      }

      // 3. Verify rider has no concurrent active delivery
      const activeJob = await tx.delivery.findFirst({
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
      });

      if (activeJob) {
        throw new Error("You already have an active delivery in progress.");
      }

      // 4. Update assignment
      await tx.deliveryAssignment.update({
        where: { id: assignment.id },
        data: {
          status: "ACCEPTED",
          respondedAt: now,
        },
      });

      // 5. Update delivery
      const updatedDelivery = await tx.delivery.update({
        where: { id: deliveryId },
        data: {
          status: "ASSIGNED",
          deliveryPartnerId: riderId,
          assignedAt: now,
          acceptedAt: now,
        },
        include: {
          deliveryPartner: true,
        },
      });

      return updatedDelivery;
    });

    const riderName = result.deliveryPartner
      ? `${result.deliveryPartner.firstName} ${result.deliveryPartner.lastName}`
      : "Rider";

    await this.recordTimelineEvent(
      deliveryId,
      "ASSIGNED",
      "Delivery Offer Accepted",
      "RIDER",
      riderId,
      riderName,
      `Delivery assigned to rider ${riderName}. Navigating to pickup.`
    );

    return result;
  }

  static async rejectOffer(deliveryId: string, riderId: string, reason?: string) {
    const now = new Date();

    const assignment = await prisma.deliveryAssignment.findFirst({
      where: {
        deliveryId,
        deliveryPartnerId: riderId,
        status: "OFFERED",
      },
    });

    if (assignment) {
      await prisma.deliveryAssignment.update({
        where: { id: assignment.id },
        data: {
          status: "REJECTED",
          respondedAt: now,
          rejectionReason: reason || "Declined by rider",
        },
      });
    }

    await this.recordTimelineEvent(
      deliveryId,
      "OFFERED_TO_RIDER",
      "Offer Declined by Rider",
      "RIDER",
      riderId,
      undefined,
      `Rider declined offer. Reason: ${reason || "Not specified"}. Searching next rider.`
    );

    // Try next rider
    await this.dispatchToNextEligibleRider(deliveryId);
    return { success: true };
  }

  static async adminManualAssign(deliveryId: string, riderId: string, adminId: string) {
    const now = new Date();

    const rider = await prisma.deliveryPartner.findUnique({
      where: { id: riderId },
    });
    if (!rider) throw new Error("Rider not found.");
    if (rider.status === "INACTIVE" || rider.verificationStatus !== "APPROVED") {
      throw new Error("Cannot assign to inactive or unapproved rider.");
    }

    const delivery = await prisma.delivery.findUnique({
      where: { id: deliveryId },
    });
    if (!delivery) throw new Error("Delivery not found.");

    const updated = await prisma.delivery.update({
      where: { id: deliveryId },
      data: {
        status: "ASSIGNED",
        deliveryPartnerId: riderId,
        assignedAt: now,
        acceptedAt: now,
      },
    });

    await this.recordTimelineEvent(
      deliveryId,
      "ASSIGNED",
      "Manual Rider Assignment by Admin",
      "ADMIN",
      adminId,
      "Administrator",
      `Admin assigned delivery to rider ${rider.firstName} ${rider.lastName}.`
    );

    return updated;
  }

  /**
   * Computes or returns the road-based route, traffic-aware ETA, and snapped rider path
   * for a delivery job. Never modifies delivery pricing or payout calculations.
   */
  static async getDeliveryRouteSummary(
    deliveryId: string,
    options?: { recalculate?: boolean; stage?: "AUTO" | "TO_PICKUP" | "TO_DROPOFF" | "FULL" }
  ) {
    const delivery = await prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: {
        deliveryPartner: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            vehicleType: true,
            currentLat: true,
            currentLng: true,
            lastLocationUpdatedAt: true,
            lastLocationAccuracyMeters: true,
          },
        },
      },
    });

    if (!delivery) {
      throw new Error("Delivery not found.");
    }

    const pickupLat = delivery.pickupLat != null ? Number(delivery.pickupLat) : null;
    const pickupLng = delivery.pickupLng != null ? Number(delivery.pickupLng) : null;
    const dropoffLat = delivery.dropoffLat != null ? Number(delivery.dropoffLat) : null;
    const dropoffLng = delivery.dropoffLng != null ? Number(delivery.dropoffLng) : null;
    const riderLat = delivery.deliveryPartner?.currentLat != null ? Number(delivery.deliveryPartner.currentLat) : null;
    const riderLng = delivery.deliveryPartner?.currentLng != null ? Number(delivery.deliveryPartner.currentLng) : null;

    const pickupStatuses = new Set([
      "ASSIGNED",
      "ACCEPTED",
      "ARRIVING_AT_PICKUP",
      "ARRIVED_AT_PICKUP",
      "PICKUP_PENDING",
      "PICKUP_VERIFICATION",
    ]);
    const isPickupStage = pickupStatuses.has(delivery.status);

    let effectiveOrigin: { lat: number; lng: number } | null = null;
    let effectiveDestination: { lat: number; lng: number } | null = null;
    const stage = options?.stage || "AUTO";

    if (
      stage === "TO_PICKUP" &&
      riderLat != null &&
      riderLng != null &&
      pickupLat != null &&
      pickupLng != null
    ) {
      effectiveOrigin = { lat: riderLat, lng: riderLng };
      effectiveDestination = { lat: pickupLat, lng: pickupLng };
    } else if (
      stage === "TO_DROPOFF" &&
      riderLat != null &&
      riderLng != null &&
      dropoffLat != null &&
      dropoffLng != null
    ) {
      effectiveOrigin = { lat: riderLat, lng: riderLng };
      effectiveDestination = { lat: dropoffLat, lng: dropoffLng };
    } else if (stage === "AUTO" && riderLat != null && riderLng != null) {
      if (isPickupStage && pickupLat != null && pickupLng != null) {
        effectiveOrigin = { lat: riderLat, lng: riderLng };
        effectiveDestination = { lat: pickupLat, lng: pickupLng };
      } else if (!isPickupStage && dropoffLat != null && dropoffLng != null) {
        effectiveOrigin = { lat: riderLat, lng: riderLng };
        effectiveDestination = { lat: dropoffLat, lng: dropoffLng };
      }
    }

    if (!effectiveOrigin || !effectiveDestination) {
      if (pickupLat != null && pickupLng != null && dropoffLat != null && dropoffLng != null) {
        effectiveOrigin = { lat: pickupLat, lng: pickupLng };
        effectiveDestination = { lat: dropoffLat, lng: dropoffLng };
      }
    }

    let routeResult: RouteResult | null = null;

    // Use cached pickup->dropoff polyline if no live rider-origin recalculation is needed
    const isPickupToDropoff =
      effectiveOrigin &&
      effectiveDestination &&
      pickupLat != null &&
      pickupLng != null &&
      dropoffLat != null &&
      dropoffLng != null &&
      effectiveOrigin.lat === pickupLat &&
      effectiveOrigin.lng === pickupLng &&
      effectiveDestination.lat === dropoffLat &&
      effectiveDestination.lng === dropoffLng;

    let savedNotes: Record<string, any> = {};
    if (typeof delivery.notes === "string" && delivery.notes.trim().startsWith("{")) {
      try {
        savedNotes = JSON.parse(delivery.notes);
      } catch {
        savedNotes = {};
      }
    }

    const formatSnapshotSummary = (snap: any): string | null => {
      if (!snap || typeof snap !== "object") return null;
      if (typeof snap.formattedAddress === "string" && snap.formattedAddress.trim()) {
        return snap.formattedAddress.trim();
      }
      const parts = [
        snap.doorNo,
        snap.buildingName,
        snap.street,
        snap.cross,
        snap.area || snap.addressLine2,
        snap.addressLine1,
        snap.city,
        snap.district,
        snap.state,
        snap.postalCode,
      ]
        .map((v: any) => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean);
      return parts.length ? Array.from(new Set(parts)).join(", ") : null;
    };

    if (!options?.recalculate && isPickupToDropoff && delivery.routePolyline) {
      const storedRoadDistanceKm =
        savedNotes.roadDistanceKm !== undefined
          ? savedNotes.roadDistanceKm
          : savedNotes.routeSource === "FALLBACK_CALCULATION"
            ? null
            : Number(delivery.distanceKm || 0);

      routeResult = {
        distanceKm: Number(delivery.distanceKm || 0),
        roadDistanceKm: storedRoadDistanceKm,
        straightLineDistanceKm: 0,
        durationMins: delivery.estimatedDurationMins || 15,
        polyline: delivery.routePolyline,
        travelModeUsed: (delivery.routeTravelMode as any) || "TWO_WHEELER",
        source: savedNotes.routeSource === "FALLBACK_CALCULATION" ? "FALLBACK_CALCULATION" : "GOOGLE_MAPS",
        providerApi: "ROUTES_API",
        routeStatus: savedNotes.routeStatus || "OK",
        routeDescription: savedNotes.routeDescription || undefined,
        steps: Array.isArray(savedNotes.steps) ? savedNotes.steps : undefined,
        isEstimatedFallback: Boolean(savedNotes.isEstimatedFallback),
        navigationUrl: GoogleMapsService.getTurnByTurnUrl(effectiveOrigin!, effectiveDestination!),
        pickupNavigationUrl: GoogleMapsService.getNavigationUrl({ lat: pickupLat!, lng: pickupLng! }),
        dropoffNavigationUrl: GoogleMapsService.getNavigationUrl({ lat: dropoffLat!, lng: dropoffLng! }),
      };
    } else if (effectiveOrigin && effectiveDestination) {
      routeResult = await GoogleMapsService.calculateRoute(effectiveOrigin, effectiveDestination, {
        vehicleType: delivery.deliveryPartner?.vehicleType || "TWO_WHEELER",
        includeAlternatives: true,
      });

      // Persist pickup->dropoff polyline when absent (without changing pricing/payout)
      if (isPickupToDropoff && routeResult.polyline && !delivery.routePolyline) {
        await prisma.delivery.update({
          where: { id: delivery.id },
          data: {
            routePolyline: routeResult.polyline,
            routeTravelMode: routeResult.travelModeUsed,
            routeComputedAt: new Date(),
          },
        }).catch(() => {});
      }
    }

    // Snap recorded rider GPS path to road network where appropriate
    let snappedRiderPath: Array<{ lat: number; lng: number }> = [];
    if (delivery.deliveryPartnerId) {
      const rawBreadcrumbs = await RiderAvailabilityService.getRiderBreadcrumbs(delivery.deliveryPartnerId);
      if (rawBreadcrumbs.length >= 2) {
        snappedRiderPath = await GoogleMapsService.snapRiderPathToRoads(rawBreadcrumbs, { interpolate: true });
      }
    }

    const fallbackStoredDistance = Number(delivery.distanceKm || 0);
    const computedSource =
      routeResult?.source ??
      (savedNotes.routeSource === "FALLBACK_CALCULATION"
        ? "FALLBACK_CALCULATION"
        : delivery.routePolyline
          ? "GOOGLE_MAPS"
          : "FALLBACK_CALCULATION");

    return {
      deliveryId: delivery.id,
      deliveryNumber: delivery.deliveryNumber,
      status: delivery.status,
      stage: isPickupStage ? "TO_PICKUP" : "TO_DROPOFF",
      pickupLat,
      pickupLng,
      dropoffLat,
      dropoffLng,
      pickupAddress: formatSnapshotSummary(delivery.pickupAddressSnapshot),
      dropoffAddress: formatSnapshotSummary(delivery.deliveryAddressSnapshot),
      riderLat,
      riderLng,
      riderAccuracyMeters: delivery.deliveryPartner?.lastLocationAccuracyMeters ?? null,
      riderLastUpdatedAt: delivery.deliveryPartner?.lastLocationUpdatedAt ?? null,
      distanceKm: routeResult?.distanceKm ?? fallbackStoredDistance,
      roadDistanceKm:
        routeResult !== null
          ? routeResult.roadDistanceKm
          : computedSource === "GOOGLE_MAPS"
            ? fallbackStoredDistance
            : null,
      isEstimatedFallback:
        routeResult?.isEstimatedFallback ?? (computedSource !== "GOOGLE_MAPS"),
      durationMins: routeResult?.durationMins ?? delivery.estimatedDurationMins ?? null,
      staticDurationMins: routeResult?.staticDurationMins ?? null,
      polyline: routeResult?.polyline ?? delivery.routePolyline ?? null,
      routeDescription: routeResult?.routeDescription ?? savedNotes.routeDescription ?? null,
      steps: routeResult?.steps ?? (Array.isArray(savedNotes.steps) ? savedNotes.steps : []),
      alternativeRoutes: routeResult?.alternativeRoutes ?? [],
      travelModeUsed: routeResult?.travelModeUsed ?? delivery.routeTravelMode ?? null,
      source: computedSource,
      routeStatus: routeResult?.routeStatus ?? (effectiveOrigin && effectiveDestination ? "OK" : "UNAVAILABLE"),
      warningMessage: routeResult?.warningMessage ?? (!effectiveOrigin || !effectiveDestination ? "Pickup or dropoff coordinates are missing." : undefined),
      navigationUrl: routeResult?.navigationUrl ?? null,
      pickupNavigationUrl: pickupLat != null && pickupLng != null ? GoogleMapsService.getNavigationUrl({ lat: pickupLat, lng: pickupLng }) : null,
      dropoffNavigationUrl: dropoffLat != null && dropoffLng != null ? GoogleMapsService.getNavigationUrl({ lat: dropoffLat, lng: dropoffLng }) : null,
      snappedRiderPath,
    };
  }
}
