-- AlterTable: CustomerAddress structured location fields
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "doorNo" VARCHAR(100);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "buildingName" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "street" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "cross" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "area" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "landmark" VARCHAR(200);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "locationSource" VARCHAR(50);
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "accuracyMeters" DOUBLE PRECISION;
ALTER TABLE "customer_addresses" ADD COLUMN IF NOT EXISTS "lastLocationUpdatedAt" TIMESTAMP(3);

-- AlterTable: SellerAddress location update timestamp
ALTER TABLE "seller_addresses" ADD COLUMN IF NOT EXISTS "lastLocationUpdatedAt" TIMESTAMP(3);

-- AlterTable: Delivery road route storage
ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "routePolyline" TEXT;
ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "routeTravelMode" VARCHAR(30);
ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "routeComputedAt" TIMESTAMP(3);

-- AlterTable: DeliveryPartner reported GPS accuracy
ALTER TABLE "delivery_partners" ADD COLUMN IF NOT EXISTS "lastLocationAccuracyMeters" DOUBLE PRECISION;
