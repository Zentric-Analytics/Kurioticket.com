ALTER TABLE "AccountSession"
  ADD COLUMN "networkLocation" JSONB,
  ADD COLUMN "networkLocationObservedAt" TIMESTAMP(3),
  ADD CONSTRAINT "AccountSession_network_location_pair"
    CHECK (("networkLocation" IS NULL) = ("networkLocationObservedAt" IS NULL));

ALTER TABLE "OnlinePresenceSession"
  ADD COLUMN "networkLocation" JSONB,
  ADD COLUMN "networkLocationObservedAt" TIMESTAMP(3),
  ADD CONSTRAINT "OnlinePresenceSession_network_location_pair"
    CHECK (("networkLocation" IS NULL) = ("networkLocationObservedAt" IS NULL));
