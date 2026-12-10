import type { Request, Response } from "express";
import { DeliveryLocationService } from "../services/deliveryLocation.service.js";
import { prisma } from "../../../config/prisma.js";
import { logger } from "../../../config/logger.js";
import { LocationRequestService } from "../../../services/location/locationRequest.service.js";

export const getDeliveryCatalogue = async (req: Request, res: Response) => {
  try {
    const catalogue = await DeliveryLocationService.getDeliveryCatalogue();
    return res.status(200).json(catalogue);
  } catch (err: any) {
    logger.error(`[DeliveryLocation] getDeliveryCatalogue error: ${err?.message}`);
    return res.status(500).json({ success: false, message: "Failed to fetch delivery locations" });
  }
};

export const checkDeliveryServiceability = async (req: Request, res: Response) => {
  try {
    const {
      state,
      district,
      districtId,
      town,
      townId,
      serviceArea,
      serviceAreaId,
      postalCode,
      latitude,
      longitude,
      accuracyMeters,
      locationSource,
      source,
    } = req.body;

    const lat = typeof latitude === "number" ? latitude : latitude ? parseFloat(latitude) : undefined;
    const lng = typeof longitude === "number" ? longitude : longitude ? parseFloat(longitude) : undefined;
    const acc = accuracyMeters !== undefined && accuracyMeters !== null && !isNaN(Number(accuracyMeters))
      ? Math.round(Number(accuracyMeters))
      : undefined;

    const result = await DeliveryLocationService.checkDeliveryEligibility({
      state,
      district,
      districtId,
      town,
      townId,
      serviceArea,
      serviceAreaId,
      postalCode,
      latitude: lat,
      longitude: lng,
      accuracyMeters: acc,
      locationSource: locationSource ? String(locationSource) : undefined,
      source: source ? String(source) : "DELIVERY_WEB",
    });

    return res.status(200).json({ success: true, ...result });
  } catch (err: any) {
    logger.error(`[DeliveryLocation] checkDeliveryServiceability error: ${err?.message}`);
    return res.status(500).json({ success: false, message: "Failed to evaluate delivery serviceability" });
  }
};

export const resolveGpsLocation = async (req: Request, res: Response) => {
  try {
    const latStr = (req.query.lat || req.query.latitude) as string;
    const lngStr = (req.query.lng || req.query.longitude) as string;
    const accStr = req.query.accuracyMeters as string | undefined;
    const locSource = req.query.locationSource as string | undefined;
    const appSource = req.query.source as string | undefined;

    if (!latStr || !lngStr) {
      return res.status(400).json({ success: false, message: "Query params 'lat' and 'lng' are required." });
    }

    const lat = parseFloat(latStr);
    const lng = parseFloat(lngStr);
    const acc = accStr && !isNaN(Number(accStr)) ? Math.round(Number(accStr)) : undefined;

    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ success: false, message: "Invalid numerical coordinates." });
    }

    const result = await DeliveryLocationService.checkDeliveryEligibility({
      latitude: lat,
      longitude: lng,
      accuracyMeters: acc,
      locationSource: locSource || "DEVICE_GPS",
      source: appSource || "DELIVERY_WEB",
    });

    return res.status(200).json({ success: true, ...result });
  } catch (err: any) {
    logger.error(`[DeliveryLocation] resolveGpsLocation error: ${err?.message}`);
    return res.status(500).json({ success: false, message: "Failed to resolve GPS coordinates" });
  }
};

export const submitLocationRequest = async (req: Request, res: Response) => {
  try {
    const { name, email, phone, state, district, city, postalCode, latitude, longitude } = req.body;

    if (!state || (!district && !city)) {
      return res.status(400).json({ success: false, message: "State and district/city are required." });
    }

    const recorded = await LocationRequestService.recordLocationRequest({
      requestType: "DELIVERY",
      source: "DELIVERY_WEB",
      name: name?.trim() || undefined,
      email: email?.trim() || undefined,
      phone: phone?.trim() || undefined,
      state: state.trim(),
      district: (district || city)?.trim() || undefined,
      city: city?.trim() || undefined,
      postalCode: postalCode?.trim() || undefined,
      latitude: latitude ? parseFloat(latitude) : undefined,
      longitude: longitude ? parseFloat(longitude) : undefined,
      notes: "Submitted via Delivery Portal",
    });

    return res.status(201).json({
      success: true,
      message: "Thank you for your interest! Your location request has been recorded. We will notify you when AtlasBasket launches in your area.",
      request: recorded.request,
    });
  } catch (err: any) {
    logger.error(`[DeliveryLocation] submitLocationRequest error: ${err?.message}`);
    return res.status(500).json({ success: false, message: "Failed to record location request" });
  }
};

export const getDeliveryQuote = async (req: Request, res: Response) => {
  try {
    const { distanceKm, pickupLat, pickupLng, dropoffLat, dropoffLng, method } = req.body;
    const selectedMethod = String(method || "ATLASBASKET_DELIVERY").toUpperCase();

    // Check Seller Delivery
    if (selectedMethod === "SELLER_DELIVERY" || selectedMethod === "SELF_DELIVERY") {
      return res.status(200).json({
        success: true,
        method: "SELLER_DELIVERY",
        quote: {
          distanceKm: 0,
          deliveryFeePaise: 0,
          deliveryFeeRupees: 0,
          isFree: true,
          note: "Fulfilled directly by seller",
        },
      });
    }

    // Check Third-Party Delivery
    if (selectedMethod === "THIRD_PARTY_DELIVERY" || selectedMethod === "THIRD_PARTY_ONLINE") {
      const { isThirdPartyDeliveryConfigured } = await import("../../admin/controllers/deliveryMethodController.js");
      const isConfigured = isThirdPartyDeliveryConfigured();
      if (!isConfigured) {
        return res.status(400).json({
          success: false,
          method: "THIRD_PARTY_DELIVERY",
          isConfigured: false,
          message: "Third-party delivery provider not configured in environment.",
        });
      }
    }

    // AtlasBasket / Standard Distance Calculation via Google Routes API
    let distance = Number(distanceKm);
    let routeMeta: {
      roadDistanceKm: number | null;
      straightLineDistanceKm: number | null;
      durationMins: number | null;
      routeSource: string;
      routeStatus: string;
      isEstimatedFallback: boolean;
      warningMessage?: string;
    } | null = null;

    if ((!distance || isNaN(distance) || distance <= 0) && pickupLat != null && pickupLng != null && dropoffLat != null && dropoffLng != null) {
      const origin = { lat: Number(pickupLat), lng: Number(pickupLng) };
      const dest = { lat: Number(dropoffLat), lng: Number(dropoffLng) };
      if (
        Number.isFinite(origin.lat) &&
        Number.isFinite(origin.lng) &&
        Number.isFinite(dest.lat) &&
        Number.isFinite(dest.lng)
      ) {
        const { GoogleMapsService } = await import("../services/googleMaps.service.js");
        const route = await GoogleMapsService.calculateRoute(origin, dest);
        distance = route.distanceKm;
        routeMeta = {
          roadDistanceKm: route.roadDistanceKm,
          straightLineDistanceKm: route.straightLineDistanceKm,
          durationMins: route.durationMins,
          routeSource: route.source,
          routeStatus: route.routeStatus,
          isEstimatedFallback: Boolean(route.isEstimatedFallback),
          warningMessage: route.warningMessage,
        };
      }
    }

    if (!Number.isFinite(distance) || distance <= 0) {
      return res.status(400).json({
        success: false,
        message: "Pickup and drop-off coordinates (or a valid route distance) are required to calculate a delivery quote.",
      });
    }

    const { DeliverySettingsService } = await import("../services/deliverySettings.service.js");
    const quote = await DeliverySettingsService.calculateQuote(distance);

    return res.status(200).json({
      success: true,
      method: selectedMethod,
      quote: {
        distanceKm: quote.distanceKm,
        roadDistanceKm: routeMeta ? routeMeta.roadDistanceKm : quote.distanceKm,
        straightLineDistanceKm: routeMeta?.straightLineDistanceKm ?? null,
        durationMins: routeMeta?.durationMins ?? null,
        routeSource: routeMeta?.routeSource ?? "PROVIDED_DISTANCE",
        routeStatus: routeMeta?.routeStatus ?? "OK",
        isEstimatedFallback: routeMeta?.isEstimatedFallback ?? false,
        warningMessage: routeMeta?.warningMessage,
        deliveryFeePaise: quote.deliveryFeePaise,
        deliveryFeeRupees: Number((quote.deliveryFeePaise / 100).toFixed(2)),
        baseChargePaise: quote.baseChargePaise,
        distanceChargePaise: quote.distanceChargePaise,
        riderPayoutPaise: quote.riderPayoutPaise,
        platformCommissionPaise: quote.platformCommissionPaise,
        riderPayoutPercentage: quote.riderPayoutPercentage,
      },
    });
  } catch (err: any) {
    logger.error(`[DeliveryLocation] getDeliveryQuote error: ${err?.message}`);
    return res.status(500).json({ success: false, message: "Failed to calculate delivery quote" });
  }
};
