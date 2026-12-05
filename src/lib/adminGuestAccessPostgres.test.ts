import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { associateCanonicalGuestVisitor } from "../services/guestIdentityAssociation";
import { guestCredentialHash, createGuestIdentityCore } from "../services/guestIdentityCore";
import { renewActiveGuestCredential } from "../services/guestIdentityRenewal";
import { runGuestIdentityCleanup } from "../services/guestIdentityCleanup";
import { getPrisma } from "./prisma";
import { createAccountAnalyticsPreferenceService } from "../services/accountAnalyticsPreferenceCore";
import { createGuestAnalyticsObservationService } from "../services/guestAnalyticsObservationCore";
import { createVisitorIdentityService } from "../services/visitorIdentityCore";
import { lockConsentedVisitor } from "../services/visitorActivityIdentity";
import { prepareOperationalSearchSession, operationalSessionMetadata } from "./operationalSearchSession";
import { guestSessionOwnersSql, type GuestSessionOwner } from "./adminGuestSessionOwnership";
import { visitorFreeAccountAnalyticsWhere } from "./adminAnalyticsVisibility";
import { guestAccessHistorySql, guestLatestRecordedLocationsSql } from "./adminGuestAccessSql";
import { recordedGuestAccessLocation, recordedGuestLocationSummary } from "./guestAccessObservation";
import { operationalGuestDeviceObservation } from "./operationalGuestDeviceObservation";
import { adminIdentityPageSql, adminRegisteredIdentityCountSql, type AdminIdentityDirectoryRow, type AdminIdentityPageRequest, type AdminIdentitySort } from "./adminIdentityDirectory";
import { guestHandoffOwnershipChangesSql, handoffEvidenceDetailSql, type HandoffCorrelationEvidence } from "../services/adminHandoffEvidence";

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
    const locations = await db.$queryRaw<Array<Row & {at: Date}>>(guestLatestRecordedLocationsSql(
      [owner, other], {range:"all",page:2,platform:"all"}, "staging", now));
    assert.equal(locations.length, 2);
    assert.deepEqual(recordedGuestLocationSummary(locations.find(r=>r.guestId===owner)!, now), {label:"Nigeria",at});
    assert.deepEqual(recordedGuestLocationSummary(locations.find(r=>r.guestId===other)!, now), {label:"United Kingdom",at});
    const none = await db.$queryRaw(guestLatestRecordedLocationsSql([], {range:"all",page:1}, "staging", now));
    assert.deepEqual(none, []);
    assert.doesNotMatch(JSON.stringify(result,(_,v)=>typeof v==="bigint"?String(v):v),/203\.0\.113\.1|ipAddress/);
  } finally {
    await db.redirectLog.deleteMany({where:{id:redirectId}});
    await db.searchHistory.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
    if(previous===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=previous;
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


test("one canonical guest owns operations across sessions, refusal, grant, withdrawal and regrant", {
  skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL,
}, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  const at = new Date(Date.now() - 3 * 3600_000);
  const environment = "staging" as const;
  const scope = { environment, transport: "web" as const };
  const actor = { kind: "guest" as const, scope };
  // Synthetic acceptance fixture, not the deployed retention policy.
  const policy = { credentialLifetimeSeconds: 24 * 3600, profileRetentionSeconds: 48 * 3600 };
  const core = createGuestIdentityCore({
    findActive: (scope, credentialHash, now) => db.guestIdentity.findFirst({
      where: { ...scope, credentialHash, credentialExpiresAt: { gt: now }, retainUntil: { gt: now } },
      select: { id: true, credentialExpiresAt: true },
    }),
    renewActive: (scope, hash, now, deadlines) => renewActiveGuestCredential(db, scope, hash, now, deadlines),
    async insert(record) { await db.guestIdentity.create({ data: { ...record, lastSeenAt: record.createdAt } }); },
    async retire(scope, credentialHash) { await db.guestIdentity.updateMany({ where: { ...scope, credentialHash }, data: { credentialHash: null } }); },
  });
  const identity = createVisitorIdentityService(() => db);
  const sessions = Array.from({ length: 4 }, () => randomUUID());
  const searches = sessions.map(() => randomUUID());
  const handoff = randomUUID(), foreign = randomUUID();
  const visitorIds: string[] = [], profileIds: string[] = [];
  try {
    const first = (await core.issueOrReuse(actor, null, policy, at))!;
    profileIds.push(first.id);
    const other = (await core.issueOrReuse(actor, null, policy, at))!;
    profileIds.push(other.id);
    const returnAt = new Date(+at + 1800_000);
    const renewed = (await core.issueOrReuse(actor, first.credential, policy, returnAt))!;
    assert.equal(renewed.id, first.id);
    assert.equal(renewed.credential, first.credential);
    assert.equal(+renewed.credentialExpiresAt, +returnAt + policy.credentialLifetimeSeconds * 1000);
    const retained = await db.guestIdentity.findUniqueOrThrow({ where: { id: first.id } });
    assert.equal(+retained.retainUntil, +returnAt + policy.profileRetentionSeconds * 1000);
    assert.equal(+retained.lastSeenAt, +returnAt);
    const older = await core.issueOrReuse(actor, first.credential, policy, at);
    assert.equal(+older!.credentialExpiresAt, +renewed.credentialExpiresAt);
    assert.equal(+(await db.guestIdentity.findUniqueOrThrow({ where: { id: first.id } })).retainUntil, +retained.retainUntil);
    // Exercise the exact production write for scope, renewed retention and expiry.
    const hash = guestCredentialHash(first.credential)!;
    const deadlines = (now: Date) => ({
      credentialExpiresAt: new Date(+now + policy.credentialLifetimeSeconds * 1000),
      retainUntil: new Date(+now + policy.profileRetentionSeconds * 1000),
    });
    assert.equal(await renewActiveGuestCredential(db, { ...scope, environment: "production" }, hash, returnAt, deadlines(returnAt)), null);
    assert.equal(await renewActiveGuestCredential(db, { ...scope, transport: "android" }, hash, returnAt, deadlines(returnAt)), null);
    // Use the second profile for future-time renewals to avoid distorting the
    // chronology of the first profile's search and consent fixture below.
    const otherHash = guestCredentialHash(other.credential)!;
    const originalRetention = +at + policy.profileRetentionSeconds * 1000;
    for (const hours of [20, 40, 60]) {
      const later = new Date(+at + hours * 3600_000);
      const result = await renewActiveGuestCredential(db, scope, otherHash, later, deadlines(later));
      assert.equal(result?.id, other.id);
      assert.equal(+result!.credentialExpiresAt, +deadlines(later).credentialExpiresAt);
    }
    const extended = await db.guestIdentity.findUniqueOrThrow({ where: { id: other.id } });
    assert.ok(+extended.retainUntil > originalRetention);
    assert.equal(+extended.retainUntil, +at + 60 * 3600_000 + policy.profileRetentionSeconds * 1000);
    assert.equal(await renewActiveGuestCredential(db, scope, otherHash, extended.credentialExpiresAt, deadlines(extended.credentialExpiresAt)), null);
    assert.equal(+(await db.guestIdentity.findUniqueOrThrow({ where: { id: other.id } })).retainUntil, +extended.retainUntil);
    assert.notEqual(first.id, other.id);
    assert.equal((await db.guestIdentity.findUniqueOrThrow({ where: { id: first.id } })).credentialHash, guestCredentialHash(first.credential));
    async function search(index: number, visitorId: string | null, refused: boolean) {
      const now = new Date(+at + index * 1800_000 + index * 1000);
      const recognized = await core.resolve(actor, first.credential, policy, now);
      assert.equal(recognized?.id, first.id);
      await db.searchHistory.create({ data: { id: searches[index], type: "CAR", visitorId,
        guestIdentityId: recognized!.id, createdAt: now, query: { environment, applicationSource: "WEB",
          operationalSessionId: sessions[index], operationalSessionExpiresAtMs: +now + 600_000,
          ...(refused ? { analyticsRefusalObserved: true } : {}) } } });
    }
    await search(0, null, true);
    await search(1, null, true);
    const grant = await identity.registerAnalyticsVisitor({ policyVersion: "test-policy" });
    visitorIds.push(grant.id);
    const link = (id: string, visitor: string) => db.$transaction(async tx => {
      if (!await lockConsentedVisitor(tx, visitor, null)) return false;
      await tx.$queryRaw`SELECT "id" FROM "GuestIdentity" WHERE "id" = ${id} FOR UPDATE`;
      return associateCanonicalGuestVisitor(tx, id, visitor);
    });
    assert.equal(await link(first.id, grant.id), true);
    assert.equal(await link(other.id, grant.id), false, "a Visitor cannot move between proved guests");
    await search(2, grant.id, false);
    const handoffAt = new Date(+at + 3600_000 + 3000);
    await db.redirectLog.create({ data: { id: handoff, type: "CAR", visitorId: grant.id, guestIdentityId: first.id,
      provider: "QA", userType: "guest", sourcePage: "QA", destinationUrl: "https://example.invalid", createdAt: handoffAt,
      metadata: { environment, applicationSource: "WEB", operationalSessionId: sessions[2], operationalSessionExpiresAtMs: +handoffAt + 600_000 } } });
    await identity.withdrawAnalyticsConsent(grant.token);
    assert.equal(await identity.resolveConsentedVisitorId(grant.token, null), null);
    assert.equal((await db.visitor.findUniqueOrThrow({ where: { id: grant.id } })).guestIdentityId, first.id,
      "withdrawal retires optional tracking, not the essential profile");
    const regrant = await identity.registerAnalyticsVisitor({ policyVersion: "test-policy" });
    visitorIds.push(regrant.id);
    assert.notEqual(regrant.id, grant.id);
    assert.equal(await link(first.id, regrant.id), true);
    await search(3, regrant.id, false);
    await db.searchHistory.create({ data: { id: foreign, type: "CAR", guestIdentityId: other.id, query: {
      environment, applicationSource: "WEB", operationalSessionId: randomUUID(), operationalSessionExpiresAtMs: Date.now() + 600_000 } } });
    for (const session of sessions) {
      const [owner] = await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql(environment, { sessionId: session }));
      assert.equal(owner.canonicalVisitorId, first.id);
      assert.equal(owner.hasOperational, false, "a directly owned session is not another directory identity");
    }
    const request: AdminIdentityPageRequest = { query: "", role: "ALL", status: "ALL", showUsers: false,
      showGuests: true, showOperationalGuests: true, environment, allIdentities: true, limit: 100, offset: 0, now: new Date() };
    const directory = await db.$queryRaw<AdminIdentityDirectoryRow[]>(adminIdentityPageSql(request)!);
    assert.equal(directory.filter(row => row.id === first.id && row.guestSource === "profile").length, 1);
    assert.equal(directory.filter(row => row.id && [...sessions, ...visitorIds].includes(row.id)).length, 0);
    const access = await db.$queryRaw<Array<{ guestId: string; recordId: string; total: bigint }>>(
      guestAccessHistorySql(first.id, { range: "all", page: 1 }, environment, new Date()));
    assert.equal(Number(access[0].total), 5);
    assert.ok(access.every(row => row.guestId === first.id));
    assert.deepEqual(access.map(row => row.recordId).sort(), [...searches.map(id => "search:" + id), "handoff:" + handoff].sort());
    const production = await db.$queryRaw<Array<{ total: bigint }>>(
      guestAccessHistorySql(first.id, { range: "all", page: 1 }, "production", new Date()));
    assert.equal(production[0].total, BigInt(0));
    await core.retire(actor, first.credential);
    assert.equal(await core.resolve(actor, first.credential, policy, new Date()), null);
    const resetAt = new Date();
    assert.equal(await renewActiveGuestCredential(db, scope, guestCredentialHash(first.credential)!, resetAt, deadlines(resetAt)), null);
    assert.ok(await db.guestIdentity.findUnique({ where: { id: first.id } }), "credential reset is not history deletion");
  } finally {
    await db.redirectLog.deleteMany({ where: { id: handoff } });
    await db.searchHistory.deleteMany({ where: { id: { in: [...searches, foreign] } } });
    await db.visitor.deleteMany({ where: { id: { in: visitorIds } } });
    await db.guestIdentity.deleteMany({ where: { id: { in: profileIds } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test("canonical retention cleanup detaches expired profiles without deleting search, handoff or Visitor records", {
  skip: !process.env.GUEST_COUNTRY_TEST_DATABASE_URL,
}, async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.GUEST_COUNTRY_TEST_DATABASE_URL!;
  const db = getPrisma();
  // Historical synthetic cutoff keeps this fixture independent of other
  // tests using current timestamps. Never point this test at a live database.
  const now = new Date("2001-03-02T00:00:00Z");
  const ids = Array.from({ length: 3 }, () => "g_" + randomUUID());
  const searchId = randomUUID(), handoffId = randomUUID(), tokenHash = randomUUID();
  let visitorId: string | undefined;
  try {
    for (const [index, id] of ids.entries()) {
      await db.guestIdentity.create({ data: {
        id, credentialHash: guestCredentialHash(randomUUID().replace(/-/g, "").padEnd(43, "A"))!,
        environment: index === 2 ? "production" : "staging", transport: "web",
        createdAt: new Date("2001-01-01T00:00:00Z"), lastSeenAt: new Date("2001-01-01T00:00:00Z"),
        credentialExpiresAt: new Date("2001-01-31T00:00:00Z"),
        retainUntil: index === 1 ? new Date(+now + 86400_000) : now,
      } });
    }
    const visitor = await db.visitor.create({ data: { tokenHash, guestIdentityId: ids[0] } });
    visitorId = visitor.id;
    await db.searchHistory.create({ data: { id: searchId, type: "CAR", guestIdentityId: ids[0], visitorId, query: { environment: "staging" } } });
    await db.redirectLog.create({ data: { id: handoffId, type: "CAR", provider: "QA", destinationUrl: "https://example.invalid", userType: "guest", sourcePage: "QA",
      guestIdentityId: ids[0], visitorId, metadata: { environment: "staging" } } });
    assert.deepEqual(await runGuestIdentityCleanup(db, "staging", now), { deleted: 1, batchLimitReached: false });
    assert.equal(await db.guestIdentity.findUnique({ where: { id: ids[0] } }), null);
    assert.ok(await db.guestIdentity.findUnique({ where: { id: ids[1] } }), "credential expiry alone must not delete a retained profile");
    assert.ok(await db.guestIdentity.findUnique({ where: { id: ids[2] } }), "production profile must remain untouched");
    const search = await db.searchHistory.findUniqueOrThrow({ where: { id: searchId } });
    const handoff = await db.redirectLog.findUniqueOrThrow({ where: { id: handoffId } });
    const retainedVisitor = await db.visitor.findUniqueOrThrow({ where: { id: visitorId } });
    assert.equal(search.guestIdentityId, null); assert.equal(search.visitorId, visitorId);
    assert.equal(handoff.guestIdentityId, null); assert.equal(handoff.visitorId, visitorId);
    assert.equal(retainedVisitor.guestIdentityId, null);
    assert.equal(retainedVisitor.tokenHash, tokenHash);
    assert.deepEqual(await runGuestIdentityCleanup(db, "staging", now), { deleted: 0, batchLimitReached: false });
  } finally {
    await db.redirectLog.deleteMany({ where: { id: handoffId } });
    await db.searchHistory.deleteMany({ where: { id: searchId } });
    if (visitorId) await db.visitor.deleteMany({ where: { id: visitorId } });
    await db.guestIdentity.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
