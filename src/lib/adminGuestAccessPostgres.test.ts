import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getPrisma } from "./prisma";
import { createAccountAnalyticsPreferenceService } from "../services/accountAnalyticsPreferenceCore";
import { createGuestAnalyticsObservationService } from "../services/guestAnalyticsObservationCore";
import { createVisitorIdentityService } from "../services/visitorIdentityCore";
import { lockConsentedVisitor } from "../services/visitorActivityIdentity";
import { prepareOperationalSearchSession, operationalSessionMetadata } from "./operationalSearchSession";
import { guestSessionOwnersSql, type GuestSessionOwner } from "./adminGuestSessionOwnership";
import { visitorFreeAccountAnalyticsWhere } from "./adminAnalyticsVisibility";
import { guestAccessHistorySql, guestLatestRecordedLocationsSql } from "./adminGuestAccessSql";
import { projectGuestAccessLocation, recordedGuestAccessLocation, recordedGuestLocationSummary } from "./guestAccessObservation";
import { createNetworkLocationObservation, createStoredNetworkLocationObservation } from "./networkLocationObservation";
import { operationalGuestDeviceObservation } from "./operationalGuestDeviceObservation";
import { adminIdentityPageSql, adminRegisteredIdentityCountSql, type AdminIdentityDirectoryRow, type AdminIdentityPageRequest, type AdminIdentitySort } from "./adminIdentityDirectory";
import { historyDirectorySql } from "./adminHistoryDirectorySql";
import { guestHandoffOwnershipChangesSql, handoffEvidenceDetailSql, type HandoffCorrelationEvidence } from "../services/adminHandoffEvidence";

test("Device & Access directory keeps Last Seen independent of newer location evidence", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const userId = randomUUID();
  const lastSeenAt = new Date("2026-11-26T11:59:00Z");
  const observedAt = new Date("2026-11-26T12:00:00Z");
  const now = new Date("2026-11-26T12:01:00Z");
  const location = createNetworkLocationObservation({ countryCode: "NG", observedAt: observedAt.toISOString(), source: "edge" });
  assert.ok(location);
  try {
    await db.user.create({ data: { id: userId } });
    await db.accountSession.create({ data: { userId, client: "MOBILE", platform: "android",
      authMethod: "PASSWORD", assuranceLevel: "PRIMARY", sessionVersion: 0,
      createdAt: lastSeenAt, lastSeenAt, expiresAt: new Date(+now + 3_600_000),
      networkLocation: location, networkLocationObservedAt: observedAt } });
    const [row] = await db.$queryRaw<Array<{ id: string; lastSeenAt: Date }>>(historyDirectorySql("devices", {
      range: "today", q: userId, tab: "registered", platform: "android", page: 1,
    }, "staging", now));
    assert.equal(row.id, userId);
    assert.equal(row.lastSeenAt.toISOString(), lastSeenAt.toISOString());
  } finally {
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

/** Disposable CI database only. Proves the actual SQL retains exact record
 * ownership and environment without importing a different search's country. */
test("saved search country reaches access history for the same operational guest only", {skip:!process.env.GUEST_COUNTRY_TEST_DATABASE_URL},async()=>{
  const previous=process.env.DATABASE_URL;
  process.env.DATABASE_URL=process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db=getPrisma();
  const owner=randomUUID(), other=randomUUID();
  const at=new Date("2026-11-26T12:00:00Z");
  const now=new Date(+at+60_000);
  const ids=Array.from({length:6},()=>randomUUID());
  const redirectId=randomUUID();
  type Row={recordId:string|null;guestId:string;guestSource:string;evidence:string;locationLabel:string|null;recordedCountryCode:string|null;deviceLabel:string|null;browser:string|null;os:string|null;total:bigint};
  try {
    const rows=[
      {id:ids[0],session:owner,environment:"staging",source:"WEB",country:"NG"},
      {id:ids[1],session:owner,environment:"staging",source:"WEB",country:"XX"},
      {id:ids[2],session:owner,environment:"production",source:"WEB",country:"GB"},
      {id:ids[3],session:other,environment:"staging",source:"WEB",country:"GB"},
      {id:ids[4],session:owner,environment:"staging",source:"BOT",country:"GB"},
      {id:ids[5],session:owner,environment:"staging",source:"WEB",country:["NG"]},
    ];
    await db.searchHistory.createMany({data:rows.map(r=>({
      id:r.id,type:"CAR" as const,createdAt:at,
      query:{environment:r.environment,operationalSessionId:r.session,applicationSource:r.source,searchNetwork:{countryCode:r.country,ipAddress:"203.0.113.1"}},
    }))});
    await db.redirectLog.create({data:{id:redirectId,type:"CAR",provider:"QA",destinationUrl:"https://example.invalid",userType:"GUEST",sourcePage:"QA",createdAt:at,
      metadata:{environment:"staging",operationalSessionId:owner,applicationSource:"WEB",searchNetwork:{countryCode:"GB"}}}});
    const result=await db.$queryRaw<Row[]>(guestAccessHistorySql(owner,{range:"all",page:1,platform:"all"},"staging",now));
    assert.equal(result.length,4);
    assert.ok(result.every(r=>r.guestId===owner&&Number(r.total)===4));
    const byId=new Map(result.map(r=>[r.recordId,r]));
    assert.equal(recordedGuestAccessLocation(byId.get("search:"+ids[0])!),"Nigeria");
    assert.equal(recordedGuestAccessLocation(byId.get("search:"+ids[1])!),null);
    assert.equal(recordedGuestAccessLocation(byId.get("search:"+ids[5])!),null);
    assert.equal(recordedGuestAccessLocation(byId.get("handoff:"+redirectId)!),null);
    assert.ok(result.every(r=>r.deviceLabel===null&&r.browser===null&&r.os===null));
    assert.ok(!byId.has("search:"+ids[2])&&!byId.has("search:"+ids[3])&&!byId.has("search:"+ids[4]));
    type LocationRow = Row & {at: Date; sortAt: string; guestSource: "consented" | "operational"};
    const locations = await db.$queryRaw<LocationRow[]>(guestLatestRecordedLocationsSql(
      [owner, other], {range:"all",page:2,platform:"all"}, "staging", now));
    assert.equal(locations.length, 2);
    let candidate = locations.find(r => r.guestId === owner);
    let valid = candidate ? recordedGuestLocationSummary(candidate, now) : null;
    // The SQL candidate read deliberately leaves public-address validation to
    // the projection. Seek past malformed records with the same owner cursor.
    while (!valid && candidate?.recordId) {
      const [next]: LocationRow[] = await db.$queryRaw<LocationRow[]>(guestLatestRecordedLocationsSql(
        [owner], {range:"all",page:2,platform:"all"}, "staging", now, "UTC",
        { guestSource: candidate.guestSource, sortAt: candidate.sortAt, recordId: candidate.recordId }));
      if (next) assert.notEqual(next.recordId, candidate.recordId);
      candidate = next;
      valid = candidate ? recordedGuestLocationSummary(candidate, now) : null;
    }
    assert.deepEqual(valid, {label:"Nigeria",at,observedAt:null});
    assert.deepEqual(recordedGuestLocationSummary(locations.find(r=>r.guestId===other)!, now), {label:"United Kingdom",at,observedAt:null});
    const none = await db.$queryRaw(guestLatestRecordedLocationsSql([], {range:"all",page:1}, "staging", now));
    assert.deepEqual(none, []);
    const projections = result.map(row => projectGuestAccessLocation(row, now));
    assert.ok(projections.every(location => !location?.ipReference), "documentation addresses never produce reveal references");
    assert.doesNotMatch(JSON.stringify(projections), /203\.0\.113\.1|ipAddress|recordedSearchIp/);
  } finally {
    await db.redirectLog.deleteMany({where:{id:redirectId}});
    await db.searchHistory.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
    if(previous===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=previous;
  }
});

test("exact consented guest operations and operational continuity share a history without duplicate or borrowed locations", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const visitorId = randomUUID(), other = randomUUID(), session = randomUUID();
  const [searchId, linkedOperation, foreign, wrongEnvironment, withoutLocation, pageId, handoffId, malformed] = Array.from({ length: 8 }, () => randomUUID());
  const at = new Date("2026-12-08T12:00:00.000Z"), now = new Date(+at + 60_000);
  const query = { range: "all", page: 1 } as const;
  const geography = (city: string, subdivisionName: string, secondsAgo: number) => createNetworkLocationObservation({
    city, subdivisionName, countryCode: "NG", source: "edge", observedAt: new Date(+at - secondsAgo * 1000).toISOString(),
  })!;
  const pageObservationTime = new Date(+at - 5000).toISOString();
  const pageNetworkLocation = createStoredNetworkLocationObservation({ publicIp: "2606:4700:4700::1111", countryCode: null,
    observedAt: pageObservationTime, resolvedAt: null, source: null, ingress: "verified-render" });
  assert.ok(pageNetworkLocation);
  const proof = { operationalSessionId: session, operationalSessionExpiresAtMs: +at + 90_000, applicationSource: "WEB", environment: "staging" };
  type Row = { recordId: string; guestId: string; guestSource: "consented" | "operational"; evidence: string;
    networkLocation: unknown; at: Date; total: bigint; sortAt: string };
  try {
    await db.visitor.createMany({ data: [visitorId, other].map(id => ({ id, tokenHash: randomUUID(), consentStatus: "GRANTED" })) });
    await db.searchHistory.createMany({ data: [
      { id: searchId, visitorId, query: { ...proof, networkLocation: geography("Lagos", "Lagos State", 50) } },
      { id: linkedOperation, visitorId: null, query: { ...proof, networkLocation: geography("Ikeja", "Lagos State", 10) } },
      { id: foreign, visitorId: other, query: { environment: "staging", networkLocation: geography("Calabar", "Cross River State", 0) } },
      { id: wrongEnvironment, visitorId, query: { environment: "production", networkLocation: geography("Ibadan", "Oyo State", 0) } },
      { id: withoutLocation, visitorId, query: { ...proof } },
    ].map(row => ({ ...row, type: "HOTEL" as const, createdAt: at })) });
    await db.analyticsEvent.create({ data: { id: pageId, visitorId, type: "PAGE_VIEW", name: "page_viewed", createdAt: new Date(+at - 2500), metadata: {
      environment: "staging", eventId: pageId, transport: "web", platform: "Desktop web (reported)", pageKey: "home",
      guestAccess: { version: 1, networkLocation: pageNetworkLocation },
    } } });
    await db.redirectLog.create({ data: { id: handoffId, visitorId, type: "HOTEL", provider: "QA", destinationUrl: "https://example.invalid", userType: "GUEST", sourcePage: "QA", createdAt: at,
      metadata: { environment: "staging", networkLocation: geography("Abeokuta", "Ogun State", 20) } } });

    const history = await db.$queryRaw<Row[]>(guestAccessHistorySql(visitorId, query, "staging", now));
    const records = new Map(history.map(record => [record.recordId, record]));
    assert.equal(history.length, 4);
    assert.ok(history.every(record => record.guestId === visitorId && Number(record.total) === 4));
    assert.equal(recordedGuestAccessLocation(records.get("search:" + searchId)!), "Nigeria");
    assert.equal(recordedGuestAccessLocation(records.get("search:" + linkedOperation)!), "Nigeria");
    assert.equal(recordedGuestAccessLocation(records.get("handoff:" + handoffId)!), "Nigeria");
    const pageSummary = recordedGuestLocationSummary(records.get("page:" + pageId)!, now);
    assert.equal(pageSummary?.label, null);
    assert.deepEqual(pageSummary?.ipReference, { kind: "guest-page", id: pageId, observedAt: pageObservationTime });
    assert.equal(records.get("search:" + searchId)?.guestSource, "consented");
    assert.equal(records.get("search:" + linkedOperation)?.guestSource, "operational");

    const latest = await db.$queryRaw<Row[]>(guestLatestRecordedLocationsSql([visitorId], query, "staging", now));
    assert.equal(latest.find(record => record.guestSource === "consented")?.recordId, "page:" + pageId,
      "latest location is based on the observed time, even though a different event was recorded later");
    assert.equal(latest.find(record => record.guestSource === "operational")?.recordId, "search:" + linkedOperation);

    await db.searchHistory.create({ data: { id: malformed, visitorId, type: "HOTEL", createdAt: at,
      query: { environment: "staging", networkLocation: { ...geography("Calabar", "Cross River State", 0), city: null } } } });
    const invalidCandidate = (await db.$queryRaw<Row[]>(guestLatestRecordedLocationsSql([visitorId], query, "staging", now)))
      .find(record => record.guestSource === "consented")!;
    assert.equal(invalidCandidate.recordId, "search:" + malformed);
    assert.equal(recordedGuestLocationSummary(invalidCandidate, now), null);
    const [previousLocation] = await db.$queryRaw<Row[]>(guestLatestRecordedLocationsSql([visitorId], query, "staging", now, "UTC", invalidCandidate));
    assert.equal(previousLocation.recordId, "page:" + pageId);

    await db.visitor.update({ where: { id: visitorId }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: now } });
    assert.equal(Number((await db.$queryRaw<Row[]>(guestAccessHistorySql(visitorId, query, "staging", now)))[0].total), 0);
    const retained = await db.$queryRaw<Row[]>(guestAccessHistorySql(session, query, "staging", now));
    assert.deepEqual(new Set(retained.map(record => record.recordId)), new Set(["search:" + linkedOperation, "search:" + searchId, "search:" + withoutLocation]),
      "only independently signed operational records survive withdrawal under the separate operational identity");
  } finally {
    await db.redirectLog.deleteMany({ where: { id: handoffId } });
    await db.analyticsEvent.deleteMany({ where: { id: pageId } });
    await db.searchHistory.deleteMany({ where: { id: { in: [searchId, linkedOperation, foreign, wrongEnvironment, withoutLocation, malformed] } } });
    await db.visitor.deleteMany({ where: { id: { in: [visitorId, other] } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

test("operational device history and platform filters preserve exact observation ownership", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const owner = randomUUID(), other = randomUUID(), handoffId = randomUUID();
  const ids = Array.from({ length: 10 }, () => randomUUID());
  const at = new Date("2026-11-26T12:00:00Z"), now = new Date(+at + 60_000);
  const device = (agent: string) => operationalGuestDeviceObservation(new Request("https://staging.kurioticket.com/api/cars/search", {
    headers: { "user-agent": agent },
  }), { applicationSource: "WEB" }, owner, "staging")!;
  const desktop = device("Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0");
  const mobile = device("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1");
  type Row = { recordId: string | null; guestId: string; platform: string; deviceLabel: string | null; browser: string | null; os: string | null; total: bigint };
  try {
    const samples = [
      { source: "WEB", guestAccess: desktop }, { source: "WEB", guestAccess: mobile },
      { source: "IOS" }, { source: "ANDROID" }, { source: "WEB" },
      { source: "WEB", guestAccess: { ...desktop, version: 2 } },
      { source: "WEB", guestAccess: { ...desktop, platform: "ios" } },
      { source: "WEB", guestAccess: desktop, owner: other },
      { source: "WEB", guestAccess: desktop, environment: "production" },
      { source: "BOT", guestAccess: desktop },
    ];
    await db.searchHistory.createMany({ data: samples.map((sample, index) => ({ id: ids[index], type: "CAR" as const, createdAt: at,
      query: { environment: sample.environment ?? "staging", operationalSessionId: sample.owner ?? owner,
        applicationSource: sample.source, ...(sample.guestAccess ? { guestAccess: sample.guestAccess } : {}),
        searchNetwork: { countryCode: "NG" } },
    })) });
    await db.redirectLog.create({ data: { id: handoffId, type: "CAR", provider: "QA", destinationUrl: "https://example.invalid",
      userType: "GUEST", sourcePage: "QA", createdAt: at,
      metadata: { environment: "staging", operationalSessionId: owner, applicationSource: "WEB", guestAccess: mobile } } });
    const rows = await db.$queryRaw<Row[]>(guestAccessHistorySql(owner, { range: "all", page: 1 }, "staging", now));
    assert.equal(rows.length, 8);
    assert.ok(rows.every(row => row.guestId === owner && Number(row.total) === 8));
    const byId = new Map(rows.map(row => [row.recordId, row]));
    assert.deepEqual([byId.get("search:" + ids[0])?.deviceLabel, byId.get("search:" + ids[0])?.browser], ["Windows computer", "Chrome 140"]);
    assert.deepEqual([byId.get("search:" + ids[1])?.deviceLabel, byId.get("search:" + ids[1])?.browser], ["iPhone", "Safari 18"]);
    for (const [index, os] of [[2, "iOS"], [3, "Android"]] as const) {
      assert.equal(byId.get("search:" + ids[index])?.os, os);
      assert.equal(byId.get("search:" + ids[index])?.deviceLabel, os + " device");
      assert.equal(byId.get("search:" + ids[index])?.browser, null, "native app is not a browser");
    }
    for (const index of [4, 5, 6]) {
      const row = byId.get("search:" + ids[index])!;
      assert.deepEqual([row.platform, row.deviceLabel, row.browser, row.os], ["web", null, null, null]);
    }
    assert.equal(byId.get("handoff:" + handoffId)?.browser, "Safari 18");
    for (const [platform, expected] of [
      ["desktop", ["search:" + ids[0]]], ["mobile", ["search:" + ids[1], "handoff:" + handoffId]],
      ["ios", ["search:" + ids[2]]], ["android", ["search:" + ids[3]]],
    ] as const) {
      const selected = await db.$queryRaw<Row[]>(guestAccessHistorySql(owner, { range: "all", page: 1, platform }, "staging", now));
      assert.deepEqual(selected.map(row => row.recordId).sort(), [...expected].sort());
      assert.ok(selected.every(row => Number(row.total) === expected.length));
    }
  } finally {
    await db.redirectLog.deleteMany({ where: { id: handoffId } });
    await db.searchHistory.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

test("historic exact guest handoffs update only their original directory and access history", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const owner = randomUUID(), observed = randomUUID(), unrelated = randomUUID(), searchId = randomUUID();
  const [historical, conflicting, pending] = Array.from({ length: 3 }, () => randomUUID());
  const requestId = randomUUID(), bindingId = randomUUID();
  const searchAt = new Date("2026-12-05T19:00:00Z"), handoffAt = new Date("2026-12-05T19:50:00Z");
  const now = new Date(+handoffAt + 60_000);
  const searchExpiry = +searchAt + 30 * 60_000, observedExpiry = +handoffAt + 30 * 60_000;
  const metadata = { environment: "staging", applicationSource: "WEB", operationalRequestId: requestId,
    verifiedSearchResult: { version: 1, bindingId, owner: "guest" }, handoffDevice: { version: 1, platform: "mobile" } };
  type Row = { recordId: string | null; platform: string; locationLabel: string | null; total: bigint };
  try {
    await db.searchHistory.create({ data: { id: searchId, requestId, type: "CAR", createdAt: searchAt,
      query: { environment: "staging", applicationSource: "WEB", handoffBindingId: bindingId,
        operationalSessionId: owner, operationalSessionExpiresAtMs: searchExpiry, searchNetwork: { countryCode: "NG" } } } });
    await db.redirectLog.createMany({ data: [
      { id: historical, metadata: { ...metadata, operationalSessionId: observed, operationalSessionExpiresAtMs: observedExpiry } },
      { id: conflicting, metadata: { ...metadata, originatingGuestSessionId: unrelated } },
      { id: pending, metadata: { ...metadata, operationalRequestId: randomUUID(), originatingGuestSessionId: owner,
        operationalSessionId: observed, operationalSessionExpiresAtMs: observedExpiry } },
    ].map(row => ({ ...row, type: "CAR", provider: "QA", destinationUrl: "https://example.invalid", userType: "GUEST",
      sourcePage: "QA", createdAt: handoffAt })) });
    const [exact] = await db.$queryRaw<HandoffCorrelationEvidence[]>(handoffEvidenceDetailSql(historical, "staging"));
    assert.deepEqual(exact, { searchHistoryId: searchId, conflictingEvidence: false, verifiedGuest: true,
      originatingGuestSessionId: owner, suppressObservedGuest: false });
    const [disagreement] = await db.$queryRaw<HandoffCorrelationEvidence[]>(handoffEvidenceDetailSql(conflicting, "staging"));
    assert.deepEqual(disagreement, { searchHistoryId: null, conflictingEvidence: true, verifiedGuest: false,
      originatingGuestSessionId: null, suppressObservedGuest: true });
    const [unresolved] = await db.$queryRaw<HandoffCorrelationEvidence[]>(handoffEvidenceDetailSql(pending, "staging"));
    assert.equal(unresolved.originatingGuestSessionId, null);
    assert.equal(unresolved.suppressObservedGuest, true);
    const accessRows = (id: string) => db.$queryRaw<Row[]>(guestAccessHistorySql(id, { range: "all", page: 1 }, "staging", now));
    const rows = await accessRows(owner);
    assert.deepEqual(rows.map(row => row.recordId), ["handoff:" + historical, "search:" + searchId]);
    assert.ok(rows.every(row => row.total === BigInt(2)));
    assert.equal(rows[0]?.platform, "mobile");
    assert.equal(rows[0]?.locationLabel, null);
    assert.ok((await accessRows(observed)).every(row => row.recordId === null));
    assert.ok((await accessRows(unrelated)).every(row => row.recordId === null));
    const list = async (query: string) => {
      const sql = adminIdentityPageSql({ query, showUsers: false, showGuests: false, showOperationalGuests: true,
        role: "ALL", status: "ALL", environment: "staging", date: "today", now, timeZone: "UTC", limit: 20, offset: 0 });
      assert.ok(sql);
      return db.$queryRaw<AdminIdentityDirectoryRow[]>(sql);
    };
    const [directoryOwner] = await list(owner);
    assert.equal(directoryOwner.id, owner);
    assert.equal(directoryOwner.guestStatus, "INACTIVE");
    assert.deepEqual(directoryOwner.lastSeenAt, handoffAt);
    assert.ok((await list(observed)).every(row => row.id === null));
  } finally {
    await db.redirectLog.deleteMany({ where: { id: { in: [historical, conflicting, pending] } } });
    await db.searchHistory.deleteMany({ where: { id: searchId } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

test("exact anonymous handoffs distinguish retained and unrelated Analytics Visitors", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const originalVisitor = randomUUID(), replacementVisitor = randomUUID(), replacementSession = randomUUID();
  const samples = [
    { searchVisitor: originalVisitor, receiptVisitor: null, keepsVisitor: false },
    { searchVisitor: null, receiptVisitor: replacementVisitor, keepsVisitor: false },
    { searchVisitor: originalVisitor, receiptVisitor: originalVisitor, keepsVisitor: true },
  ].map(sample => ({ ...sample, receipt: randomUUID(), requestId: randomUUID(), bindingId: randomUUID(), session: randomUUID() }));
  const started = new Date("2026-12-05T16:00:00Z"), handedOff = new Date("2026-12-05T16:50:00Z");
  try {
    await db.visitor.createMany({ data: [originalVisitor, replacementVisitor].map(id => ({ id, tokenHash: "synthetic-" + id,
      consentStatus: "GRANTED", firstSeenAt: started, lastSeenAt: handedOff })) });
    for (const sample of samples) {
      const search = await db.searchHistory.create({ data: { requestId: sample.requestId, type: "CAR", visitorId: sample.searchVisitor,
        createdAt: started, query: { environment: "staging", applicationSource: "WEB", handoffBindingId: sample.bindingId,
          operationalSessionId: sample.session, operationalSessionExpiresAtMs: +started + 30 * 60_000 } } });
      await db.redirectLog.create({ data: { id: sample.receipt, type: "CAR", visitorId: sample.receiptVisitor, createdAt: handedOff,
        provider: "QA", destinationUrl: "https://example.invalid", userType: "GUEST", sourcePage: "QA",
        metadata: { environment: "staging", applicationSource: "WEB", operationalRequestId: sample.requestId,
          verifiedSearchResult: { version: 1, bindingId: sample.bindingId, owner: "guest" }, originatingGuestSessionId: sample.session,
          operationalSessionId: replacementSession, operationalSessionExpiresAtMs: +handedOff + 30 * 60_000 } } });
      const [evidence] = await db.$queryRaw<HandoffCorrelationEvidence[]>(handoffEvidenceDetailSql(sample.receipt, "staging"));
      assert.equal(evidence.searchHistoryId, search.id);
      assert.equal(evidence.originatingGuestSessionId, sample.keepsVisitor ? null : sample.session);
      assert.equal(evidence.suppressObservedGuest, false);
      const access = await db.$queryRaw<Array<{ recordId: string | null }>>(guestAccessHistorySql(sample.session,
        { range: "all", page: 1 }, "staging", new Date(+handedOff + 60_000)));
      assert.equal(access.some(row => row.recordId === "handoff:" + sample.receipt), !sample.keepsVisitor);
      if (!sample.keepsVisitor) {
        const [owner] = await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql("staging", { sessionId: sample.session }));
        assert.equal(owner.canonicalVisitorId, null);
        assert.deepEqual(owner.firstSeenAt, started);
        assert.deepEqual(owner.lastSeenAt, handedOff);
        assert.equal(owner.expiresAtMs, BigInt(+started + 30 * 60_000));
      }
    }
    const affected = (id: string) => db.$queryRaw<Array<{ id: string; originId: string | null }>>(
      guestHandoffOwnershipChangesSql([], "staging", { gte: started, lte: handedOff }, { kind: "guest", id }));
    assert.deepEqual(await affected(replacementVisitor), [{ id: samples[1].receipt, originId: samples[1].session }]);
    assert.deepEqual(await affected(originalVisitor), []);
    const associated = await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql("staging", { visitorId: originalVisitor }));
    assert.ok(associated.some(row => row.id === samples[0].session && row.hasOperational && row.canonicalVisitorId === null),
      "Visitor-scoped ownership retains the exact origin even without a matching observed session");
    assert.ok(associated.some(row => row.id === samples[2].session && row.canonicalVisitorId === originalVisitor),
      "the same eligible Visitor remains canonical when recorded on both the search and handoff");
  } finally {
    await db.redirectLog.deleteMany({ where: { id: { in: samples.map(sample => sample.receipt) } } });
    await db.searchHistory.deleteMany({ where: { requestId: { in: samples.map(sample => sample.requestId) } } });
    await db.visitor.deleteMany({ where: { id: { in: [originalVisitor, replacementVisitor] } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

test("directory PostgreSQL pages retain mixed identity ordering and independent totals on empty pages", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const prefix = randomUUID().slice(0, 8);
  const identityId = (index: number) => `${prefix}-${index.toString(16).padStart(4, "0")}-4abc-8def-${index.toString(16).padStart(12, "0")}`;
  const users = Array.from({ length: 7 }, (_, index) => identityId(index));
  const visitors = Array.from({ length: 12 }, (_, index) => identityId(20 + index));
  const operational = Array.from({ length: 9 }, (_, index) => identityId(50 + index));
  const excludedOperational = Array.from({ length: 3 }, (_, index) => identityId(70 + index));
  const searchIds: string[] = [], redirectIds: string[] = [];
  const now = new Date("2040-06-15T12:00:00.000Z");
  const joinedAt = new Date("2040-06-15T10:00:00.000Z");
  const lastSeenAt = new Date("2040-06-15T11:00:00.000Z");
  const oldJoinedAt = new Date("2040-06-14T10:00:00.000Z");
  const names = ["Alpha account", "Zulu account", "Guest visitor", "Beta account", "Alpha account", "Zebra account", "No observation"];
  type ExpectedIdentity = { id: string; kind: "user" | "guest"; joinedAt: Date; lastSeenAt: Date | null; displayName: string };
  const expected: ExpectedIdentity[] = [
    ...users.map((id, index) => ({ id, kind: "user" as const, joinedAt, lastSeenAt: index === 6 ? null : lastSeenAt, displayName: names[index] })),
    ...visitors.slice(0, 8).map(id => ({ id, kind: "guest" as const, joinedAt, lastSeenAt, displayName: "Guest visitor" })),
    ...operational.map((id, index) => ({ id, kind: "guest" as const, joinedAt: index < 2 ? oldJoinedAt : joinedAt, lastSeenAt, displayName: "Guest visitor" })),
  ];
  const request: AdminIdentityPageRequest = {
    query: prefix, role: "ALL", status: "ALL", showUsers: true, showGuests: true, showOperationalGuests: true,
    withOperationalSummary: true, environment: "staging", date: "today", now, timeZone: "UTC", limit: 20, offset: 0,
  };
  // Use ordinary string ordering for these ASCII fixture values, independently
  // of PostgreSQL's UNION and page implementation.
  const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const compare = (sort: AdminIdentitySort) => (a: ExpectedIdentity, b: ExpectedIdentity): number => {
    if (sort === "oldest") return +a.joinedAt - +b.joinedAt || compareText(a.kind, b.kind) || compareText(a.id, b.id);
    const primary = sort === "newest"
      ? a.lastSeenAt === null ? b.lastSeenAt === null ? 0 : 1 : b.lastSeenAt === null ? -1 : +b.lastSeenAt - +a.lastSeenAt
      : compareText(a.displayName.toLowerCase(), b.displayName.toLowerCase()) * (sort === "name_desc" ? -1 : 1);
    return primary || +b.joinedAt - +a.joinedAt || compareText(a.kind, b.kind) || compareText(b.id, a.id);
  };
  try {
    // Other files use the same disposable CI database. One repeatable-read
    // snapshot plus baseline deltas keeps their fixtures out of these totals.
    await db.$transaction(async tx => {
      const read = (overrides: Partial<AdminIdentityPageRequest> = {}) => {
        const sql = adminIdentityPageSql({ ...request, ...overrides });
        assert.ok(sql);
        return tx.$queryRaw<AdminIdentityDirectoryRow[]>(sql);
      };
      const [baseline] = await read();
      assert.equal(baseline.id, null);
      assert.equal(baseline.operationalGuestCount, BigInt(0));
      await tx.user.createMany({ data: users.map((id, index) => ({ id, name: names[index], createdAt: joinedAt })) });
      await tx.visitor.createMany({ data: visitors.map((id, index) => ({
        id, tokenHash: "directory-qa-" + id, firstSeenAt: joinedAt, lastSeenAt,
        consentStatus: index === 8 ? "WITHDRAWN" as const : "GRANTED" as const,
        trackingDisabledAt: index === 9 ? joinedAt : null,
        currentUserId: index === 10 ? users[0] : null,
      })) });
      await tx.visitorIdentityLink.create({ data: { visitorId: visitors[11], userId: users[0], source: "SIGN_IN" } });
      const searches = [
        ...users.slice(0, 6).map(userId => ({ userId, visitorId: null, at: lastSeenAt, environment: "staging", session: undefined })),
        ...operational.flatMap((session, index) => [
          { userId: null, visitorId: null, at: index < 2 ? oldJoinedAt : joinedAt, environment: "staging", session },
          ...(index === 0 ? [] : [{ userId: null, visitorId: null, at: lastSeenAt, environment: "staging", session }]),
        ]),
        { userId: null, visitorId: null, at: lastSeenAt, environment: "production", session: excludedOperational[0] },
        { userId: users[0], visitorId: null, at: lastSeenAt, environment: "staging", session: excludedOperational[1] },
        { userId: null, visitorId: visitors[0], at: lastSeenAt, environment: "staging", session: excludedOperational[2] },
        { userId: null, visitorId: null, at: lastSeenAt, environment: "staging", session: "invalid-" + prefix },
        // A newer observation from the other environment must not change a
        // valid staging session's position or its first-recorded date.
        { userId: null, visitorId: null, at: new Date(+now - 1_000), environment: "production", session: operational[0] },
      ];
      await tx.searchHistory.createMany({ data: searches.map(row => {
        const id = randomUUID(); searchIds.push(id);
        return { id, type: "CAR" as const, userId: row.userId, visitorId: row.visitorId, createdAt: row.at,
          query: { environment: row.environment, ...(row.session ? { operationalSessionId: row.session, operationalSessionExpiresAtMs: +now + 60_000 } : {}) } };
      }) });
      const handoffId = randomUUID(); redirectIds.push(handoffId);
      await tx.redirectLog.create({ data: { id: handoffId, type: "CAR", provider: "QA", destinationUrl: "https://example.invalid",
        userType: "GUEST", sourcePage: "QA", createdAt: lastSeenAt,
        metadata: { environment: "staging", operationalSessionId: operational[0], operationalSessionExpiresAtMs: +now + 60_000 } } });
      const assertTotals = (rows: AdminIdentityDirectoryRow[], scoped = BigInt(9)) => {
        assert.ok(rows.length > 0, "summary survives even when no identity matches");
        for (const row of rows) {
          assert.equal(row.operationalGuestCount, scoped);
          assert.equal(row.operationalAllTimeCount, baseline.operationalAllTimeCount + BigInt(9));
          assert.equal(row.operationalNewCount, baseline.operationalNewCount + BigInt(7));
        }
      };
      for (const sort of ["newest", "oldest", "name_asc", "name_desc"] as const) {
        const ordered = [...expected].sort(compare(sort));
        const first = await read({ sort });
        const second = await read({ sort, offset: 20 });
        assert.equal(first.length, 20, sort);
        assert.equal(second.length, 4, sort);
        assert.deepEqual([...first, ...second].map(row => [row.kind, row.id]), ordered.map(row => [row.kind, row.id]), sort);
        assert.equal(new Set([...first, ...second].map(row => row.id)).size, 24, sort);
        assertTotals(first); assertTotals(second);
        for (const row of [...first, ...second]) {
          const identity = expected.find(candidate => candidate.id === row.id)!;
          assert.equal(row.lastSeenAt?.toISOString() ?? null, identity.lastSeenAt?.toISOString() ?? null);
        }
      }
      const beyond = await read({ offset: 40 });
      assert.deepEqual(beyond.map(row => [row.kind, row.id, row.firstSeenAt, row.lastSeenAt, row.guestSource, row.guestStatus]), [[null, null, null, null, null, null]]);
      assertTotals(beyond);
      const empty = await read({ query: prefix + "-no-match" });
      assert.deepEqual(empty.map(row => [row.kind, row.id]), [[null, null]]);
      assertTotals(empty, BigInt(0));
      const summaryOnly = await read({ showUsers: false, showGuests: false, showOperationalGuests: false, offset: 40 });
      assert.deepEqual(summaryOnly.map(row => [row.kind, row.id]), [[null, null]]);
      assertTotals(summaryOnly);
    }, { isolationLevel: "RepeatableRead", timeout: 30_000 });
  } finally {
    await db.redirectLog.deleteMany({ where: { id: { in: redirectIds } } });
    await db.searchHistory.deleteMany({ where: { id: { in: searchIds } } });
    await db.visitor.deleteMany({ where: { id: { in: visitors } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

test("registered directory dates and Last Seen respect Visitor withdrawal in PostgreSQL", {
  skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL,
}, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const userId = randomUUID(), visitorId = randomUUID();
  const at = new Date("2026-11-26T12:00:00Z");
  const now = new Date(+at + 60_000);
  const request = {
    query: userId, role: "ALL", status: "ACTIVE", showUsers: true, showGuests: false,
    limit: 20, offset: 0, date: "today", environment: "staging", timeZone: "UTC", now,
  } satisfies AdminIdentityPageRequest;
  const snapshot = async (input = request) => {
    const [counts, rows] = await db.$transaction([
      db.$queryRaw<{ count: bigint }[]>(adminRegisteredIdentityCountSql(input)),
      db.$queryRaw<AdminIdentityDirectoryRow[]>(adminIdentityPageSql(input)!),
    ]);
    assert.equal(Number(counts[0].count), rows.length);
    return rows;
  };
  try {
    await db.user.create({ data: { id: userId, email: userId + "@example.invalid", emailVerified: at,
      createdAt: new Date("2026-10-01T00:00:00Z"), status: "ACTIVE" } });
    await db.visitor.create({ data: { id: visitorId, tokenHash: randomUUID(), currentUserId: userId,
      consentStatus: "GRANTED", identityLinks: { create: { userId, source: "SIGN_IN" } } } });
    await db.analyticsEvent.create({ data: { userId, visitorId, createdAt: at, type: "SHARE", name: "share_link_copied",
      metadata: { environment: "staging", recordPurpose: "optional_analytics" } } });
    assert.equal((await snapshot())[0].lastSeenAt?.getTime(), +at);
    await db.visitor.update({ where: { id: visitorId }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: now } });
    assert.deepEqual(await snapshot(), []);
    const after = await db.$queryRaw<AdminIdentityDirectoryRow[]>(adminIdentityPageSql({ ...request, date: "all" })!);
    assert.equal(after[0].lastSeenAt, null);
    assert.equal(await db.analyticsEvent.count({ where: { visitorId } }), 1);
    const essentialAt = new Date(+at - 1000);
    await db.analyticsEvent.createMany({ data: [
      { userId, createdAt: essentialAt, type: "SAVE", name: "saved_item_confirmed", metadata: { environment: "staging" } },
      { userId, createdAt: at, type: "SAVE", name: "local_saved", metadata: { environment: "staging" } },
      { userId, createdAt: at, type: "SAVE", name: "saved_item_confirmed", metadata: { environment: "staging", recordPurpose: "optional_analytics" } },
      { userId, createdAt: at, type: "SAVE", name: "saved_item_confirmed", metadata: { environment: "production" } },
    ] });
    assert.equal((await snapshot())[0].lastSeenAt?.getTime(), +essentialAt);
    const visitorFree = await db.analyticsEvent.findMany({ where: { userId, AND: [
      visitorFreeAccountAnalyticsWhere(), { metadata: { path: ["environment"], equals: "staging" } },
    ] } });
    assert.equal(visitorFree.length, 1);
    assert.equal(visitorFree[0].name, "saved_item_confirmed");
  } finally {
    await db.analyticsEvent.deleteMany({ where: { userId } });
    await db.visitor.deleteMany({ where: { id: visitorId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});


test("consent transition reconciles only exact signed guest sessions and preserves operational history after withdrawal", {
  skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL,
}, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const session = randomUUID(), visitor = randomUUID(), otherVisitor = randomUUID();
  const otherSession = randomUUID(), conflictSession = randomUUID();
  const before = randomUUID(), after = randomUUID(), crossEnv = randomUUID(), unrelated = randomUUID();
  const conflictBefore = randomUUID(), conflictA = randomUUID(), conflictB = randomUUID(), handoff = randomUUID();
  const at = new Date("2026-11-26T12:00:00Z"), now = new Date(+at + 60_000);
  const metadata = (id: string, environment = "staging") => ({
    environment, operationalSessionId: id, operationalSessionExpiresAtMs: +at + 600_000, applicationSource: "WEB",
  });
  const owner = async (id: string) => (await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql("staging", { sessionId: id })))[0];
  const access = async (id: string) => db.$queryRaw<Array<{ recordId: string | null; total: bigint }>>(guestAccessHistorySql(id, { range: "all", page: 1 }, "staging", now));
  try {
    await db.visitor.createMany({ data: [visitor, otherVisitor].map(id => ({
      id, tokenHash: randomUUID(), consentStatus: "GRANTED" as const, firstSeenAt: at, lastSeenAt: at,
    })) });
    await db.searchHistory.createMany({ data: [
      { id: before, type: "CAR", createdAt: at, query: { ...metadata(session), analyticsRefusalObserved: true } },
      { id: after, type: "CAR", visitorId: visitor, createdAt: new Date(+at + 1_000), query: metadata(session) },
      { id: crossEnv, type: "CAR", visitorId: otherVisitor, createdAt: at, query: metadata(session, "production") },
      { id: unrelated, type: "CAR", createdAt: at, query: metadata(otherSession) },
      { id: conflictBefore, type: "CAR", createdAt: at, query: metadata(conflictSession) },
      { id: conflictA, type: "CAR", visitorId: visitor, createdAt: at, query: metadata(conflictSession) },
      { id: conflictB, type: "CAR", visitorId: otherVisitor, createdAt: at, query: metadata(conflictSession) },
    ] });
    await db.redirectLog.create({ data: { id: handoff, type: "CAR", visitorId: visitor, provider: "QA",
      destinationUrl: "https://example.invalid", userType: "guest", sourcePage: "QA", createdAt: new Date(+at + 2_000), metadata: metadata(session) } });
    assert.equal((await owner(session)).canonicalVisitorId, visitor);
    assert.equal((await owner(conflictSession)).canonicalVisitorId, null);
    assert.equal((await owner(otherSession)).canonicalVisitorId, null);
    assert.equal((await access(session))[0].total, BigInt(0), "reconciled operation is shown once under its current visitor");
    assert.ok((await access(visitor)).some(row => row.recordId === "search:" + before));
    await db.visitor.update({ where: { id: visitor }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: now } });
    assert.equal((await owner(session)).canonicalVisitorId, null);
    assert.equal((await owner(session)).hasOperational, true);
    assert.equal((await access(visitor))[0].total, BigInt(0), "retired Visitor ID has no operational fallback");
    assert.deepEqual((await access(session)).map(row => row.recordId).sort(), ["search:" + before, "search:" + after, "handoff:" + handoff].sort());
  } finally {
    await db.redirectLog.deleteMany({ where: { id: handoff } });
    await db.searchHistory.deleteMany({ where: { id: { in: [before, after, crossEnv, unrelated, conflictBefore, conflictA, conflictB] } } });
    await db.visitor.deleteMany({ where: { id: { in: [visitor, otherVisitor] } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});


test("account-wide Analytics revocation serializes with all device credentials and preserves essential work", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const userId = randomUUID(), otherId = randomUUID(), searchId = randomUUID();
  const visitors: string[] = [];
  const preference = createAccountAnalyticsPreferenceService(() => db);
  const identity = createVisitorIdentityService(() => db);
  try {
    await db.user.createMany({ data: [userId, otherId].map(id => ({ id, email: id + "@qa.invalid", emailVerified: new Date() })) });
    assert.deepEqual(await preference.readAccountAnalyticsPreference(userId), {
      accountId: userId, choice: null, revision: 0, updatedAt: null, everGranted: false,
    });
    const accepted = await preference.setAccountAnalyticsPreference(userId, 0, "granted");
    assert.equal(accepted.status, "ok");
    assert.equal((await preference.setAccountAnalyticsPreference(otherId, 0, "granted")).status, "ok");
    const credentials = [];
    for (const platform of ["web", "android", "ios"]) {
      const issued = await identity.registerAnalyticsVisitor({ userId, policyVersion: "qa-" + platform });
      visitors.push(issued.id); credentials.push(issued);
      assert.equal(await identity.resolveConsentedVisitorId(issued.token, userId), issued.id);
    }
    const independent = await identity.registerAnalyticsVisitor({ userId: otherId });
    visitors.push(independent.id);
    const declined = await preference.setAccountAnalyticsPreference(userId, 1, "declined");
    assert.equal(declined.status, "ok");
    assert.equal((await preference.readAccountAnalyticsPreference(userId))?.choice, "declined");
    assert.equal((await preference.setAccountAnalyticsPreference(userId, 1, "granted")).status, "conflict");
    for (const credential of credentials) {
      assert.equal(await identity.resolveConsentedVisitorId(credential.token, userId), null);
      assert.equal(await db.$transaction(tx => lockConsentedVisitor(tx, credential.id, userId)), false);
      assert.equal((await db.visitor.findUniqueOrThrow({ where: { id: credential.id } })).consentStatus, "WITHDRAWN");
      await assert.rejects(identity.registerAnalyticsVisitor({ userId, token: credential.token }));
    }
    await assert.rejects(identity.registerAnalyticsVisitor({ userId }));
    assert.equal(await identity.resolveConsentedVisitorId(independent.token, otherId), independent.id);
    await db.searchHistory.create({ data: { id: searchId, userId, type: "CAR", query: { environment: "staging" } } });
    assert.equal((await db.searchHistory.findUniqueOrThrow({ where: { id: searchId } })).visitorId, null);
    assert.equal((await preference.setAccountAnalyticsPreference(userId, 2, "granted")).status, "ok");
    const fresh = await identity.registerAnalyticsVisitor({ userId, token: credentials[0].token });
    visitors.push(fresh.id);
    assert.notEqual(fresh.id, credentials[0].id);
    assert.equal((await db.visitor.findUniqueOrThrow({ where: { id: credentials[0].id } })).consentStatus, "WITHDRAWN");
  } finally {
    await db.searchHistory.deleteMany({ where: { id: searchId } });
    await db.visitor.deleteMany({ where: { id: { in: visitors } } });
    await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
  }
});

test("guest choice requires an existing signed anonymous operation and expires with retained source", { skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL }, async () => {
  const saved = { DATABASE_URL: process.env.DATABASE_URL, AUTH_SECRET: process.env.AUTH_SECRET, NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL };
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  process.env.AUTH_SECRET = "q".repeat(48);
  process.env.NEXT_PUBLIC_APP_URL = "https://staging.kurioticket.com";
  const db = getPrisma();
  const record = createGuestAnalyticsObservationService(() => db);
  const identity = createVisitorIdentityService(() => db);
  const source = randomUUID();
  const visitors: string[] = [];
  try {
    const origin = "https://staging.kurioticket.com";
    const request = (cookie: string) => new Request(origin + "/api/identity/guest-consent", { method: "POST", headers: { origin, "sec-fetch-site": "same-origin", cookie } });
    const prepared = prepareOperationalSearchSession(request(""), Date.now(), "staging")!;
    const cookie = "kt_search_session=" + prepared.credential;
    const key = { environment: "staging", sessionId: prepared.reference.id };
    assert.equal(await record(request("kt_analytics_denied=1"), "declined"), false);
    assert.equal(await record(request(cookie + "; kt_analytics_denied=1"), "declined"), false, "no standalone observation before a search");
    await db.searchHistory.create({ data: { id: source, type: "CAR", query: {
      environment: "staging", applicationSource: "WEB", ...operationalSessionMetadata(prepared.reference),
    } } });
    assert.equal(await record(request(cookie + "; kt_analytics_denied=1"), "declined"), true);
    assert.equal((await db.guestAnalyticsObservation.findUniqueOrThrow({ where: { environment_sessionId: key } })).choice, "declined");
    assert.equal(await record(request(cookie), "granted"), false, "no acceptance without a verified visitor grant");
    const visitor = await identity.registerAnalyticsVisitor({});
    visitors.push(visitor.id);
    assert.equal(await record(request(cookie + "; kt_visitor=" + visitor.token), "granted"), true);
    assert.equal((await db.guestAnalyticsObservation.findUniqueOrThrow({ where: { environment_sessionId: key } })).choice, "accepted");
    await identity.withdrawAnalyticsConsent(visitor.token);
    assert.equal(await record(request(cookie + "; kt_analytics_denied=1"), "declined"), true);
    assert.equal((await db.guestAnalyticsObservation.findUniqueOrThrow({ where: { environment_sessionId: key } })).choice, "withdrawn");
    await db.searchHistory.delete({ where: { id: source } });
    assert.equal(await db.guestAnalyticsObservation.findUnique({ where: { environment_sessionId: key } }), null);
  } finally {
    await db.searchHistory.deleteMany({ where: { id: source } });
    await db.visitor.deleteMany({ where: { id: { in: visitors } } });
    await db.$disconnect();
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
