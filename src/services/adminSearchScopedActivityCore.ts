import { readPackageSearchRecord } from "@/lib/deals/packageSearchRecord";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { eligibleGuestVisitorWhere, eligibleJourneyLinkedVisitorWhere, journeyActivityLabels, sharedJourneyActionLabels } from "@/lib/adminIdentityJourney";
import { safeObservedResult } from "@/lib/adminObservedResult";
import { isPriceAlertJourneyStage, priceAlertActionPlatform, priceAlertJourneyStages, type PriceAlertActionPlatform } from "@/lib/adminPriceAlertActivity";
import { toAdminPageView } from "@/lib/adminPageView";
import { safeJourneyFilterSelections } from "@/lib/journeyFilterEvidence";
import { pageViewCanLink, pageViewCatalog } from "@/lib/pageViewCatalog";
import { isFlightDetailsRouteOpening, journeyFilterGroups, journeySearchEditFieldLabels, journeySortChoices, journeySortModes, safeJourneySearchEditFields } from "@/lib/search-journey";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { handoffEvidenceForSearchSql } from "./adminHandoffEvidence";

const interactionStages = [
  "RESULTS_VIEWED", "FLIGHT_DETAILS_VIEWED", "OFFER_SELECTED", "PROVIDER_DEAL_SELECTED",
  "RESULT_DETAILS_OPENED", "RATE_DETAILS_OPENED", "SEARCH_EDIT_APPLIED", "SEARCH_FILTER_APPLIED",
  "SEARCH_SORT_CHANGED", "RESULT_SAVED", "RESULT_UNSAVED", "RESULT_SHARED", ...priceAlertJourneyStages,
] as const;
type InteractionStage = (typeof interactionStages)[number];

function isInteractionStage(value: string): value is InteractionStage {
  return interactionStages.some(stage => stage === value);
}

export type SearchScopedEvent = {
  id: string;
  stage: InteractionStage | "PAGE_VIEW" | "PROVIDER_HANDOFF_STARTED";
  label: string;
  evidence: "analytics" | "operational";
  occurredAt: string;
  provider: string | null;
  offerReference: string | null;
  detail: string | null;
  observedResult: ReturnType<typeof safeObservedResult>;
  alertActionPlatform?: PriceAlertActionPlatform;
  flightDetailsRouteOpened?: true;
  handoff: { route: string | null; price: string | null; currency: string | null } | null;
};

export type SearchScopedActivityResult =
  | { status: "ok"; data: { events: SearchScopedEvent[]; nextCursor: string | null; searchOnly: boolean } }
  | { status: "invalid"; issues: Array<{ field: string; message: string }> }
  | { status: "forbidden" | "not_found" | "unavailable" };

type Database = Pick<PrismaClient, "searchHistory" | "journeyEvent" | "analyticsEvent" | "$queryRaw">;
type Dependencies = {
  authorize: () => Promise<boolean>;
  database: () => Database | null;
  environment: () => PublicEnvironment;
};

const MAX_EVENTS = 25;
const ID = /^[a-z0-9_-]{6,128}$/i;
const sourceOrder = ["journey", "page", "handoff"] as const;
type ActivitySource = (typeof sourceOrder)[number];
type PageCursor = { at: string; source: ActivitySource; id: string };
type SourceCursor = { at: string; id: string | null; includeAt?: boolean };

const searchSelect = {
  id: true, requestId: true, type: true, query: true, userId: true, visitorId: true,
  visitor: { select: { consentStatus: true, trackingDisabledAt: true, currentUserId: true } },
} satisfies Prisma.SearchHistorySelect;

const eventSelect = {
  id: true, type: true, product: true, provider: true, createdAt: true, redirectLogId: true, metadata: true,
} satisfies Prisma.JourneyEventSelect;

type SearchRecord = Prisma.SearchHistoryGetPayload<{ select: typeof searchSelect }>;
type EventRecord = Prisma.JourneyEventGetPayload<{ select: typeof eventSelect }>;
type HandoffRecord = { id: string; createdAt: Date; provider: string; route: string | null; price: Prisma.Decimal | null; currency: string; packageStage?: string };

function invalid(field: string, message: string): SearchScopedActivityResult {
  return { status: "invalid", issues: [{ field, message }] };
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function encodeCursor(searchId: string, environment: PublicEnvironment, cursor: PageCursor) {
  return Buffer.from(JSON.stringify({ version: 2, searchId, environment, ...cursor }), "utf8").toString("base64url");
}

function decodeCursor(value: string | null, searchId: string, environment: PublicEnvironment):
  | { ok: true; cursor: PageCursor | null }
  | { ok: false } {
  if (!value) return { ok: true, cursor: null };
  if (value.length > 2048 || !/^[a-zA-Z0-9_-]+$/.test(value)) return { ok: false };
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const source = sourceOrder.find(candidate => candidate === parsed.source);
    if (parsed.version !== 2 || parsed.searchId !== searchId || parsed.environment !== environment || !source
      || !isTimestamp(parsed.at) || typeof parsed.id !== "string" || !ID.test(parsed.id)) return { ok: false };
    return { ok: true, cursor: { at: parsed.at, source, id: parsed.id } };
  } catch {
    return { ok: false };
  }
}

function sourceCursor(cursor: PageCursor | null, source: ActivitySource): SourceCursor | null {
  if (!cursor) return null;
  if (cursor.source === source) return { at: cursor.at, id: cursor.id };
  return { at: cursor.at, id: null, includeAt: sourceOrder.indexOf(source) > sourceOrder.indexOf(cursor.source) };
}

function after(cursor: SourceCursor | null) {
  if (!cursor) return {};
  const at = new Date(cursor.at);
  if (cursor.id) return { OR: [{ createdAt: { gt: at } }, { createdAt: at, id: { gt: cursor.id } }] };
  return { createdAt: cursor.includeAt ? { gte: at } : { gt: at } };
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: string | null, limit: number) {
  return value?.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, limit) || null;
}

function displayOption(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("-", " ");
}

function exactHandoff(event: HandoffRecord): SearchScopedEvent {
  return {
    id: "h-" + event.id, stage: "PROVIDER_HANDOFF_STARTED", label: journeyActivityLabels.PROVIDER_HANDOFF_STARTED,
    evidence: "operational", occurredAt: event.createdAt.toISOString(), provider: text(event.provider, 100),
    offerReference: null, detail: event.packageStage === "flight" ? "Flight"
      : event.packageStage === "hotel" ? "Hotel" : event.packageStage === "car" ? "Car" : null, observedResult: null,
    handoff: {
      route: text(event.route, 160), price: event.price == null ? null : String(event.price),
      currency: /^[A-Z]{3}$/.test(event.currency) ? event.currency : null,
    },
  };
}

function optionalInteraction(event: EventRecord, search: SearchRecord): SearchScopedEvent | null {
  if (!isInteractionStage(event.type) || event.redirectLogId !== null || (event.product && event.product !== search.type)) return null;
  const metadata = object(event.metadata);
  const candidate = metadata?.resultId;
  const offerReference = typeof candidate === "string" && /^[A-Za-z0-9._:+~=-]{1,128}$/.test(candidate) ? candidate : null;
  const action = metadata?.action;
  const isExplicitFare = event.type === "OFFER_SELECTED" && search.type === "FLIGHT" && offerReference
    && (metadata?.sourcePage === "/flight-details" || metadata?.sourcePage === "/flights/details");
  const flightDetailsRouteOpened = isFlightDetailsRouteOpening(event.type, metadata?.sourcePage, metadata?.flightDetailsRouteOpened);
  let label = isExplicitFare ? "Fare selected"
    : flightDetailsRouteOpened ? "Flight details opened" : journeyActivityLabels[event.type];
  let detail: string | null = null;
  if (event.type === "RESULT_SHARED" && typeof action === "string" && Object.hasOwn(sharedJourneyActionLabels, action)) {
    label = sharedJourneyActionLabels[action as keyof typeof sharedJourneyActionLabels];
  } else if (event.type === "RESULT_SAVED" && action === "local_saved") {
    label = "Saved locally";
  } else if (event.type === "RESULT_UNSAVED" && action === "local_unsaved") {
    label = "Removed local save";
  } else if (event.type === "SEARCH_EDIT_APPLIED") {
    detail = safeJourneySearchEditFields(metadata?.editFields, search.type).map(field => journeySearchEditFieldLabels[field]).join(", ") || null;
  } else if (event.type === "SEARCH_FILTER_APPLIED") {
    const selections = safeJourneyFilterSelections(metadata?.filterSelections, search.type);
    const group = journeyFilterGroups.find(value => value === metadata?.filterGroup);
    detail = selections?.length
      ? selections.map(selection => [displayOption(selection.group), displayOption(selection.option)].join(" · ")).join(", ")
      : group ? displayOption(group) : null;
  } else if (event.type === "SEARCH_SORT_CHANGED") {
    const sort = journeySortChoices.find(choice => choice === metadata?.sortChoice)
      ?? journeySortModes.find(mode => mode === metadata?.sortMode);
    detail = sort ? displayOption(sort) : null;
  }
  const detailsStage = event.type === "RESULT_DETAILS_OPENED" || event.type === "RATE_DETAILS_OPENED" || event.type === "FLIGHT_DETAILS_VIEWED";
  const alertActionPlatform = isPriceAlertJourneyStage(event.type) ? priceAlertActionPlatform(metadata) : undefined;
  return {
    id: "j-" + event.id, stage: event.type, label, evidence: "analytics", occurredAt: event.createdAt.toISOString(),
    provider: text(event.provider, 100), offerReference, detail, handoff: null,
    observedResult: detailsStage && metadata?.observedSource === "customer_display" ? safeObservedResult(metadata.observedResult) : null,
    ...(alertActionPlatform ? { alertActionPlatform } : {}),
    ...(flightDetailsRouteOpened ? { flightDetailsRouteOpened: true } : {}),
  };
}

type TimelineRow = { id: string; createdAt: Date; source: ActivitySource; event: SearchScopedEvent | null };

async function readOptionalInteractions(db: Database, search: SearchRecord, environment: PublicEnvironment, cursor: PageCursor | null, selectionsOnly = false) {
  if (!search.visitorId || search.visitor?.consentStatus !== "GRANTED" || search.visitor.trackingDisabledAt !== null) {
    return { rows: [], eligible: false };
  }

  // An exclusively linked visitor may own earlier guest searches and record
  // a later page visit against the same exact search after signing in.
  const account = search.userId ?? search.visitor.currentUserId;
  const eligibleVisitor = account ? eligibleJourneyLinkedVisitorWhere(account) : eligibleGuestVisitorWhere(search.visitorId);
  const exactSearch: Prisma.JourneyEventWhereInput = {
    searchHistoryId: search.id,
    redirectLogId: null,
    metadata: { path: ["environment"], equals: environment },
    journey: { is: { visitorId: search.visitorId, visitor: { is: eligibleVisitor } } },
    OR: [{ product: search.type }, { product: null }],
  };
  const orderBy = [{ createdAt: "asc" as const }, { id: "asc" as const }];
  const [interactions, journeyLinks] = await Promise.all([
    db.journeyEvent.findMany({
      where: { AND: [exactSearch, { type: { in: selectionsOnly ? ["OFFER_SELECTED"] : [...interactionStages] } }, after(sourceCursor(cursor, "journey"))] },
      select: eventSelect, orderBy, take: MAX_EVENTS + 1,
    }),
    selectionsOnly ? [] : db.journeyEvent.findMany({
      where: { ...exactSearch, type: "SEARCH_COMPLETED" },
      select: { journeyId: true }, distinct: ["journeyId"], take: 2,
    }),
  ]);

  const rows: TimelineRow[] = interactions.map(row => ({
    id: row.id, createdAt: row.createdAt, source: "journey", event: optionalInteraction(row, search),
  }));

  // The page writer binds both keys only after establishing one exact search
  // and journey. A visit merely close in time cannot enter this timeline.
  if (journeyLinks.length === 1) {
    const pageOwners = search.userId === null && account ? [null, account] : [search.userId];
    const eligiblePages = Object.entries(pageViewCatalog).filter(([key, page]) =>
      "product" in page && page.product === search.type && pageViewCanLink(key));
    const visits = await db.analyticsEvent.findMany({
      where: {
        type: "PAGE_VIEW", name: "page_viewed", visitorId: search.visitorId,
        OR: pageOwners.map(userId => ({ userId })),
        visitor: { is: eligibleVisitor },
        AND: [
          { metadata: { path: ["environment"], equals: environment } },
          { metadata: { path: ["linkedSearchHistoryId"], equals: search.id } },
          { metadata: { path: ["linkedJourneyId"], equals: journeyLinks[0].journeyId } },
          { OR: eligiblePages.map(([key]) => ({ metadata: { path: ["pageKey"], equals: key } })) },
          { OR: ["web", "native"].map(transport => ({ metadata: { path: ["transport"], equals: transport } })) },
          after(sourceCursor(cursor, "page")),
        ],
      },
      select: { id: true, createdAt: true, metadata: true, userId: true }, orderBy, take: MAX_EVENTS + 1,
    });
    for (const visit of visits) {
      const projected = toAdminPageView(visit, environment);
      const visitMetadata = object(visit.metadata);
      const exact = pageOwners.includes(visit.userId) && projected?.product === search.type
        && visitMetadata?.linkedSearchHistoryId === search.id && visitMetadata?.linkedJourneyId === journeyLinks[0].journeyId
        && pageViewCanLink(visitMetadata?.pageKey);
      rows.push({
        id: visit.id, createdAt: visit.createdAt, source: "page",
        event: exact && projected ? {
          id: "p-" + visit.id, stage: "PAGE_VIEW", label: projected.label, detail: projected.pageView?.platform ?? null,
          evidence: "analytics", occurredAt: visit.createdAt.toISOString(), provider: null,
          offerReference: null, observedResult: null, handoff: null,
        } : null,
      });
    }
  }
  return { rows, eligible: true };
}

/** Every activity source is limited to this authorized search and environment. */
export function createAdminSearchScopedActivityReader(deps: Dependencies) {
  return async function read(searchId: string, params: URLSearchParams): Promise<SearchScopedActivityResult> {
    try {
      if (!(await deps.authorize())) return { status: "forbidden" };
      if (!ID.test(searchId)) return invalid("searchId", "Invalid search record.");
      for (const key of params.keys()) {
        if (key !== "environment" && key !== "cursor") return invalid(key, "Unknown query parameter.");
      }
      if (params.getAll("environment").length !== 1 || params.getAll("cursor").length > 1) {
        return invalid("environment", "Specify one environment and at most one cursor.");
      }
      const environment = params.get("environment");
      if (environment !== "staging" && environment !== "production") {
        return invalid("environment", "Invalid environment.");
      }
      const pagination = decodeCursor(params.get("cursor"), searchId, environment);
      if (!pagination.ok) return invalid("cursor", "Cursor does not match this search.");
      if (environment !== deps.environment()) {
        return { status: "ok", data: { events: [], nextCursor: null, searchOnly: true } };
      }
      const db = deps.database();
      if (!db) return { status: "unavailable" };

      const search = await db.searchHistory.findFirst({
        where: { id: searchId, query: { path: ["environment"], equals: environment } },
        select: searchSelect,
      });
      if (!search) return { status: "not_found" };

      const cursor = pagination.cursor;
      const snapshot = object(search.query)?.operationalHotelSnapshotId;
      const components = search.type === "PACKAGE" ? readPackageSearchRecord(object(search.query) ?? {}).components : [];
      const componentActivity = Promise.all(components.map(async part => {
        if (!part.requestId || !search.requestId) return { rows: [], eligible: false };
        const child = await db.searchHistory.findFirst({
          where: { requestId: part.requestId, countAsSearch: false, type: part.product === "flight" ? "FLIGHT" : part.product === "hotel" ? "HOTEL" : "CAR",
            AND: [
              { query: { path: ["environment"], equals: environment } },
              { query: { path: ["packageComponent", "parentSearchHistoryId"], equals: search.id } },
              { query: { path: ["packageComponent", "parentRequestId"], equals: search.requestId } },
              { query: { path: ["packageComponent", "stage"], equals: part.product } },
            ],
          },
          select: searchSelect,
        });
        if (!child) return { rows: [], eligible: false };
        const result = await readOptionalInteractions(db, child, environment, cursor, true);
        const component = part.product === "flight" ? "Flight" : part.product === "hotel" ? "Hotel" : "Car";
        return { ...result, rows: result.rows.map(row => ({
          ...row, event: row.event ? { ...row.event, label: component + " offer selected" } : null,
        })) };
      }));
      const [optional, handoffs, selections] = await Promise.all([
        readOptionalInteractions(db, search, environment, cursor),
        db.$queryRaw<HandoffRecord[]>(handoffEvidenceForSearchSql({
          id: search.id, requestId: search.requestId, packageParent: search.type === "PACKAGE", operationalHotelSnapshotId: typeof snapshot === "string" ? snapshot : null,
        }, environment, sourceCursor(cursor, "handoff"), MAX_EVENTS)),
        componentActivity,
      ]);
      // Canonical handoff events remain in Journey History. Each verified log
      // appears once here, including handoffs without optional Analytics.
      const rows = [...optional.rows, ...selections.flatMap(selection => selection.rows), ...handoffs.map((row): TimelineRow => ({
        id: row.id, createdAt: row.createdAt, source: "handoff", event: exactHandoff(row),
      }))].sort((left, right) => +left.createdAt - +right.createdAt || sourceOrder.indexOf(left.source) - sourceOrder.indexOf(right.source) || (search.type === "PACKAGE" ? (left.id < right.id ? -1 : left.id > right.id ? 1 : 0) : 0));

      const page = rows.slice(0, MAX_EVENTS);
      const last = page.at(-1);
      return { status: "ok", data: {
        events: page.flatMap(row => row.event ? [row.event] : []),
        searchOnly: !optional.eligible && !selections.some(selection => selection.eligible),
        nextCursor: rows.length > MAX_EVENTS && last
          ? encodeCursor(search.id, environment, { at: last.createdAt.toISOString(), source: last.source, id: last.id })
          : null,
      } };
    } catch {
      return { status: "unavailable" };
    }
  };
}
