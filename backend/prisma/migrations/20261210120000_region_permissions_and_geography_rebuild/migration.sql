-- =============================================================================
-- AtlasBasket Region Permissions, Accuracy Policy & Geography Rebuild Migration
-- Strictly additive & backward-compatible; preserves all existing records.
-- =============================================================================

-- 1. Region-wise administrator permission scopes
CREATE TABLE IF NOT EXISTS "admin_region_scopes" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "scopeLevel" VARCHAR(30) NOT NULL,
    "regionRole" VARCHAR(40) NOT NULL,
    "stateId" TEXT,
    "stateName" VARCHAR(100),
    "districtId" TEXT,
    "townId" TEXT,
    "localityId" TEXT,
    "serviceAreaId" TEXT,
    "canRead" BOOLEAN NOT NULL DEFAULT true,
    "canWrite" BOOLEAN NOT NULL DEFAULT false,
    "canPublish" BOOLEAN NOT NULL DEFAULT false,
    "canManagePermissions" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assignedByAdminId" VARCHAR(64),
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_region_scopes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "admin_region_scopes_adminId_isActive_idx" ON "admin_region_scopes"("adminId", "isActive");
CREATE INDEX IF NOT EXISTS "admin_region_scopes_scopeLevel_idx" ON "admin_region_scopes"("scopeLevel");
CREATE INDEX IF NOT EXISTS "admin_region_scopes_stateId_idx" ON "admin_region_scopes"("stateId");
CREATE INDEX IF NOT EXISTS "admin_region_scopes_districtId_idx" ON "admin_region_scopes"("districtId");
CREATE INDEX IF NOT EXISTS "admin_region_scopes_townId_idx" ON "admin_region_scopes"("townId");
CREATE INDEX IF NOT EXISTS "admin_region_scopes_localityId_idx" ON "admin_region_scopes"("localityId");
CREATE INDEX IF NOT EXISTS "admin_region_scopes_serviceAreaId_idx" ON "admin_region_scopes"("serviceAreaId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_region_scopes_adminId_fkey') THEN
        ALTER TABLE "admin_region_scopes"
            ADD CONSTRAINT "admin_region_scopes_adminId_fkey"
            FOREIGN KEY ("adminId") REFERENCES "admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. Extend serviceability_configurations with hard accuracy ceiling and explicit PIN fallback toggle (default false)
ALTER TABLE "serviceability_configurations" ADD COLUMN IF NOT EXISTS "hardMaxAccuracyMeters" INTEGER NOT NULL DEFAULT 250;
ALTER TABLE "serviceability_configurations" ADD COLUMN IF NOT EXISTS "pincodeFallbackEnabled" BOOLEAN NOT NULL DEFAULT false;

-- 3. Extend pincodes with explicit fallback flag and admin notes
ALTER TABLE "pincodes" ADD COLUMN IF NOT EXISTS "serviceableFallback" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "pincodes" ADD COLUMN IF NOT EXISTS "notes" VARCHAR(300);

-- 4. Extend location_audit_logs with explicit regionScope and reason columns
ALTER TABLE "location_audit_logs" ADD COLUMN IF NOT EXISTS "regionScope" VARCHAR(200);
ALTER TABLE "location_audit_logs" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(500);

-- 5. Remove hardcoded Mysuru default on delivery_partners.city without modifying existing rows
ALTER TABLE "delivery_partners" ALTER COLUMN "city" DROP DEFAULT;

-- 6. Backfill PostGIS geom column for any migrated service_area_geometries rows where geom is NULL
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis')
       AND EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'service_area_geometries' AND column_name = 'geom'
       )
    THEN
        UPDATE "service_area_geometries"
        SET "geom" = ST_SetSRID(
            ST_GeomFromGeoJSON(
                CASE
                    WHEN ("geoJson"->>'type') = 'MultiPolygon' THEN "geoJson"::text
                    ELSE json_build_object('type', 'MultiPolygon', 'coordinates', json_build_array("geoJson"->'coordinates'))::text
                END
            ),
            4326
        )
        WHERE "geom" IS NULL
          AND "geoJson" IS NOT NULL
          AND ("geoJson"->>'type') IN ('Polygon', 'MultiPolygon');
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Skipped PostGIS geom backfill: %', SQLERRM;
END $$;
