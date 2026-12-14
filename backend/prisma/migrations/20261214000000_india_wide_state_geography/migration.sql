-- Additive India-wide State & Geography Metadata Migration
-- Preserves all existing states, districts, subdivisions, towns, localities, service areas, polygons, and customer/order references.

ALTER TABLE "states"
  ADD COLUMN IF NOT EXISTS "code" VARCHAR(16),
  ADD COLUMN IF NOT EXISTS "stateType" VARCHAR(24) NOT NULL DEFAULT 'STATE',
  ADD COLUMN IF NOT EXISTS "countryCode" VARCHAR(8) NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS "countryName" VARCHAR(60) NOT NULL DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS "subdivisionLabel" VARCHAR(60) NOT NULL DEFAULT 'Subdistrict / Taluk',
  ADD COLUMN IF NOT EXISTS "lgdCode" VARCHAR(16),
  ADD COLUMN IF NOT EXISTS "censusCode" VARCHAR(16),
  ADD COLUMN IF NOT EXISTS "source" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "sourceUrl" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "importedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "states_code_idx" ON "states"("code");
CREATE INDEX IF NOT EXISTS "states_stateType_idx" ON "states"("stateType");
CREATE INDEX IF NOT EXISTS "states_lgdCode_idx" ON "states"("lgdCode");

ALTER TABLE "subdivisions"
  ADD COLUMN IF NOT EXISTS "divisionType" VARCHAR(40) NOT NULL DEFAULT 'SUBDISTRICT';
