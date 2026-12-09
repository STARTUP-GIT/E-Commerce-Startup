-- =============================================================================
-- AtlasBasket Ground-Up Location Architecture Rebuild Migration
-- STRICT DATA PRESERVATION: Non-destructive additive DDL only.
-- Preserves all customers, sellers, shops, addresses, orders, deliveries,
-- payments, states, districts, towns, localities, and service areas.
-- =============================================================================

-- 1. ServiceAreaGeometry: multi-polygon & draft/published spatial boundary storage (SRID 4326)
CREATE TABLE IF NOT EXISTS "service_area_geometries" (
    "id" TEXT NOT NULL,
    "serviceAreaId" TEXT NOT NULL,
    "name" VARCHAR(150),
    "geometryType" VARCHAR(24) NOT NULL DEFAULT 'POLYGON',
    "geoJson" JSONB NOT NULL,
    "minLat" DOUBLE PRECISION NOT NULL,
    "maxLat" DOUBLE PRECISION NOT NULL,
    "minLng" DOUBLE PRECISION NOT NULL,
    "maxLng" DOUBLE PRECISION NOT NULL,
    "centerLat" DOUBLE PRECISION,
    "centerLng" DOUBLE PRECISION,
    "areaSqMeters" DOUBLE PRECISION,
    "srid" INTEGER NOT NULL DEFAULT 4326,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDraft" BOOLEAN NOT NULL DEFAULT false,
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_area_geometries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "service_area_geometries_serviceAreaId_idx" ON "service_area_geometries"("serviceAreaId");
CREATE INDEX IF NOT EXISTS "service_area_geometries_isActive_isDraft_idx" ON "service_area_geometries"("isActive", "isDraft");
CREATE INDEX IF NOT EXISTS "service_area_geometries_minLat_maxLat_minLng_maxLng_idx" ON "service_area_geometries"("minLat", "maxLat", "minLng", "maxLng");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_area_geometries_serviceAreaId_fkey') THEN
        ALTER TABLE "service_area_geometries"
            ADD CONSTRAINT "service_area_geometries_serviceAreaId_fkey"
            FOREIGN KEY ("serviceAreaId") REFERENCES "service_areas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. ServiceabilityConfiguration: policy & configurable GPS accuracy thresholds
CREATE TABLE IF NOT EXISTS "serviceability_configurations" (
    "id" TEXT NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "activeVersion" INTEGER NOT NULL DEFAULT 1,
    "excellentAccuracyMeters" INTEGER NOT NULL DEFAULT 20,
    "acceptableAccuracyMeters" INTEGER NOT NULL DEFAULT 50,
    "maxGpsAgeMs" INTEGER NOT NULL DEFAULT 60000,
    "allowBoundaryPoints" BOOLEAN NOT NULL DEFAULT true,
    "draftChangesCount" INTEGER NOT NULL DEFAULT 0,
    "updatedByAdminId" VARCHAR(64),
    "updatedByEmail" VARCHAR(320),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "serviceability_configurations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "serviceability_configurations_key_key" ON "serviceability_configurations"("key");

-- 3. ServiceabilityConfigurationVersion: immutable published version history
CREATE TABLE IF NOT EXISTS "serviceability_configuration_versions" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "publishedByAdminId" VARCHAR(64),
    "publishedByEmail" VARCHAR(320),
    "publishedByName" VARCHAR(150),
    "summary" VARCHAR(500),
    "changesSnapshot" JSONB,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "serviceability_configuration_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "serviceability_configuration_versions_version_key" ON "serviceability_configuration_versions"("version");
CREATE INDEX IF NOT EXISTS "serviceability_configuration_versions_version_idx" ON "serviceability_configuration_versions"("version");
CREATE INDEX IF NOT EXISTS "serviceability_configuration_versions_publishedAt_idx" ON "serviceability_configuration_versions"("publishedAt");

-- 4. Pincode reference table (diagnostic/identification support only; never overrides polygons)
CREATE TABLE IF NOT EXISTS "pincodes" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "stateName" VARCHAR(100),
    "districtId" TEXT,
    "cityTownId" TEXT,
    "localityNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pincodes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "pincodes_code_key" ON "pincodes"("code");
CREATE INDEX IF NOT EXISTS "pincodes_districtId_idx" ON "pincodes"("districtId");
CREATE INDEX IF NOT EXISTS "pincodes_stateName_idx" ON "pincodes"("stateName");

-- 5. Extend location_audit_logs and location_diagnostic_logs
ALTER TABLE "location_audit_logs" ADD COLUMN IF NOT EXISTS "configurationVersion" INTEGER;

ALTER TABLE "location_diagnostic_logs" ADD COLUMN IF NOT EXISTS "platform" VARCHAR(30);
ALTER TABLE "location_diagnostic_logs" ADD COLUMN IF NOT EXISTS "originalLatitude" DECIMAL(10,8);
ALTER TABLE "location_diagnostic_logs" ADD COLUMN IF NOT EXISTS "originalLongitude" DECIMAL(11,8);
ALTER TABLE "location_diagnostic_logs" ADD COLUMN IF NOT EXISTS "freshnessMs" INTEGER;
ALTER TABLE "location_diagnostic_logs" ADD COLUMN IF NOT EXISTS "addressResolutionStatus" VARCHAR(40);
ALTER TABLE "location_diagnostic_logs" ADD COLUMN IF NOT EXISTS "errorCategory" VARCHAR(60);

-- 6. Extend customer_addresses, seller_addresses, delivery_partner_addresses, deliveries with exact coordinate provenance
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "originalLatitude" DECIMAL(10,8);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "originalLongitude" DECIMAL(11,8);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "apartment" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "establishment" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "neighborhood" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "addressResolutionStatus" VARCHAR(40);

ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "originalLatitude" DECIMAL(10,8);
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "originalLongitude" DECIMAL(11,8);
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "apartment" VARCHAR(200);
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "establishment" VARCHAR(200);
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "neighborhood" VARCHAR(200);
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "addressResolutionStatus" VARCHAR(40);

ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "originalLatitude" DECIMAL(10,8);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "originalLongitude" DECIMAL(11,8);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "formattedAddress" VARCHAR(500);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "placeId" VARCHAR(255);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "locationSource" VARCHAR(50);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "addressResolutionStatus" VARCHAR(40);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "accuracyMeters" DOUBLE PRECISION;
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "lastLocationUpdatedAt" TIMESTAMP(3);

ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "pickupLocationSource" VARCHAR(50);
ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "dropoffLocationSource" VARCHAR(50);

-- 7. Conditional PostGIS integration (safe when PostGIS package is installed; never breaks standard Postgres)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
        CREATE EXTENSION IF NOT EXISTS postgis;
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'service_area_geometries' AND column_name = 'geom'
        ) THEN
            ALTER TABLE "service_area_geometries" ADD COLUMN "geom" geometry(MultiPolygon, 4326);
        END IF;
        CREATE INDEX IF NOT EXISTS "service_area_geometries_geom_gix"
            ON "service_area_geometries" USING GIST ("geom");
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'PostGIS extension unavailable on this PostgreSQL server; using indexed bounding-box + GeoJSON spatial evaluation.';
END $$;

-- 8. Seed initial GLOBAL_POLICY configuration row if missing
INSERT INTO "serviceability_configurations" ("id", "key", "activeVersion", "excellentAccuracyMeters", "acceptableAccuracyMeters", "maxGpsAgeMs", "allowBoundaryPoints", "draftChangesCount", "updatedAt")
VALUES ('cfg_global_policy', 'GLOBAL_POLICY', 1, 20, 50, 60000, true, 0, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- 9. Safely migrate existing real POLYGON geometries from service_areas into service_area_geometries
-- Does NOT fabricate polygons for areas without valid polygon coordinates.
INSERT INTO "service_area_geometries" (
    "id",
    "serviceAreaId",
    "name",
    "geometryType",
    "geoJson",
    "minLat",
    "maxLat",
    "minLng",
    "maxLng",
    "centerLat",
    "centerLng",
    "priority",
    "isActive",
    "isDraft",
    "configVersion",
    "updatedAt"
)
SELECT
    'sag_' || sa."id",
    sa."id",
    sa."name",
    'POLYGON',
    sa."polygonGeoJson",
    sa."minLat",
    sa."maxLat",
    sa."minLng",
    sa."maxLng",
    sa."centerLat",
    sa."centerLng",
    sa."priority",
    sa."isActive",
    false,
    sa."version",
    CURRENT_TIMESTAMP
FROM "service_areas" sa
WHERE sa."geometryType" = 'POLYGON'
  AND sa."polygonGeoJson" IS NOT NULL
  AND sa."minLat" IS NOT NULL
  AND sa."maxLat" IS NOT NULL
  AND sa."minLng" IS NOT NULL
  AND sa."maxLng" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "service_area_geometries" sag WHERE sag."serviceAreaId" = sa."id"
  );
