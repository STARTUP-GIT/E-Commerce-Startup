-- =============================================================================
-- AtlasBasket Location System Rebuild: Observability & Diagnostic Telemetry
-- Non-destructive migration: preserves all existing location & order records.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "location_diagnostic_logs" (
    "id" TEXT NOT NULL,
    "requestId" VARCHAR(80) NOT NULL,
    "appSource" VARCHAR(50) NOT NULL,
    "acquisitionMethod" VARCHAR(50) NOT NULL,
    "latitude" DECIMAL(10,8),
    "longitude" DECIMAL(11,8),
    "accuracyMeters" DOUBLE PRECISION,
    "geocodeStatus" VARCHAR(50),
    "serviceabilityStatus" VARCHAR(50) NOT NULL,
    "matchedServiceAreaId" VARCHAR(64),
    "matchedServiceAreaName" VARCHAR(150),
    "failureReason" VARCHAR(120),
    "backendVersion" VARCHAR(64),
    "configurationVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_diagnostic_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "location_diagnostic_logs_requestId_idx" ON "location_diagnostic_logs"("requestId");
CREATE INDEX IF NOT EXISTS "location_diagnostic_logs_appSource_createdAt_idx" ON "location_diagnostic_logs"("appSource", "createdAt");
CREATE INDEX IF NOT EXISTS "location_diagnostic_logs_serviceabilityStatus_createdAt_idx" ON "location_diagnostic_logs"("serviceabilityStatus", "createdAt");
CREATE INDEX IF NOT EXISTS "location_diagnostic_logs_createdAt_idx" ON "location_diagnostic_logs"("createdAt");
