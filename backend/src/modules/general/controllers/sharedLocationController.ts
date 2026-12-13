import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { getBackendVersion } from "../../../config/healthCheck.js";
import { LocationAcquisitionEngine } from "../../../location-platform/acquisition/LocationAcquisitionEngine.js";
import { AddressResolutionEngine } from "../../../location-platform/address/AddressResolutionEngine.js";
import { ConfigurationVersionService } from "../../../location-platform/config/ConfigurationVersionService.js";
import { LocationDiagnosticsEngine } from "../../../location-platform/diagnostics/LocationDiagnosticsEngine.js";
import { RegionalServiceabilityEngine } from "../../../location-platform/serviceability/RegionalServiceabilityEngine.js";
import { isExactValidCoordinatePair, normalizeLocationSource } from "../../../location-platform/contracts.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { LocationRequestService } from "../../../services/location/locationRequest.service.js";

/**
 * POST /api/locations/acquire
 * Records device GPS acquisition metadata, validates freshness/accuracy tiers,
 * and echoes exact coordinates unchanged.
 */
export const acquireLocation = async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const result = await LocationAcquisitionEngine.acquire({
      latitude: body.latitude ?? body.lat,
      longitude: body.longitude ?? body.lng,
      accuracyMeters: body.accuracyMeters !== undefined && body.accuracyMeters !== null ? Number(body.accuracyMeters) : null,
      capturedAt: body.capturedAt ?? body.timestamp ?? null,
      source: body.source ?? body.locationSource ?? "DEVICE_GPS",
      platform: body.platform ?? "UNKNOWN",
      appSource: body.appSource,
      permissionState: body.permissionState,
      deviceError: body.deviceError,
      placeId: body.placeId,
    });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json(result);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error?.message || "Location acquisition error" });
  }
};

/**
 * POST /api/locations/resolve
 * Resolves structured address for exact coordinates (or placeId) without modifying coordinates,
 * and evaluates serviceability using the shared RegionalServiceabilityEngine.
 */
export const resolveLocation = async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const rawLat = body.latitude ?? body.lat;
    const rawLng = body.longitude ?? body.lng;
    const rawOrigLat = body.originalLatitude;
    const rawOrigLng = body.originalLongitude;
    const placeId = typeof body.placeId === "string" && body.placeId.trim() ? body.placeId.trim() : null;
    const locationSource = normalizeLocationSource(body.locationSource ?? body.source ?? (placeId ? "PLACE_SEARCH" : "DEVICE_GPS"));
    const accuracyMeters =
      body.accuracyMeters !== undefined && body.accuracyMeters !== null && !Number.isNaN(Number(body.accuracyMeters))
        ? Math.round(Number(body.accuracyMeters))
        : null;
    const effectiveRole = String(body.userRole || body.role || "CUSTOMER").toUpperCase() as any;

    const coordCheck = isExactValidCoordinatePair(rawLat, rawLng);
    let resolvedAddrResult = null;
    let geocodeStatus = "NOT_ATTEMPTED";
    let geocodeError: string | undefined;

    if (coordCheck.valid || placeId) {
      try {
        resolvedAddrResult = await AddressResolutionEngine.resolve({
          latitude: coordCheck.valid ? coordCheck.latitude : undefined,
          longitude: coordCheck.valid ? coordCheck.longitude : undefined,
          placeId,
        });
        geocodeStatus = resolvedAddrResult.geocodeStatus;
        geocodeError = resolvedAddrResult.error;
      } catch (err: any) {
        geocodeStatus = "ERROR";
        geocodeError = err?.message || "Address resolution failed";
      }
    }

    const serviceability = await RegionalServiceabilityEngine.check({
      latitude: resolvedAddrResult ? resolvedAddrResult.latitude : rawLat,
      longitude: resolvedAddrResult ? resolvedAddrResult.longitude : rawLng,
      originalLatitude: rawOrigLat ?? (coordCheck.valid ? coordCheck.latitude : undefined),
      originalLongitude: rawOrigLng ?? (coordCheck.valid ? coordCheck.longitude : undefined),
      accuracyMeters,
      capturedAt: body.capturedAt ?? body.timestamp,
      source: locationSource,
      platform: body.platform,
      appSource: body.source || body.appSource,
      userRole: effectiveRole,
      placeId: resolvedAddrResult?.placeId || placeId,
      address: resolvedAddrResult?.address || undefined,
      state: body.state,
      district: body.district,
      city: body.city,
      town: body.town,
      locality: body.locality,
      pincode: body.postalCode ?? body.pincode,
      recordUnknown: body.recordUnknown !== false,
    });

    const addr = resolvedAddrResult?.address || serviceability.address;
    const finalLat = serviceability.location.selectedLatitude;
    const finalLng = serviceability.location.selectedLongitude;

    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({
      success: true,
      location: serviceability.location,
      address: addr,
      addressResolutionStatus: resolvedAddrResult?.addressResolutionStatus || serviceability.addressResolutionStatus,
      geocodeStatus,
      geocodeError,
      // Unified compatibility shape for web/mobile consumers
      resolvedLocation: addr || finalLat !== null
        ? {
            requestId: serviceability.requestId,
            originalLatitude: serviceability.location.originalLatitude,
            originalLongitude: serviceability.location.originalLongitude,
            selectedLatitude: finalLat,
            selectedLongitude: finalLng,
            latitude: finalLat,
            longitude: finalLng,
            accuracyMeters: serviceability.location.accuracyMeters,
            accuracyTier: serviceability.location.accuracyTier,
            locationSource: serviceability.location.source,
            placeId: serviceability.location.placeId,
            addressResolutionStatus: resolvedAddrResult?.addressResolutionStatus || serviceability.addressResolutionStatus,
            doorNo: addr?.houseNumber,
            houseNumber: addr?.houseNumber,
            buildingName: addr?.buildingName,
            apartment: addr?.apartment,
            establishment: addr?.establishment,
            street: addr?.street,
            locality: addr?.locality,
            neighborhood: addr?.neighborhood,
            neighbourhood: addr?.neighborhood,
            area: addr?.locality || addr?.neighborhood,
            sublocality: addr?.locality,
            city: addr?.city || "",
            district: addr?.district || "",
            state: addr?.state || "",
            postalCode: addr?.pincode,
            pincode: addr?.pincode,
            country: addr?.country || "",
            formattedAddress: addr?.formattedAddress,
            districtId: serviceability.hierarchy.district.id,
            townId: serviceability.hierarchy.town.id,
            serviceAreaId: serviceability.matchedArea?.id,
            geocodeStatus,
            geocodeError,
          }
        : null,
      serviceability: enrichServiceabilityShape(serviceability),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error?.message || "Internal Server Error" });
  }
};

/**
 * GET /api/locations/search?q=...&city=...
 */
export const searchLocations = async (req: Request, res: Response) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const cityHint = typeof req.query.city === "string" ? req.query.city.trim() : undefined;
    const sessionToken = typeof req.query.sessionToken === "string" ? req.query.sessionToken.trim() : undefined;
    const latNum = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lngNum = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const latitude = latNum !== undefined && Number.isFinite(latNum) ? latNum : undefined;
    const longitude = lngNum !== undefined && Number.isFinite(lngNum) ? lngNum : undefined;

    if (!query || query.length < 2) {
      return res.status(200).json({ results: [] });
    }

    const { suggestions, error } = await AddressResolutionEngine.searchPlaces({
      query,
      cityHint,
      sessionToken,
      latitude,
      longitude,
    });

    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({ results: suggestions, error });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Failed to search locations", results: [] });
  }
};

/**
 * GET /api/locations/place-details?placeId=...&sessionToken=...
 */
export const getPlaceDetails = async (req: Request, res: Response) => {
  try {
    const placeId = typeof req.query.placeId === "string" ? req.query.placeId.trim() : "";
    const sessionToken = typeof req.query.sessionToken === "string" ? req.query.sessionToken.trim() : undefined;
    const userRole = typeof req.query.userRole === "string" ? req.query.userRole.trim().toUpperCase() : "CUSTOMER";

    if (!placeId) {
      return res.status(400).json({ message: "placeId query parameter is required" });
    }

    const { place, error } = await AddressResolutionEngine.getPlaceDetails(placeId, sessionToken);
    if (!place) {
      const statusCode = error === "QUOTA_EXCEEDED" ? 429 : 404;
      return res.status(statusCode).json({
        message:
          error === "QUOTA_EXCEEDED"
            ? "Location search quota exceeded. Please try again or place your pin manually."
            : "Unable to resolve details for the selected place.",
        error,
      });
    }

    const serviceability = await RegionalServiceabilityEngine.check({
      latitude: place.latitude,
      longitude: place.longitude,
      originalLatitude: place.latitude,
      originalLongitude: place.longitude,
      source: "PLACE_SEARCH",
      placeId: place.placeId,
      address: place.address,
      userRole: (["SELLER", "DELIVERY", "ADMIN", "GUEST"].includes(userRole) ? userRole : "CUSTOMER") as any,
      recordUnknown: userRole !== "ADMIN",
    });

    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({
      place: {
        ...place,
        // Flat address fields for backward consumer convenience alongside place.address
        houseNumber: place.address.houseNumber,
        doorNo: place.address.houseNumber,
        buildingName: place.address.buildingName,
        apartment: place.address.apartment,
        establishment: place.address.establishment,
        street: place.address.street,
        locality: place.address.locality,
        neighborhood: place.address.neighborhood,
        area: place.address.locality || place.address.neighborhood,
        sublocality: place.address.locality,
        city: place.address.city || "",
        district: place.address.district || "",
        state: place.address.state || "",
        postalCode: place.address.pincode,
        pincode: place.address.pincode,
        country: place.address.country || "",
      },
      serviceability: enrichServiceabilityShape(serviceability),
    });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Failed to fetch place details" });
  }
};

function enrichServiceabilityShape(result: any) {
  return {
    ...result,
    // Canonical top-level compatibility accessors
    isServiceable: result.serviceable,
    availabilityStatus: result.status,
    detailStatus:
      result.reason === "DISABLED_BY_STATE"
        ? "STATE_DISABLED"
        : [
            "DISABLED_BY_DISTRICT",
            "DISTRICT_MAINTENANCE",
            "DISTRICT_COMING_SOON",
            "CUSTOMER_DISABLED_BY_DISTRICT",
            "SELLER_DISABLED_BY_DISTRICT",
            "DELIVERY_DISABLED_BY_DISTRICT",
          ].includes(result.reason)
        ? "DISTRICT_DISABLED"
        : ["DISABLED_BY_CITY_TOWN", "TOWN_COMING_SOON", "TOWN_MAINTENANCE"].includes(result.reason)
        ? "TOWN_DISABLED"
        : result.reason === "DISABLED_BY_LOCALITY"
        ? "LOCALITY_DISABLED"
        : ["DISABLED_BY_SERVICE_AREA", "DISABLED_BY_POLYGON_GEOMETRY", "DELIVERY_DISABLED_BY_SERVICE_AREA"].includes(
            result.reason
          )
        ? "SERVICE_AREA_DISABLED"
        : result.status,
    inheritedStatus:
      result.reason === "DISABLED_BY_CITY_TOWN" || result.reason === "TOWN_COMING_SOON" || result.reason === "TOWN_MAINTENANCE"
        ? "DISABLED_BY_CITY"
        : result.status === "DISABLED"
        ? result.reason
        : result.status === "AVAILABLE"
        ? "ACTIVE"
        : result.status,
    coordinates:
      result.location?.selectedLatitude !== null && result.location?.selectedLongitude !== null
        ? { lat: result.location.selectedLatitude, lng: result.location.selectedLongitude }
        : null,
    configurationVersion: result.configVersion,
    matchedServiceArea: result.matchedArea,
    overlappingServiceAreas: result.overlappingAreas,
    latitude: result.location?.selectedLatitude ?? null,
    longitude: result.location?.selectedLongitude ?? null,
    state: result.address?.state,
    district: result.hierarchy?.district?.name || result.address?.district,
    city: result.address?.city || result.hierarchy?.town?.name,
    town: result.hierarchy?.town?.name,
    locality: result.hierarchy?.locality?.name || result.address?.locality,
    serviceArea: result.matchedArea?.name,
    serviceAreaId: result.matchedArea?.id,
    districtId: result.hierarchy?.district?.id,
    townId: result.hierarchy?.town?.id,
    localityId: result.hierarchy?.locality?.id,
    pincode: result.address?.pincode,
    postalCode: result.address?.pincode,
    allowCustomerBrowsing: result.capabilities?.allowCustomerBrowsing,
    allowCustomerOrdering: result.capabilities?.allowCustomerOrdering,
    allowSellerRegistration: result.capabilities?.allowSellerRegistration,
    allowShopCreation: result.capabilities?.allowShopCreation,
    deliveryEnabled: result.capabilities?.deliveryEnabled,
  };
}

/**
 * GET|POST /api/serviceability/check & /api/locations/check-serviceability
 */
export const checkCanonicalServiceability = async (req: Request, res: Response) => {
  try {
    const src = req.method === "GET" ? req.query : req.body ?? {};
    const rawLat = src.latitude ?? src.lat;
    const rawLng = src.longitude ?? src.lng;
    const rawOrigLat = src.originalLatitude;
    const rawOrigLng = src.originalLongitude;

    const effectiveAccuracy =
      src.accuracyMeters !== undefined && src.accuracyMeters !== null && !Number.isNaN(Number(src.accuracyMeters))
        ? Math.round(Number(src.accuracyMeters))
        : null;

    const result = await RegionalServiceabilityEngine.check({
      latitude: rawLat,
      longitude: rawLng,
      originalLatitude: rawOrigLat,
      originalLongitude: rawOrigLng,
      accuracyMeters: effectiveAccuracy,
      capturedAt: src.capturedAt ? String(src.capturedAt) : undefined,
      source: src.source ? String(src.source) : undefined,
      locationSource: src.locationSource ? String(src.locationSource) : undefined,
      platform: src.platform ? String(src.platform) : undefined,
      appSource: src.appSource ? String(src.appSource) : undefined,
      userRole: (src.userRole || src.role || "CUSTOMER").toString().toUpperCase() as any,
      placeId: src.placeId ? String(src.placeId).trim() : undefined,
      address: src.address && typeof src.address === "object" ? src.address : undefined,
      stateId: src.stateId ? String(src.stateId).trim() : undefined,
      districtId: src.districtId ? String(src.districtId).trim() : undefined,
      townId: src.townId ? String(src.townId).trim() : undefined,
      localityId: src.localityId ? String(src.localityId).trim() : undefined,
      serviceAreaId: src.serviceAreaId ? String(src.serviceAreaId).trim() : undefined,
      state: src.state ? String(src.state).trim() : undefined,
      district: src.district ? String(src.district).trim() : undefined,
      city: src.city ? String(src.city).trim() : undefined,
      town: src.town ? String(src.town).trim() : undefined,
      locality: (src.locality || src.serviceArea || src.area) ? String(src.locality || src.serviceArea || src.area).trim() : undefined,
      pincode: (src.pincode || src.postalCode) ? String(src.pincode || src.postalCode).trim() : undefined,
      recordUnknown: src.recordUnknown === "false" || src.recordUnknown === false ? false : true,
    });

    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json(enrichServiceabilityShape(result));
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      serviceable: false,
      status: "SERVICEABILITY_CHECK_FAILED",
      reason: "SERVICEABILITY_CHECK_FAILED",
      message: error?.message || "Unable to verify serviceability.",
    });
  }
};

export const checkServiceability = checkCanonicalServiceability;

export const getLocationConfigVersion = async (_req: Request, res: Response) => {
  try {
    const version = await LocationConfigService.getVersion();
    const policy = await ConfigurationVersionService.getPolicy();
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({
      version,
      configurationVersion: version,
      policy,
      backendVersion: getBackendVersion(),
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
  }
};

export const getLocationDiagnostics = async (req: Request, res: Response) => {
  try {
    const limit = req.query.limit ? Math.min(200, Math.max(1, Number(req.query.limit))) : 50;
    const appSource = typeof req.query.appSource === "string" ? req.query.appSource.trim() : undefined;
    const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    const items = await LocationDiagnosticsEngine.getRecent({ limit, appSource, status });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({
      backendVersion: getBackendVersion(),
      count: items.length,
      items,
    });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
  }
};

export const getAvailableCities = async (req: Request, res: Response) => {
  try {
    const role = String(req.query.role || req.query.userRole || "CUSTOMER").toUpperCase();
    const activeStates = await prisma.state.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });

    const districtWhere: any = {
      isActive: true,
      maintenanceMode: false,
      launchStatus: "LAUNCHED",
    };
    if (activeStates.length > 0) {
      districtWhere.state = { in: activeStates.map((s) => s.name) };
    }
    if (role === "CUSTOMER") districtWhere.isCustomerEnabled = true;
    else if (role === "SELLER") districtWhere.isSellerEnabled = true;
    else if (role === "DELIVERY") districtWhere.isDeliveryEnabled = true;

    const activeDistricts = await prisma.city.findMany({
      where: districtWhere,
      select: {
        id: true,
        name: true,
        displayName: true,
        state: true,
        isCustomerEnabled: true,
        isSellerEnabled: true,
        isDeliveryEnabled: true,
        displayOrder: true,
      },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
    });

    const cities = activeDistricts.map((d) => ({
      id: d.id,
      name: d.displayName || d.name,
      canonicalName: d.name,
      state: d.state,
      isCustomerEnabled: d.isCustomerEnabled,
      isSellerEnabled: d.isSellerEnabled,
      isDeliveryEnabled: d.isDeliveryEnabled,
    }));

    const configurationVersion = await ConfigurationVersionService.getVersion();
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({
      cities,
      states: activeStates,
      totalAvailable: cities.length,
      configurationVersion,
    });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
  }
};

export const submitLocationRequest = async (req: Request, res: Response) => {
  try {
    const {
      requestType = "CUSTOMER",
      source,
      name,
      requesterName,
      email,
      requesterEmail,
      phone,
      requesterPhone,
      state,
      district,
      city,
      locality,
      road,
      address,
      postalCode,
      placeId,
      latitude,
      longitude,
      notes,
    } = req.body ?? {};

    let customerId = (req as any).customerId;
    let sellerId = (req as any).sellerId;

    if (!customerId && req.cookies?.customer_session) {
      try {
        const { verifyAccessToken } = await import("../../../config/token.js");
        const decoded = verifyAccessToken(req.cookies.customer_session) as any;
        if (decoded?.id) customerId = decoded.id;
      } catch {}
    }

    if (!sellerId && req.cookies?.seller_session) {
      try {
        const { verifyAccessToken } = await import("../../../config/token.js");
        const decoded = verifyAccessToken(req.cookies.seller_session) as any;
        if (decoded?.id) sellerId = decoded.id;
      } catch {}
    }

    const result = await LocationRequestService.recordLocationRequest({
      requestType: requestType === "SELLER" ? "SELLER" : requestType === "DELIVERY" ? "DELIVERY" : "CUSTOMER",
      source,
      customerId,
      sellerId,
      name: name || requesterName,
      email: email || requesterEmail,
      phone: phone || requesterPhone,
      state,
      district,
      city,
      locality,
      road,
      address,
      postalCode,
      placeId,
      latitude: latitude !== undefined && latitude !== null ? Number(latitude) : undefined,
      longitude: longitude !== undefined && longitude !== null ? Number(longitude) : undefined,
      notes,
    });

    return res.status(201).json({
      success: true,
      message: "Your location request has been recorded. We will notify you when AtlasBasket launches in your area.",
      ...result,
    });
  } catch (error: any) {
    return res.status(400).json({ message: error?.message || "Unable to submit location request" });
  }
};

export const getStatesList = async (_req: Request, res: Response) => {
  try {
    const states = await prisma.state.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    const configurationVersion = await ConfigurationVersionService.getVersion();
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({ states, configurationVersion });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
  }
};

export const getDistrictsList = async (req: Request, res: Response) => {
  try {
    const stateName = req.query.state as string;
    if (!stateName) {
      return res.status(400).json({ message: "state query parameter is required" });
    }
    const stateRow = await prisma.state.findFirst({
      where: { name: { equals: stateName.trim(), mode: "insensitive" } },
      select: { id: true, name: true, isActive: true },
    });
    if (stateRow && !stateRow.isActive) {
      const configurationVersion = await ConfigurationVersionService.getVersion();
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.status(200).json({ districts: [], configurationVersion });
    }
    const districts = await prisma.city.findMany({
      where: {
        state: { equals: stateName.trim(), mode: "insensitive" },
        isActive: true,
        maintenanceMode: false,
        launchStatus: "LAUNCHED",
      },
      select: { id: true, name: true, displayName: true, state: true },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
    });
    const configurationVersion = await ConfigurationVersionService.getVersion();
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({ districts, configurationVersion });
  } catch (error: any) {
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
  }
};
