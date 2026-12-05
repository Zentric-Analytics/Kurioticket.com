-- Support mixed-version readers and exact older evidence without scanning or rewriting handoff history.
CREATE INDEX CONCURRENTLY "RedirectLog_verifiedSearchGuestClaim_bindingId_idx"
    ON "RedirectLog" (("metadata" #>> '{verifiedSearchResult,bindingId}'))
    WHERE "metadata" #>> '{verifiedSearchResult,owner}' = 'guest-to-registered';
