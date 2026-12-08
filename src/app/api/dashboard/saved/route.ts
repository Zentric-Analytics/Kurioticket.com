import { NextResponse } from "next/server";
import { requireWebApiSession } from "@/lib/web-api-auth";
import { resolveApplicationSource } from "@/lib/application-source";
import { visitorTrackingDenied } from "@/lib/visitor-identity";
import { parseSavedMutationCommandKey, savedMutationCapability, savedMutationCapabilityHeader, savedMutationClockHeader, savedMutationCommandHeader, savedMutationSearchHeader, savedMutationSearchReference, savedMutationSessionHeader } from "@/shared/savedMutationProtocol";
import { ZodError } from "zod";

import {
  createSavedItemInputSchema,
  createUserSavedItem,
  createUserSavedItemWithReceipt,
  deleteSavedItemInputSchema,
  deleteUserSavedItem,
  deleteUserSavedItemWithReceipt,
  DuplicateSavedItemError,
  isSavedItemType,
  listUserSavedItems,
  SavedItemNotFoundError,
  SavedMutationConflictError,
} from "@/services/savedRecentService";

export const runtime = "nodejs";

function savedCommand(request: Request, accountSessionId?: string) {
  const value = request.headers.get(savedMutationCommandHeader);
  if (value === null) return;
  if (!accountSessionId || request.headers.get(savedMutationSessionHeader) !== accountSessionId) {
    return NextResponse.json({ error: "Saved mutation session changed." }, { status: 412 });
  }
  const now = Date.now();
  const command = parseSavedMutationCommandKey(value, now);
  if (!command) {
    return NextResponse.json({ error: "Invalid saved mutation key." }, {
      status: 400,
      headers: { [savedMutationClockHeader]: String(now) },
    });
  }
  const searchRequestId = savedMutationSearchReference(request.headers.get(savedMutationSearchHeader));
  return { ...command, accountSessionId, ...(searchRequestId ? {
    searchRequestId, searchScopeAllowed: !visitorTrackingDenied(request, "web"),
  } : {}) };
}

export async function GET(request: Request) {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type");

  if (type && !isSavedItemType(type)) {
    return NextResponse.json(
      { error: "Invalid saved item type.", allowedTypes: ["flight", "hotel", "car", "search"] },
      { status: 400 },
    );
  }

  const itemType = type && isSavedItemType(type) ? type : undefined;

  try {
    const result = await listUserSavedItems(session.user.id, { type: itemType });
    return NextResponse.json(result, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
  } catch (error) {
    console.error("[dashboard-saved:get]", error);
    return NextResponse.json({ error: "Unable to load saved items." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const command = savedCommand(request, canonical?.accountSession?.id ?? session.user.accountSessionId);
  if (command instanceof Response) return command;

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid saved item payload." }, { status: 400 });
  }

  const parsed = createSavedItemInputSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid saved item payload.", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const attribution = resolveApplicationSource(request, { client: "WEB" });
    const outcome = command
      ? await createUserSavedItemWithReceipt(session.user.id, parsed.data, attribution, command)
      : { item: await createUserSavedItem(session.user.id, parsed.data, attribution) };
    return NextResponse.json(outcome, { status: 201 });
  } catch (error) {
    if (error instanceof DuplicateSavedItemError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof SavedMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });

    if (!command) console.error("[dashboard-saved:post]", error);
    return NextResponse.json({ error: "Unable to save item." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const command = savedCommand(request, canonical?.accountSession?.id ?? session.user.accountSessionId);
  if (command instanceof Response) return command;

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid saved item delete request." }, { status: 400 });
  }

  const parsed = deleteSavedItemInputSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid saved item delete request.", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const attribution = resolveApplicationSource(request, { client: "WEB" });
    if (command) {
      const outcome = await deleteUserSavedItemWithReceipt(session.user.id, parsed.data, attribution, command);
      return NextResponse.json({ success: true, ...outcome });
    }
    await deleteUserSavedItem(session.user.id, parsed.data, attribution);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof SavedItemNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof SavedMutationConflictError) {
      return NextResponse.json({ error: error.message }, { status: 412 });
    }

    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid saved item delete request.", issues: error.flatten() },
        { status: 400 },
      );
    }

    if (!command) console.error("[dashboard-saved:delete]", error);
    return NextResponse.json({ error: "Unable to delete saved item." }, { status: 500 });
  }
}
