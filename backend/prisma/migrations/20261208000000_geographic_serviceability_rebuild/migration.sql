-- =============================================================================
-- AtlasBasket Geographic Serviceability Rebuild Migration (Safe & Non-Destructive)
-- Preserves all existing states, districts, towns, service areas, addresses, and orders.
-- Uses spatial bounding-box columns + GeoJSON polygons compatible with PostgreSQL 18.
-- =============================================================================

-- 1. Create localities table (State -> District -> Town/City -> Locality -> ServiceArea)
CREATE TABLE IF NOT EXISTS "localities" (
    "id" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "cityTownId" TEXT,
    "name" VARCHAR(150) NOT NULL,
    "normalizedName" VARCHAR(150) NOT NULL,
    "displayName" VARCHAR(150),
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "postalCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,8),
    "longitude" DECIMAL(11,8),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "localities_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "localities_districtId_idx" ON "localities"("districtId");
CREATE INDEX IF NOT EXISTS "localities_cityTownId_idx" ON "localities"("cityTownId");
CREATE INDEX IF NOT EXISTS "localities_isActive_idx" ON "localities"("isActive");
CREATE INDEX IF NOT EXISTS "localities_normalizedName_idx" ON "localities"("normalizedName");
CREATE UNIQUE INDEX IF NOT EXISTS "localities_districtId_normalizedName_key" ON "localities"("districtId", "normalizedName");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'localities_districtId_fkey') THEN
        ALTER TABLE "localities" ADD CONSTRAINT "localities_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "cities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'localities_cityTownId_fkey') THEN
        ALTER TABLE "localities" ADD CONSTRAINT "localities_cityTownId_fkey" FOREIGN KEY ("cityTownId") REFERENCES "city_towns"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. Extend service_areas with spatial polygon/circle geometry, bounding boxes, localityId, priority
ALTER TABLE "service_areas" ALTER COLUMN "name" TYPE VARCHAR(150);
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "localityId" TEXT;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "geometryType" VARCHAR(20) NOT NULL DEFAULT 'NONE';
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "polygonGeoJson" JSONB;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "centerLat" DOUBLE PRECISION;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "centerLng" DOUBLE PRECISION;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "radiusMeters" INTEGER;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "minLat" DOUBLE PRECISION;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "maxLat" DOUBLE PRECISION;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "minLng" DOUBLE PRECISION;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "maxLng" DOUBLE PRECISION;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "source" VARCHAR(40) NOT NULL DEFAULT 'ADMIN';
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS "service_areas_localityId_idx" ON "service_areas"("localityId");
CREATE INDEX IF NOT EXISTS "service_areas_geometryType_idx" ON "service_areas"("geometryType");
CREATE INDEX IF NOT EXISTS "service_areas_minLat_maxLat_minLng_maxLng_idx" ON "service_areas"("minLat", "maxLat", "minLng", "maxLng");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_areas_localityId_fkey') THEN
        ALTER TABLE "service_areas" ADD CONSTRAINT "service_areas_localityId_fkey" FOREIGN KEY ("localityId") REFERENCES "localities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 3. Extend location_requests for Unknown Location Discovery & Deduplication
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "locality" VARCHAR(200);
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "road" VARCHAR(200);
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "address" VARCHAR(500);
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "placeId" VARCHAR(255);
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "source" VARCHAR(50) NOT NULL DEFAULT 'CUSTOMER_WEB';
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "classification" VARCHAR(50) NOT NULL DEFAULT 'UNCONFIGURED';
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "normalizedKey" VARCHAR(300);
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "occurrenceCount" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "lastRequestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "matchedServiceAreaId" TEXT;
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "reviewedByAdminId" VARCHAR(30);
ALTER TABLE "location_requests" ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "location_requests_classification_idx" ON "location_requests"("classification");
CREATE INDEX IF NOT EXISTS "location_requests_normalizedKey_idx" ON "location_requests"("normalizedKey");
CREATE INDEX IF NOT EXISTS "location_requests_latitude_longitude_idx" ON "location_requests"("latitude", "longitude");

-- 4. Extend address tables with optional locality & matched serviceAreaId (nullable, non-breaking)
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "locality" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "serviceAreaId" TEXT;

ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "locality" VARCHAR(200);
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "serviceAreaId" TEXT;

ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "district" VARCHAR(100);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "area" VARCHAR(200);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "locality" VARCHAR(200);
ALTER TABLE "delivery_partner_addresses" ADD COLUMN IF NOT EXISTS "serviceAreaId" TEXT;
