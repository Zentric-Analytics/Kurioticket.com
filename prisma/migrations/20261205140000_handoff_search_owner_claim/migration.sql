CREATE TABLE "HandoffSearchOwnerClaim" (
    "environment" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "redirectLogId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HandoffSearchOwnerClaim_pkey" PRIMARY KEY ("environment", "bindingId")
);

CREATE UNIQUE INDEX "HandoffSearchOwnerClaim_redirectLogId_key" ON "HandoffSearchOwnerClaim"("redirectLogId");
CREATE INDEX "HandoffSearchOwnerClaim_expiresAt_idx" ON "HandoffSearchOwnerClaim"("expiresAt");

ALTER TABLE "HandoffSearchOwnerClaim" ADD CONSTRAINT "HandoffSearchOwnerClaim_redirectLogId_fkey"
    FOREIGN KEY ("redirectLogId") REFERENCES "RedirectLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;
