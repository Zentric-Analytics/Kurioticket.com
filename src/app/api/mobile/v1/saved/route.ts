import { NextResponse } from "next/server";
import { resolveApplicationSource } from "@/lib/application-source";
import { getMobileSession } from "@/lib/mobile-auth";
import { nativeAnalyticsChoiceHeader } from "@/lib/visitor-consent-constants";
import { parseSavedMutationCommandKey, savedMutationCapability, savedMutationCapabilityHeader, savedMutationClockHeader, savedMutationCommandHeader, savedMutationSearchHeader, savedMutationSearchReference } from "@/shared/savedMutationProtocol";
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

type Session = { id?: string; user: { id: string; status: string }; platform?: string | null; appVersion?: string | null } | null;
type Dependencies = {
  session: (request: Request) => Promise<Session>;
  list: typeof listUserSavedItems;
  create: typeof createUserSavedItem;
  remove: typeof deleteUserSavedItem;
  createWithReceipt?: typeof createUserSavedItemWithReceipt;
  removeWithReceipt?: typeof deleteUserSavedItemWithReceipt;
};

function savedCommand(request: Request, accountSessionId?: string) {
  const value = request.headers.get(savedMutationCommandHeader);
  if (value === null) return;
  if (!accountSessionId) return NextResponse.json({ error: "Saved mutation session unavailable." }, { status: 412 });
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
    searchRequestId, searchScopeAllowed: request.headers.get(nativeAnalyticsChoiceHeader) !== "declined",
  } : {}) };
}

export function createSavedHandlers(deps: Dependencies = {
  session: getMobileSession, list: listUserSavedItems, create: createUserSavedItem, remove: deleteUserSavedItem,
}) {
  async function activeSession(request: Request) {
    const session = await deps.session(request);
    return session?.user.status === "ACTIVE" ? session : null;
  }
  const createWithReceipt = deps.createWithReceipt ?? createUserSavedItemWithReceipt;
  const removeWithReceipt = deps.removeWithReceipt ?? deleteUserSavedItemWithReceipt;

  return {
    GET: async (request: Request) => {
      const session = await activeSession(request);
      if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      const type = new URL(request.url).searchParams.get("type");
      if (type && !isSavedItemType(type)) return NextResponse.json({ error: "Invalid saved item type." }, { status: 400 });
      const result = await deps.list(session.user.id, { type: type && isSavedItemType(type) ? type : undefined });
      return NextResponse.json(result, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
    },
    POST: async (request: Request) => {
      const session = await activeSession(request);
      if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      const command = savedCommand(request, session.id);
      if (command instanceof Response) return command;
      const parsed = createSavedItemInputSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return NextResponse.json({ error: "Invalid saved item payload." }, { status: 400 });
      const attribution = resolveApplicationSource(request, { client: "MOBILE", platform: session.platform, appVersion: session.appVersion });
      try {
        const outcome = command
          ? await createWithReceipt(session.user.id, parsed.data, attribution, command)
          : { item: await deps.create(session.user.id, parsed.data, attribution) };
        return NextResponse.json(outcome, { status: 201 });
      } catch (error) {
        if (error instanceof DuplicateSavedItemError) return NextResponse.json({ error: error.message }, { status: 409 });
        if (error instanceof SavedMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
        return NextResponse.json({ error: "Unable to save item." }, { status: 500 });
      }
    },
    DELETE: async (request: Request) => {
      const session = await activeSession(request);
      if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      const command = savedCommand(request, session.id);
      if (command instanceof Response) return command;
      const parsed = deleteSavedItemInputSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return NextResponse.json({ error: "Invalid saved item delete request." }, { status: 400 });
      const attribution = resolveApplicationSource(request, { client: "MOBILE", platform: session.platform, appVersion: session.appVersion });
      try {
        if (command) {
          const outcome = await removeWithReceipt(session.user.id, parsed.data, attribution, command);
          return NextResponse.json({ success: true, ...outcome });
        }
        await deps.remove(session.user.id, parsed.data, attribution);
        return NextResponse.json({ success: true });
      } catch (error) {
        if (error instanceof SavedItemNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
        if (error instanceof SavedMutationConflictError) return NextResponse.json({ error: error.message }, { status: 412 });
        return NextResponse.json({ error: "Unable to delete saved item." }, { status: 500 });
      }
    },
  };
}

const handlers = createSavedHandlers();
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
