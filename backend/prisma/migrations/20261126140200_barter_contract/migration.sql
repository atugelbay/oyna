ALTER TABLE "catalog_items" ADD COLUMN "barterReference" TEXT,
    ADD COLUMN "barterLimit" INTEGER,
    ADD COLUMN "barterExpiresAt" TIMESTAMP(3);
