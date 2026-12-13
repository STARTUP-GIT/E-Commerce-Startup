import { prisma } from "../../config/prisma.js";
import { normalizeTextKey } from "../../services/location/locationRequest.service.js";
import {
  KARNATAKA_DISTRICTS_MASTER,
  KARNATAKA_MASTER_DATASET_VERSION,
} from "./karnatakaMasterDataset.js";

export interface ImportIssueRecord {
  administrativeLevel: "DISTRICT" | "SUBDIVISION" | "TOWN" | "VILLAGE" | "LOCALITY";
  entityName: string;
  parentName: string | null;
  externalGeoId: string | null;
  issueType: "DUPLICATE" | "PARENT_MISMATCH" | "MISSING_GEO_ID" | "UNVERIFIED" | "CONFLICT";
  details: string;
}

export interface ImportPreviewReport {
  stateName: string;
  datasetVersion: string;
  source: string;
  sourceUrl: string;
  summary: {
    districtsInDataset: number;
    subdivisionsInDataset: number;
    townsAndVillagesInDataset: number;
    localitiesInDataset: number;
    districtsToCreate: number;
    subdivisionsToCreate: number;
    townsToCreate: number;
    villagesToCreate: number;
    localitiesToCreate: number;
    recordsToUpdate: number;
    skippedDuplicates: number;
    parentMismatches: number;
    missingGeoIds: number;
    needsReviewCount: number;
  };
  previewDistricts: Array<{
    name: string;
    lgdCode: string | null;
    existsInDb: boolean;
    subdivisionsCount: number;
    townsCount: number;
    villagesCount: number;
    localitiesCount: number;
  }>;
  issues: ImportIssueRecord[];
}

export class KarnatakaMasterDataImportService {
  static getSupportedSources() {
    return [
      {
        stateName: "Karnataka",
        datasetVersion: KARNATAKA_MASTER_DATASET_VERSION,
        source: "Local Government Directory (LGD), District NIC Portals & India Post",
        sourceUrl: "https://lgdirectory.gov.in",
        districtsCount: KARNATAKA_DISTRICTS_MASTER.length,
        subdivisionsCount: KARNATAKA_DISTRICTS_MASTER.reduce((s, d) => s + d.subdivisions.length, 0),
        townsVillagesCount: KARNATAKA_DISTRICTS_MASTER.reduce((s, d) => s + d.towns.length, 0),
        localitiesCount: KARNATAKA_DISTRICTS_MASTER.reduce((s, d) => s + d.localities.length, 0),
      },
    ];
  }

  static async previewImport(stateName = "Karnataka"): Promise<ImportPreviewReport> {
    if (stateName.trim().toLowerCase() !== "karnataka") {
      throw new Error(`Master-data dataset is currently verified only for Karnataka (requested: ${stateName}).`);
    }

    const [existingDistricts, existingSubs, existingTowns, existingLocalities] = await Promise.all([
      prisma.city.findMany({ where: { state: { equals: "Karnataka", mode: "insensitive" } } }),
      (prisma as any).subdivision?.findMany ? (prisma as any).subdivision.findMany() : Promise.resolve([]),
      prisma.cityTown.findMany(),
      (prisma as any).locality?.findMany ? (prisma as any).locality.findMany() : Promise.resolve([]),
    ]);

    const distByNorm = new Map<string, any>();
    for (const d of existingDistricts) {
      distByNorm.set(normalizeTextKey(d.name), d);
    }

    const subByDistAndNorm = new Map<string, any>();
    for (const s of existingSubs || []) {
      subByDistAndNorm.set(`${s.districtId}:${normalizeTextKey(s.name)}`, s);
    }

    const townByDistAndNorm = new Map<string, any>();
    for (const t of existingTowns) {
      townByDistAndNorm.set(`${t.districtId}:${normalizeTextKey(t.name)}`, t);
    }

    const locByDistAndNorm = new Map<string, any>();
    for (const l of existingLocalities || []) {
      locByDistAndNorm.set(`${l.districtId}:${l.normalizedName || normalizeTextKey(l.name)}`, l);
    }

    let districtsToCreate = 0;
    let subdivisionsToCreate = 0;
    let townsToCreate = 0;
    let villagesToCreate = 0;
    let localitiesToCreate = 0;
    let recordsToUpdate = 0;
    let skippedDuplicates = 0;
    let parentMismatches = 0;
    let missingGeoIds = 0;
    let needsReviewCount = 0;

    const issues: ImportIssueRecord[] = [];
    const previewDistricts: ImportPreviewReport["previewDistricts"] = [];

    for (const d of KARNATAKA_DISTRICTS_MASTER) {
      const distRow = distByNorm.get(normalizeTextKey(d.name));
      if (!distRow) {
        districtsToCreate++;
      } else if (!distRow.lgdCode && d.lgdCode) {
        recordsToUpdate++;
      } else {
        skippedDuplicates++;
      }

      if (!d.lgdCode) {
        missingGeoIds++;
        issues.push({
          administrativeLevel: "DISTRICT",
          entityName: d.name,
          parentName: "Karnataka",
          externalGeoId: null,
          issueType: "MISSING_GEO_ID",
          details: `District ${d.name} has no LGD code in dataset.`,
        });
      }

      for (const s of d.subdivisions) {
        const existingSub = distRow ? subByDistAndNorm.get(`${distRow.id}:${normalizeTextKey(s.name)}`) : null;
        if (!existingSub) {
          subdivisionsToCreate++;
        } else {
          skippedDuplicates++;
        }
        if (!s.lgdCode) {
          missingGeoIds++;
        }
      }

      for (const t of d.towns) {
        const existingTown = distRow ? townByDistAndNorm.get(`${distRow.id}:${normalizeTextKey(t.name)}`) : null;
        const expectedSub = distRow ? subByDistAndNorm.get(`${distRow.id}:${normalizeTextKey(t.subdivision)}`) : null;
        if (!existingTown) {
          if (t.settlementType === "VILLAGE") villagesToCreate++;
          else townsToCreate++;
        } else {
          if (expectedSub && existingTown.subdivisionId && existingTown.subdivisionId !== expectedSub.id) {
            parentMismatches++;
            issues.push({
              administrativeLevel: t.settlementType === "VILLAGE" ? "VILLAGE" : "TOWN",
              entityName: t.name,
              parentName: `${d.name} → ${t.subdivision}`,
              externalGeoId: t.lgdCode || null,
              issueType: "PARENT_MISMATCH",
              details: `Existing town "${existingTown.name}" is linked to a different subdivision than "${t.subdivision}".`,
            });
          } else if (!existingTown.subdivisionId && expectedSub) {
            recordsToUpdate++;
          } else {
            skippedDuplicates++;
          }
        }
      }

      for (const l of d.localities) {
        const existingLoc = distRow ? locByDistAndNorm.get(`${distRow.id}:${normalizeTextKey(l.name)}`) : null;
        const expectedTown = distRow ? townByDistAndNorm.get(`${distRow.id}:${normalizeTextKey(l.town)}`) : null;
        if (!l.externalGeoId) {
          missingGeoIds++;
          issues.push({
            administrativeLevel: "LOCALITY",
            entityName: l.name,
            parentName: `${d.name} → ${l.subdivision} → ${l.town}`,
            externalGeoId: null,
            issueType: "MISSING_GEO_ID",
            details: `Urban locality "${l.name}" has no published LGD/ward code; PIN ${l.postalCodes.join(", ")} recorded for manual review.`,
          });
        }
        if (l.verificationStatus === "NEEDS_REVIEW") {
          needsReviewCount++;
        }
        if (!existingLoc) {
          localitiesToCreate++;
        } else {
          if (expectedTown && existingLoc.cityTownId && existingLoc.cityTownId !== expectedTown.id) {
            parentMismatches++;
            issues.push({
              administrativeLevel: "LOCALITY",
              entityName: l.name,
              parentName: `${d.name} → ${l.subdivision} → ${l.town}`,
              externalGeoId: l.externalGeoId || null,
              issueType: "PARENT_MISMATCH",
              details: `Existing locality "${existingLoc.name}" points to a different parent town/city than "${l.town}".`,
            });
          } else if (existingLoc.verificationStatus === "ADMIN_APPROVED") {
            skippedDuplicates++;
          } else if (!existingLoc.cityTownId || !existingLoc.subdivisionId) {
            recordsToUpdate++;
          } else {
            skippedDuplicates++;
          }
        }
      }

      previewDistricts.push({
        name: d.name,
        lgdCode: d.lgdCode,
        existsInDb: Boolean(distRow),
        subdivisionsCount: d.subdivisions.length,
        townsCount: d.towns.filter((t) => t.settlementType !== "VILLAGE").length,
        villagesCount: d.towns.filter((t) => t.settlementType === "VILLAGE").length,
        localitiesCount: d.localities.length,
      });
    }

    return {
      stateName: "Karnataka",
      datasetVersion: KARNATAKA_MASTER_DATASET_VERSION,
      source: "Local Government Directory (LGD), District NIC Portals & India Post",
      sourceUrl: "https://lgdirectory.gov.in",
      summary: {
        districtsInDataset: KARNATAKA_DISTRICTS_MASTER.length,
        subdivisionsInDataset: KARNATAKA_DISTRICTS_MASTER.reduce((s, d) => s + d.subdivisions.length, 0),
        townsAndVillagesInDataset: KARNATAKA_DISTRICTS_MASTER.reduce((s, d) => s + d.towns.length, 0),
        localitiesInDataset: KARNATAKA_DISTRICTS_MASTER.reduce((s, d) => s + d.localities.length, 0),
        districtsToCreate,
        subdivisionsToCreate,
        townsToCreate,
        villagesToCreate,
        localitiesToCreate,
        recordsToUpdate,
        skippedDuplicates,
        parentMismatches,
        missingGeoIds,
        needsReviewCount,
      },
      previewDistricts,
      issues: issues.slice(0, 200),
    };
  }

  static async commitImport(opts: {
    stateName?: string;
    adminId?: string | null;
    adminEmail?: string | null;
    resolveParentMismatches?: boolean;
  }) {
    const stateName = opts.stateName || "Karnataka";
    if (stateName.trim().toLowerCase() !== "karnataka") {
      throw new Error(`Master-data dataset is currently verified only for Karnataka (requested: ${stateName}).`);
    }

    const now = new Date();
    const resolveMismatches = Boolean(opts.resolveParentMismatches);

    // Ensure Karnataka State exists (preserve isActive if already present)
    await prisma.state.upsert({
      where: { name: "Karnataka" },
      update: {},
      create: { name: "Karnataka", isActive: true },
    });

    const stats = {
      importedDistricts: 0,
      updatedDistricts: 0,
      importedSubdivisions: 0,
      updatedSubdivisions: 0,
      importedTowns: 0,
      updatedTowns: 0,
      importedLocalities: 0,
      updatedLocalities: 0,
      skippedDuplicates: 0,
      parentMismatches: 0,
      missingGeoIds: 0,
      needsReviewCount: 0,
    };

    const recordedIssues: ImportIssueRecord[] = [];

    for (const d of KARNATAKA_DISTRICTS_MASTER) {
      let distRow = await prisma.city.findFirst({
        where: { name: { equals: d.name, mode: "insensitive" } },
      });

      if (!distRow) {
        distRow = await prisma.city.create({
          data: {
            name: d.name,
            displayName: d.displayName || d.name,
            state: "Karnataka",
            isActive: false, // Geographic existence != delivery serviceability
            launchStatus: "COMING_SOON",
            lgdCode: d.lgdCode,
            verificationStatus: "MASTER_IMPORTED",
            isVerified: Boolean(d.lgdCode),
            source: d.source,
            sourceUrl: d.sourceUrl,
            importedAt: now,
          } as any,
        });
        stats.importedDistricts++;
      } else if (!(distRow as any).lgdCode && d.lgdCode) {
        distRow = await prisma.city.update({
          where: { id: distRow.id },
          data: {
            lgdCode: d.lgdCode,
            source: (distRow as any).source || d.source,
            sourceUrl: (distRow as any).sourceUrl || d.sourceUrl,
            importedAt: (distRow as any).importedAt || now,
          } as any,
        });
        stats.updatedDistricts++;
      } else {
        stats.skippedDuplicates++;
      }

      // Subdivisions (Taluks)
      const subMap = new Map<string, any>();
      const existingSubs = await (prisma as any).subdivision.findMany({ where: { districtId: distRow.id } });
      for (const s of existingSubs) subMap.set(s.normalizedName || normalizeTextKey(s.name), s);

      for (const sub of d.subdivisions) {
        const norm = normalizeTextKey(sub.name);
        let subRow = subMap.get(norm);
        if (!subRow) {
          subRow = await (prisma as any).subdivision.create({
            data: {
              districtId: distRow.id,
              name: sub.name,
              normalizedName: norm,
              displayName: sub.name,
              lgdCode: sub.lgdCode || null,
              isActive: false,
              verificationStatus: "MASTER_IMPORTED",
              isVerified: Boolean(sub.lgdCode),
              source: sub.source,
              sourceUrl: sub.sourceUrl,
              importedAt: now,
            },
          });
          subMap.set(norm, subRow);
          stats.importedSubdivisions++;
        } else {
          stats.skippedDuplicates++;
        }
        if (!sub.lgdCode) stats.missingGeoIds++;
      }

      // Cities, Towns, Villages
      const townMap = new Map<string, any>();
      const existingTowns = await prisma.cityTown.findMany({ where: { districtId: distRow.id } });
      for (const t of existingTowns) townMap.set(normalizeTextKey(t.name), t);

      for (const t of d.towns) {
        const norm = normalizeTextKey(t.name);
        const subRow = subMap.get(normalizeTextKey(t.subdivision)) || null;
        let townRow = townMap.get(norm);
        if (!townRow) {
          townRow = await prisma.cityTown.create({
            data: {
              districtId: distRow.id,
              subdivisionId: subRow?.id || null,
              name: t.name,
              displayName: t.name,
              settlementType: t.settlementType,
              lgdCode: t.lgdCode || null,
              isActive: false,
              launchStatus: "COMING_SOON",
              verificationStatus: "MASTER_IMPORTED",
              isVerified: Boolean(t.lgdCode),
              source: t.source,
              sourceUrl: t.sourceUrl,
              importedAt: now,
            } as any,
          });
          townMap.set(norm, townRow);
          stats.importedTowns++;
        } else {
          const currentSubId = (townRow as any).subdivisionId;
          if (subRow && currentSubId && currentSubId !== subRow.id && !resolveMismatches) {
            stats.parentMismatches++;
            recordedIssues.push({
              administrativeLevel: t.settlementType === "VILLAGE" ? "VILLAGE" : "TOWN",
              entityName: t.name,
              parentName: `${d.name} → ${t.subdivision}`,
              externalGeoId: t.lgdCode || null,
              issueType: "PARENT_MISMATCH",
              details: `Preserved existing subdivision link for ${t.name}; dataset recommends ${t.subdivision}.`,
            });
          } else if (
            subRow &&
            (!currentSubId || (resolveMismatches && currentSubId !== subRow.id)) &&
            (townRow as any).verificationStatus !== "ADMIN_APPROVED"
          ) {
            townRow = await prisma.cityTown.update({
              where: { id: townRow.id },
              data: {
                subdivisionId: subRow.id,
                settlementType: t.settlementType,
                source: (townRow as any).source || t.source,
                sourceUrl: (townRow as any).sourceUrl || t.sourceUrl,
                importedAt: (townRow as any).importedAt || now,
              } as any,
            });
            townMap.set(norm, townRow);
            stats.updatedTowns++;
          } else if (subRow && !currentSubId) {
            // Link missing subdivision non-destructively even on ADMIN_APPROVED town
            townRow = await prisma.cityTown.update({
              where: { id: townRow.id },
              data: { subdivisionId: subRow.id, settlementType: t.settlementType } as any,
            });
            townMap.set(norm, townRow);
            stats.updatedTowns++;
          } else {
            stats.skippedDuplicates++;
          }
        }
      }

      // Localities
      const locMap = new Map<string, any>();
      const existingLocs = await (prisma as any).locality.findMany({ where: { districtId: distRow.id } });
      for (const l of existingLocs) locMap.set(l.normalizedName || normalizeTextKey(l.name), l);

      for (const l of d.localities) {
        const norm = normalizeTextKey(l.name);
        const subRow = subMap.get(normalizeTextKey(l.subdivision)) || null;
        const townRow = townMap.get(normalizeTextKey(l.town)) || null;
        if (!l.externalGeoId) {
          stats.missingGeoIds++;
          recordedIssues.push({
            administrativeLevel: "LOCALITY",
            entityName: l.name,
            parentName: `${d.name} → ${l.subdivision} → ${l.town}`,
            externalGeoId: null,
            issueType: "MISSING_GEO_ID",
            details: `No separate LGD ward code; PIN ${l.postalCodes.join(", ")} flagged for manual review.`,
          });
        }
        if (l.verificationStatus === "NEEDS_REVIEW") stats.needsReviewCount++;

        const existingLoc = locMap.get(norm);
        if (!existingLoc) {
          const createdLoc = await (prisma as any).locality.create({
            data: {
              districtId: distRow.id,
              subdivisionId: subRow?.id || null,
              cityTownId: townRow?.id || null,
              name: l.name,
              normalizedName: norm,
              displayName: l.name,
              aliases: l.aliases || [],
              postalCodes: l.postalCodes,
              isActive: false, // Never auto-enable imported geographic records
              externalGeoId: l.externalGeoId || null,
              verificationStatus: l.verificationStatus,
              isVerified: Boolean(l.externalGeoId),
              source: l.source,
              sourceUrl: l.sourceUrl,
              importedAt: now,
            },
          });
          locMap.set(norm, createdLoc);
          stats.importedLocalities++;
        } else {
          // Never overwrite ADMIN_APPROVED record's name/isActive, only fill missing parent linkage if safe
          const hasTownMismatch = Boolean(townRow && existingLoc.cityTownId && existingLoc.cityTownId !== townRow.id);
          if (hasTownMismatch && !resolveMismatches) {
            stats.parentMismatches++;
            recordedIssues.push({
              administrativeLevel: "LOCALITY",
              entityName: l.name,
              parentName: `${d.name} → ${l.subdivision} → ${l.town}`,
              externalGeoId: l.externalGeoId || null,
              issueType: "PARENT_MISMATCH",
              details: `Preserved existing town parent for ${l.name}; dataset recommends ${l.town}.`,
            });
          } else {
            const updates: any = {};
            if (subRow && !existingLoc.subdivisionId) updates.subdivisionId = subRow.id;
            if (
              townRow &&
              (!existingLoc.cityTownId ||
                (resolveMismatches &&
                  existingLoc.verificationStatus !== "ADMIN_APPROVED" &&
                  existingLoc.cityTownId !== townRow.id))
            ) {
              updates.cityTownId = townRow.id;
            }
            if (!existingLoc.externalGeoId && l.externalGeoId) updates.externalGeoId = l.externalGeoId;
            if (!existingLoc.source) {
              updates.source = l.source;
              updates.sourceUrl = l.sourceUrl;
              updates.importedAt = now;
            }
            const mergedPins = Array.from(new Set([...(existingLoc.postalCodes || []), ...l.postalCodes]));
            if (mergedPins.length > (existingLoc.postalCodes || []).length) {
              updates.postalCodes = mergedPins;
            }
            if (Object.keys(updates).length > 0) {
              await (prisma as any).locality.update({ where: { id: existingLoc.id }, data: updates });
              stats.updatedLocalities++;
            } else {
              stats.skippedDuplicates++;
            }
          }
        }

        // Upsert PIN reference metadata (never forces serviceableFallback=true)
        if ((prisma as any).pincode?.upsert) {
          for (const pin of l.postalCodes) {
            try {
              const existingPin = await (prisma as any).pincode.findUnique({ where: { code: pin } });
              if (!existingPin) {
                await (prisma as any).pincode.create({
                  data: {
                    code: pin,
                    stateName: "Karnataka",
                    districtId: distRow.id,
                    cityTownId: townRow?.id || null,
                    localityNames: [l.name],
                    isActive: true,
                    serviceableFallback: false,
                    notes: `Imported reference PIN (${l.source})`,
                  },
                });
              } else {
                const names = Array.from(new Set([...(existingPin.localityNames || []), l.name]));
                if (names.length > (existingPin.localityNames || []).length || !existingPin.districtId) {
                  await (prisma as any).pincode.update({
                    where: { code: pin },
                    data: {
                      districtId: existingPin.districtId || distRow.id,
                      cityTownId: existingPin.cityTownId || townRow?.id || null,
                      localityNames: names,
                    },
                  });
                }
              }
            } catch {
              // Ignore concurrent pin write
            }
          }
        }
      }
    }

    const batch = await (prisma as any).geoImportBatch.create({
      data: {
        stateName: "Karnataka",
        source: "Local Government Directory (LGD), District NIC Portals & India Post",
        sourceUrl: "https://lgdirectory.gov.in",
        datasetVersion: KARNATAKA_MASTER_DATASET_VERSION,
        status: "COMMITTED",
        importedByAdminId: opts.adminId || null,
        importedByEmail: opts.adminEmail || null,
        summaryJson: stats,
        committedAt: now,
        issues: {
          create: recordedIssues.slice(0, 200).map((iss) => ({
            administrativeLevel: iss.administrativeLevel,
            entityName: iss.entityName,
            parentName: iss.parentName,
            externalGeoId: iss.externalGeoId,
            issueType: iss.issueType,
            details: iss.details,
          })),
        },
      },
      include: { issues: true },
    });

    return batch;
  }

  static async listBatches(limit = 20) {
    if (!(prisma as any).geoImportBatch?.findMany) return [];
    return (prisma as any).geoImportBatch.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { _count: { select: { issues: true } } },
    });
  }

  static async getBatch(batchId: string) {
    if (!(prisma as any).geoImportBatch?.findUnique) return null;
    return (prisma as any).geoImportBatch.findUnique({
      where: { id: batchId },
      include: { issues: true },
    });
  }
}
