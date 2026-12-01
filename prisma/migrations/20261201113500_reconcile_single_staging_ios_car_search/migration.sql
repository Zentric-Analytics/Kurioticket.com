-- Reconcile one staging-only iOS Preview car search. The exact iOS
-- KurioticketPreview/CFNetwork POST at this timestamp and two previously
-- server-attributed iOS searches share a consented visitor and trusted IP.
-- The earlier signed session expired before this car search began. This is
-- evidence-correlated transport attribution, NOT iOS device attestation.
-- No account/visitor identity, counting, offers, outcome or provider mutation.
DO $one_ios_car_source$
DECLARE expected_target integer; corroborating integer; conflicting integer; changed integer;
BEGIN
  IF current_database() <> 'kurioticket_web_staging' THEN RETURN; END IF;

  IF EXISTS (SELECT 1 FROM "SearchHistory"
    WHERE id = 'cmx4ndtno006f2hlyi67q4ngb'
      AND query->>'applicationSource' = 'IOS'
      AND query->'historicalSearchReconciliation'->>'version' = '20261201-ios-preview-car-singleton-v1'
  ) THEN RETURN; END IF;

  SELECT COUNT(*) INTO expected_target FROM "SearchHistory"
  WHERE id = 'cmx4ndtno006f2hlyi67q4ngb'
    AND "requestId" = '2cdb0737-045d-415f-a858-4809c3f901ba'
    AND "createdAt" = TIMESTAMP '2026-12-01 12:02:48.036'
    AND type::text = 'CAR' AND status::text = 'SUCCESS'
    AND "resultCount" = 99 AND "countAsSearch" = TRUE
    AND "userId" IS NULL AND "visitorId" IS NOT NULL
    AND query->>'environment' = 'staging'
    AND query->>'applicationSource' = 'UNKNOWN'
    AND NOT (query ? 'historicalSearchReconciliation')
    AND query->>'operationalSessionId' = '20ad2608-de50-4f71-979e-d14abbcd368d'
    AND query->>'operationalSessionExpiresAtMs' = '1796128365336'
    AND NULLIF(query->'searchNetwork'->>'ipAddress', '') IS NOT NULL;
  IF expected_target <> 1 THEN
    RAISE EXCEPTION 'iOS car singleton attribution guard failed: expected one exact source row; got %', expected_target;
  END IF;

  SELECT COUNT(*) INTO corroborating
  FROM "SearchHistory" prior
  JOIN "SearchHistory" target ON target.id = 'cmx4ndtno006f2hlyi67q4ngb'
  WHERE prior.id IN ('cmx4mw4rr00532hlyg2qflohv', 'cmx4n4hxh00602hlyru0sl8zj')
    AND prior."userId" IS NULL AND prior."visitorId" = target."visitorId"
    AND prior."countAsSearch" = TRUE
    AND prior.query->>'environment' = 'staging'
    AND prior.query->>'applicationSource' = 'IOS'
    AND prior.query->'searchNetwork'->>'ipAddress' = target.query->'searchNetwork'->>'ipAddress'
    AND prior.query->>'operationalSessionId' <> target.query->>'operationalSessionId'
    AND prior.query->>'operationalSessionExpiresAtMs' = '1796126414234'
    AND prior."createdAt" >= target."createdAt" - INTERVAL '30 minutes'
    AND prior."createdAt" < target."createdAt"
    AND to_timestamp((prior.query->>'operationalSessionExpiresAtMs')::double precision / 1000.0) < target."createdAt";
  IF corroborating <> 2 THEN
    RAISE EXCEPTION 'iOS car singleton attribution guard failed: expected two prior iOS session peers; got %', corroborating;
  END IF;

  SELECT COUNT(*) INTO conflicting
  FROM "SearchHistory" other
  JOIN "SearchHistory" target ON target.id = 'cmx4ndtno006f2hlyi67q4ngb'
  WHERE other."visitorId" = target."visitorId"
    AND other.query->>'environment' = 'staging'
    AND other."createdAt" BETWEEN target."createdAt" - INTERVAL '30 minutes' AND target."createdAt"
    AND COALESCE(other.query->>'applicationSource', '(missing)') NOT IN ('IOS','UNKNOWN');
  IF conflicting <> 0 THEN
    RAISE EXCEPTION 'iOS car singleton attribution guard failed: conflicting visitor platform evidence';
  END IF;

  UPDATE "SearchHistory"
  SET query = jsonb_set(query, '{applicationSource}', to_jsonb('IOS'::text), true)
    || jsonb_build_object('historicalSearchReconciliation', jsonb_build_object(
      'version', '20261201-ios-preview-car-singleton-v1',
      'originalApplicationSource', 'UNKNOWN',
      'sourceEvidence', 'MATCHED_IOS_PREVIEW_POST_AND_SAME_CONSENTED_VISITOR_TRUSTED_IP_PREVIOUS_IOS_SESSION',
      'attributionConfidence', 'CORRELATED_NOT_CRYPTOGRAPHICALLY_BOUND',
      'countingRule', 'ONE_CAR_SEARCH_ROW_PRESERVED'
    ))
  WHERE id = 'cmx4ndtno006f2hlyi67q4ngb'
    AND "requestId" = '2cdb0737-045d-415f-a858-4809c3f901ba'
    AND query->>'applicationSource' = 'UNKNOWN';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION 'iOS car singleton attribution update did not change one exact row';
  END IF;
END $one_ios_car_source$;
