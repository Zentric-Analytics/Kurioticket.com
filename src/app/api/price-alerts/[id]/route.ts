import { NextResponse } from "next/server";
import { z } from "zod";

import { requireWebApiSession } from "@/lib/web-api-auth";
import { priceAlertRequestCommand, priceAlertRequestAttribution, PriceAlertMutationConflictError } from "@/services/priceAlertMutationCommand";
import {
  InvalidPriceAlertTransitionError,
  PriceAlertNotFoundError,
  PriceAlertUnavailableError,
  updateUserPriceAlertStatusWithReceipt,
} from "@/services/priceTrackingService";

const idSchema = z.string().trim().min(1).max(128);
const patchSchema = z.object({ status: z.enum(["ACTIVE", "PAUSED"]) }).strict();

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Login is required to update price alerts." }, { status: 401 });
  }
  const alertSession = { client: "WEB" as const, id: canonical?.accountSession.id,
    analyticsConsentChoice: canonical?.accountSession.user?.analyticsConsentChoice };
  const command = priceAlertRequestCommand(request, alertSession);
  if (command instanceof Response) return command;

  const id = idSchema.safeParse((await params).id);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = patchSchema.safeParse(body);

  if (!id.success || !parsed.success) {
    return NextResponse.json({ error: "Please check the alert update." }, { status: 400 });
  }

  try {
    const outcome = await updateUserPriceAlertStatusWithReceipt({
      id: id.data,
      userId: session.user.id,
      status: parsed.data.status,
    }, priceAlertRequestAttribution(request, alertSession), command);
    return NextResponse.json(outcome);
  } catch (error) {
    if (error instanceof PriceAlertUnavailableError) {
      return NextResponse.json({ error: error.message, code: "FEATURE_DISABLED" }, { status: 503 });
    }
    if (error instanceof PriceAlertNotFoundError) {
      return NextResponse.json({ error: "Price alert not found." }, { status: 404 });
    }
    if (error instanceof InvalidPriceAlertTransitionError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof PriceAlertMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
    return NextResponse.json({ error: "Unable to update price alert." }, { status: 503 });
  }
}
