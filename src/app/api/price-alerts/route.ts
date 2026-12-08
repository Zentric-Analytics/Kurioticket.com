import { NextResponse } from "next/server";
import { requireWebApiSession } from "@/lib/web-api-auth";
import { priceAlertSchema } from "@/lib/validation";
import { priceAlertRequestCommand, priceAlertRequestAttribution, PriceAlertMutationConflictError } from "@/services/priceAlertMutationCommand";
import { priceAlertMutationCapability, priceAlertMutationCapabilityHeader } from "@/shared/priceAlertMutationProtocol";
import {
  createPriceAlertWithReceipt,
  DuplicatePriceAlertError,
  PriceAlertUnavailableError,
  listUserPriceAlerts,
} from "@/services/priceTrackingService";

export async function GET() {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Login is required to view price alerts." }, { status: 401 });
  }

  try {
    const alerts = await listUserPriceAlerts(session.user.id);
    return NextResponse.json({ alerts }, { headers: { [priceAlertMutationCapabilityHeader]: priceAlertMutationCapability } });
  } catch {
    return NextResponse.json({ error: "We could not load your alerts. Please try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Login is required to create price alerts." }, { status: 401 });
  }
  const alertSession = { client: "WEB" as const, id: canonical?.accountSession.id,
    analyticsConsentChoice: canonical?.accountSession.user?.analyticsConsentChoice };
  const command = priceAlertRequestCommand(request, alertSession);
  if (command instanceof Response) return command;

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Please check the alert details." }, { status: 400 });
  }

  const parsed = priceAlertSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please check the alert details.", issues: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const outcome = await createPriceAlertWithReceipt({ userId: session.user.id, ...parsed.data }, priceAlertRequestAttribution(request, alertSession), command);
    return NextResponse.json(outcome, { status: 201 });
  } catch (error) {
    if (error instanceof PriceAlertUnavailableError) return NextResponse.json({ error: error.message, code: "FEATURE_DISABLED" }, { status: 503 });
    if (error instanceof DuplicatePriceAlertError) {
      return NextResponse.json({ error: error.message, duplicate: true, alert: error.alert }, { status: 409 });
    }
    if (error instanceof PriceAlertMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
    return NextResponse.json({ error: "We could not create your alert. Please try again." }, { status: 503 });
  }
}
