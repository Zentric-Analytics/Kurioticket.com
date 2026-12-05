-- Do not infer or backfill an account-wide grant from device Visitor records.
ALTER TABLE "User"
  ADD COLUMN "analyticsConsentChoice" TEXT,
  ADD COLUMN "analyticsConsentRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "analyticsConsentUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "analyticsConsentEverGranted" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "User" ADD CONSTRAINT "User_analytics_consent_choice_check"
  CHECK ("analyticsConsentChoice" IS NULL OR "analyticsConsentChoice" IN ('granted', 'declined'));
ALTER TABLE "User" ADD CONSTRAINT "User_analytics_consent_revision_check"
  CHECK ("analyticsConsentRevision" >= 0 AND
    (("analyticsConsentChoice" IS NULL AND "analyticsConsentRevision" = 0 AND "analyticsConsentUpdatedAt" IS NULL)
     OR ("analyticsConsentChoice" IS NOT NULL AND "analyticsConsentRevision" > 0 AND "analyticsConsentUpdatedAt" IS NOT NULL)));
