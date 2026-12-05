import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activityOverviewRows, completeJourneyDetailHref, journeyHistoryHrefFromActivity } from "./adminActivityOverview";
import { decodeActivityJourneyReturn } from "./adminActivityJourneyNavigation";
import type { ActivityRow } from "./adminIdentityJourney";
import { journeyWindow } from "./adminJourneyDateRange";
import type { ActivityFilters } from "./adminIdentityActivity";
import { identityJourneyHistoryQuery } from "./adminIdentityJourneyHistory";
import { parseAdminJourneyQuery } from "@/services/adminJourneyContract";

const now = new Date("2026-11-20T12:50:00.000Z");
const activityPath = "/admin/users/user/qa-account-0001/activity?range=today&product=CAR&tab=searches&q=CDG";
function assertSameActivityReturn(value: string | null) {
  assert.ok(value);
  const base = "https://kurioticket.test";
  const returned = new URL(value, base);
  const original = new URL(activityPath, base);
  assert.equal(returned.pathname, original.pathname);
  assert.deepEqual(Object.fromEntries(returned.searchParams), Object.fromEntries(original.searchParams));
}
const filters: ActivityFilters = {
  tab: "searches", stage: "SEARCH_COMPLETED", product: "CAR",
  from: "2026-11-20T00:00:00.000Z", to: now.toISOString(),
  q: "CDG", order: "newest",
};
function row(id: string, journeyId: string | undefined, stage: ActivityRow["stage"], at: Date, product: string | null = "CAR"): ActivityRow {
  return { id, journeyId, stage, at, product,
    label: stage === "ACCOUNT_ACTIVITY" ? "Unsaved item" : "Search completed",
    detail: product ? product + " · CDG → Paris" : "Recorded item",
    journeyStartedAt: journeyId ? new Date("2026-11-20T11:00:00.000Z") : undefined };
}

test("recent searches split the same visitor journey by verified SearchHistory reference", () => {
  const rows: ActivityRow[] = [
    { ...row("flight-search","shared","SEARCH_COMPLETED",new Date("2026-11-23T10:00:00Z"),"FLIGHT"), searchHistoryId:"flight-1",detail:"FLIGHT · LOS → CDG · SUCCESS", platform:"IOS", resultCount:125 },
    { ...row("hotel-one","shared","SEARCH_COMPLETED",new Date("2026-11-23T10:02:00Z"),"HOTEL"),searchHistoryId:"hotel-1",detail:"HOTEL · Paris · SUCCESS" },
    { ...row("hotel-two","shared","SEARCH_COMPLETED",new Date("2026-11-23T10:03:00Z"),"HOTEL"),searchHistoryId:"hotel-2",detail:"HOTEL · Lyon · SUCCESS" },
    { ...row("car-search","shared","SEARCH_COMPLETED",new Date("2026-11-23T10:05:00Z"),"CAR"),searchHistoryId:"car-1",detail:"CAR · CDG · SUCCESS" },
    { ...row("flight-results","shared","RESULTS_VIEWED",new Date("2026-11-23T10:06:00Z"),"FLIGHT"),searchHistoryId:"flight-1" },
    { ...row("flight-choice","shared","OFFER_SELECTED",new Date("2026-11-23T10:07:00Z"),"FLIGHT"),searchHistoryId:"flight-1",provider:"Example provider" },
    { ...row("flight-handoff","shared","PROVIDER_HANDOFF_STARTED",new Date("2026-11-23T10:08:00Z"),"FLIGHT"),searchHistoryId:"flight-1",redirectLogId:"handoff-1",provider:"Example provider" },
    { ...row("hotel-results","shared","RESULTS_VIEWED",new Date("2026-11-23T10:09:00Z"),"HOTEL"),searchHistoryId:"hotel-1" },
    { ...row("other-search",undefined,"SEARCH_COMPLETED",new Date("2026-11-23T10:10:00Z"),"FLIGHT"),searchHistoryId:"flight-unlinked" },
    { ...row("account-event",undefined,"ACCOUNT_ACTIVITY",new Date("2026-11-23T10:11:00Z")) },
  ];
  const summary=activityOverviewRows(rows);
  assert.equal(summary.matchingSearchCount,5);
  assert.equal(summary.matchingJourneyCount,1);
  assert.equal(summary.searches.length,5);
  assert.deepEqual(new Set(summary.searches.map(s=>s.id)),new Set(["flight-1","hotel-1","hotel-2","car-1","flight-unlinked"]));
  const flight=summary.searches.find(s=>s.id==="flight-1")!;
  assert.equal(flight.eventCount,4);
  assert.equal(flight.resultsViewed,1);
  assert.equal(flight.offersSelected,1);
  assert.equal(flight.handoffs,1);
  assert.equal(flight.route,"LOS → CDG");
  assert.equal(flight.searchStatus,"SUCCESS");
  assert.equal(flight.platform,"IOS");
  assert.equal(flight.resultCount,125);
  assert.deepEqual(flight.providers,["Example provider"]);
  assert.equal(summary.searches.find(s=>s.id==="hotel-2")!.route,"Lyon");
  assert.equal(summary.searches.find(s=>s.id==="flight-unlinked")!.journeyId,null);
  assert.equal(summary.otherCount,1);
  assert.equal(summary.unlinkedStageCount,0);
  assert.equal(rows.length,10,"never mutate, remove or backfill source records");
});

test("new flight interaction stages belong to verified search cards without inflating offer selections", () => {
  const at = new Date("2026-11-23T12:09:00Z");
  const rows: ActivityRow[] = [
    { ...row("detail", "journey-1", "FLIGHT_DETAILS_VIEWED", at, "FLIGHT"),
      searchHistoryId: "flight-verified", detail: "Flight · LOS → LHR · KAYAK sandbox", provider: "KAYAK sandbox" },
    { ...row("provider", "journey-1", "PROVIDER_DEAL_SELECTED", new Date(at.getTime() + 1000), "FLIGHT"),
      searchHistoryId: "flight-verified", detail: "Flight · LOS → LHR · Trip.com", provider: "Trip.com" },
    { ...row("orphan", "journey-1", "PROVIDER_DEAL_SELECTED", new Date(at.getTime() + 2000), "FLIGHT"),
      provider: "Unknown" },
  ];
  const summary = activityOverviewRows(rows);
  assert.equal(summary.matchingSearchCount, 1, "both stages use the exact same SearchHistory ID");
  assert.equal(summary.matchingJourneyCount, 1);
  assert.equal(summary.otherCount, 0, "these are search actions, not account actions");
  assert.equal(summary.unlinkedStageCount, 1, "never infer a search for an unlinked provider choice");
  const match = summary.searches[0];
  assert.equal(match.id, "flight-verified");
  assert.equal(match.route, "LOS → LHR");
  assert.equal(match.eventCount, 2);
  assert.equal(match.offersSelected, 0, "new interaction stages are not historical offer selections");
  assert.deepEqual(match.providers.sort(), ["KAYAK sandbox", "Trip.com"]);
});

test("retained edits, filters, sorting and details stay with their exact recorded search", () => {
  const stages = ["SEARCH_EDIT_APPLIED", "SEARCH_FILTER_APPLIED", "SEARCH_SORT_CHANGED", "RESULT_DETAILS_OPENED", "RATE_DETAILS_OPENED"] as const;
  const rows = stages.map((stage, index) => ({
    ...row("recorded-action-" + index, "journey-1", stage, new Date(+now + index * 1000)),
    searchHistoryId: "verified-search",
  }));
  const result = activityOverviewRows([...rows, row("unlinked-detail", "journey-1", "RESULT_DETAILS_OPENED", now)]);
  assert.equal(result.matchingSearchCount, 1);
  assert.equal(result.searches[0].eventCount, 5);
  assert.equal(result.searches[0].route, "CDG → Paris");
  assert.equal(result.searches[0].searches, 0);
  assert.equal(result.searches[0].offersSelected, 0);
  assert.equal(result.unlinkedStageCount, 1);
  assert.equal(result.otherCount, 0);
});

test("saved, unsaved, shared and alert creation are counted only against their exact search", () => {
  const rows: ActivityRow[] = [
    { ...row("search","journey-a","SEARCH_COMPLETED",new Date("2026-11-23T10:00:00Z"),"FLIGHT"),searchHistoryId:"flight-1" },
    { ...row("save","journey-a","RESULT_SAVED",new Date("2026-11-23T10:01:00Z"),"FLIGHT"),searchHistoryId:"flight-1" },
    { ...row("unsave","journey-a","RESULT_UNSAVED",new Date("2026-11-23T10:02:00Z"),"FLIGHT"),searchHistoryId:"flight-1" },
    { ...row("share","journey-b","RESULT_SHARED",new Date("2026-11-23T10:03:00Z"),"FLIGHT"),searchHistoryId:"flight-1" },
    { ...row("alert","journey-b","PRICE_ALERT_CREATED",new Date("2026-11-23T10:04:00Z"),"FLIGHT"),searchHistoryId:"flight-1" },
    { ...row("other-search","journey-a","SEARCH_COMPLETED",new Date("2026-11-23T10:05:00Z"),"HOTEL"),searchHistoryId:"hotel-1" },
    { ...row("orphan-save","journey-a","RESULT_SAVED",new Date("2026-11-23T10:06:00Z"),"HOTEL") },
    { ...row("account","undefined","ACCOUNT_ACTIVITY",new Date("2026-11-23T10:07:00Z"),"HOTEL"),journeyId:undefined,label:"Price alert paused" },
  ];
  const result=activityOverviewRows(rows);
  assert.equal(result.matchingSearchCount,2);
  assert.equal(result.matchingJourneyCount,2);
  const flight=result.searches.find(item=>item.id==="flight-1")!;
  assert.equal(flight.eventCount,5);
  assert.equal(flight.saved,1);
  assert.equal(flight.unsaved,1);
  assert.equal(flight.shared,1);
  assert.equal(flight.priceAlertsCreated,1);
  assert.equal(flight.resultsViewed,0);
  assert.equal(flight.handoffs,0);
  const hotel=result.searches.find(item=>item.id==="hotel-1")!;
  assert.equal(hotel.saved,0);
  assert.equal(hotel.unsaved,0);
  assert.equal(result.unlinkedStageCount,1);
  assert.equal(result.otherCount,1);
  assert.equal(result.other[0].label,"Price alert paused");
});

test("verified stages stay on the same search across a visitor journey rollover", () => {
  const rows: ActivityRow[] = [
    { ...row("search-event","first-journey","SEARCH_COMPLETED",new Date("2026-11-23T08:00:00Z"),"FLIGHT"),searchHistoryId:"same-search" },
    { ...row("view-event","second-journey","RESULTS_VIEWED",new Date("2026-11-23T08:40:00Z"),"FLIGHT"),searchHistoryId:"same-search" },
    { ...row("selection-event","second-journey","OFFER_SELECTED",new Date("2026-11-23T08:41:00Z"),"FLIGHT"),searchHistoryId:"same-search" },
  ];
  const result=activityOverviewRows(rows);
  assert.equal(result.matchingSearchCount,1);
  assert.equal(result.matchingJourneyCount,2);
  assert.equal(result.unlinkedStageCount,0);
  assert.equal(result.searches[0].searches,1);
  assert.equal(result.searches[0].resultsViewed,1);
  assert.equal(result.searches[0].offersSelected,1);
  assert.equal(result.searches[0].eventCount,3);
});

test("unreferenced stages are never assigned to a nearby search or another product", () => {
  const rows: ActivityRow[] = [
    { ...row("flight","joint","SEARCH_COMPLETED",new Date("2026-11-20T12:48:00Z"),"FLIGHT"), searchHistoryId:"flight" },
    { ...row("unknown-handoff","joint","PROVIDER_HANDOFF_STARTED",new Date("2026-11-20T12:49:00Z"),"FLIGHT"), redirectLogId:"handoff" },
    { ...row("unknown-selection","joint","OFFER_SELECTED",new Date("2026-11-20T12:49:15Z"),"FLIGHT") },
    { ...row("other","joint","ACCOUNT_ACTIVITY",new Date("2026-11-20T12:50:00Z")) },
  ];
  const result=activityOverviewRows(rows);
  assert.equal(result.matchingSearchCount,1);
  assert.equal(result.searches[0].eventCount,1);
  assert.equal(result.searches[0].handoffs,0);
  assert.equal(result.searches[0].offersSelected,0);
  assert.equal(result.unlinkedStageCount,2);
  assert.equal(result.otherCount,1);
});

test("recent search cards cap display at ten while keeping exact matching counts", () => {
  const items=Array.from({length:22},(_,i)=>({
    ...row("j-"+i,"trip-1","SEARCH_COMPLETED",new Date(now.getTime()-i*60000)),
    searchHistoryId:"search-"+i,
  }));
  const other=Array.from({length:18},(_,i)=>row("e-"+i,undefined,"ACCOUNT_ACTIVITY",new Date(now.getTime()-i*61000)));
  const result=activityOverviewRows([...items,...other]);
  assert.equal(result.searches.length,10);
  assert.equal(result.matchingSearchCount,22);
  assert.equal(result.matchingJourneyCount,1);
  assert.equal(result.other.length,10);
  assert.equal(result.otherCount,18);
  assert.equal(items.length+other.length,40);
});

test("recent search presentation is informational and leaves full Journey History navigation intact", () => {
  const component=readFileSync("src/components/admin/AdminActivityOverview.tsx","utf8");
  const page=readFileSync("src/app/admin/users/[kind]/[id]/activity/page.tsx","utf8");
  const history=readFileSync("src/app/admin/users/[kind]/[id]/journeys/page.tsx","utf8");
  assert.match(component,/data-testid="activity-journey-row"/);
  assert.match(component,/overview\.searches\.map\(search/);
  assert.match(component,/search\.resultsViewed/);
  assert.match(component,/search\.offersSelected/);
  assert.match(component,/search\.handoffs/);
  assert.match(component,/search\.route/);
  assert.match(component,/search\.platform/);
  assert.match(component,/search\.resultCount/);
  assert.match(component,/search\.saved/);
  assert.match(component,/search\.unsaved/);
  assert.match(component,/search\.shared/);
  assert.match(component,/search\.priceAlertsCreated/);
  assert.match(component,/Other recorded account actions/);
  assert.match(component,/Search record only/);
  assert.match(component,/View Journey History/);
  assert.doesNotMatch(component,/completeJourneyDetailHref|View journey for /);
  const full = readFileSync("src/app/admin/users/[kind]/[id]/activity/all/page.tsx","utf8");
  const unified = readFileSync("src/components/admin/AdminUnifiedActivityList.tsx","utf8");
  assert.match(page,/<AdminUnifiedActivityList/);
  assert.match(unified,/View all activity/);
  assert.match(full,/View journey history/);
  assert.match(history,/View journey <ChevronRight/);
});

test("journey navigation carries only applicable product/date/stage filters and safe Activity return", () => {
  const href = journeyHistoryHrefFromActivity("user","qa-account-0001",filters,"today",activityPath);
  const url = new URL(href,"https://kurioticket.test");
  assert.equal(url.searchParams.get("range"),"today");
  assert.equal(url.searchParams.get("product"),"CAR");
  assert.equal(url.searchParams.get("stage"),"SEARCH_COMPLETED");
  assert.equal(url.searchParams.get("from"),null);
  assert.equal(url.searchParams.get("to"),null);
  assert.equal(url.searchParams.get("q"),null);
  assert.equal(url.searchParams.get("tab"),null);
  assertSameActivityReturn(decodeActivityJourneyReturn(url.searchParams.get("activityReturn")));
});

test("new preset Journey History opens the current selected period, including all retained history", () => {
  const refreshedAt = new Date(+now + 120_000);
  for (const kind of ["user", "guest"] as const) {
    for (const range of ["all", "today", "24h", "7d", "30d", "90d"]) {
      const href = journeyHistoryHrefFromActivity(kind, "qa-identity-0001",
        { ...filters, from: range === "all" ? "" : filters.from }, range, activityPath);
      const raw = Object.fromEntries(new URL(href, "https://kurioticket.test").searchParams);
      assert.equal(raw.from, undefined);
      assert.equal(raw.to, undefined);
      const request = identityJourneyHistoryQuery(kind, "qa-identity-0001", raw, refreshedAt, "staging");
      assert.ok(request.ok);
      const result = parseAdminJourneyQuery(request.input, "list", refreshedAt, "staging");
      assert.ok(result.status === "ok");
      assert.equal(result.data.scope.to, refreshedAt.toISOString());
      if (range === "all") assert.equal(result.data.scope.from, "1970-01-01T00:00:00.000Z");
      assert.equal(result.data.scope.product, "CAR");
      assert.equal(result.data.scope.stage, "SEARCH_COMPLETED");
    }
  }
});

test("custom and legacy absolute Journey entry windows keep their exact instants", () => {
  const from = "2026-11-19T13:04:05.123Z";
  const to = "2026-11-20T10:14:15.456Z";
  for (const range of ["custom", undefined]) {
    const href = journeyHistoryHrefFromActivity("user", "qa-account-0001", { ...filters, from, to }, range, activityPath);
    const raw = Object.fromEntries(new URL(href, "https://kurioticket.test").searchParams);
    assert.equal(raw.range, "custom");
    assert.equal(raw.from, from);
    assert.equal(raw.to, to);
    const request = identityJourneyHistoryQuery("user", "qa-account-0001", raw, now, "staging");
    assert.ok(request.ok);
    assert.equal(request.input.from, from);
    assert.equal(request.input.to, to);
  }
});

test("Journey History links preserve newly supported native flight stage filters", () => {
  for (const stage of ["FLIGHT_DETAILS_VIEWED", "PROVIDER_DEAL_SELECTED"] as const) {
    const href = journeyHistoryHrefFromActivity("user", "qa-account-0001",
      { ...filters, stage, product: "FLIGHT" }, "today", activityPath);
    const url = new URL(href, "https://kurioticket.test");
    assert.equal(url.searchParams.get("stage"), stage);
    assert.equal(url.searchParams.get("product"), "FLIGHT");
    assertSameActivityReturn(decodeActivityJourneyReturn(url.searchParams.get("activityReturn")));
  }
});

test("journey detail opens all eligible recorded stages for one identity; filter state is return-only", () => {
  const href = completeJourneyDetailHref("trip-99","user","qa-account-0001","staging",now,activityPath);
  const url = new URL(href,"https://kurioticket.test");
  assert.equal(url.pathname,"/admin/journeys/trip-99");
  assert.equal(url.searchParams.get("from"),"1970-01-01T00:00:00.000Z");
  assert.equal(url.searchParams.get("to"),now.toISOString());
  assert.equal(url.searchParams.get("environment"),"staging");
  assert.equal(url.searchParams.get("userId"),"qa-account-0001");
  assert.equal(url.searchParams.get("product"),null);
  assert.equal(url.searchParams.get("stage"),null);
  assertSameActivityReturn(decodeActivityJourneyReturn(url.searchParams.get("activityReturn")));
});

test("Activity links a verified search to its detail independently of the session journey", () => {
  const href = completeJourneyDetailHref("session-01", "user", "qa-account-0001", "staging", now, activityPath, "search-01");
  const url = new URL(href, "https://admin.invalid");
  assert.equal(url.pathname, "/admin/journeys/search-01");
  assert.equal(url.searchParams.get("view"), "search");
  assert.equal(url.searchParams.get("userId"), "qa-account-0001");
  assert.equal(url.searchParams.get("environment"), "staging");
});

test("inclusive Activity dates retain local calendar semantics in Journey History", () => {
  const href=journeyHistoryHrefFromActivity("user","qa-account-0001",{
    ...filters,from:"2026-10-22",to:"2026-10-22",
  },"custom",activityPath);
  const p=new URL(href,"https://kurioticket.test").searchParams;
  assert.equal(p.get("range"),"custom");
  assert.equal(p.get("from"), "2026-10-22");
  assert.equal(p.get("to"), "2026-10-22");
  assert.deepEqual(journeyWindow(Object.fromEntries(p), now, "Africa/Lagos"), {
    from: "2026-10-21T23:00:00.000Z",
    to: "2026-10-22T23:00:00.000Z",
  });
});

test("operational guest events appear directly in Activity without a second-page redirect", () => {
  const page = readFileSync("src/app/admin/users/[kind]/[id]/activity/page.tsx", "utf8");
  const overview = readFileSync("src/components/admin/AdminActivityOverview.tsx", "utf8");
  const legacy = readFileSync("src/app/admin/users/[kind]/[id]/other/page.tsx", "utf8");
  const unified = readFileSync("src/components/admin/AdminUnifiedActivityList.tsx", "utf8");
  const full = readFileSync("src/app/admin/users/[kind]/[id]/activity/all/page.tsx", "utf8");
  assert.match(page, /<AdminUnifiedActivityList events=\{recentEvents\}/);
  assert.match(page, /environment=\{environment\}/);
  assert.doesNotMatch(page, /otherHref|encodeURIComponent\(id\) \+ "\/other"/);
  assert.match(unified, /data-activity-id=\{row\.id\}/);
  assert.doesNotMatch(unified, /View recorded session activity/);
  assert.match(full, /identityType=\{kind === "guest" \? "Guest" : "Registered account"\}/);
  assert.match(full, /coverage=\{operational \? "operational"/);
  assert.match(full, /<AdminFullActivityWorkspace/);
  // Unsupported guest categories remain in the shared navigation without a
  // fabricated destination; the duplicate fixed history links are removed.
  const categories = /operational && \["pages","selections","interactions"\]\.includes\(tab\.value\)\s*\? \{([^}]+)\}/.exec(full)?.[1];
  assert.ok(categories);
  assert.match(categories, /unavailableReason:/);
  assert.doesNotMatch(categories, /href:/);
  assert.doesNotMatch(full, /label:"Pages visited history"|label:"Device & Access history"/);
  assert.match(full, /pagesHref=\{!operational\?pagesHref:undefined\}/);
  assert.match(page, /redirect\(activityHref\(basePath \+ "\/all"/);
  assert.doesNotMatch(overview, /View recorded session activity|href=\{otherHref\}/);
  assert.match(legacy, /loadAdminIdentityActivity\(kind, id, parsed\.filters, undefined, "all"\)/);
  assert.match(legacy, /normalizeLiveUserActivityQuery\(await searchParams/);
  assert.match(legacy, /liveActivityQueryParams\(raw\)/);
});

test("operational search and handoff share a search card without creating a behavioural journey", () => {
  const at = new Date("2026-11-25T10:00:00Z");
  const summary = activityOverviewRows([
    { ...row("search", undefined, "SEARCH_COMPLETED", at, "FLIGHT"), searchHistoryId: "original", detail: "FLIGHT · LOS → DXB · SUCCESS", resultCount: 535 },
    { ...row("handoff", undefined, "PROVIDER_HANDOFF_STARTED", new Date(+at + 60000), "FLIGHT"), searchHistoryId: "original", redirectLogId: "redirect" },
    { ...row("unverified", undefined, "PROVIDER_HANDOFF_STARTED", new Date(+at + 120000), "FLIGHT"), redirectLogId: "other" },
  ]);
  assert.equal(summary.matchingJourneyCount, 0);
  assert.equal(summary.searches.length, 1);
  assert.equal(summary.searches[0].resultCount, 535);
  assert.equal(summary.searches[0].handoffs, 1);
  assert.equal(summary.searches[0].offersSelected, 0);
  assert.equal(summary.searches[0].resultsViewed, 0);
  assert.equal(summary.unlinkedStageCount, 1);
});

test("recent search summaries preserve one authoritative hotel count pair", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  const search: ActivityRow = { id: "s-hotel", at: now, stage: "SEARCH_COMPLETED", product: "HOTEL", searchHistoryId: "hotel-search", label: "Search completed", detail: "HOTEL · Paris · SUCCESS", resultCount: 1653, hotelPropertyCount: 422 };
  const handoff: ActivityRow = { id: "r-hotel", at: now, stage: "PROVIDER_HANDOFF_STARTED", product: "HOTEL", searchHistoryId: "hotel-search", label: "Provider handoff", detail: "HOTEL · Paris · KAYAK sandbox" };
  const summary = activityOverviewRows([handoff, search]).searches[0];
  assert.equal(summary.resultCount, 1653);
  assert.equal(summary.hotelPropertyCount, 422);
  assert.equal(summary.handoffs, 1);
  assert.equal(activityOverviewRows([{ ...search, hotelPropertyCount: undefined }]).searches[0].hotelPropertyCount, null);
});
