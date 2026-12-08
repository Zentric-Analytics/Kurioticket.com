import { NextResponse } from "next/server";
import { z } from "zod";
import { getMobileSession } from "@/lib/mobile-auth";
import { priceAlertRequestCommand, priceAlertRequestAttribution, PriceAlertMutationConflictError } from "@/services/priceAlertMutationCommand";
import { deleteUserPriceAlertWithReceipt, InvalidPriceAlertTransitionError, PriceAlertNotFoundError, PriceAlertUnavailableError, updateUserPriceAlertStatusWithReceipt } from "@/services/priceTrackingService";

const idSchema = z.string().trim().min(1).max(128);
const patchSchema = z.object({ status: z.enum(["ACTIVE", "PAUSED"]) }).strict();
type Context = { params: Promise<{ id: string }> };
async function authorize(request: Request) {
  const session = await getMobileSession(request);
  return session?.user.status === "ACTIVE" ? session : null;
}

export async function PATCH(request: Request, { params }: Context) {
  const session = await authorize(request);
  if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const alertSession = { id: session.id, client: "MOBILE" as const, platform: session.platform, appVersion: session.appVersion,
    analyticsConsentChoice: session.user.analyticsConsentChoice };
  const command = priceAlertRequestCommand(request, alertSession);
  if (command instanceof Response) return command;
  const id = idSchema.safeParse((await params).id);
  let body: unknown; try { body = await request.json(); } catch { body = null; }
  const parsed = patchSchema.safeParse(body);
  if (!id.success || !parsed.success) return NextResponse.json({ error: "Please check the alert update." }, { status: 400 });
  try {
    return NextResponse.json(await updateUserPriceAlertStatusWithReceipt({ id: id.data, userId: session.user.id, status: parsed.data.status },
      priceAlertRequestAttribution(request, alertSession), command));
  }
  catch (error) {
    if (error instanceof PriceAlertUnavailableError) return NextResponse.json({ error: error.message, code: "FEATURE_DISABLED" }, { status: 503 });
    if (error instanceof PriceAlertNotFoundError) return NextResponse.json({ error: "Price alert not found." }, { status: 404 });
    if (error instanceof InvalidPriceAlertTransitionError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof PriceAlertMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
    return NextResponse.json({ error: "Unable to update price alert." }, { status: 503 });
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const session = await authorize(request);
  if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const alertSession = { id: session.id, client: "MOBILE" as const, platform: session.platform, appVersion: session.appVersion,
    analyticsConsentChoice: session.user.analyticsConsentChoice };
  const command = priceAlertRequestCommand(request, alertSession);
  if (command instanceof Response) return command;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "Price alert not found." }, { status: 404 });
  try {
    return NextResponse.json(await deleteUserPriceAlertWithReceipt({ id: id.data, userId: session.user.id },
      priceAlertRequestAttribution(request, alertSession), command));
  }
  catch (error) {
    if (error instanceof PriceAlertNotFoundError) return NextResponse.json({ error: "Price alert not found." }, { status: 404 });
    if (error instanceof PriceAlertMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
    return NextResponse.json({ error: "Unable to delete price alert." }, { status: 503 });
  }
}
