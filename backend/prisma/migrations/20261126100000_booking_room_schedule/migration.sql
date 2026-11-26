ALTER TABLE "bookings" ADD COLUMN "roomId" TEXT, ADD COLUMN "endsAt" TIMESTAMP(3);

CREATE INDEX "bookings_roomId_startsAt_idx" ON "bookings"("roomId", "startsAt");

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_roomId_fkey"
  FOREIGN KEY ("roomId") REFERENCES "rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
