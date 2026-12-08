import { randomUUID } from "node:crypto";

import { productionSandboxHost, productionSandboxInventory } from "@/lib/productionSandboxPolicy";
import { getOptionalPrisma, getPrisma } from "@/lib/prisma";
import { writeOperationalAccountAudit } from "@/services/operationalAccountAuditService";
import { flightPriceAlertDuplicateKey } from "@/lib/price-alerts/flightPriceAlerts";
import { hotelPriceAlertDuplicateKey } from "@/lib/price-alerts/hotelPriceAlerts";
import { carPriceAlertDuplicateKey } from "@/lib/price-alerts/carPriceAlerts";
import { readCurrentHotelPriceAlertContext } from "@/lib/price-alerts/hotelPriceAlertContext";
import { isFeatureEnabled } from "@/lib/feature-controls/service";
import type { PriceAlertStatus, SearchType } from "@/generated/prisma/enums";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { ApplicationAttribution } from "@/lib/application-source";
import type { customerObservedPlatform } from "@/lib/activityTrackingContract";
import { priceAlertVerificationSnapshot } from "@/lib/priceAlertJourneyCorrelation";
import { lockPriceAlertMutationCommand, PriceAlertMutationConflictError, type PriceAlertMutationCommand } from "@/services/priceAlertMutationCommand";
import { priceAlertOptionalActivityEnabled } from "@/services/priceAlertOptionalActivityMode";
import { scopedPriceAlertReceipt } from "@/services/priceAlertMutationScope";
import type { PriceAlertAction } from "@/shared/priceAlertMutationProtocol";

export type AccountPriceAlert = {
  id: string;
  type: "FLIGHT" | "HOTEL" | "CAR";
  origin: string | null;
  destination: string;
  targetPrice: string | null;
  mode: "AUTOMATIC" | "TARGET";
  currency: string | null;
  status: "ACTIVE" | "PAUSED" | "TRIGGERED" | "EXPIRED" | "DELETED";
  createdAt: string;
  updatedAt: string;
  lastSeenPrice: string | null;
  lastCheckedAt: string | null;
  query: Record<string, unknown>;
};

export class DuplicatePriceAlertError extends Error {
  alert: AccountPriceAlert;

  constructor(alert: AccountPriceAlert) {
    super("You already have this price alert.");
    this.name = "DuplicatePriceAlertError";
    this.alert = alert;
  }
}

export class PriceAlertUnavailableError extends Error {
  constructor(message = "Price alerts are unavailable right now.") {
    super(message);
    this.name = "PriceAlertUnavailableError";
  }
}

export class PriceAlertNotFoundError extends Error {
  constructor() { super("Price alert not found."); this.name = "PriceAlertNotFoundError"; }
}

export class InvalidPriceAlertTransitionError extends Error {
  constructor() { super("This price alert cannot be changed to that status."); this.name = "InvalidPriceAlertTransitionError"; }
}

export function nextPriceAlertCheck(now = new Date()) {
  return new Date(now.getTime() + 1000 * 60 * 60 * 24);
}

function serializePriceAlert(alert: {
  id: string;
  type: SearchType;
  origin: string | null;
  destination: string;
  targetPrice: { toString: () => string } | number | string | null;
  mode: "AUTOMATIC" | "TARGET";
  currency: string | null;
  status: "ACTIVE" | "PAUSED" | "TRIGGERED" | "EXPIRED" | "DELETED";
  createdAt: Date;
  updatedAt: Date;
  lastSeenPrice?: { toString: () => string } | number | string | null;
  lastCheckedAt?: Date | null;
  query?: unknown;
}): AccountPriceAlert {
  if (alert.type !== "FLIGHT" && alert.type !== "HOTEL" && alert.type !== "CAR") {
    throw new PriceAlertUnavailableError("Unsupported price alert type.");
  }
  return {
    id: alert.id,
    type: alert.type,
    origin: alert.origin,
    destination: alert.destination,
    targetPrice: alert.targetPrice === null ? null : alert.targetPrice.toString(),
    mode: alert.mode,
    currency: alert.currency,
    status: alert.status,
    createdAt: alert.createdAt.toISOString(),
    updatedAt: alert.updatedAt.toISOString(),
    lastSeenPrice: alert.lastSeenPrice == null ? null : alert.lastSeenPrice.toString(),
    lastCheckedAt: alert.lastCheckedAt?.toISOString() ?? null,
    query: typeof alert.query === "object" && alert.query !== null && !Array.isArray(alert.query) ? alert.query as Record<string, unknown> : {},
  };
}

export async function listUserPriceAlerts(userId: string): Promise<AccountPriceAlert[]> {
  const db = getOptionalPrisma();

  if (!db) {
    return [];
  }

  try {
    const alerts = await db.priceAlert.findMany({
      where: {
        userId,
        status: {
          not: "DELETED",
        },
      },
      orderBy: {
        updatedAt: "desc",
      },
      select: {
        id: true,
        type: true,
        origin: true,
        destination: true,
        targetPrice: true,
        mode: true,
        currency: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        lastSeenPrice: true,
        lastCheckedAt: true,
        query: true,
      },
    });

    return alerts.map(serializePriceAlert);
  } catch (error) {
    console.error("[price-alerts:list-failed]", error);
    throw new PriceAlertUnavailableError("Unable to load price alerts.");
  }
}

type CreatePriceAlertInput = {
  userId: string;
  type: "FLIGHT" | "HOTEL" | "CAR";
  origin?: string;
  destination: string;
  targetPrice?: number;
  baselinePrice?: number;
  mode?: "AUTOMATIC" | "TARGET";
  currency: string;
  query: Record<string, unknown>;
};
type StatusInput = { id: string; userId: string; status: "ACTIVE" | "PAUSED" };
type DeleteInput = { id: string; userId: string };
type PriceAlertAttribution = ApplicationAttribution & { platform?: ReturnType<typeof customerObservedPlatform> };

const alertSelect = {
  id: true, type: true, origin: true, destination: true, targetPrice: true, baselinePrice: true,
  mode: true, currency: true, status: true, createdAt: true, updatedAt: true,
  lastSeenPrice: true, lastCheckedAt: true, query: true,
} satisfies Prisma.PriceAlertSelect;
type AlertRecord = Prisma.PriceAlertGetPayload<{ select: typeof alertSelect }>;
type MutationFailure =
  | { outcome: "duplicate"; alertId: string; failure: DuplicatePriceAlertError }
  | { outcome: "not_found" | "invalid_transition"; failure: PriceAlertNotFoundError | InvalidPriceAlertTransitionError };
type MutationDecision<T> = MutationFailure | { value: T; alert: AlertRecord; action: PriceAlertAction; previousStatus: PriceAlertStatus | null };

type MutationOperation<T extends object> = {
  userId: string;
  identity: unknown;
  attribution: PriceAlertAttribution;
  command?: PriceAlertMutationCommand;
  execute: (tx: Prisma.TransactionClient) => Promise<MutationDecision<T>>;
  replay: (tx: Prisma.TransactionClient, alertId: string) => Promise<T>;
};

function alertFailure(exists: boolean): MutationFailure {
  return exists ? { outcome: "invalid_transition", failure: new InvalidPriceAlertTransitionError() }
    : { outcome: "not_found", failure: new PriceAlertNotFoundError() };
}

async function getReplayAlert(tx: Prisma.TransactionClient, userId: string, id: string, expectedStatus?: PriceAlertStatus) {
  const alert = await tx.priceAlert.findFirst({ where: { id, userId, status: { not: "DELETED" } }, select: alertSelect });
  if (!alert || expectedStatus && alert.status !== expectedStatus) throw new PriceAlertMutationConflictError();
  return serializePriceAlert(alert);
}

async function duplicatePriceAlert(
  tx: Prisma.TransactionClient,
  input: CreatePriceAlertInput,
  mode: "AUTOMATIC" | "TARGET",
) {
  if (input.type === "HOTEL" && mode !== "TARGET") return;
  const duplicateKey = input.type === "FLIGHT" ? flightPriceAlertDuplicateKey
    : input.type === "HOTEL" ? hotelPriceAlertDuplicateKey : carPriceAlertDuplicateKey;
  const requestedKey = duplicateKey({ ...input, origin: input.origin ?? null, targetPrice: input.targetPrice ?? null, mode });
  if (!requestedKey) return;

  const lockKey = JSON.stringify([input.userId, input.type, requestedKey]);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('price-alert-equivalent'), hashtext(${lockKey}))`;
  const existingAlerts = await tx.priceAlert.findMany({
    where: { userId: input.userId, type: input.type, status: { in: ["ACTIVE", "PAUSED"] },
      destination: input.destination, currency: input.currency, ...(input.type === "HOTEL" ? {} : { mode, origin: input.origin }) },
    select: alertSelect,
  });
  return existingAlerts.find(alert => duplicateKey(alert) === requestedKey);
}

export function createPriceAlertMutationService(
  getDatabase: () => Pick<PrismaClient, "$transaction">,
  enabled: () => Promise<boolean>,
) {
  async function commit<T extends object>(operation: MutationOperation<T>): Promise<T & { mutationReceipt?: string }> {
    const { userId, identity, command, attribution } = operation;
    const committed = await getDatabase().$transaction(async tx => {
      const locked = command && await lockPriceAlertMutationCommand(tx, userId, command, identity);
      if (locked?.previous) {
        const previous = locked.previous;
        if (previous.outcome === "not_found") throw new PriceAlertNotFoundError();
        if (previous.outcome === "invalid_transition") throw new InvalidPriceAlertTransitionError();
        if (!previous.alertId) throw new PriceAlertMutationConflictError();
        if (previous.outcome === "duplicate") throw new DuplicatePriceAlertError(await getReplayAlert(tx, userId, previous.alertId));
        if (previous.outcome !== "success") throw new PriceAlertMutationConflictError();
        const value = await operation.replay(tx, previous.alertId);
        return { value: { ...value, ...(previous.auditId ? { mutationReceipt: previous.auditId } : {}) } };
      }

      const decision = await operation.execute(tx);
      if ("failure" in decision) {
        // A rejected operation must not start mutating if its target changes before retry.
        if (locked) await tx.priceAlertMutationCommand.create({ data: { ...locked.data,
          outcome: decision.outcome, alertId: decision.outcome === "duplicate" ? decision.alertId : undefined } });
        return { failure: decision.failure };
      }

      const { alert, action, previousStatus } = decision;
      const occurredAt = new Date();
      const scope = priceAlertOptionalActivityEnabled() && command?.searchScopeAllowed !== false ? command?.scope : undefined;
      const snapshot = locked && scope ? priceAlertVerificationSnapshot(alert) : null;
      const scopedReceipt = locked && scope && snapshot ? scopedPriceAlertReceipt(locked.data, scope.requestId, scope.resultId) : undefined;
      const auditId = locked ? scopedReceipt ?? randomUUID() : undefined;
      await writeOperationalAccountAudit(tx, { userId, type: "ALERT_CREATED", name: action, auditId, occurredAt,
        metadata: { ...attribution, product: alert.type, alertId: alert.id, mode: alert.mode, outcome: "confirmed" } });
      if (locked) {
        await tx.priceAlertMutationCommand.create({ data: {
          ...locked.data, outcome: "success", alertId: alert.id, auditId,
          ...(scopedReceipt && snapshot ? {
            evidence: { snapshot, previousStatus, status: alert.status },
            evidenceExpiresAt: new Date(Math.min(occurredAt.getTime() + 5 * 60_000, locked.data.expiresAt.getTime())),
          } : {}),
        } });
      }
      return { value: { ...decision.value, ...(auditId ? { mutationReceipt: auditId } : {}) } };
    });
    if ("failure" in committed) throw committed.failure;
    return committed.value;
  }

  async function execute<T>(work: () => Promise<T>, message: string) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof DuplicatePriceAlertError || error instanceof PriceAlertUnavailableError
        || error instanceof PriceAlertNotFoundError || error instanceof InvalidPriceAlertTransitionError
        || error instanceof PriceAlertMutationConflictError) throw error;
      console.error("[price-alerts:mutation-failed]", { error: error instanceof Error ? error.name : "UnknownError" });
      throw new PriceAlertUnavailableError(message);
    }
  }

  async function createPriceAlertWithReceipt(requested: CreatePriceAlertInput, attribution: PriceAlertAttribution = {}, command?: PriceAlertMutationCommand) {
    if (productionSandboxHost() && (productionSandboxInventory(requested.query) || requested.type !== "FLIGHT" || process.env.DUFFEL_API_KEY?.startsWith("duffel_test_"))) throw new PriceAlertUnavailableError();
    if (!(await enabled())) throw new PriceAlertUnavailableError();
    let input = requested;
    if (requested.type === "HOTEL") {
      const hotel = readCurrentHotelPriceAlertContext(requested.query, requested.destination);
      if (!hotel) throw new PriceAlertUnavailableError("Unable to create price alert.");
      input = { ...requested, destination: hotel.search.destination, query: { ...hotel.search, ...hotel.property } };
    }
    const mode = input.mode ?? "TARGET";
    if (mode === "TARGET" && input.targetPrice === undefined) throw new PriceAlertUnavailableError("Unable to create price alert.");
    return execute(() => commit<{ alert: AccountPriceAlert }>({
      userId: input.userId, identity: ["POST", { ...input, mode }], attribution, command,
      replay: async (tx, id) => ({ alert: await getReplayAlert(tx, input.userId, id) }),
      execute: async tx => {
        const duplicate = await duplicatePriceAlert(tx, input, mode);
        if (duplicate) return { outcome: "duplicate", alertId: duplicate.id, failure: new DuplicatePriceAlertError(serializePriceAlert(duplicate)) };
        const alert = await tx.priceAlert.create({ data: {
          ...input, query: input.query as Prisma.InputJsonValue, mode, nextCheckAt: nextPriceAlertCheck(),
        }, select: alertSelect });
        return { value: { alert: serializePriceAlert(alert) }, alert, action: "price_alert_created", previousStatus: null };
      },
    }), "Unable to create price alert.");
  }

  async function updateUserPriceAlertStatusWithReceipt(input: StatusInput, attribution: PriceAlertAttribution = {}, command?: PriceAlertMutationCommand) {
    if (input.status === "ACTIVE" && !(await enabled())) throw new PriceAlertUnavailableError();
    return execute(() => commit<{ alert: AccountPriceAlert }>({
      userId: input.userId, identity: ["PATCH", input.id, input.status], attribution, command,
      replay: async (tx, id) => ({ alert: await getReplayAlert(tx, input.userId, id, input.status) }),
      execute: async tx => {
        const current = input.status === "PAUSED" ? "ACTIVE" : "PAUSED";
        const [alert] = await tx.priceAlert.updateManyAndReturn({
          where: { id: input.id, userId: input.userId, status: current },
          data: { status: input.status, nextCheckAt: input.status === "ACTIVE" ? nextPriceAlertCheck() : null },
          select: alertSelect,
        });
        if (!alert) {
          const exists = await tx.priceAlert.findFirst({ where: { id: input.id, userId: input.userId, status: { not: "DELETED" } }, select: { id: true } });
          return alertFailure(Boolean(exists));
        }
        return { value: { alert: serializePriceAlert(alert) }, alert, previousStatus: current,
          action: input.status === "ACTIVE" ? "price_alert_reactivated" : "price_alert_paused" };
      },
    }), "Unable to update price alert.");
  }

  async function deleteUserPriceAlertWithReceipt(input: DeleteInput, attribution: PriceAlertAttribution = {}, command?: PriceAlertMutationCommand) {
    return execute(() => commit<{ deleted: true; id: string }>({
      userId: input.userId, identity: ["DELETE", input.id], attribution, command,
      replay: async (_tx, id) => ({ deleted: true as const, id }),
      execute: async tx => {
        const [existing] = await tx.$queryRaw<Array<{ status: PriceAlertStatus }>>`
          SELECT status::text FROM "PriceAlert"
          WHERE id = ${input.id} AND "userId" = ${input.userId} AND status <> 'DELETED'
          FOR UPDATE
        `;
        if (!existing) return alertFailure(false);
        const alert = await tx.priceAlert.update({ where: { id: input.id, userId: input.userId },
          data: { status: "DELETED", nextCheckAt: null }, select: alertSelect });
        return { value: { deleted: true as const, id: input.id }, alert, action: "price_alert_deleted", previousStatus: existing.status };
      },
    }), "Unable to delete price alert.");
  }

  return { createPriceAlertWithReceipt, updateUserPriceAlertStatusWithReceipt, deleteUserPriceAlertWithReceipt };
}

export const { createPriceAlertWithReceipt, updateUserPriceAlertStatusWithReceipt, deleteUserPriceAlertWithReceipt } =
  createPriceAlertMutationService(getPrisma, () => isFeatureEnabled("PRICE_ALERTS_ENABLED"));

export async function createPriceAlert(input: CreatePriceAlertInput) {
  return (await createPriceAlertWithReceipt(input)).alert;
}

export async function updateUserPriceAlertStatus(input: StatusInput) {
  return (await updateUserPriceAlertStatusWithReceipt(input)).alert;
}

export async function deleteUserPriceAlert(input: DeleteInput) {
  const { id, deleted } = await deleteUserPriceAlertWithReceipt(input);
  return { id, deleted };
}

export function getAlertCadence() {
  return "Price alerts in your account reflect saved provider-backed alert records.";
}
