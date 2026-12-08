import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminEmptyState, AdminPageShell } from "@/components/admin/AdminPageShell";
import { AdminIdentityReference } from "@/components/admin/AdminIdentityReference";
import { AdminNetworkLocationValue } from "@/components/admin/AdminNetworkLocationValue";
import { JourneyEventHistory } from "@/components/admin/JourneyEventHistory";
import { SearchWorkspaceBackLink } from "@/components/admin/SearchWorkspaceBackLink";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { formatViewerTimestamp } from "@/lib/adminLocalTime";
import { decodeActivityJourneyReturn } from "@/lib/adminActivityJourneyNavigation";
import { journeyCalendarTimeZone, journeyDetailCalendarWindow } from "@/lib/adminJourneyDateRange";
import { resetStaleJourneyDateCursor } from "@/lib/adminJourneyDateCursor";
import { adminJourneys } from "@/services/adminJourneyService";

export const metadata = { title: "Admin Journey Detail" };

async function AdminJourneyDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const timeZone = await getAdminViewerTimeZone();
  const supplied = await searchParams;
  const tracked = supplied.view === "search";
  const now = new Date();
  const calendarTimeZone = journeyCalendarTimeZone(supplied, timeZone);
  const raw = calendarTimeZone ? resetStaleJourneyDateCursor(supplied, now, calendarTimeZone, id) : supplied;
  const fixed = calendarTimeZone ? journeyDetailCalendarWindow(raw, now, calendarTimeZone) : {};
  const backendRaw = { ...raw }; delete backendRaw.range; delete backendRaw.activityReturn; delete backendRaw.asOf;
  if (tracked) delete backendRaw.view;
  const input: Record<string, unknown> = { ...backendRaw, ...fixed, limit: one(raw.limit) || "50" };
  const result = tracked
    ? await adminJourneys.searchJourneyDetail(id, input, timeZone)
    : await adminJourneys.detail(id, input, calendarTimeZone);
  if (result.status === "not_found") notFound();
  const data = result.status === "ok" ? result.data : null;
  const searchJourney = data && "searchJourney" in data ? data.searchJourney : null;
  const location = data && "location" in data ? data.location : null;
  const sessionJourney = data && "journey" in data ? data.journey : null;
  const journey = searchJourney ?? sessionJourney;
  const identity = journey?.identity;
  const activityHref = identity ? identity.userId
    ? "/admin/users/user/" + encodeURIComponent(identity.userId) + "/activity"
    : "/admin/users/guest/" + encodeURIComponent(identity.visitorId) + "/activity" : null;

  return (
    <>
      <SearchWorkspaceBackLink href={returnHref(raw)} label={decodeActivityJourneyReturn(raw.activityReturn)?.split("?")[0].endsWith("/journeys") ? "Back to Journey History" : decodeActivityJourneyReturn(raw.activityReturn) ? "Back to Activity" : "Journeys"} />
      <AdminPageShell title="Journey detail" hideHeader>
      {result.status === "ok" && identity && journey ? (
        <div className="min-w-0 space-y-6 bg-white py-3 text-[#020617]">
          <section aria-labelledby="journey-details-heading" className="min-w-0 border-b border-[#D8E1EC] pb-5">
            <h2 id="journey-details-heading" className="mb-4 text-[15px] font-semibold text-[#020617]">Journey details</h2>
            <dl className="grid min-w-0 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
              {identity.userId ? <>
                <Field label="User ID" value={<AdminIdentityReference kind="user" id={identity.userId} href={activityHref} showLabel={false} />} />
                <Field label="Visitor ID" value={<AdminIdentityReference kind="visitor" id={identity.visitorId} showLabel={false} />} />
              </> : <Field label="Guest ID" value={<AdminIdentityReference kind="guest" id={identity.visitorId} href={activityHref} showLabel={false} />} />}
              {searchJourney ? <>
                <Field label="Search History ID" value={<Link href={"/admin/searches/" + encodeURIComponent(searchJourney.id) + "?" + new URLSearchParams({ environment: result.data.scope.environment })}
                  className="text-[#004BB8] hover:underline">{searchJourney.id}</Link>} />
                <Field label="Original identity" value={searchJourney.originalIdentity === "guest" ? "Search originally recorded as guest" : "Registered"} />
                <Field label="Search date" value={formatViewerTimestamp(searchJourney.searchedAt, timeZone)} />
                <Field label="Country" value={<AdminNetworkLocationValue observation={location?.observation}
                  countryCode={location?.countryCode} ipReference={location?.ipReference} timeZone={timeZone} />} />
                <Field label="Product" value={searchJourney.product} />
                {searchJourney.route ? <Field label="Route or destination" value={searchJourney.route} /> : null}
                <Field label={searchJourney.sessionJourneyIds.length === 1 ? "Session journey ID" : "Session journey IDs"}
                  value={<ul>{searchJourney.sessionJourneyIds.map(id => <li key={id}>{id}</li>)}</ul>} />
              </> : sessionJourney ? <>
                <Field label="Session journey ID" value={sessionJourney.id} />
                <Field label="Identity" value={sessionJourney.identity.kind} />
                <Field label="Started" value={formatViewerTimestamp(sessionJourney.startedAt, timeZone)} />
                <Field label="Products" value={sessionJourney.products.join(", ") || "Unavailable"} />
                <Field label="Recorded searches" value={String(sessionJourney.searchCount)} />
              </> : null}
              <Field label="First event in window" value={formatViewerTimestamp(journey.firstEventAt, timeZone)} />
              <Field label="Last event in window" value={formatViewerTimestamp(journey.lastEventAt, timeZone)} />
              <Field label="Providers" value={journey.providers.join(", ") || "Unavailable"} />
              <Field label="Recorded events" value={String(journey.eventCount)} />
              <Field label="Environment" value={result.data.scope.environment} />
            </dl>
          </section>
          <JourneyEventHistory events={result.data.events} environment={result.data.scope.environment} timeZone={timeZone}
            showSearchLocation={!searchJourney} />
          {result.data.nextCursor ? <div className="flex justify-end"><Link href={cursorHref(id, raw, result.data.nextCursor)} className="inline-flex h-9 items-center rounded-lg border border-[#D8E1EC] bg-white px-3 text-[13px] font-medium text-[#004BB8] hover:bg-[#F8FAFC]">Next events</Link></div> : null}
        </div>
      ) : (
        <AdminEmptyState title={result.status === "invalid" ? "Invalid journey request" : result.status === "forbidden" ? "Admin access required" : "Journey data unavailable"} message={"issues" in result ? result.issues.map((issue) => issue.field + ": " + issue.message).join(" ") : "The journey reader could not return this record."} />
      )}
      </AdminPageShell>
    </>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-[12px] font-normal text-[#64748B]">{label}</dt><dd className="mt-1 text-[13px] font-medium leading-5 text-[#020617] [overflow-wrap:anywhere]">{value}</dd></div>;
}
function one(value: string | string[] | undefined) { return typeof value === "string" ? value : ""; }
function cursorHref(id: string, raw: Record<string, string | string[] | undefined>, cursor: string) {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string" && value && key !== "cursor") p.set(key, value);
  p.set("cursor", cursor); p.set("limit", one(raw.limit) || "50");
  return "/admin/journeys/" + id + "?" + p.toString();
}

function returnHref(raw: Record<string, string | string[] | undefined>) {
  const activityReturn = decodeActivityJourneyReturn(raw.activityReturn);
  if (activityReturn) return activityReturn;
  // Always return to the filtered cohort, never to an arbitrary supplied URL.
  const p = new URLSearchParams();
  for (const key of ["range", "from", "to", "environment", "identity", "product", "provider", "stage", "userId", "visitorId"]) {
    const value = raw[key];
    if (typeof value === "string" && value.length <= 256 && value) p.set(key, value);
  }
  return "/admin/journeys" + (p.size ? "?" + p.toString() : "");
}

export default withAdminBehavioralPage("/admin/journeys/[id]", AdminJourneyDetailPage);
