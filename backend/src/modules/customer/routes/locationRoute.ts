import express from "express";
import {
    getEnabledStates,
    getEnabledDistricts,
    checkLocationServiceability,
    subscribeLocationNotifyMe,
    withdrawLocationNotifyMe
} from "../controllers/locationController.js";
import {
    resolveLocation,
    getAvailableCities,
    submitLocationRequest
} from "../../general/controllers/sharedLocationController.js";
import { publicReadLimiter, writeLimiter } from "../../../middleware/rateLimiter.js";
import { customerAuthOptional } from "../../../middleware/customerAuth.js";

const router = express.Router();

router.get("/states", publicReadLimiter, getEnabledStates);
router.get("/districts", publicReadLimiter, getEnabledDistricts);

// Serviceability and detection
router.post("/resolve", resolveLocation);
router.get("/available-cities", publicReadLimiter, getAvailableCities);
router.post("/request", writeLimiter, submitLocationRequest);

router.post("/check-serviceability", checkLocationServiceability);
router.get("/serviceability", (req, res) => {
    req.body = {
        state: req.query.state,
        district: req.query.district,
        city: req.query.city,
        town: req.query.town,
        serviceArea: req.query.serviceArea || req.query.locality,
        locality: req.query.locality,
        postalCode: req.query.postalCode || req.query.pincode,
        latitude: req.query.lat ?? req.query.latitude,
        longitude: req.query.lng ?? req.query.longitude,
        originalLatitude: req.query.originalLatitude,
        originalLongitude: req.query.originalLongitude,
        accuracyMeters: req.query.accuracyMeters,
        source: req.query.source ?? req.query.locationSource,
        locationSource: req.query.locationSource,
        placeId: req.query.placeId,
        capturedAt: req.query.capturedAt,
        platform: req.query.platform,
    };
    return checkLocationServiceability(req, res);
});

// Coming Soon Notify Me
router.post("/notify-me", customerAuthOptional, subscribeLocationNotifyMe);
router.delete("/notify-me/:id", customerAuthOptional, withdrawLocationNotifyMe);

export default router;
