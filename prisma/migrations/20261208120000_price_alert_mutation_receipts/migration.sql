-- Additive. No backfill or changes to existing alerts or account audits.
ALTER TYPE "JourneyEventType" ADD VALUE 'PRICE_ALERT_PAUSED';
ALTER TYPE "JourneyEventType" ADD VALUE 'PRICE_ALERT_REACTIVATED';
ALTER TYPE "JourneyEventType" ADD VALUE 'PRICE_ALERT_DELETED';

CREATE TABLE "PriceAlertMutationCommand" (
    "userId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "accountSessionId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "alertId" TEXT,
    "auditId" TEXT,
    "outcome" TEXT NOT NULL,
    "evidence" JSONB,
    "evidenceExpiresAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PriceAlertMutationCommand_pkey" PRIMARY KEY ("userId", "environment", "key"),
    CONSTRAINT "PriceAlertMutationCommand_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PriceAlertMutationCommand_auditId_key" ON "PriceAlertMutationCommand"("auditId");
CREATE INDEX "PriceAlertMutationCommand_environment_expiresAt_idx" ON "PriceAlertMutationCommand"("environment", "expiresAt");
CREATE INDEX "PriceAlertMutationCommand_environment_evidenceExpiresAt_idx" ON "PriceAlertMutationCommand"("environment", "evidenceExpiresAt");

CREATE TABLE "PriceAlertActivityPending" (
    "auditId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "accountSessionId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "resultId" TEXT,
    "environment" TEXT NOT NULL,
    "consentRevision" INTEGER NOT NULL,
    "consentGrantId" TEXT NOT NULL,
    "applicationSource" TEXT NOT NULL,
    "platform" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PriceAlertActivityPending_pkey" PRIMARY KEY ("auditId"),
    CONSTRAINT "PriceAlertActivityPending_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "AnalyticsEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PriceAlertActivityPending_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PriceAlertActivityPending_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "Visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PriceAlertActivityPending_accountSessionId_fkey" FOREIGN KEY ("accountSessionId") REFERENCES "AccountSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PriceAlertActivityPending_visitorId_eventId_key" ON "PriceAlertActivityPending"("visitorId", "eventId");
CREATE INDEX "PriceAlertActivityPending_environment_requestId_expiresAt_idx" ON "PriceAlertActivityPending"("environment", "requestId", "expiresAt");
CREATE INDEX "PriceAlertActivityPending_environment_expiresAt_idx" ON "PriceAlertActivityPending"("environment", "expiresAt");
CREATE INDEX "PriceAlertActivityPending_userId_visitorId_expiresAt_idx" ON "PriceAlertActivityPending"("userId", "visitorId", "expiresAt");
CREATE INDEX "PriceAlertActivityPending_accountSessionId_idx" ON "PriceAlertActivityPending"("accountSessionId");
