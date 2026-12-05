-- Dormant canonical guest-identity foundation. Existing guest, consent, account,
-- and operational session records are unchanged; no historical attribution.
CREATE TABLE "GuestIdentity" (
    "id" TEXT NOT NULL,
    "credentialHash" TEXT,
    "environment" TEXT NOT NULL,
    "transport" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "credentialExpiresAt" TIMESTAMP(3) NOT NULL,
    "retainUntil" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GuestIdentity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GuestIdentity_environment_check" CHECK ("environment" IN ('staging', 'production')),
    CONSTRAINT "GuestIdentity_transport_check" CHECK ("transport" IN ('web', 'android', 'ios')),
    CONSTRAINT "GuestIdentity_retention_check" CHECK ("createdAt" < "credentialExpiresAt" AND "credentialExpiresAt" <= "retainUntil")
);
CREATE UNIQUE INDEX "GuestIdentity_credentialHash_key" ON "GuestIdentity"("credentialHash");
CREATE INDEX "GuestIdentity_environment_credentialExpiresAt_idx" ON "GuestIdentity"("environment", "credentialExpiresAt");
CREATE INDEX "GuestIdentity_environment_retainUntil_idx" ON "GuestIdentity"("environment", "retainUntil");
ALTER TABLE "SearchHistory" ADD COLUMN "guestIdentityId" TEXT;
ALTER TABLE "RedirectLog" ADD COLUMN "guestIdentityId" TEXT;
ALTER TABLE "Visitor" ADD COLUMN "guestIdentityId" TEXT;
CREATE INDEX "SearchHistory_guestIdentityId_createdAt_idx" ON "SearchHistory"("guestIdentityId", "createdAt");
CREATE INDEX "RedirectLog_guestIdentityId_createdAt_idx" ON "RedirectLog"("guestIdentityId", "createdAt");
CREATE INDEX "Visitor_guestIdentityId_idx" ON "Visitor"("guestIdentityId");
ALTER TABLE "SearchHistory" ADD CONSTRAINT "SearchHistory_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RedirectLog" ADD CONSTRAINT "RedirectLog_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Visitor" ADD CONSTRAINT "Visitor_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
