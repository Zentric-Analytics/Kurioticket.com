-- Evidence-reviewed correction of exactly one staging-only Android preview hotel search.
-- The failed Android-only progressive POST and two later Android searches came
-- from the same trusted ingress IP, server-issued session ID and expiry.
-- Session correlation is not binary attestation and does not grant identity.
-- Preserve history counts, failures, request IDs, visitor/user claims and provider records.
DO $one_android_guest_search$
DECLARE target_count integer; peers integer; other_sources integer; changed integer;
BEGIN
  IF current_database() <> 'kurioticket_web_staging' THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM "SearchHistory" WHERE id = 'cmx4itsn000012dhwu2wevbu9'
      AND query->>'applicationSource' = 'ANDROID'
      AND query->'historicalSearchReconciliation'->>'version' = '20261201-android-guest-singleton-v1'
  ) THEN RETURN; END IF;

  SELECT COUNT(*) INTO target_count FROM "SearchHistory"
  WHERE id = 'cmx4itsn000012dhwu2wevbu9'
    AND "requestId" = '88d5803b-03ed-4080-ae28-fd5f29e7f7c6'
    AND "createdAt" = TIMESTAMP '2026-12-01 09:55:15.132'
    AND type::text = 'HOTEL' AND status::text = 'FAILED'
    AND "resultCount" = 0 AND "countAsSearch" = TRUE
    AND "userId" IS NULL AND "visitorId" IS NULL
    AND query->>'environment' = 'staging'
    AND query->>'applicationSource' = 'UNKNOWN'
    AND NOT (query ? 'historicalSearchReconciliation')
    AND query->>'operationalSessionId' = '840cdbc1-f09a-4187-bb8b-0b69acaff4fc'
    AND query->>'operationalSessionExpiresAtMs' = '1796120715041'
    AND NULLIF(query->'searchNetwork'->>'ipAddress', '') IS NOT NULL;
  IF target_count <> 1 THEN
    RAISE EXCEPTION 'Android guest singleton guard failed: expected one exact unknown row; got %', target_count;
  END IF;

  SELECT COUNT(*) INTO peers FROM "SearchHistory" WHERE
    id IN ('cmx4ixwh900022dhwnm508bla', 'cmx4jgadb00042dm9zw20x2oo')
    AND type::text = 'HOTEL' AND status::text = 'SUCCESS'
    AND "countAsSearch" = TRUE AND "userId" IS NULL AND "visitorId" IS NULL
    AND query->>'environment' = 'staging'
    AND query->>'applicationSource' = 'ANDROID'
    AND query->>'operationalSessionId' = '840cdbc1-f09a-4187-bb8b-0b69acaff4fc'
    AND query->>'operationalSessionExpiresAtMs' = '1796120715041'
    AND query->'searchNetwork'->>'ipAddress' = (
      SELECT query->'searchNetwork'->>'ipAddress' FROM "SearchHistory"
      WHERE id = 'cmx4itsn000012dhwu2wevbu9'
    );
  IF peers <> 2 THEN
    RAISE EXCEPTION 'Android guest singleton guard failed: expected two verified session peers; got %', peers;
  END IF;

  SELECT COUNT(*) INTO other_sources FROM "SearchHistory"
  WHERE query->>'environment' = 'staging'
    AND query->>'operationalSessionId' = '840cdbc1-f09a-4187-bb8b-0b69acaff4fc'
    AND COALESCE(query->>'applicationSource', '(missing)') NOT IN ('UNKNOWN', 'ANDROID');
  IF other_sources <> 0 THEN
    RAISE EXCEPTION 'Android guest singleton guard failed: conflicting session sources';
  END IF;

  UPDATE "SearchHistory"
  SET query = jsonb_set(query, '{applicationSource}', to_jsonb('ANDROID'::text), true)
    || jsonb_build_object('historicalSearchReconciliation', jsonb_build_object(
      'version', '20261201-android-guest-singleton-v1',
      'originalApplicationSource', 'UNKNOWN',
      'sourceEvidence', 'ANDROID_ONLY_POST_AND_SAME_SIGNED_SESSION_EXPIRY_AND_INGRESS_IP',
      'attributionConfidence', 'CORRELATED_NOT_DEVICE_ATTESTED',
      'countingRule', 'ONE_FAILED_SEARCH_ROW_PRESERVED'
    ))
  WHERE id = 'cmx4itsn000012dhwu2wevbu9'
    AND "requestId" = '88d5803b-03ed-4080-ae28-fd5f29e7f7c6'
    AND query->>'applicationSource' = 'UNKNOWN';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION 'Android guest singleton update did not change one expected row';
  END IF;
END $one_android_guest_search$;
