import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { RegionalServiceabilityEngine } from "../../../location-platform/serviceability/RegionalServiceabilityEngine.js";
import { isExactValidCoordinatePair } from "../../../location-platform/contracts.js";

export const getEnabledStates = async (req: Request, res: Response) => {
    try {
        const states = await prisma.state.findMany({
            where: { isActive: true },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
        });

        return res.status(200).json(states.map(s => ({
            id: s.id,
            name: s.name,
        })));
    } catch (error: any) {
        console.error("GET ENABLED STATES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getEnabledDistricts = async (req: Request, res: Response) => {
    try {
        const stateId = req.query.stateId as string;
        const stateName = req.query.state as string;

        if (!stateId && !stateName) {
            return res.status(400).json({ message: "stateId or state query parameter is required" });
        }

        let state: { id: string; name: string; isActive: boolean } | null = null;

        if (stateId) {
            state = await prisma.state.findUnique({
                where: { id: stateId },
                select: { id: true, name: true, isActive: true },
            });
        } else if (stateName) {
            state = await prisma.state.findFirst({
                where: { name: { equals: stateName.trim(), mode: "insensitive" } },
                select: { id: true, name: true, isActive: true },
            });
        }

        if (!state) {
            return res.status(404).json({ message: "State not found" });
        }

        if (!state.isActive) {
            return res.status(200).json([]);
        }

        const districts = await prisma.city.findMany({
            where: {
                state: { equals: state.name, mode: "insensitive" },
                isActive: true,
                maintenanceMode: false,
                launchStatus: "LAUNCHED",
                isCustomerEnabled: true,
            },
            select: { id: true, name: true, displayName: true },
            orderBy: { name: "asc" },
        });

        return res.status(200).json(districts.map(d => ({
            id: d.id,
            name: d.name,
            displayName: d.displayName || d.name,
            stateId: state!.id,
            isEnabled: true,
        })));
    } catch (error: any) {
        console.error("GET ENABLED DISTRICTS ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * POST /customer/location/check-serviceability
 * Check if the marketplace currently serves the given location
 */
export const checkLocationServiceability = async (req: Request, res: Response) => {
    try {
        const {
            state,
            district,
            city,
            town,
            serviceArea,
            locality,
            area,
            postalCode,
            pincode,
            address,
            latitude,
            longitude,
            originalLatitude,
            originalLongitude,
            accuracyMeters,
            source,
            locationSource,
            placeId,
            capturedAt,
            platform,
            appSource,
            districtId,
            townId,
            serviceAreaId,
        } = req.body ?? {};

        const result = await RegionalServiceabilityEngine.check({
            districtId,
            townId,
            serviceAreaId,
            state,
            district,
            city,
            town,
            locality: locality || serviceArea || area,
            pincode: postalCode || pincode,
            address,
            latitude,
            longitude,
            originalLatitude,
            originalLongitude,
            accuracyMeters:
                accuracyMeters !== undefined && accuracyMeters !== null && !Number.isNaN(Number(accuracyMeters))
                    ? Math.round(Number(accuracyMeters))
                    : null,
            source: source || locationSource,
            locationSource,
            placeId,
            capturedAt,
            platform,
            appSource,
            userRole: "CUSTOMER",
        });

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            ...result,
            isServiceable: result.serviceable,
            availabilityStatus: result.status,
            configurationVersion: result.configVersion,
        });
    } catch (error: any) {
        console.error("CHECK LOCATION SERVICEABILITY ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * POST /customer/location/notify-me
 * Subscribe to Coming Soon notification updates
 */
export const subscribeLocationNotifyMe = async (req: Request, res: Response) => {
    try {
        const customerId = (req as any).customerId;
        const { email, state, district, city, postalCode, latitude, longitude, consent } = req.body;

        if (!consent) {
            return res.status(400).json({
                message: "Explicit consent is required to register for availability alerts."
            });
        }

        let userEmail = email;
        if (customerId && !userEmail) {
            const customer = await prisma.customer.findUnique({
                where: { id: customerId },
                select: { email: true }
            });
            userEmail = customer?.email;
        }

        const cleanEmail = typeof userEmail === "string" ? userEmail.trim().toLowerCase() : "";
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({ message: "Valid email address is required." });
        }
        if (!state || (!district && !city)) {
            return res.status(400).json({ message: "State and district/city are required." });
        }

        const coordCheck = isExactValidCoordinatePair(latitude, longitude);
        const subscription = await prisma.locationNotificationSubscription.create({
            data: {
                customerId: customerId || null,
                email: cleanEmail,
                state: String(state).trim(),
                district: String(district || city).trim(),
                city: city ? String(city).trim() : null,
                postalCode: postalCode ? String(postalCode).trim() : null,
                latitude: coordCheck.valid ? coordCheck.latitude : null,
                longitude: coordCheck.valid ? coordCheck.longitude : null,
                consent: true,
            },
        });

        return res.status(201).json({
            success: true,
            message: "Subscribed to launch alerts for your area.",
            subscription,
        });
    } catch (error: any) {
        console.error("SUBSCRIBE NOTIFY ME ERROR:", error);
        return res.status(400).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * DELETE /customer/location/notify-me/:id
 * Withdraw a subscription
 */
export const withdrawLocationNotifyMe = async (req: Request, res: Response) => {
    try {
        const customerId = (req as any).customerId;
        const id = req.params.id as string;
        const existing = await prisma.locationNotificationSubscription.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "Subscription not found." });
        }
        if (customerId && existing.customerId && existing.customerId !== customerId) {
            return res.status(403).json({ message: "Not authorized to withdraw this subscription." });
        }
        await prisma.locationNotificationSubscription.delete({
            where: { id },
        });
        return res.status(200).json({ success: true, message: "Subscription withdrawn." });
    } catch (error: any) {
        console.error("WITHDRAW NOTIFY ME ERROR:", error);
        return res.status(400).json({ message: error.message || "Internal Server Error" });
    }
};
