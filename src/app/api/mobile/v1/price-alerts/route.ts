import { NextResponse } from "next/server";
import { getMobileSession } from "@/lib/mobile-auth";
import { priceAlertSchema } from "@/lib/validation";
import { priceAlertRequestCommand, priceAlertRequestAttribution, PriceAlertMutationConflictError } from "@/services/priceAlertMutationCommand";
import { priceAlertMutationCapability, priceAlertMutationCapabilityHeader } from "@/shared/priceAlertMutationProtocol";
import { createPriceAlertWithReceipt, DuplicatePriceAlertError, listUserPriceAlerts, PriceAlertUnavailableError } from "@/services/priceTrackingService";

export async function GET(request: Request) {
  const session = await getMobileSession(request);
  if (!session || session.user.status !== "ACTIVE") return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json({ alerts: await listUserPriceAlerts(session.user.id) }, { headers: { [priceAlertMutationCapabilityHeader]: priceAlertMutationCapability } });
  } catch {
    return NextResponse.json({ error: "Unable to load price alerts." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const session = await getMobileSession(request);
  if (!session || session.user.status !== "ACTIVE") return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const alertSession = { id: session.id, client: "MOBILE" as const, platform: session.platform, appVersion: session.appVersion,
    analyticsConsentChoice: session.user.analyticsConsentChoice };
  const command = priceAlertRequestCommand(request, alertSession);
  if (command instanceof Response) return command;
  let payload: unknown;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "Please check the alert details." }, { status: 400 }); }
  if (!payload || typeof payload !== "object" || !["FLIGHT", "HOTEL", "CAR"].includes(String((payload as { type?: unknown }).type))) {
    return NextResponse.json({ error: "Only supported price alerts can be created here." }, { status: 400 });
  }
  const parsed = priceAlertSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: "Please check the alert details." }, { status: 400 });
  try {
    const outcome = await createPriceAlertWithReceipt({ userId: session.user.id, ...parsed.data }, priceAlertRequestAttribution(request, alertSession), command);
    return NextResponse.json(outcome, { status: 201 });
  } catch (error) {
    if (error instanceof PriceAlertUnavailableError) return NextResponse.json({ error: error.message, code: "FEATURE_DISABLED" }, { status: 503 });
    if (error instanceof DuplicatePriceAlertError) return NextResponse.json({ error: error.message, duplicate: true, alert: error.alert }, { status: 409 });
    if (error instanceof PriceAlertMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
    return NextResponse.json({ error: "Unable to create price alert." }, { status: 503 });
  }
}
