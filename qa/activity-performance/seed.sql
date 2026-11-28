-- Apply repository migrations to a newly created loopback disposable PostgreSQL
-- database named kurioticket_activity_qa_bench_v2 before running this seed.
\set ON_ERROR_STOP 1
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'kurioticket_activity_qa_bench_v2'
     OR EXISTS (SELECT 1 FROM "User") OR EXISTS (SELECT 1 FROM "Visitor")
     OR EXISTS (SELECT 1 FROM "AnalyticsEvent") OR EXISTS (SELECT 1 FROM "SearchHistory") THEN
    RAISE EXCEPTION 'Use the empty disposable activity benchmark database';
  END IF;
END $$;
INSERT INTO "User" (id,email,name,"createdAt","updatedAt","emailVerified",role,status)
SELECT 'qa-v2-user-'||i, 'benchmark-'||i||'@example.test', 'Fixture account '||i, '2026-01-01','2026-01-01',
       CASE WHEN i=191 THEN NULL ELSE '2026-01-01'::timestamp END,
       CASE WHEN i=0 THEN 'ADMIN'::"UserRole" ELSE 'USER'::"UserRole" END,
       CASE WHEN i=190 THEN 'SUSPENDED'::"UserStatus" ELSE 'ACTIVE'::"UserStatus" END
FROM generate_series(0,191) i;
INSERT INTO "Visitor" (id,"tokenHash","currentUserId","consentStatus","trackingDisabledAt","firstSeenAt","lastSeenAt")
SELECT 'qa-v2-visitor-'||i, md5('v2-fixture-token-'||i),
       CASE WHEN i<192 THEN 'qa-v2-user-'||i WHEN i>=264 THEN 'qa-v2-user-'||(i-264) END,
       CASE WHEN i BETWEEN 256 AND 263 THEN 'WITHDRAWN'::"VisitorConsentStatus" ELSE 'GRANTED'::"VisitorConsentStatus" END,
       CASE WHEN i BETWEEN 256 AND 263 THEN '2026-11-20'::timestamp END, '2026-01-01','2026-11-26'
FROM generate_series(0,271) i;
INSERT INTO "VisitorIdentityLink" (id,"userId","visitorId",source,"linkedAt")
SELECT 'qa-v2-link-'||i, v."currentUserId", v.id, 'ACCOUNT_API','2026-02-01'
FROM generate_series(0,271) i JOIN "Visitor" v ON v.id='qa-v2-visitor-'||i WHERE v."currentUserId" IS NOT NULL;
INSERT INTO "VisitorIdentityLink" (id,"userId","visitorId",source,"linkedAt")
SELECT 'qa-v2-conflict-link-'||i, 'qa-v2-user-'||(i-254), 'qa-v2-visitor-'||i,'ACCOUNT_API','2026-02-02'
FROM generate_series(264,271) i;
WITH seeded AS (
  SELECT g,CASE WHEN g>108000 THEN 0 ELSE g%272 END AS v FROM generate_series(1,120000) g
)
INSERT INTO "AnalyticsEvent" (id,"userId","visitorId",type,name,metadata,"createdAt")
SELECT 'qa-v2-page-'||g,
 CASE WHEN g%11=0 THEN NULL WHEN g%239=0 THEN 'qa-v2-user-19' ELSE visitor."currentUserId" END,
 visitor.id,'PAGE_VIEW','page_viewed',
 jsonb_build_object('environment',CASE WHEN g%13=0 THEN 'staging' ELSE 'production' END,
 'pageKey',CASE WHEN g%223=0 THEN 'corrupt-old-key' WHEN g%3=0 THEN 'flight_results' ELSE 'faq' END,
 'eventId',(md5('page-fixture-'||g)::uuid)::text,
 'transport',CASE WHEN g%4 IN (0,1) THEN 'web' ELSE 'native' END,
 'platform',(ARRAY['Desktop web (reported)','Mobile web (reported)','iOS app (reported)','Android app (reported)'])[1+(g%4)],
 'interface','customer','originalIdentity',CASE WHEN visitor."currentUserId" IS NULL OR g%11=0 THEN 'guest' ELSE 'registered' END),
 timestamp '2026-11-26 18:00:00' - g/4 * interval '1 minute'
FROM seeded JOIN "Visitor" visitor ON visitor.id='qa-v2-visitor-'||v;
WITH seeded AS (
  SELECT g, CASE WHEN g>15000 THEN 0 ELSE g%272 END AS v FROM generate_series(1,18000) g
)
INSERT INTO "SearchHistory" (id,"userId","visitorId","requestId",type,origin,destination,query,"resultCount",status,"createdAt")
SELECT 'qa-v2-search-'||g, visitor."currentUserId", visitor.id,
 (md5('search-fixture-'||g)::uuid)::text, ((ARRAY['FLIGHT','HOTEL','CAR','PACKAGE'])[1+g%4])::"SearchType", 'AAA','BBB',
 jsonb_build_object('environment',CASE WHEN g%17=0 THEN 'staging' ELSE 'production' END,'applicationSource','WEB'),
 5+g%100, 'SUCCESS', timestamp '2026-11-26 18:00:00' - g/4 * interval '2 minutes'
FROM seeded JOIN "Visitor" visitor ON visitor.id='qa-v2-visitor-'||v;
INSERT INTO "SearchJourney" (id,"visitorId","startedAt","lastActivityAt")
SELECT 'qa-v2-journey-'||g,search."visitorId",search."createdAt",search."createdAt" FROM generate_series(1,18000) g
JOIN "SearchHistory" search ON search.id='qa-v2-search-'||g WHERE g%4=0;
INSERT INTO "JourneyEvent" (id,"journeyId",type,"eventKey",product,"searchHistoryId",metadata,"createdAt")
SELECT 'qa-v2-step-'||g||'-'||s, journey.id,
 CASE WHEN s=0 THEN 'SEARCH_COMPLETED'::"JourneyEventType" ELSE 'RESULTS_VIEWED'::"JourneyEventType" END,
 'qa-v2-step-key-'||g||'-'||s, search.type, search.id, search.query, search."createdAt" + s * interval '1 second'
FROM generate_series(1,18000) g CROSS JOIN generate_series(0,1) s JOIN "SearchHistory" search ON search.id='qa-v2-search-'||g
JOIN "SearchJourney" journey ON journey.id='qa-v2-journey-'||g;
WITH seeded AS (SELECT g,CASE WHEN g>3500 THEN 0 ELSE g%272 END AS v FROM generate_series(1,4000) g)
INSERT INTO "RedirectLog" (id,"userId","visitorId",type,provider,route,"destinationUrl","userType","sourcePage",metadata,"createdAt")
SELECT 'qa-v2-handoff-'||g,visitor."currentUserId",visitor.id,'FLIGHT','Fixture provider','AAA → BBB',
 'https://supplier.example.test/fixture',CASE WHEN visitor."currentUserId" IS NULL THEN 'guest' ELSE 'registered' END,
 '/flights/results',jsonb_build_object('environment',CASE WHEN g%31=0 THEN 'staging' ELSE 'production' END),
 timestamp '2026-11-26 18:00:00' - g/4 * interval '4 minutes'
FROM seeded JOIN "Visitor" visitor ON visitor.id='qa-v2-visitor-'||v;
WITH seeded AS (SELECT g,CASE WHEN g>9000 THEN 0 ELSE g%272 END AS v FROM generate_series(1,12000) g)
INSERT INTO "AnalyticsEvent" (id,"userId","visitorId",type,name,metadata,"createdAt")
SELECT 'qa-v2-other-'||g,visitor."currentUserId",CASE WHEN g%7=0 AND visitor."currentUserId" IS NOT NULL THEN NULL ELSE visitor.id END,
 CASE WHEN g%7=0 AND visitor."currentUserId" IS NOT NULL THEN 'SAVE'::"AnalyticsEventType" ELSE 'SHARE'::"AnalyticsEventType" END,
 CASE WHEN g%7=0 AND visitor."currentUserId" IS NOT NULL THEN 'saved_item_confirmed' ELSE 'share_link_copied' END,
 jsonb_build_object('environment',CASE WHEN g%37=0 THEN 'staging' ELSE 'production' END,
 'recordPurpose',CASE WHEN g%7=0 AND visitor."currentUserId" IS NOT NULL THEN 'essential_account_audit' ELSE 'optional_analytics' END,
 'eventId',(md5('other-fixture-'||g)::uuid)::text,'interface','customer','outcome','confirmed','product','FLIGHT'),
 timestamp '2026-11-26 18:00:00' - g/4 * interval '3 minutes'
FROM seeded JOIN "Visitor" visitor ON visitor.id='qa-v2-visitor-'||v;
INSERT INTO "AdminAuditLog" (id,"adminUserId","adminEmail",action,"targetType","targetId",metadata,"createdAt")
SELECT 'qa-v2-audit-'||g,'qa-v2-user-0','benchmark-0@example.test','USER_SUSPENDED','User','qa-v2-user-'||(1+g%180),
 jsonb_build_object('environment',CASE WHEN g%51=0 THEN 'staging' ELSE 'production' END),
 timestamp '2026-11-26 18:00:00' - g * interval '11 minutes'
FROM generate_series(1,1000) g;
COMMIT;
VACUUM (ANALYZE);
