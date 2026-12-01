import { NextResponse } from "next/server";
import { requireAdminApiSession } from "@/lib/admin";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import {
  currentReferralAttributionEnvironment,
  getReferralAttributionSummary,
  parseAttributionDays,
} from "@/services/referralAttributionService";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireAdminApiSession();
  if (auth.response) return auth.response;

  const params = new URL(request.url).searchParams;
  const daysValue = params.get("days");
  const periodValue = params.get("period");
  if (periodValue !== null && periodValue !== "today" && periodValue !== "rolling") {
    return NextResponse.json({ error: "period must be today or rolling." }, { status: 400 });
  }
  const period = daysValue === "today" ? "today" : periodValue ?? "rolling";
  const days = parseAttributionDays(daysValue === "today" ? null : daysValue);
  if (days === null) {
    return NextResponse.json({ error: "days must be an integer between 1 and 90." }, { status: 400 });
  }

  const timeZone = period === "today" ? await getAdminViewerTimeZone(auth.session?.user?.id) : "UTC";
  return NextResponse.json(
    await getReferralAttributionSummary(days, currentReferralAttributionEnvironment(), period, timeZone),
    {
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Cookie, Authorization",
      },
    },
  );
}
