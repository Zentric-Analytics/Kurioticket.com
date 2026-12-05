CREATE TABLE "GuestAnalyticsObservation" (
  "environment" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "choice" TEXT NOT NULL,
  "observedAt" TIMESTAMP(3) NOT NULL,
  "searchHistoryId" TEXT,
  "redirectLogId" TEXT,
  CONSTRAINT "GuestAnalyticsObservation_pkey" PRIMARY KEY ("environment", "sessionId"),
  CONSTRAINT "GuestAnalyticsObservation_environment_check" CHECK ("environment" IN ('staging', 'production')),
  CONSTRAINT "GuestAnalyticsObservation_choice_check" CHECK ("choice" IN ('accepted', 'declined', 'withdrawn')),
  CONSTRAINT "GuestAnalyticsObservation_source_check" CHECK (("searchHistoryId" IS NULL) <> ("redirectLogId" IS NULL)),
  CONSTRAINT "GuestAnalyticsObservation_searchHistoryId_fkey" FOREIGN KEY ("searchHistoryId") REFERENCES "SearchHistory"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GuestAnalyticsObservation_redirectLogId_fkey" FOREIGN KEY ("redirectLogId") REFERENCES "RedirectLog"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "GuestAnalyticsObservation_searchHistoryId_idx" ON "GuestAnalyticsObservation"("searchHistoryId");
CREATE INDEX "GuestAnalyticsObservation_redirectLogId_idx" ON "GuestAnalyticsObservation"("redirectLogId");
