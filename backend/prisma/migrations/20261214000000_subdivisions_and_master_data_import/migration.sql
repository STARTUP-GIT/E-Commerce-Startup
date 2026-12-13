-- Additive, non-destructive migration for Subdivisions (Taluks), Master-Data Provenance, and Safe Import Tracking.
-- Preserves all existing records, IDs, polygons, addresses, and orders.

-- 1. Create subdivisions table (Indian Sub-District / Taluk / Tehsil)
CREATE TABLE IF NOT EXISTS "subdivisions" (
    "id" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "normalizedName" VARCHAR(120) NOT NULL,
    "displayName" VARCHAR(120),
    "lgdCode" VARCHAR(32),
    "censusCode" VARCHAR(32),
    "externalGeoId" VARCHAR(80),
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "verificationStatus" VARCHAR(30) NOT NULL DEFAULT 'MASTER_IMPORTED',
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "source" VARCHAR(120),
    "sourceUrl" VARCHAR(500),
    "importedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subdivisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "subdivisions_districtId_normalizedName_key" ON "subdivisions"("districtId", "normalizedName");
CREATE INDEX IF NOT EXISTS "subdivisions_districtId_idx" ON "subdivisions"("districtId");
CREATE INDEX IF NOT EXISTS "subdivisions_lgdCode_idx" ON "subdivisions"("lgdCode");
CREATE INDEX IF NOT EXISTS "subdivisions_isActive_idx" ON "subdivisions"("isActive");

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'subdivisions_districtId_fkey' AND table_name = 'subdivisions'
    ) THEN
        ALTER TABLE "subdivisions" ADD CONSTRAINT "subdivisions_districtId_fkey"
        FOREIGN KEY ("districtId") REFERENCES "cities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. Extend cities (Districts) with provenance & administrative codes
ALTER TABLE "cities"
    ADD COLUMN IF NOT EXISTS "lgdCode" VARCHAR(32),
    ADD COLUMN IF NOT EXISTS "censusCode" VARCHAR(32),
    ADD COLUMN IF NOT EXISTS "verificationStatus" VARCHAR(30) NOT NULL DEFAULT 'ADMIN_APPROVED',
    ADD COLUMN IF NOT EXISTS "isVerified" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "source" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "sourceUrl" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "importedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "cities_lgdCode_idx" ON "cities"("lgdCode");

-- 3. Extend city_towns with subdivisionId, settlementType, and provenance
ALTER TABLE "city_towns"
    ADD COLUMN IF NOT EXISTS "subdivisionId" TEXT,
    ADD COLUMN IF NOT EXISTS "settlementType" VARCHAR(30) NOT NULL DEFAULT 'TOWN',
    ADD COLUMN IF NOT EXISTS "lgdCode" VARCHAR(32),
    ADD COLUMN IF NOT EXISTS "censusCode" VARCHAR(32),
    ADD COLUMN IF NOT EXISTS "externalGeoId" VARCHAR(80),
    ADD COLUMN IF NOT EXISTS "verificationStatus" VARCHAR(30) NOT NULL DEFAULT 'ADMIN_APPROVED',
    ADD COLUMN IF NOT EXISTS "isVerified" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "source" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "sourceUrl" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "importedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "city_towns_subdivisionId_idx" ON "city_towns"("subdivisionId");
CREATE INDEX IF NOT EXISTS "city_towns_settlementType_idx" ON "city_towns"("settlementType");

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'city_towns_subdivisionId_fkey' AND table_name = 'city_towns'
    ) THEN
        ALTER TABLE "city_towns" ADD CONSTRAINT "city_towns_subdivisionId_fkey"
        FOREIGN KEY ("subdivisionId") REFERENCES "subdivisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- Fix legacy inconsistency where an explicitly active town retained the schema default launchStatus='COMING_SOON'
UPDATE "city_towns"
SET "launchStatus" = 'LAUNCHED'
WHERE "isActive" = true AND "launchStatus" = 'COMING_SOON';

-- 4. Extend localities with subdivisionId and provenance
ALTER TABLE "localities"
    ADD COLUMN IF NOT EXISTS "subdivisionId" TEXT,
    ADD COLUMN IF NOT EXISTS "externalGeoId" VARCHAR(80),
    ADD COLUMN IF NOT EXISTS "verificationStatus" VARCHAR(30) NOT NULL DEFAULT 'ADMIN_APPROVED',
    ADD COLUMN IF NOT EXISTS "isVerified" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "source" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "sourceUrl" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "importedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "notes" VARCHAR(300);

CREATE INDEX IF NOT EXISTS "localities_subdivisionId_idx" ON "localities"("subdivisionId");
CREATE INDEX IF NOT EXISTS "localities_verificationStatus_idx" ON "localities"("verificationStatus");

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'localities_subdivisionId_fkey' AND table_name = 'localities'
    ) THEN
        ALTER TABLE "localities" ADD CONSTRAINT "localities_subdivisionId_fkey"
        FOREIGN KEY ("subdivisionId") REFERENCES "subdivisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 5. Master-Data Import Batches & Issues Tables
CREATE TABLE IF NOT EXISTS "geo_import_batches" (
    "id" TEXT NOT NULL,
    "stateName" VARCHAR(100) NOT NULL,
    "source" VARCHAR(150) NOT NULL,
    "sourceUrl" VARCHAR(500),
    "datasetVersion" VARCHAR(64),
    "status" VARCHAR(24) NOT NULL DEFAULT 'COMMITTED',
    "importedByAdminId" VARCHAR(64),
    "importedByEmail" VARCHAR(320),
    "summaryJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committedAt" TIMESTAMP(3),

    CONSTRAINT "geo_import_batches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "geo_import_batches_stateName_idx" ON "geo_import_batches"("stateName");
CREATE INDEX IF NOT EXISTS "geo_import_batches_createdAt_idx" ON "geo_import_batches"("createdAt");

CREATE TABLE IF NOT EXISTS "geo_import_issues" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "administrativeLevel" VARCHAR(30) NOT NULL,
    "entityName" VARCHAR(150) NOT NULL,
    "parentName" VARCHAR(150),
    "externalGeoId" VARCHAR(80),
    "issueType" VARCHAR(40) NOT NULL,
    "details" VARCHAR(500) NOT NULL,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "geo_import_issues_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "geo_import_issues_batchId_idx" ON "geo_import_issues"("batchId");
CREATE INDEX IF NOT EXISTS "geo_import_issues_issueType_idx" ON "geo_import_issues"("issueType");

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'geo_import_issues_batchId_fkey' AND table_name = 'geo_import_issues'
    ) THEN
        ALTER TABLE "geo_import_issues" ADD CONSTRAINT "geo_import_issues_batchId_fkey"
        FOREIGN KEY ("batchId") REFERENCES "geo_import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
