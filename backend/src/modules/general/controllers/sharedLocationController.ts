import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { ServiceabilityService } from "../../../services/location/serviceability.service.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { LocationResolutionService, computeLocationConfidence } from "../../../services/location/locationResolution.service.js";
import { LocationDiagnosticsService } from "../../../services/location/locationDiagnostics.service.js";
import { getBackendVersion } from "../../../config/healthCheck.js";

/**
 * POST /api/locations/resolve
 * Reverse geocodes coordinates (or verifies provided state/district) and checks serviceability
 */
export const resolveLocation = async (req: Request, res: Response) => {
    try {
        const {
            latitude,
            longitude,
            districtId,
            townId,
            localityId,
            serviceAreaId,
            stateId,
            state,
            district,
            city,
            town,
            serviceArea,
            locality,
            road,
            street,
            address,
            placeId,
            postalCode: inputPostalCode,
            accuracyMeters: rawAccuracyMeters,
            locationSource: rawLocationSource,
            timestamp: rawTimestamp,
            neighbourhood: inputNeighbourhood,
            sublocality: inputSublocality,
            userRole,
            role,
            source,
            recordUnknown
        } = req.body ?? {};

        const effectiveRole = (userRole || role || "CUSTOMER").toUpperCase() as "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";
        const parsedAccuracyMeters =
            rawAccuracyMeters !== undefined && rawAccuracyMeters !== null && !isNaN(Number(rawAccuracyMeters))
                ? Math.round(Number(rawAccuracyMeters))
                : null;
        const effectiveSource = typeof rawLocationSource === "string" && rawLocationSource.trim() ? rawLocationSource.trim() : undefined;

        let resolvedState = state?.trim();
        let resolvedDistrict = district?.trim();
        let resolvedCity = city?.trim();
        let resolvedTown = town?.trim();
        let resolvedServiceArea = serviceArea?.trim();
        let postalCode = inputPostalCode?.trim();
        let formattedAddress: string | undefined = undefined;
        let resolvedPlaceId: string | undefined = undefined;
        let resolvedAddressLine1: string | undefined = undefined;
        let resolvedAddressLine2: string | undefined = undefined;
        let resolvedCountry: string = "India";
        let resolvedDoorNo: string | undefined = undefined;
        let resolvedBuildingName: string | undefined = undefined;
        let resolvedStreet: string | undefined = undefined;
        let resolvedCross: string | undefined = undefined;
        let resolvedNeighbourhood: string | undefined = inputNeighbourhood?.trim();
        let resolvedArea: string | undefined = undefined;
        let resolvedLocality: string | undefined = undefined;
        let resolvedSublocality: string | undefined = inputSublocality?.trim();
        let resolvedLandmark: string | undefined = undefined;
        let resolvedNearestRoadName: string | undefined = undefined;
        let resolvedSnappedRoadPoint: { lat: number; lng: number } | undefined = undefined;
        let resolvedPrecision: string | undefined = undefined;
        let resolvedHasMissingDoorNo: boolean | undefined = undefined;
        let resolvedCandidateAreas: string[] = [];
        let resolvedAddressCandidates: string[] = [];
        let resolvedSelectedReason: string | undefined = undefined;
        let resolvedEvaluatedCandidatesCount: number | undefined = undefined;
        let resolvedCandidateScores: any[] | undefined = undefined;
        let resolvedConfidence = computeLocationConfidence(parsedAccuracyMeters, effectiveSource);
        let resolvedRequestId: string | undefined = undefined;
        let resolvedProvenanceSource: string | undefined = effectiveSource;
        let resolvedTimestamp: string = typeof rawTimestamp === "string" && rawTimestamp ? rawTimestamp : new Date().toISOString();
        let geocodeStatus: string | undefined = undefined;
        let geocodeError: string | undefined = undefined;

        if (latitude !== undefined && longitude !== undefined && !isNaN(Number(latitude)) && !isNaN(Number(longitude))) {
            const geocodeResult = await LocationResolutionService.resolveCoordinates({
                latitude: Number(latitude),
                longitude: Number(longitude),
                accuracyMeters: parsedAccuracyMeters,
                source: effectiveSource,
                timestamp: rawTimestamp,
            });
            geocodeStatus = geocodeResult.geocodeStatus;
            geocodeError = geocodeResult.geocodeError;
            resolvedConfidence = geocodeResult.confidence;
            resolvedRequestId = geocodeResult.requestId;
            resolvedProvenanceSource = geocodeResult.locationSource;
            resolvedTimestamp = geocodeResult.timestamp;
            if (geocodeResult.geocodeStatus === "OK") {
                // Selected coordinates are authoritative when Google reverse geocoding succeeded
                resolvedState = geocodeResult.state || resolvedState || undefined;
                resolvedDistrict = geocodeResult.district || resolvedDistrict || undefined;
                resolvedCity = geocodeResult.city || resolvedCity || undefined;
                resolvedServiceArea = geocodeResult.serviceArea || geocodeResult.area || geocodeResult.sublocality || resolvedServiceArea || undefined;
                postalCode = geocodeResult.postalCode || postalCode;
            }
            formattedAddress = geocodeResult.formattedAddress;
            resolvedPlaceId = geocodeResult.placeId;
            resolvedAddressLine1 = geocodeResult.addressLine1;
            resolvedAddressLine2 = geocodeResult.addressLine2;
            resolvedCountry = geocodeResult.country || resolvedCountry || "India";
            resolvedDoorNo = geocodeResult.doorNo;
            resolvedBuildingName = geocodeResult.buildingName;
            resolvedStreet = geocodeResult.street;
            resolvedCross = geocodeResult.cross;
            resolvedNeighbourhood = geocodeResult.neighbourhood || geocodeResult.area || resolvedNeighbourhood;
            resolvedArea = geocodeResult.area;
            resolvedLocality = geocodeResult.locality;
            resolvedSublocality = geocodeResult.sublocality || resolvedSublocality;
            resolvedLandmark = geocodeResult.landmark;
            resolvedNearestRoadName = geocodeResult.nearestRoadName;
            resolvedSnappedRoadPoint = geocodeResult.snappedRoadPoint;
            resolvedPrecision = geocodeResult.precision;
            resolvedHasMissingDoorNo = geocodeResult.hasMissingDoorNo;
            resolvedCandidateAreas = geocodeResult.candidateAreas || [];
            resolvedAddressCandidates = geocodeResult.addressCandidates || [];
            resolvedSelectedReason = geocodeResult.selectedReason;
            resolvedEvaluatedCandidatesCount = geocodeResult.evaluatedCandidatesCount;
            resolvedCandidateScores = geocodeResult.candidateScores;
        }

        const serviceability = await ServiceabilityService.checkServiceability({
            districtId,
            townId,
            localityId,
            serviceAreaId,
            stateId,
            state: resolvedState,
            district: resolvedDistrict,
            city: resolvedCity,
            town: resolvedTown,
            serviceArea: resolvedServiceArea || locality,
            neighbourhood: resolvedNeighbourhood || resolvedArea,
            sublocality: resolvedSublocality,
            locality: resolvedLocality || locality,
            candidateAreas: resolvedCandidateAreas,
            road: resolvedStreet || resolvedNearestRoadName || road || street,
            address: formattedAddress || address,
            placeId: resolvedPlaceId || placeId,
            postalCode,
            latitude: latitude !== undefined ? Number(latitude) : undefined,
            longitude: longitude !== undefined ? Number(longitude) : undefined,
            accuracyMeters: parsedAccuracyMeters,
            locationSource: resolvedProvenanceSource,
            userRole: effectiveRole,
            source: typeof source === "string" ? source : undefined,
            recordUnknown: recordUnknown !== false,
        });

        const hasResolvedLocation = Boolean(
            resolvedState ||
            resolvedDistrict ||
            resolvedCity ||
            formattedAddress ||
            resolvedAddressLine1 ||
            resolvedNearestRoadName
        );

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            resolvedLocation: hasResolvedLocation ? {
                requestId: resolvedRequestId || serviceability.requestId,
                districtId: serviceability.districtId || districtId,
                townId: serviceability.townId || townId,
                serviceAreaId: serviceability.serviceAreaId || serviceAreaId,
                doorNo: resolvedDoorNo,
                buildingName: resolvedBuildingName,
                street: resolvedStreet,
                cross: resolvedCross,
                neighbourhood: resolvedNeighbourhood,
                area: resolvedArea,
                locality: resolvedLocality,
                sublocality: resolvedSublocality,
                landmark: resolvedLandmark,
                nearestRoadName: resolvedNearestRoadName,
                snappedRoadPoint: resolvedSnappedRoadPoint,
                addressLine1: resolvedAddressLine1,
                addressLine2: resolvedAddressLine2,
                state: resolvedState || "",
                district: resolvedDistrict || "",
                city: resolvedCity || "",
                town: resolvedTown,
                serviceArea: resolvedServiceArea,
                postalCode,
                country: resolvedCountry,
                latitude: latitude !== undefined ? Number(latitude) : undefined,
                longitude: longitude !== undefined ? Number(longitude) : undefined,
                accuracyMeters: parsedAccuracyMeters,
                confidence: resolvedConfidence,
                locationSource: resolvedProvenanceSource,
                timestamp: resolvedTimestamp,
                formattedAddress,
                placeId: resolvedPlaceId,
                precision: resolvedPrecision,
                hasMissingDoorNo: resolvedHasMissingDoorNo,
                candidateAreas: resolvedCandidateAreas,
                addressCandidates: resolvedAddressCandidates,
                selectedReason: resolvedSelectedReason,
                evaluatedCandidatesCount: resolvedEvaluatedCandidatesCount,
                candidateScores: resolvedCandidateScores,
                geocodeStatus,
                geocodeError,
            } : null,
            geocodeStatus,
            geocodeError,
            serviceability
        });
    } catch (error: any) {
        console.error("RESOLVE LOCATION ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * GET /api/locations/search?q=...&city=...
 * Autocomplete & search for buildings, streets, areas, and localities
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

        const results = await ServiceabilityService.searchAddress(query, cityHint, {
            sessionToken,
            latitude,
            longitude,
        });
        return res.status(200).json({ results });
    } catch (error: any) {
        console.error("SEARCH LOCATIONS ERROR:", error);
        return res.status(500).json({ message: error.message || "Failed to search locations", results: [] });
    }
};

/**
 * GET /api/locations/place-details?placeId=...&sessionToken=...
 * Resolves full structured address & coordinates via Places API (New)
 */
export const getPlaceDetails = async (req: Request, res: Response) => {
    try {
        const placeId = typeof req.query.placeId === "string" ? req.query.placeId.trim() : "";
        const sessionToken = typeof req.query.sessionToken === "string" ? req.query.sessionToken.trim() : undefined;
        const userRole = typeof req.query.userRole === "string" ? req.query.userRole.trim().toUpperCase() : "CUSTOMER";

        if (!placeId) {
            return res.status(400).json({ message: "placeId query parameter is required" });
        }

        const { place, error } = await LocationResolutionService.getPlaceDetails(placeId, sessionToken);
        if (!place) {
            const statusCode = error === "QUOTA_EXCEEDED" ? 429 : 404;
            return res.status(statusCode).json({
                message: error === "QUOTA_EXCEEDED"
                    ? "Location search quota exceeded. Please try again or adjust the pin manually."
                    : "Unable to resolve details for the selected place.",
                error,
            });
        }

        const serviceability = await ServiceabilityService.checkServiceability({
            state: place.state,
            district: place.district || place.city,
            city: place.city,
            serviceArea: place.area || place.sublocality,
            neighbourhood: place.neighborhood || place.area,
            sublocality: place.sublocality,
            locality: place.locality,
            candidateAreas: [place.area, place.sublocality, place.neighborhood].filter(Boolean) as string[],
            road: place.street,
            address: place.formattedAddress,
            placeId: place.placeId,
            postalCode: place.postalCode,
            latitude: place.latitude,
            longitude: place.longitude,
            locationSource: "GOOGLE_PLACES",
            userRole: (userRole === "SELLER" ? "SELLER" : userRole === "DELIVERY" ? "DELIVERY" : userRole === "ADMIN" ? "ADMIN" : userRole === "GUEST" ? "GUEST" : "CUSTOMER"),
            recordUnknown: userRole !== "ADMIN",
        });

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            place,
            serviceability,
        });
    } catch (error: any) {
        console.error("PLACE DETAILS ERROR:", error);
        return res.status(500).json({ message: error.message || "Failed to fetch place details" });
    }
};

/**
 * POST /api/locations/check-serviceability
 * Also supports query params when called as GET
 */
export const checkServiceability = async (req: Request, res: Response) => {
    try {
        const sourceObj = req.method === "GET" ? req.query : req.body ?? {};
        const {
            districtId,
            townId,
            localityId,
            serviceAreaId,
            stateId,
            state,
            district,
            city,
            town,
            serviceArea,
            locality,
            neighbourhood,
            sublocality,
            area,
            candidateAreas,
            road,
            street,
            postalCode,
            pincode,
            address,
            placeId,
            latitude,
            longitude,
            lat,
            lng,
            accuracyMeters,
            locationSource,
            userRole,
            role,
            source,
            recordUnknown
        } = sourceObj;

        const effectiveRole = (userRole || role || "CUSTOMER").toString().toUpperCase() as "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";
        const effectiveLat = latitude !== undefined ? Number(latitude) : (lat !== undefined ? Number(lat) : undefined);
        const effectiveLng = longitude !== undefined ? Number(longitude) : (lng !== undefined ? Number(lng) : undefined);
        const effectiveAccuracy = accuracyMeters !== undefined && accuracyMeters !== null && !isNaN(Number(accuracyMeters))
            ? Math.round(Number(accuracyMeters))
            : undefined;
        const shouldRecordUnknown = recordUnknown === "false" || recordUnknown === false ? false : true;
        const parsedCandidates = Array.isArray(candidateAreas)
            ? candidateAreas.map((c: any) => String(c).trim()).filter(Boolean)
            : typeof candidateAreas === "string"
            ? candidateAreas.split(",").map((c) => c.trim()).filter(Boolean)
            : undefined;

        const result = await ServiceabilityService.checkServiceability({
            districtId: districtId ? String(districtId).trim() : undefined,
            townId: townId ? String(townId).trim() : undefined,
            localityId: localityId ? String(localityId).trim() : undefined,
            serviceAreaId: serviceAreaId ? String(serviceAreaId).trim() : undefined,
            stateId: stateId ? String(stateId).trim() : undefined,
            state: state ? String(state).trim() : undefined,
            district: district ? String(district).trim() : undefined,
            city: city ? String(city).trim() : undefined,
            town: town ? String(town).trim() : undefined,
            serviceArea: serviceArea ? String(serviceArea).trim() : undefined,
            locality: locality ? String(locality).trim() : undefined,
            neighbourhood: neighbourhood ? String(neighbourhood).trim() : undefined,
            sublocality: sublocality ? String(sublocality).trim() : undefined,
            area: area ? String(area).trim() : undefined,
            candidateAreas: parsedCandidates,
            road: (road || street) ? String(road || street).trim() : undefined,
            postalCode: (postalCode || pincode) ? String(postalCode || pincode).trim() : undefined,
            address: address ? String(address).trim() : undefined,
            placeId: placeId ? String(placeId).trim() : undefined,
            latitude: effectiveLat !== undefined && !isNaN(effectiveLat) ? effectiveLat : undefined,
            longitude: effectiveLng !== undefined && !isNaN(effectiveLng) ? effectiveLng : undefined,
            accuracyMeters: effectiveAccuracy,
            locationSource: locationSource ? String(locationSource).trim() : undefined,
            userRole: effectiveRole,
            source: source ? String(source).trim() : undefined,
            recordUnknown: shouldRecordUnknown
        });

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json(result);
    } catch (error: any) {
        console.error("CHECK SERVICEABILITY ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * GET /api/serviceability/check & POST /api/serviceability/check
 * Canonical Single Source of Truth availability endpoint.
 */
export const checkCanonicalServiceability = async (req: Request, res: Response) => {
    try {
        const sourceObj = req.method === "GET" ? req.query : req.body ?? {};
        const {
            districtId,
            townId,
            localityId,
            serviceAreaId,
            stateId,
            state,
            district,
            city,
            town,
            serviceArea,
            locality,
            neighbourhood,
            sublocality,
            area,
            candidateAreas,
            road,
            street,
            postalCode,
            pincode,
            address,
            placeId,
            latitude,
            longitude,
            lat,
            lng,
            accuracyMeters,
            locationSource,
            userRole,
            role,
            source,
            recordUnknown
        } = sourceObj;

        const effectiveRole = (userRole || role || "CUSTOMER").toString().toUpperCase() as "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";
        const effectiveLat = latitude !== undefined ? Number(latitude) : (lat !== undefined ? Number(lat) : undefined);
        const effectiveLng = longitude !== undefined ? Number(longitude) : (lng !== undefined ? Number(lng) : undefined);
        const effectiveAccuracy = accuracyMeters !== undefined && accuracyMeters !== null && !isNaN(Number(accuracyMeters))
            ? Math.round(Number(accuracyMeters))
            : undefined;
        const shouldRecordUnknown = recordUnknown === "false" || recordUnknown === false ? false : true;
        const parsedCandidates = Array.isArray(candidateAreas)
            ? candidateAreas.map((c: any) => String(c).trim()).filter(Boolean)
            : typeof candidateAreas === "string"
            ? candidateAreas.split(",").map((c) => c.trim()).filter(Boolean)
            : undefined;

        const result = await ServiceabilityService.checkServiceability({
            districtId: districtId ? String(districtId).trim() : undefined,
            townId: townId ? String(townId).trim() : undefined,
            localityId: localityId ? String(localityId).trim() : undefined,
            serviceAreaId: serviceAreaId ? String(serviceAreaId).trim() : undefined,
            stateId: stateId ? String(stateId).trim() : undefined,
            state: state ? String(state).trim() : undefined,
            district: district ? String(district).trim() : undefined,
            city: city ? String(city).trim() : undefined,
            town: town ? String(town).trim() : undefined,
            serviceArea: serviceArea ? String(serviceArea).trim() : undefined,
            locality: locality ? String(locality).trim() : undefined,
            neighbourhood: neighbourhood ? String(neighbourhood).trim() : undefined,
            sublocality: sublocality ? String(sublocality).trim() : undefined,
            area: area ? String(area).trim() : undefined,
            candidateAreas: parsedCandidates,
            road: (road || street) ? String(road || street).trim() : undefined,
            postalCode: (postalCode || pincode) ? String(postalCode || pincode).trim() : undefined,
            address: address ? String(address).trim() : undefined,
            placeId: placeId ? String(placeId).trim() : undefined,
            latitude: effectiveLat !== undefined && !isNaN(effectiveLat) ? effectiveLat : undefined,
            longitude: effectiveLng !== undefined && !isNaN(effectiveLng) ? effectiveLng : undefined,
            accuracyMeters: effectiveAccuracy,
            locationSource: locationSource ? String(locationSource).trim() : undefined,
            userRole: effectiveRole,
            source: source ? String(source).trim() : undefined,
            recordUnknown: shouldRecordUnknown
        });

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            ...result,
            serviceable: result.isServiceable,
            status: result.status,
            detailStatus: result.detailStatus,
            reason: result.reason || result.inheritedStatus,
        });
    } catch (error: any) {
        console.error("CANONICAL SERVICEABILITY CHECK ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getLocationConfigVersion = async (req: Request, res: Response) => {
    try {
        const version = await LocationConfigService.getVersion();
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            version,
            configurationVersion: version,
            backendVersion: getBackendVersion(),
            timestamp: new Date().toISOString(),
        });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getLocationDiagnostics = async (req: Request, res: Response) => {
    try {
        const limit = req.query.limit ? Math.min(200, Math.max(1, Number(req.query.limit))) : 50;
        const appSource = typeof req.query.appSource === "string" ? req.query.appSource.trim() : undefined;
        const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
        const items = await LocationDiagnosticsService.getRecent({ limit, appSource, status });
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            backendVersion: getBackendVersion(),
            count: items.length,
            items,
        });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * GET /api/locations/available-cities
 * List all currently available and serviceable cities/districts dynamically from backend
 * Supports ?role=CUSTOMER (default) and ?role=SELLER
 */
export const getAvailableCities = async (req: Request, res: Response) => {
    try {
        const role = (req.query.role || req.query.userRole || "CUSTOMER").toString().toUpperCase();

        const activeStates = await prisma.state.findMany({
            where: { isActive: true },
            select: { id: true, name: true },
            orderBy: { name: "asc" }
        });

        const districtWhere: any = {
            isActive: true,
            maintenanceMode: false,
            launchStatus: "LAUNCHED",
        };

        if (activeStates.length > 0) {
            districtWhere.state = { in: activeStates.map(s => s.name) };
        }

        if (role === "CUSTOMER") {
            districtWhere.isCustomerEnabled = true;
        } else if (role === "SELLER") {
            districtWhere.isSellerEnabled = true;
        }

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
            orderBy: [{ displayOrder: "asc" }, { name: "asc" }]
        });

        const cities = activeDistricts.map(d => ({
            id: d.id,
            name: d.displayName || d.name,
            canonicalName: d.name,
            state: d.state,
            isCustomerEnabled: d.isCustomerEnabled,
            isSellerEnabled: d.isSellerEnabled,
            isDeliveryEnabled: d.isDeliveryEnabled,
        }));

        const configurationVersion = await LocationConfigService.getVersion();
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            cities,
            states: activeStates,
            totalAvailable: cities.length,
            configurationVersion,
        });
    } catch (error: any) {
        console.error("GET AVAILABLE CITIES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * POST /api/locations/request
 * Submit a customer or seller request to launch in their city
 */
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
            notes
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

        const result = await ServiceabilityService.submitLocationRequest({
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
            latitude: latitude !== undefined ? Number(latitude) : undefined,
            longitude: longitude !== undefined ? Number(longitude) : undefined,
            notes
        });

        return res.status(201).json(result);
    } catch (error: any) {
        console.error("SUBMIT LOCATION REQUEST ERROR:", error);
        return res.status(400).json({ message: error.message || "Unable to submit location request" });
    }
};

/**
 * GET /api/locations/states
 */
export const getStatesList = async (req: Request, res: Response) => {
    try {
        const states = await prisma.state.findMany({
            where: { isActive: true },
            select: { id: true, name: true },
            orderBy: { name: "asc" }
        });
        const configurationVersion = await LocationConfigService.getVersion();
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({ states, configurationVersion });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * GET /api/locations/districts
 */
export const getDistrictsList = async (req: Request, res: Response) => {
    try {
        const stateName = req.query.state as string;
        if (!stateName) {
            return res.status(400).json({ message: "state query parameter is required" });
        }

        const districts = await prisma.city.findMany({
            where: {
                state: { equals: stateName.trim(), mode: "insensitive" },
                isActive: true
            },
            select: { id: true, name: true, displayName: true, state: true },
            orderBy: [{ displayOrder: "asc" }, { name: "asc" }]
        });

        const configurationVersion = await LocationConfigService.getVersion();
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({ districts, configurationVersion });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
