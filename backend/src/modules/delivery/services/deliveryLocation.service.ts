import { prisma } from "../../../config/prisma.js";
import { logger } from "../../../config/logger.js";
import { RegionalServiceabilityEngine } from "../../../location-platform/serviceability/RegionalServiceabilityEngine.js";
import { DeliverySettingsService } from "./deliverySettings.service.js";

export interface DeliveryEligibilityResult {
  isDeliveryEligible: boolean;
  status:
    | "AVAILABLE"
    | "DISABLED"
    | "UNCONFIGURED"
    | "LOCATION_REQUIRED"
    | "LOCATION_VERIFICATION_REQUIRED"
    | "COMING_SOON"
    | "DISTRICT_DISABLED"
    | "TOWN_DISABLED"
    | "SERVICE_AREA_DISABLED"
    | "MAINTENANCE"
    | "LOCATION_UNRESOLVED";
  canonicalStatus?: "AVAILABLE" | "DISABLED" | "UNCONFIGURED" | "LOCATION_REQUIRED" | "LOCATION_VERIFICATION_REQUIRED";
  reason?: string;
  configurationVersion?: number;
  message: string;
  comingSoonMessage?: string | null;
  resolvedLocation: {
    state?: string;
    district?: string;
    districtId?: string;
    town?: string;
    townId?: string;
    locality?: string;
    localityId?: string;
    serviceArea?: string;
    serviceAreaId?: string;
    postalCode?: string;
    formattedAddress?: string;
    latitude?: number;
    longitude?: number;
  };
  matchedServiceArea?: any;
  operationalCoverage?: {
    primaryActiveCity: string | null;
    totalOperationalDistricts: number;
    activeLocations: string[];
  };
}

export class DeliveryLocationService {
  /**
   * Retrieves the authoritative delivery location catalogue for selection and display.
   * Only includes locations adhering to delivery configuration.
   */
  static async getDeliveryCatalogue() {
    try {
      const states = await prisma.state.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });

      const districts = await prisma.city.findMany({
        where: {
          isActive: true,
          isDeliveryEnabled: true,
          maintenanceMode: false,
          launchStatus: "LAUNCHED",
        },
        include: {
          cityTowns: {
            where: {
              isActive: true,
              launchStatus: "LAUNCHED",
            },
            orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
          },
          serviceAreas: {
            where: {
              isActive: true,
              deliveryEligible: true,
            },
            orderBy: { name: "asc" },
          },
        },
        orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
      });

      return {
        success: true,
        states,
        districts: districts.map((d) => ({
          id: d.id,
          name: d.name,
          displayName: d.displayName || d.name,
          state: d.state,
          isDeliveryEnabled: d.isDeliveryEnabled,
          towns: d.cityTowns.map((t) => ({
            id: t.id,
            name: t.name,
            displayName: t.displayName || t.name,
          })),
          serviceAreas: d.serviceAreas.map((a) => ({
            id: a.id,
            name: a.name,
            postalCodes: a.postalCodes,
            cityTownId: a.cityTownId,
          })),
        })),
      };
    } catch (err: any) {
      logger.error(`[DeliveryLocationService] getDeliveryCatalogue error: ${err?.message}`);
      throw err;
    }
  }

  /**
   * Complete delivery serviceability and location eligibility check.
   * Validates:
   * 1. State active.
   * 2. District active, isDeliveryEnabled === true, maintenanceMode === false, launchStatus === "LAUNCHED".
   * 3. Town active & launchStatus === "LAUNCHED" (if specified or matched).
   * 4. Service area active & deliveryEligible === true (if specified or matched).
   * 5. Never defaults to Mysuru or any arbitrary district.
   */
  static async checkDeliveryEligibility(params: {
    state?: string;
    district?: string;
    districtId?: string;
    town?: string;
    townId?: string;
    serviceArea?: string;
    serviceAreaId?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
    accuracyMeters?: number;
    locationSource?: string;
    source?: string;
  }): Promise<DeliveryEligibilityResult> {
    const coverage = await DeliverySettingsService.getOperationalDeliveryCoverage();
    const operationalCoverageSummary = {
      primaryActiveCity: coverage.primaryActiveCity,
      totalOperationalDistricts: coverage.totalOperationalDistricts,
      activeLocations: coverage.activeLocations,
    };

    const result = await RegionalServiceabilityEngine.check({
      state: params.state,
      district: params.district,
      districtId: params.districtId,
      town: params.town,
      townId: params.townId,
      locality: params.serviceArea,
      serviceAreaId: params.serviceAreaId,
      pincode: params.postalCode,
      latitude: params.latitude,
      longitude: params.longitude,
      accuracyMeters: params.accuracyMeters,
      source: params.locationSource,
      userRole: "DELIVERY",
      appSource: params.source || "DELIVERY_SERVICE",
    });

    let mappedStatus: DeliveryEligibilityResult["status"] = "AVAILABLE";
    if (!result.serviceable) {
      if (
        result.status === "LOCATION_VERIFICATION_REQUIRED" ||
        result.status === "LOCATION_REQUIRED" ||
        result.status === "LOCATION_UNAVAILABLE"
      ) {
        mappedStatus = "LOCATION_UNRESOLVED";
      } else if (result.status === "UNCONFIGURED") {
        mappedStatus = "UNCONFIGURED";
      } else if (result.reason === "DISABLED_BY_DISTRICT") {
        mappedStatus = "DISTRICT_DISABLED";
      } else if (result.reason === "DISABLED_BY_CITY_TOWN") {
        mappedStatus = "TOWN_DISABLED";
      } else if (result.reason === "DISABLED_BY_SERVICE_AREA" || result.reason === "DELIVERY_DISABLED_BY_SERVICE_AREA") {
        mappedStatus = "SERVICE_AREA_DISABLED";
      } else if (result.reason === "DISTRICT_MAINTENANCE") {
        mappedStatus = "MAINTENANCE";
      } else {
        mappedStatus = "DISABLED";
      }
    }

    const canonicalCompat =
      result.status === "LOCATION_UNAVAILABLE" ||
      result.status === "ADDRESS_RESOLUTION_FAILED" ||
      result.status === "SERVICEABILITY_CHECK_FAILED"
        ? "LOCATION_VERIFICATION_REQUIRED"
        : result.status;

    return {
      isDeliveryEligible: Boolean(result.serviceable && result.capabilities.deliveryEnabled),
      status: mappedStatus,
      canonicalStatus: canonicalCompat,
      reason: result.reason,
      configurationVersion: result.configVersion,
      message: result.message,
      comingSoonMessage: null,
      resolvedLocation: {
        state: result.address?.state || result.hierarchy.state.name,
        district: result.hierarchy.district.name || result.address?.district,
        districtId: result.hierarchy.district.id,
        town: result.hierarchy.town.name || result.address?.city,
        townId: result.hierarchy.town.id,
        locality: result.hierarchy.locality.name || result.address?.locality,
        localityId: result.hierarchy.locality.id,
        serviceArea: result.matchedArea?.name,
        serviceAreaId: result.matchedArea?.id,
        postalCode: result.address?.pincode,
        formattedAddress: result.address?.formattedAddress,
        latitude: result.location.selectedLatitude ?? params.latitude,
        longitude: result.location.selectedLongitude ?? params.longitude,
      },
      matchedServiceArea: result.matchedArea,
      operationalCoverage: operationalCoverageSummary,
    };
  }

  /**
   * Validates a rider's operating location for registration or profile update.
   */
  static async validateRiderOperatingLocation(input: {
    districtId?: string;
    city?: string;
    district?: string;
    townId?: string;
    town?: string;
    serviceAreaId?: string;
    serviceArea?: string;
    postalCode?: string;
  }) {
    const eligibility = await this.checkDeliveryEligibility({
      districtId: input.districtId,
      district: input.district || input.city,
      townId: input.townId,
      town: input.town,
      serviceAreaId: input.serviceAreaId,
      serviceArea: input.serviceArea,
      postalCode: input.postalCode,
    });

    if (!eligibility.isDeliveryEligible) {
      throw new Error(
        eligibility.message ||
          "Selected location is not currently operational for AtlasBasket Delivery. Rider registration is only permitted in active delivery areas."
      );
    }

    return eligibility;
  }

  /**
   * Validates rider online activation against current coordinates.
   */
  static async validateRiderOnlineLocation(riderId: string, coords?: { latitude?: number; longitude?: number }) {
    const rider = await prisma.deliveryPartner.findUnique({
      where: { id: riderId },
      select: {
        id: true,
        city: true,
        currentLat: true,
        currentLng: true,
        verificationStatus: true,
        status: true,
      },
    });

    if (!rider) throw new Error("Rider not found.");
    if (rider.verificationStatus !== "APPROVED") {
      throw new Error(`Only approved riders can go online. Current status: ${rider.verificationStatus}.`);
    }
    if (rider.status !== "ACTIVE") {
      throw new Error(`Rider account is ${rider.status.toLowerCase()}. You cannot receive delivery offers.`);
    }

    const lat = coords?.latitude ?? (rider.currentLat ? Number(rider.currentLat) : undefined);
    const lng = coords?.longitude ?? (rider.currentLng ? Number(rider.currentLng) : undefined);

    if (lat === undefined || lng === undefined) {
      // If coordinates not provided, check rider's registered city
      if (!rider.city) {
        throw new Error("Current location is required to activate availability and receive delivery jobs.");
      }
      const cityCheck = await this.checkDeliveryEligibility({ district: rider.city });
      if (!cityCheck.isDeliveryEligible) {
        throw new Error(`Your registered operating district '${rider.city}' is currently disabled for delivery.`);
      }
      return cityCheck;
    }

    const eligibility = await this.checkDeliveryEligibility({ latitude: lat, longitude: lng });
    if (!eligibility.isDeliveryEligible) {
      throw new Error(
        `Cannot go online: You are currently outside active delivery coverage (${eligibility.resolvedLocation.district || "Current zone"} is not enabled for delivery).`
      );
    }

    return eligibility;
  }

  /**
   * Validates that both pickup and dropoff locations for a delivery job are operational.
   */
  static async validateDeliveryJobLocations(pickupLocation: {
    state?: string;
    district?: string;
    city?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
  }, dropoffLocation: {
    state?: string;
    district?: string;
    city?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
  }) {
    const [pickupCheck, dropoffCheck] = await Promise.all([
      this.checkDeliveryEligibility({
        state: pickupLocation.state,
        district: pickupLocation.district || pickupLocation.city,
        postalCode: pickupLocation.postalCode,
        latitude: pickupLocation.latitude,
        longitude: pickupLocation.longitude,
      }),
      this.checkDeliveryEligibility({
        state: dropoffLocation.state,
        district: dropoffLocation.district || dropoffLocation.city,
        postalCode: dropoffLocation.postalCode,
        latitude: dropoffLocation.latitude,
        longitude: dropoffLocation.longitude,
      }),
    ]);

    if (!pickupCheck.isDeliveryEligible) {
      throw new Error(`Delivery cannot be created: Pickup location is outside operational coverage (${pickupCheck.message}).`);
    }

    if (!dropoffCheck.isDeliveryEligible) {
      throw new Error(`Delivery cannot be created: Drop-off destination is outside operational coverage (${dropoffCheck.message}).`);
    }

    return { pickupCheck, dropoffCheck };
  }
}
