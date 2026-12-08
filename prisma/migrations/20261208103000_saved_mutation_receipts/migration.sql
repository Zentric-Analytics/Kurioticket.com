-- Additive replay and pending-association storage. Existing Saved, audit and
-- search history records and their identifiers require no rewrite or backfill.
CREATE TABLE "SavedMutationCommand" (
    "userId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "accountSessionId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "savedItemId" TEXT,
    "auditId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedMutationCommand_pkey" PRIMARY KEY ("userId", "environment", "key"),
    CONSTRAINT "SavedMutationCommand_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SavedMutationCommand_auditId_key" ON "SavedMutationCommand"("auditId");
CREATE INDEX "SavedMutationCommand_expiresAt_idx" ON "SavedMutationCommand"("expiresAt");

CREATE TABLE "SavedActivityPending" (
    "auditId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "accountSessionId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "consentRevision" INTEGER NOT NULL,
    "consentGrantId" TEXT NOT NULL,
    "applicationSource" TEXT NOT NULL,
    "platform" TEXT,
    "observedResult" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedActivityPending_pkey" PRIMARY KEY ("auditId"),
    CONSTRAINT "SavedActivityPending_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "AnalyticsEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SavedActivityPending_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SavedActivityPending_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "Visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SavedActivityPending_accountSessionId_fkey" FOREIGN KEY ("accountSessionId") REFERENCES "AccountSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SavedActivityPending_visitorId_eventId_key" ON "SavedActivityPending"("visitorId", "eventId");
CREATE INDEX "SavedActivityPending_environment_requestId_expiresAt_idx" ON "SavedActivityPending"("environment", "requestId", "expiresAt");
CREATE INDEX "SavedActivityPending_expiresAt_idx" ON "SavedActivityPending"("expiresAt");
CREATE INDEX "SavedActivityPending_userId_visitorId_expiresAt_idx" ON "SavedActivityPending"("userId", "visitorId", "expiresAt");
CREATE INDEX "SavedActivityPending_accountSessionId_idx" ON "SavedActivityPending"("accountSessionId");
