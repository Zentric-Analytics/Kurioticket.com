import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

import type { Prisma } from "@/generated/prisma/client";
import { resolveApplicationSource } from "@/lib/application-source";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { nativeAnalyticsChoiceHeader } from "@/lib/visitor-consent-constants";
import { visitorTrackingDenied } from "@/lib/visitor-identity";
import {
  parsePriceAlertMutationCommandKey, priceAlertMutationClockHeader, priceAlertMutationCommandHeader,
  priceAlertMutationScopeFromHeaders, priceAlertMutationSessionHeader, type PriceAlertMutationScope,
} from "@/shared/priceAlertMutationProtocol";

export type PriceAlertMutationCommand = {
  key: string;
  expiresAt: Date;
  accountSessionId: string;
  scope?: PriceAlertMutationScope;
  searchScopeAllowed?: boolean;
};

export class PriceAlertMutationConflictError extends Error {
  constructor() {
    super("This price alert command can no longer be applied.");
    this.name = "PriceAlertMutationConflictError";
  }
}

type AlertSession = {
  id?: string;
  client: "WEB" | "MOBILE";
  platform?: string | null;
  appVersion?: string | null;
  analyticsConsentChoice?: string | null;
};

export function priceAlertRequestAttribution(request: Request, session: AlertSession) {
  const attribution = resolveApplicationSource(request, session);
  if (attribution.applicationSource === "IOS") return { ...attribution, platform: "iOS app" } as const;
  if (attribution.applicationSource === "ANDROID") return { ...attribution, platform: "Android app" } as const;
  if (attribution.applicationSource !== "WEB") return attribution;
  const mobileHint = request.headers.get("sec-ch-ua-mobile");
  const platform = mobileHint === "?1" ? "Mobile web (reported)" : mobileHint === "?0" ? "Desktop web (reported)" : "Website";
  return { ...attribution, platform } as const;
}

export function priceAlertRequestCommand(request: Request, session: AlertSession): PriceAlertMutationCommand | Response | undefined {
  const value = request.headers.get(priceAlertMutationCommandHeader);
  if (value === null) return;
  if (!session.id || session.client === "WEB" && request.headers.get(priceAlertMutationSessionHeader) !== session.id) {
    return NextResponse.json({ error: "Price alert session changed." }, { status: 412 });
  }
  const now = Date.now();
  const command = parsePriceAlertMutationCommandKey(value, now);
  if (!command) {
    return NextResponse.json({ error: "Invalid price alert mutation key." }, {
      status: 400, headers: { [priceAlertMutationClockHeader]: String(now) },
    });
  }
  const scope = priceAlertMutationScopeFromHeaders(request.headers);
  const nativeChoice = request.headers.get(nativeAnalyticsChoiceHeader);
  const transportAllowsTracking = session.client === "WEB" ? !visitorTrackingDenied(request, "web")
    : nativeChoice !== "declined" && nativeChoice !== "undecided";
  const searchScopeAllowed = session.analyticsConsentChoice !== "declined" && transportAllowsTracking;
  return { ...command, accountSessionId: session.id, ...(scope ? {
    scope, searchScopeAllowed,
  } : {}) };
}

export async function lockPriceAlertMutationCommand(
  tx: Prisma.TransactionClient,
  userId: string,
  command: PriceAlertMutationCommand,
  mutation: unknown,
) {
  const identity = { userId, environment: getPublicEnvironment(), key: command.key };
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('price-alert-mutation-command'), hashtext(${JSON.stringify(identity)}))`;
  const normalized = JSON.stringify([mutation, command.scope], (_name, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([first], [second]) => first.localeCompare(second))) : value);
  const fingerprint = createHash("sha256").update(normalized).digest("hex");
  const previous = await tx.priceAlertMutationCommand.findUnique({ where: { userId_environment_key: identity } });
  const now = new Date();
  if (command.expiresAt <= now || previous && (previous.expiresAt <= now
    || previous.accountSessionId !== command.accountSessionId || previous.fingerprint !== fingerprint)) {
    throw new PriceAlertMutationConflictError();
  }
  return { data: { ...identity, fingerprint, accountSessionId: command.accountSessionId, expiresAt: command.expiresAt }, previous };
}
