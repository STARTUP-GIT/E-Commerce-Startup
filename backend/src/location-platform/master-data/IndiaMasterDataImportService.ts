import { prisma } from "../../config/prisma.js";
import { normalizeTextKey } from "../../services/location/locationRequest.service.js";
import {
  INDIA_MASTER_DATASET_VERSION,
  INDIA_STATES_AND_UTS_MASTER,
  RENAMED_UNIT_ALIASES,
  type IndianStateMasterRecord,
} from "./indiaMasterDataset.js";
import {
  KarnatakaMasterDataImportService,
  type ImportIssueRecord,
  type ImportPreviewReport,
} from "./KarnatakaMasterDataImportService.js";

export interface IndiaImportSourceInfo {
  stateName: string;
  code: string;
  stateType: "STATE" | "UNION_TERRITORY";
  lgdCode: string;
  subdivisionLabel: string;
  datasetVersion: string;
  source: string;
  sourceUrl: string;
  dataCompleteness: "FULL_HIERARCHY" | "DISTRICTS_VERIFIED";
  districtsCount: number;
  subdivisionsCount: number;
  townsVillagesCount: number;
  localitiesCount: number;
}

export interface IndiaImportPreviewReport {
  scope: string;
  stateName: string;
  datasetVersion: string;
  source: string;
  sourceUrl: string;
  statesIncluded: number;
  summary: {
    statesToCreate: number;
    statesToUpdate: number;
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
    reconciledAliasesCount: number;
  };
  previewStates: Array<{
    name: string;
    code: string;
    stateType: string;
    existsInDb: boolean;
    districtsCount: number;
    districtsToCreate: number;
    dataCompleteness: string;
  }>;
  previewDistricts: ImportPreviewReport["previewDistricts"] & Array<{ stateName?: string }>;
  issues: ImportIssueRecord[];
}

function resolveCanonicalName(rawName: string): string {
  const key = normalizeTextKey(rawName);
  return RENAMED_UNIT_ALIASES[key] || rawName.trim();
}

function findStateMaster(stateName: string): IndianStateMasterRecord | undefined {
  const canonical = resolveCanonicalName(stateName);
  const norm = normalizeTextKey(canonical);
  return INDIA_STATES_AND_UTS_MASTER.find(
    (s) => normalizeTextKey(s.name) === norm || s.code.toLowerCase() === norm
  );
}

export class IndiaMasterDataImportService {
  static getSupportedSources(): IndiaImportSourceInfo[] {
    return INDIA_STATES_AND_UTS_MASTER.map((s) => {
      const detailed = s.detailedDistricts || [];
      return {
        stateName: s.name,
        code: s.code,
        stateType: s.stateType,
        lgdCode: s.lgdCode,
        subdivisionLabel: s.subdivisionLabel,
        datasetVersion: INDIA_MASTER_DATASET_VERSION,
        source: s.source,
        sourceUrl: s.sourceUrl,
        dataCompleteness: s.dataCompleteness,
        districtsCount: s.districts.length,
        subdivisionsCount: detailed.reduce((sum, d) => sum + d.subdivisions.length, 0),
        townsVillagesCount: detailed.reduce((sum, d) => sum + d.towns.length, 0),
        localitiesCount: detailed.reduce((sum, d) => sum + d.localities.length, 0),
      };
    });
  }

  /**
   * Idempotently ensures all 28 Indian States and 8 Union Territories exist in `states`
   * with official codes, stateType, subdivisionLabel, and LGD codes, without altering
   * existing `isActive` values or deleting any records.
   */
  static async ensureAllIndianStatesSeeded(): Promise<{ created: number; updated: number; total: number }> {
    const existingStates = await prisma.state.findMany();
    const byNorm = new Map(existingStates.map((s) => [normalizeTextKey(s.name), s]));
    const now = new Date();

    let created = 0;
    let updated = 0;

    for (const master of INDIA_STATES_AND_UTS_MASTER) {
      const existing = byNorm.get(normalizeTextKey(master.name));
      if (!existing) {
        await (prisma.state as any).create({
          data: {
            name: master.name,
            code: master.code,
            stateType: master.stateType,
            countryCode: "IN",
            countryName: "India",
            subdivisionLabel: master.subdivisionLabel,
            lgdCode: master.lgdCode,
            source: master.source,
            sourceUrl: master.sourceUrl,
            importedAt: now,
            // Preserve safety: only Karnataka defaults to existing behavior if seeded fresh; others start inactive until configured
            isActive: master.name === "Karnataka",
          },
        });
        created++;
      } else if (
        !(existing as any).code ||
        !(existing as any).lgdCode ||
        !(existing as any).subdivisionLabel ||
        (existing as any).stateType !== master.stateType
      ) {
        await (prisma.state as any).update({
          where: { id: existing.id },
          data: {
            code: (existing as any).code || master.code,
            stateType: master.stateType,
            countryCode: (existing as any).countryCode || "IN",
            countryName: (existing as any).countryName || "India",
            subdivisionLabel: (existing as any).subdivisionLabel || master.subdivisionLabel,
            lgdCode: (existing as any).lgdCode || master.lgdCode,
            source: (existing as any).source || master.source,
            sourceUrl: (existing as any).sourceUrl || master.sourceUrl,
          },
        });
        updated++;
      }
    }

    return { created, updated, total: INDIA_STATES_AND_UTS_MASTER.length };
  }

  static async previewImport(stateName = "ALL"): Promise<IndiaImportPreviewReport> {
    const trimmed = (stateName || "ALL").trim();
    const isAllIndia = trimmed.toUpperCase() === "ALL" || trimmed.toUpperCase() === "INDIA";

    // Delegate single-state Karnataka preview to preserve full-hierarchy Karnataka counts,
    // wrapped in IndiaImportPreviewReport shape.
    if (!isAllIndia && normalizeTextKey(resolveCanonicalName(trimmed)) === "karnataka") {
      const kaPreview = await KarnatakaMasterDataImportService.previewImport("Karnataka");
      const existingKaState = await prisma.state.findFirst({
        where: { name: { equals: "Karnataka", mode: "insensitive" } },
      });
      return {
        scope: "STATE",
        stateName: "Karnataka",
        datasetVersion: kaPreview.datasetVersion,
        source: kaPreview.source,
        sourceUrl: kaPreview.sourceUrl,
        statesIncluded: 1,
        summary: {
          statesToCreate: existingKaState ? 0 : 1,
          statesToUpdate: existingKaState && !(existingKaState as any).code ? 1 : 0,
          ...kaPreview.summary,
          reconciledAliasesCount: 0,
        },
        previewStates: [
          {
            name: "Karnataka",
            code: "KA",
            stateType: "STATE",
            existsInDb: Boolean(existingKaState),
            districtsCount: kaPreview.summary.districtsInDataset,
            districtsToCreate: kaPreview.summary.districtsToCreate,
            dataCompleteness: "FULL_HIERARCHY",
          },
        ],
        previewDistricts: kaPreview.previewDistricts.map((d) => ({ ...d, stateName: "Karnataka" })),
        issues: kaPreview.issues,
      };
    }

    const targetStates = isAllIndia
      ? INDIA_STATES_AND_UTS_MASTER
      : (() => {
          const found = findStateMaster(trimmed);
          if (!found) {
            throw new Error(`Unsupported Indian state/UT for master-data import: ${trimmed}`);
          }
          return [found];
        })();

    const [existingStates, existingDistricts] = await Promise.all([
      prisma.state.findMany(),
      prisma.city.findMany(),
    ]);

    const stateByNorm = new Map(existingStates.map((s) => [normalizeTextKey(s.name), s]));
    const districtByNorm = new Map(existingDistricts.map((d) => [normalizeTextKey(d.name), d]));
    const districtByStateAndNorm = new Map(
      existingDistricts.map((d) => [`${normalizeTextKey(d.state)}:${normalizeTextKey(d.name)}`, d])
    );

    let statesToCreate = 0;
    let statesToUpdate = 0;
    let districtsInDataset = 0;
    let districtsToCreate = 0;
    let recordsToUpdate = 0;
    let skippedDuplicates = 0;
    let parentMismatches = 0;
    let missingGeoIds = 0;
    let reconciledAliasesCount = 0;
    let subdivisionsInDataset = 0;
    let subdivisionsToCreate = 0;
    let townsAndVillagesInDataset = 0;
    let townsToCreate = 0;
    let villagesToCreate = 0;
    let localitiesInDataset = 0;
    let localitiesToCreate = 0;
    let needsReviewCount = 0;

    const previewStates: IndiaImportPreviewReport["previewStates"] = [];
    const previewDistricts: Array<ImportPreviewReport["previewDistricts"][number] & { stateName?: string }> = [];
    const issues: ImportIssueRecord[] = [];

    for (const st of targetStates) {
      const existingSt = stateByNorm.get(normalizeTextKey(st.name));
      if (!existingSt) {
        statesToCreate++;
      } else if (!(existingSt as any).code || !(existingSt as any).lgdCode) {
        statesToUpdate++;
      }

      let stateDistrictsToCreate = 0;

      if (st.name === "Karnataka" && st.detailedDistricts) {
        const kaPreview = await KarnatakaMasterDataImportService.previewImport("Karnataka");
        districtsInDataset += kaPreview.summary.districtsInDataset;
        districtsToCreate += kaPreview.summary.districtsToCreate;
        subdivisionsInDataset += kaPreview.summary.subdivisionsInDataset;
        subdivisionsToCreate += kaPreview.summary.subdivisionsToCreate;
        townsAndVillagesInDataset += kaPreview.summary.townsAndVillagesInDataset;
        townsToCreate += kaPreview.summary.townsToCreate;
        villagesToCreate += kaPreview.summary.villagesToCreate;
        localitiesInDataset += kaPreview.summary.localitiesInDataset;
        localitiesToCreate += kaPreview.summary.localitiesToCreate;
        recordsToUpdate += kaPreview.summary.recordsToUpdate;
        skippedDuplicates += kaPreview.summary.skippedDuplicates;
        parentMismatches += kaPreview.summary.parentMismatches;
        missingGeoIds += kaPreview.summary.missingGeoIds;
        needsReviewCount += kaPreview.summary.needsReviewCount;
        stateDistrictsToCreate = kaPreview.summary.districtsToCreate;
        previewDistricts.push(
          ...kaPreview.previewDistricts.map((d) => ({ ...d, stateName: "Karnataka" }))
        );
        issues.push(...kaPreview.issues);
      } else {
        for (const d of st.districts) {
          districtsInDataset++;
          const normName = normalizeTextKey(d.name);
          const scopedName = `${d.name} (${st.code})`;
          const exactInState =
            districtByStateAndNorm.get(`${normalizeTextKey(st.name)}:${normName}`) ||
            districtByStateAndNorm.get(`${normalizeTextKey(st.name)}:${normalizeTextKey(scopedName)}`);

          // Check for renamed alias in the same state
          const aliasMatch = existingDistricts.find(
            (ed) =>
              normalizeTextKey(ed.state) === normalizeTextKey(st.name) &&
              normalizeTextKey(resolveCanonicalName(ed.name)) === normName &&
              normalizeTextKey(ed.name) !== normName
          );

          if (aliasMatch) {
            reconciledAliasesCount++;
            recordsToUpdate++;
          } else if (exactInState) {
            skippedDuplicates++;
          } else {
            const globalConflict = districtByNorm.get(normName);
            if (globalConflict && normalizeTextKey(globalConflict.state) !== normalizeTextKey(st.name)) {
              // Homonymous district in another state (e.g. Hamirpur HP vs UP) -> handled via scoped name
              issues.push({
                administrativeLevel: "DISTRICT",
                entityName: d.name,
                parentName: st.name,
                externalGeoId: d.lgdCode || null,
                issueType: "CONFLICT",
                details: `District name '${d.name}' already exists under ${globalConflict.state}; will be stored as '${scopedName}' with displayName '${d.name}'.`,
              });
            }
            districtsToCreate++;
            stateDistrictsToCreate++;
          }

          if (!d.lgdCode) {
            missingGeoIds++;
          }

          previewDistricts.push({
            name: d.name,
            stateName: st.name,
            lgdCode: d.lgdCode || null,
            existsInDb: Boolean(exactInState || aliasMatch),
            subdivisionsCount: 0,
            townsCount: 0,
            villagesCount: 0,
            localitiesCount: 0,
          });
        }
      }

      previewStates.push({
        name: st.name,
        code: st.code,
        stateType: st.stateType,
        existsInDb: Boolean(existingSt),
        districtsCount: st.districts.length,
        districtsToCreate: stateDistrictsToCreate,
        dataCompleteness: st.dataCompleteness,
      });
    }

    return {
      scope: isAllIndia ? "ALL_INDIA" : "STATE",
      stateName: isAllIndia ? "India (All 28 States & 8 UTs)" : targetStates[0].name,
      datasetVersion: INDIA_MASTER_DATASET_VERSION,
      source: "Local Government Directory (LGD), Govt. of India & Census of India",
      sourceUrl: "https://lgdirectory.gov.in",
      statesIncluded: targetStates.length,
      summary: {
        statesToCreate,
        statesToUpdate,
        districtsInDataset,
        subdivisionsInDataset,
        townsAndVillagesInDataset,
        localitiesInDataset,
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
        reconciledAliasesCount,
      },
      previewStates,
      previewDistricts: previewDistricts.slice(0, 250),
      issues: issues.slice(0, 200),
    };
  }

  static async commitImport(
    stateName = "ALL",
    actor?: { adminId?: string | null; adminEmail?: string | null }
  ) {
    const trimmed = (stateName || "ALL").trim();
    const isAllIndia = trimmed.toUpperCase() === "ALL" || trimmed.toUpperCase() === "INDIA";

    // Always ensure all 28 States + 8 UTs metadata exist cleanly
    const stateSeedResult = await this.ensureAllIndianStatesSeeded();

    if (!isAllIndia && normalizeTextKey(resolveCanonicalName(trimmed)) === "karnataka") {
      const kaResult = await KarnatakaMasterDataImportService.commitImport({
        stateName: "Karnataka",
        adminId: actor?.adminId || null,
        adminEmail: actor?.adminEmail || null,
      });
      return {
        ...kaResult,
        batchId: kaResult.id,
        scope: "STATE",
        stateSeedResult,
      };
    }

    const targetStates = isAllIndia
      ? INDIA_STATES_AND_UTS_MASTER
      : (() => {
          const found = findStateMaster(trimmed);
          if (!found) {
            throw new Error(`Unsupported Indian state/UT for master-data import: ${trimmed}`);
          }
          return [found];
        })();

    const preview = await this.previewImport(trimmed);
    const now = new Date();
    let createdDistricts = 0;
    let updatedDistricts = 0;
    let kaCommitSummary: any = null;

    const existingDistricts = await prisma.city.findMany();
    const takenGlobalNames = new Set(existingDistricts.map((d) => normalizeTextKey(d.name)));
    const byStateAndNorm = new Map(
      existingDistricts.map((d) => [`${normalizeTextKey(d.state)}:${normalizeTextKey(d.name)}`, d])
    );

    for (const st of targetStates) {
      if (st.name === "Karnataka" && st.detailedDistricts) {
        const kaRes = await KarnatakaMasterDataImportService.commitImport({
          stateName: "Karnataka",
          adminId: actor?.adminId || null,
          adminEmail: actor?.adminEmail || null,
        });
        kaCommitSummary = kaRes.summaryJson;
        continue;
      }

      for (const d of st.districts) {
        const normName = normalizeTextKey(d.name);
        const scopedName = `${d.name} (${st.code})`;
        const existingInState =
          byStateAndNorm.get(`${normalizeTextKey(st.name)}:${normName}`) ||
          byStateAndNorm.get(`${normalizeTextKey(st.name)}:${normalizeTextKey(scopedName)}`);

        if (existingInState) {
          if (!existingInState.displayName || (!existingInState.lgdCode && d.lgdCode)) {
            await prisma.city.update({
              where: { id: existingInState.id },
              data: {
                displayName: existingInState.displayName || d.displayName || d.name,
                lgdCode: existingInState.lgdCode || d.lgdCode || null,
                source: existingInState.source || st.source,
                sourceUrl: existingInState.sourceUrl || st.sourceUrl,
              },
            });
            updatedDistricts++;
          }
          continue;
        }

        // Preserve City.name uniqueness if another state already uses the bare name
        const storageName = takenGlobalNames.has(normName) ? scopedName : d.name;
        if (takenGlobalNames.has(normalizeTextKey(storageName))) {
          continue;
        }

        const created = await prisma.city.create({
          data: {
            name: storageName,
            displayName: d.displayName || d.name,
            state: st.name,
            isActive: false,
            launchStatus: "COMING_SOON",
            isCustomerEnabled: false,
            isSellerEnabled: false,
            isDeliveryEnabled: false,
            allowCustomerBrowsing: false,
            allowCustomerOrdering: false,
            allowSellerRegistration: false,
            allowShopCreation: false,
            lgdCode: d.lgdCode || null,
            verificationStatus: "MASTER_IMPORTED",
            isVerified: true,
            source: st.source,
            sourceUrl: st.sourceUrl,
            importedAt: now,
          },
        });
        takenGlobalNames.add(normalizeTextKey(created.name));
        byStateAndNorm.set(`${normalizeTextKey(st.name)}:${normalizeTextKey(created.name)}`, created);
        createdDistricts++;
      }
    }

    const batch = await (prisma as any).geoImportBatch.create({
      data: {
        stateName: preview.stateName,
        source: preview.source,
        sourceUrl: preview.sourceUrl,
        datasetVersion: INDIA_MASTER_DATASET_VERSION,
        status: "COMMITTED",
        importedByAdminId: actor?.adminId || null,
        importedByEmail: actor?.adminEmail || null,
        summaryJson: {
          ...preview.summary,
          applied: {
            statesCreated: stateSeedResult.created,
            statesUpdated: stateSeedResult.updated,
            districtsCreated: createdDistricts,
            districtsUpdated: updatedDistricts,
            karnatakaDetail: kaCommitSummary,
          },
        },
        committedAt: now,
      },
    });

    if (preview.issues.length > 0) {
      await (prisma as any).geoImportIssue.createMany({
        data: preview.issues.slice(0, 100).map((issue) => ({
          batchId: batch.id,
          administrativeLevel: issue.administrativeLevel,
          entityName: issue.entityName,
          parentName: issue.parentName,
          externalGeoId: issue.externalGeoId,
          issueType: issue.issueType,
          details: issue.details,
        })),
      });
    }

    return {
      batchId: batch.id,
      status: "COMMITTED",
      scope: preview.scope,
      stateName: preview.stateName,
      datasetVersion: INDIA_MASTER_DATASET_VERSION,
      applied: {
        statesCreated: stateSeedResult.created,
        statesUpdated: stateSeedResult.updated,
        districtsCreated: createdDistricts,
        districtsUpdated: updatedDistricts,
        karnatakaDetail: kaCommitSummary,
      },
      summary: preview.summary,
      issuesCount: preview.issues.length,
    };
  }
}
