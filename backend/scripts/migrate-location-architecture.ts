import "dotenv/config";
import { prisma } from "../src/config/prisma.js";
import { normalizeGeometryFromInput } from "../src/services/location/spatial.service.js";
import { buildNormalizedLocationKey, normalizeTextKey } from "../src/services/location/locationRequest.service.js";
import { normalizeDistrictName } from "../src/services/location/serviceability.service.js";

export interface MigrationReport {
    timestamp: string;
    counts: {
        states: number;
        districts: number;
        towns: number;
        localitiesBefore: number;
        localitiesAfter: number;
        serviceAreas: number;
        customerAddresses: number;
        sellerAddresses: number;
        locationRequests: number;
    };
    findings: {
        duplicateLocalities: Array<{ district: string; names: string[] }>;
        missingRelationships: Array<{ model: string; id: string; detail: string }>;
        inconsistentSpellings: Array<{ model: string; id: string; raw: string; canonical: string }>;
        overlappingPostalCodes: Array<{ postalCode: string; areas: string[] }>;
        regionsNeedingPolygons: Array<{ id: string; name: string; district: string; state: string; geometryType: string; isActive: boolean }>;
    };
    actionsTaken: {
        localitiesCreated: number;
        serviceAreasLinkedToLocalities: number;
        serviceAreasSpatialBackfilled: number;
        customerAddressesDistrictBackfilled: number;
        sellerAddressesDistrictBackfilled: number;
        locationRequestsNormalized: number;
    };
}

export async function runLocationArchitectureMigration(dryRun = false): Promise<MigrationReport> {
    const [
        states,
        districts,
        towns,
        existingLocalities,
        serviceAreas,
        customerAddresses,
        sellerAddresses,
        locationRequests,
    ] = await Promise.all([
        prisma.state.findMany(),
        prisma.city.findMany(),
        prisma.cityTown.findMany(),
        prisma.locality.findMany(),
        prisma.serviceArea.findMany({ include: { district: true } }),
        prisma.customerAddress.findMany({ select: { id: true, city: true, district: true, state: true, area: true, postalCode: true } }),
        prisma.sellerAddress.findMany({ select: { id: true, city: true, district: true, state: true, area: true, postalCode: true } }),
        prisma.locationRequest.findMany(),
    ]);

    const report: MigrationReport = {
        timestamp: new Date().toISOString(),
        counts: {
            states: states.length,
            districts: districts.length,
            towns: towns.length,
            localitiesBefore: existingLocalities.length,
            localitiesAfter: existingLocalities.length,
            serviceAreas: serviceAreas.length,
            customerAddresses: customerAddresses.length,
            sellerAddresses: sellerAddresses.length,
            locationRequests: locationRequests.length,
        },
        findings: {
            duplicateLocalities: [],
            missingRelationships: [],
            inconsistentSpellings: [],
            overlappingPostalCodes: [],
            regionsNeedingPolygons: [],
        },
        actionsTaken: {
            localitiesCreated: 0,
            serviceAreasLinkedToLocalities: 0,
            serviceAreasSpatialBackfilled: 0,
            customerAddressesDistrictBackfilled: 0,
            sellerAddressesDistrictBackfilled: 0,
            locationRequestsNormalized: 0,
        },
    };

    // 1. Audit overlapping PIN codes & normalized duplicate names
    const pinMap = new Map<string, string[]>();
    const dupMap = new Map<string, { district: string; names: string[] }>();

    for (const area of serviceAreas) {
        const distName = area.district?.name || area.districtId;
        const normKey = `${area.districtId}::${normalizeTextKey(area.name)}`;
        const dupEntry = dupMap.get(normKey) || { district: distName, names: [] };
        dupEntry.names.push(area.name);
        dupMap.set(normKey, dupEntry);

        for (const pin of area.postalCodes || []) {
            const list = pinMap.get(pin) || [];
            list.push(`${distName}:${area.name}`);
            pinMap.set(pin, list);
        }

        if (!area.cityTownId) {
            report.findings.missingRelationships.push({
                model: "ServiceArea",
                id: area.id,
                detail: `ServiceArea "${area.name}" has null cityTownId`,
            });
        }
        if (!area.localityId) {
            report.findings.missingRelationships.push({
                model: "ServiceArea",
                id: area.id,
                detail: `ServiceArea "${area.name}" has null localityId`,
            });
        }
        if (area.geometryType !== "POLYGON" && area.geometryType !== "MULTIPOLYGON") {
            report.findings.regionsNeedingPolygons.push({
                id: area.id,
                name: area.name,
                district: distName,
                state: area.district?.state || "",
                geometryType: area.geometryType || "NONE",
                isActive: Boolean(area.isActive),
            });
        }
    }

    for (const entry of dupMap.values()) {
        if (entry.names.length > 1) {
            report.findings.duplicateLocalities.push(entry);
        }
    }
    for (const [postalCode, areas] of pinMap.entries()) {
        if (areas.length > 1) {
            report.findings.overlappingPostalCodes.push({ postalCode, areas });
        }
    }

    // 2. Audit inconsistent spellings in addresses
    for (const addr of [...customerAddresses.map((a) => ({ ...a, model: "CustomerAddress" })), ...sellerAddresses.map((a) => ({ ...a, model: "SellerAddress" }))]) {
        const rawDist = addr.district || addr.city;
        if (rawDist) {
            const canonical = normalizeDistrictName(rawDist);
            if (canonical && canonical !== rawDist) {
                report.findings.inconsistentSpellings.push({
                    model: addr.model,
                    id: addr.id,
                    raw: rawDist,
                    canonical,
                });
            }
        }
        if (!addr.district) {
            report.findings.missingRelationships.push({
                model: addr.model,
                id: addr.id,
                detail: `${addr.model} missing district (city="${addr.city}")`,
            });
        }
    }

    if (dryRun) {
        return report;
    }

    // 3. Safe migration: create Locality rows for existing ServiceAreas (preserving exact isActive) & backfill spatial boxes
    const localityIndex = new Map<string, any>();
    for (const loc of existingLocalities) {
        localityIndex.set(`${loc.districtId}::${loc.normalizedName}`, loc);
    }

    for (const area of serviceAreas) {
        const normName = normalizeTextKey(area.name) || area.name.toLowerCase().replace(/[^a-z0-9]/g, "");
        const mapKey = `${area.districtId}::${normName}`;
        let locality = localityIndex.get(mapKey);

        if (!locality) {
            locality = await prisma.locality.create({
                data: {
                    districtId: area.districtId,
                    cityTownId: area.cityTownId,
                    name: area.name,
                    normalizedName: normName,
                    displayName: area.name,
                    postalCodes: area.postalCodes || [],
                    isActive: Boolean(area.isActive), // Preserve exact existing active flag; never auto-enable disabled/unknown!
                },
            });
            localityIndex.set(mapKey, locality);
            report.actionsTaken.localitiesCreated++;
        }

        const updates: any = {};
        if (!area.localityId) {
            updates.localityId = locality.id;
            report.actionsTaken.serviceAreasLinkedToLocalities++;
        }

        if (area.boundaries && area.geometryType === "NONE") {
            try {
                const geom = normalizeGeometryFromInput(area.boundaries);
                if (geom.geometryType !== "NONE") {
                    updates.geometryType = geom.geometryType;
                    updates.polygonGeoJson = geom.polygonGeoJson ?? undefined;
                    updates.centerLat = geom.centerLat;
                    updates.centerLng = geom.centerLng;
                    updates.radiusMeters = geom.radiusMeters;
                    updates.minLat = geom.minLat;
                    updates.maxLat = geom.maxLat;
                    updates.minLng = geom.minLng;
                    updates.maxLng = geom.maxLng;
                    updates.source = "MIGRATED";
                    report.actionsTaken.serviceAreasSpatialBackfilled++;
                }
            } catch {
                // Preserve original invalid boundary untouched
            }
        }

        if (Object.keys(updates).length > 0) {
            await prisma.serviceArea.update({
                where: { id: area.id },
                data: updates,
            });
        }
    }

    // 4. Backfill missing district on CustomerAddress & SellerAddress safely without modifying historical values
    for (const ca of customerAddresses) {
        if (!ca.district && ca.city) {
            const canonical = normalizeDistrictName(ca.city);
            await prisma.customerAddress.update({
                where: { id: ca.id },
                data: { district: canonical || ca.city },
            });
            report.actionsTaken.customerAddressesDistrictBackfilled++;
        }
    }
    for (const sa of sellerAddresses) {
        if (!sa.district && sa.city) {
            const canonical = normalizeDistrictName(sa.city);
            await prisma.sellerAddress.update({
                where: { id: sa.id },
                data: { district: canonical || sa.city },
            });
            report.actionsTaken.sellerAddressesDistrictBackfilled++;
        }
    }

    // 5. Backfill normalizedKey on LocationRequest
    for (const lr of locationRequests) {
        if (!lr.normalizedKey) {
            const key = buildNormalizedLocationKey({
                state: lr.state,
                district: lr.district,
                city: lr.city,
                locality: lr.locality,
                postalCode: lr.postalCode,
            });
            await prisma.locationRequest.update({
                where: { id: lr.id },
                data: { normalizedKey: key || null },
            });
            report.actionsTaken.locationRequestsNormalized++;
        }
    }

    report.counts.localitiesAfter = await prisma.locality.count();
    return report;
}

if (
    import.meta.url === `file://${process.argv[1]}` ||
    process.argv[1]?.endsWith("migrate-location-architecture.ts") ||
    process.argv[1]?.endsWith("migrate-location-architecture.js")
) {
    const dryRun = process.argv.includes("--dry-run");
    runLocationArchitectureMigration(dryRun)
        .then((report) => {
            console.log(JSON.stringify(report, null, 2));
        })
        .catch((err) => {
            console.error("MIGRATION SCRIPT FAILED:", err);
            process.exitCode = 1;
        })
        .finally(() => prisma.$disconnect());
}
