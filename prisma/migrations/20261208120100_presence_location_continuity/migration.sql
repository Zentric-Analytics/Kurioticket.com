ALTER TABLE "OnlinePresenceSession"
  ADD COLUMN "networkLocationEpochStartedAt" TIMESTAMP(3),
  ADD COLUMN "networkLocationHeartbeatAt" TIMESTAMP(3),
  ADD CONSTRAINT "OnlinePresenceSession_network_location_continuity_pair"
    CHECK (("networkLocationEpochStartedAt" IS NULL) = ("networkLocationHeartbeatAt" IS NULL)
      AND "networkLocationEpochStartedAt" <= "networkLocationHeartbeatAt");
