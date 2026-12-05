CREATE TABLE "GuestServiceProfile" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "transport" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GuestServiceProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GuestServiceProfile_tokenHash_key" ON "GuestServiceProfile"("tokenHash");
CREATE INDEX "GuestServiceProfile_environment_expiresAt_idx" ON "GuestServiceProfile"("environment", "expiresAt");
CREATE INDEX "GuestServiceProfile_expiresAt_idx" ON "GuestServiceProfile"("expiresAt");
ALTER TABLE "SearchHistory" ADD COLUMN "guestServiceProfileId" TEXT;
ALTER TABLE "RedirectLog" ADD COLUMN "guestServiceProfileId" TEXT;
ALTER TABLE "Visitor" ADD COLUMN "guestServiceProfileId" TEXT;
CREATE UNIQUE INDEX "Visitor_guestServiceProfileId_key" ON "Visitor"("guestServiceProfileId");
CREATE INDEX "SearchHistory_guestServiceProfileId_createdAt_idx" ON "SearchHistory"("guestServiceProfileId", "createdAt");
CREATE INDEX "RedirectLog_guestServiceProfileId_createdAt_idx" ON "RedirectLog"("guestServiceProfileId", "createdAt");
ALTER TABLE "SearchHistory" ADD CONSTRAINT "SearchHistory_guestServiceProfileId_fkey" FOREIGN KEY ("guestServiceProfileId") REFERENCES "GuestServiceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RedirectLog" ADD CONSTRAINT "RedirectLog_guestServiceProfileId_fkey" FOREIGN KEY ("guestServiceProfileId") REFERENCES "GuestServiceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Visitor" ADD CONSTRAINT "Visitor_guestServiceProfileId_fkey" FOREIGN KEY ("guestServiceProfileId") REFERENCES "GuestServiceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
