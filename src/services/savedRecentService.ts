import {productionSandboxInventory} from "@/lib/productionSandboxPolicy";
import { z } from "zod";
import { resolveSavedFlightTime } from "@/shared/flights/savedFlightTime";
import { createHash, randomUUID } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { writeOperationalAccountAudit } from "@/services/operationalAccountAuditService";
import { confirmedSavedActivityMetadata } from "@/lib/savedActivityMetadata";
import { scopedSavedMutationReceipt } from "@/services/savedMutationSearchScope";
import type { ApplicationAttribution } from "@/lib/application-source";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export const savedItemTypes = ["flight", "hotel", "car", "search"] as const;
export type SavedItemType = (typeof savedItemTypes)[number];
const money = z.coerce.number().finite().nonnegative();
const text = z.string().trim().min(1).max(256);
const date = z.string().datetime({ offset: true });
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const json = z.record(z.string(), z.unknown());
export const createSavedItemInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flight"), provider: text, airlineName: text, flightNumber: z.string().max(64).nullish(), originAirport: text, destinationAirport: text, departureTime: z.string().max(64), arrivalTime: z.string().max(64), price: money, currency: z.string().length(3).transform(v => v.toUpperCase()).default("USD"), payload: json.default({}) }).transform((input, ctx) => {
    try {
      const departure = resolveSavedFlightTime(input.departureTime, input.originAirport);
      let arrival: ReturnType<typeof resolveSavedFlightTime>;
      try { arrival = resolveSavedFlightTime(input.arrivalTime, input.destinationAirport); }
      catch (error) {
        ctx.addIssue({ code: "custom", path: ["arrivalTime"], message: error instanceof Error ? error.message : "Unable to resolve arrival timezone." });
        return z.NEVER;
      }
      // Existing offset-qualified records retain their payload and meaning.
      const resolvedLocal = departure.timeZone || arrival.timeZone;
      return { ...input, departureTime: departure.instant, arrivalTime: arrival.instant,
        payload: resolvedLocal ? { ...input.payload, flightTime: { version: 1, departure, arrival } } : input.payload };
    } catch (error) {
      ctx.addIssue({ code: "custom", path: ["departureTime"], message: error instanceof Error ? error.message : "Unable to resolve flight timezone." });
      return z.NEVER;
    }
  }),
  z.object({ type: z.literal("hotel"), provider: text, hotelName: text, destination: text, checkIn: date, checkOut: date, totalPrice: money, currency: z.string().length(3).transform(v => v.toUpperCase()).default("USD"), payload: json.default({}) }),
  z.object({ type: z.literal("car"), resultId: text, provider: text, modelName: text, categoryLabel: text, pickupLocation: text, dropoffLocation: text, pickupDate: calendarDate, pickupTime: clockTime, dropoffDate: calendarDate, dropoffTime: clockTime, driverAge: z.union([z.literal("18-70"), z.coerce.number().int().min(18).max(70)]).transform(String), totalPrice: money, currency: z.string().length(3).transform(v => v.toUpperCase()), payload: json.default({}) }),
  z.object({ type: z.literal("search"), searchType: z.enum(["flight", "hotel", "car", "package"]), label: z.string().max(256).nullish(), origin: z.string().max(128).nullish(), destination: z.string().max(256).nullish(), checkIn: date.nullish(), checkOut: date.nullish(), query: json }),
]);
export const deleteSavedItemInputSchema = z.object({ type: z.enum(savedItemTypes), id: z.string().trim().min(1).max(128) });
export type CreateSavedItemInput = z.infer<typeof createSavedItemInputSchema>;
export type DeleteSavedItemInput = z.infer<typeof deleteSavedItemInputSchema>;
export class DuplicateSavedItemError extends Error {}
export class SavedItemNotFoundError extends Error {}
export class SavedMutationConflictError extends Error {}
export function isSavedItemType(value: string): value is SavedItemType { return (savedItemTypes as readonly string[]).includes(value); }
const db = () => getPrisma();
const iso = (value: Date | null) => value?.toISOString() ?? null;
export async function listUserSavedItems(userId: string, options: { type?: SavedItemType } = {}) {
  const [flights, hotels, cars, searches] = await Promise.all([
    !options.type || options.type === "flight" ? db().savedFlight.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }) : [],
    !options.type || options.type === "hotel" ? db().savedHotel.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }) : [],
    !options.type || options.type === "car" ? db().savedCar.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }) : [],
    !options.type || options.type === "search" ? db().savedSearch.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }) : [],
  ]);
  const items = [
    ...flights.map(x => ({ ...x, type: "flight" as const, price: Number(x.price), departureTime: iso(x.departureTime), arrivalTime: iso(x.arrivalTime), createdAt: iso(x.createdAt) })),
    ...hotels.map(x => ({ ...x, type: "hotel" as const, totalPrice: Number(x.totalPrice), checkIn: iso(x.checkIn), checkOut: iso(x.checkOut), createdAt: iso(x.createdAt) })),
    ...cars.map(x => ({ ...x, type: "car" as const, totalPrice: Number(x.totalPrice), createdAt: iso(x.createdAt) })),
    ...searches.map(x => ({ ...x, type: "search" as const, searchType: x.type.toLowerCase(), checkIn: iso(x.checkIn), checkOut: iso(x.checkOut), createdAt: iso(x.createdAt) })),
  ];
  const summary = { flights: flights.length, hotels: hotels.length, cars: cars.length, searches: searches.length, total: items.length };
  return { items, summary };
}
function stableSavedValue(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableSavedValue).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${stableSavedValue(child)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function carSavedSignature(input: Extract<CreateSavedItemInput, { type: "car" }>) {
  return createHash("sha256").update(JSON.stringify([
    input.resultId, input.provider.toLowerCase(), input.modelName.toLowerCase(),
    input.pickupLocation.toLowerCase(), input.dropoffLocation.toLowerCase(),
    input.pickupDate, input.pickupTime, input.dropoffDate, input.dropoffTime, input.driverAge,
  ])).digest("hex");
}
function savedActivityProduct(input: CreateSavedItemInput) {
  return (input.type === "search" ? input.searchType : input.type).toUpperCase() as "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE";
}
function savedActivityEventMetadata(input: CreateSavedItemInput, itemId: string, attribution: ApplicationAttribution) {
  return confirmedSavedActivityMetadata({
    product: savedActivityProduct(input),
    savedType: input.type,
    savedItemId: itemId,
    payload: input.type !== "search" ? input.payload : undefined,
    resultId: input.type === "car" ? input.resultId : undefined,
  }, attribution);
}
type SavedMutationCommand = {
  key: string;
  expiresAt: Date;
  accountSessionId: string;
  searchRequestId?: string;
  searchScopeAllowed?: boolean;
};

async function lockSavedMutationCommand(tx: Prisma.TransactionClient, userId: string, command: SavedMutationCommand,
  method: "POST" | "DELETE", input: CreateSavedItemInput | DeleteSavedItemInput) {
  const identity = { userId, environment: getPublicEnvironment(), key: command.key };
  const lockKey = JSON.stringify([identity.userId, identity.environment, identity.key]);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('saved-mutation-command'), hashtext(${lockKey}))`;
  const searchRequestId = input.type !== "search" ? command.searchRequestId : undefined;
  const fingerprint = createHash("sha256").update(stableSavedValue(
    searchRequestId ? [method, input, searchRequestId] : [method, input],
  )).digest("hex");
  const previous = await tx.savedMutationCommand.findUnique({ where: { userId_environment_key: identity } });
  if (command.expiresAt <= new Date()) throw new SavedMutationConflictError("Saved mutation key expired.");
  if (previous && (previous.fingerprint !== fingerprint || previous.accountSessionId !== command.accountSessionId)) {
    throw new SavedMutationConflictError("Saved mutation key already used.");
  }
  return { data: { ...identity, fingerprint, expiresAt: command.expiresAt, accountSessionId: command.accountSessionId },
    previous, searchRequestId: command.searchScopeAllowed === false ? undefined : searchRequestId };
}

function findSavedItem(tx: Prisma.TransactionClient, type: SavedItemType, where: { id: string; userId: string }) {
  return type === "flight" ? tx.savedFlight.findFirst({ where })
    : type === "hotel" ? tx.savedHotel.findFirst({ where })
      : type === "car" ? tx.savedCar.findFirst({ where })
        : tx.savedSearch.findFirst({ where });
}

function equivalentSavedItem(userId: string, input: CreateSavedItemInput) {
  // The lock uses exactly the same identity as the lookup, including JSON
  // equality fields but excluding prices that the lookup does not compare.
  if (input.type === "flight") {
    return { type: input.type, where: { userId, provider: input.provider, airlineName: input.airlineName, flightNumber: input.flightNumber ?? null, originAirport: input.originAirport, destinationAirport: input.destinationAirport, departureTime: new Date(input.departureTime), arrivalTime: new Date(input.arrivalTime), payload: { equals: input.payload as Prisma.InputJsonValue } } };
  }
  if (input.type === "hotel") {
    return { type: input.type, where: { userId, provider: input.provider, hotelName: input.hotelName, destination: input.destination, checkIn: new Date(input.checkIn), checkOut: new Date(input.checkOut), payload: { equals: input.payload as Prisma.InputJsonValue } } };
  }
  if (input.type === "search") {
    return { type: input.type, where: { userId, type: input.searchType.toUpperCase() as "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE", origin: input.origin ?? null, destination: input.destination ?? null, checkIn: input.checkIn ? new Date(input.checkIn) : null, checkOut: input.checkOut ? new Date(input.checkOut) : null, query: { equals: input.query as Prisma.InputJsonValue } } };
  }
  return { type: input.type, where: { userId, signature: carSavedSignature(input) } };
}

/** A first command records its outcome with the saved item and account audit. */
export function createSavedItemReceiptWriter(database: () => Pick<PrismaClient, "$transaction">, audit = false) {
  return async (userId: string, input: CreateSavedItemInput, attribution: ApplicationAttribution = {}, command?: SavedMutationCommand) => {
    if (productionSandboxInventory(input)) throw new Error("Sandbox inventory cannot be saved.");
    return database().$transaction(async tx => {
      const operation = command && await lockSavedMutationCommand(tx, userId, command, "POST", input);
      if (operation?.previous) {
        const { savedItemId, auditId } = operation.previous;
        const item = savedItemId && await findSavedItem(tx, input.type, { id: savedItemId, userId });
        if (!item) throw new SavedMutationConflictError("The original saved item is no longer available.");
        return { item, ...(auditId ? { mutationReceipt: auditId } : {}) };
      }
      const equivalent = equivalentSavedItem(userId, input);
      const retryIdentity = equivalent.type === "car"
        ? "car:" + userId + ":" + equivalent.where.signature
        : createHash("sha256").update(stableSavedValue(equivalent)).digest("hex");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('saved-item-retry'), hashtext(${retryIdentity}))`;
      const existing = equivalent.type === "flight" ? await tx.savedFlight.findFirst({ where: equivalent.where })
        : equivalent.type === "hotel" ? await tx.savedHotel.findFirst({ where: equivalent.where })
          : equivalent.type === "search" ? await tx.savedSearch.findFirst({ where: equivalent.where })
            : await tx.savedCar.findFirst({ where: equivalent.where });
      const item = existing ?? await createSavedItemInTransaction(tx, userId, input);
      const auditId = audit && !existing && operation
        ? scopedSavedMutationReceipt(operation.data, operation.searchRequestId) ?? randomUUID() : undefined;
      if (audit && !existing) await writeOperationalAccountAudit(tx, {
        userId, type: "SAVE", name: "saved_item_confirmed", auditId,
        metadata: savedActivityEventMetadata(input, item.id, attribution),
      });
      if (operation) await tx.savedMutationCommand.create({ data: { ...operation.data, savedItemId: item.id, auditId } });
      return { item, ...(auditId ? { mutationReceipt: auditId } : {}) };
    });
  };
}

export function createSavedItemWriter(database: () => Pick<PrismaClient, "$transaction">, audit = false) {
  const write = createSavedItemReceiptWriter(database, audit);
  return async (userId: string, input: CreateSavedItemInput, attribution: ApplicationAttribution = {}) =>
    (await write(userId, input, attribution)).item;
}
const writeUserSavedItem = createSavedItemReceiptWriter(getPrisma, true);
export async function createUserSavedItem(userId: string, input: CreateSavedItemInput, attribution: ApplicationAttribution = {}) {
  return (await writeUserSavedItem(userId, input, attribution)).item;
}
export function createUserSavedItemWithReceipt(userId: string, input: CreateSavedItemInput, attribution: ApplicationAttribution, command: SavedMutationCommand) {
  return writeUserSavedItem(userId, input, attribution, command);
}
async function createSavedItemInTransaction(tx: Prisma.TransactionClient, userId: string, input: CreateSavedItemInput) {
  try {
    if (input.type === "flight") return tx.savedFlight.create({ data: { userId, provider: input.provider, airlineName: input.airlineName, flightNumber: input.flightNumber, originAirport: input.originAirport, destinationAirport: input.destinationAirport, departureTime: new Date(input.departureTime), arrivalTime: new Date(input.arrivalTime), price: input.price, currency: input.currency, payload: input.payload as never } });
    if (input.type === "hotel") return tx.savedHotel.create({ data: { userId, provider: input.provider, hotelName: input.hotelName, destination: input.destination, checkIn: new Date(input.checkIn), checkOut: new Date(input.checkOut), totalPrice: input.totalPrice, currency: input.currency, payload: input.payload as never } });
    if (input.type === "car") {
      const signature = carSavedSignature(input);
      return tx.savedCar.upsert({ where: { userId_signature: { userId, signature } }, update: {}, create: { userId, signature, provider: input.provider, modelName: input.modelName, categoryLabel: input.categoryLabel, pickupLocation: input.pickupLocation, dropoffLocation: input.dropoffLocation, pickupDate: input.pickupDate, pickupTime: input.pickupTime, dropoffDate: input.dropoffDate, dropoffTime: input.dropoffTime, driverAge: input.driverAge, totalPrice: input.totalPrice, currency: input.currency, payload: input.payload as never } });
    }
    return tx.savedSearch.create({ data: { userId, type: input.searchType.toUpperCase() as "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE", label: input.label, origin: input.origin, destination: input.destination, checkIn: input.checkIn ? new Date(input.checkIn) : null, checkOut: input.checkOut ? new Date(input.checkOut) : null, query: input.query as never } });
  } catch (error) { if ((error as { code?: string }).code === "P2002") throw new DuplicateSavedItemError("Saved item already exists."); throw error; }
}
export function createSavedItemReceiptRemover(database: () => Pick<PrismaClient, "$transaction">) {
  return async (userId: string, input: DeleteSavedItemInput, attribution: ApplicationAttribution = {}, command?: SavedMutationCommand) => {
    const outcome = await database().$transaction(async tx => {
      const operation = command && await lockSavedMutationCommand(tx, userId, command, "DELETE", input);
      if (operation?.previous) {
        const { savedItemId, auditId } = operation.previous;
        return { deleted: savedItemId !== null, ...(auditId ? { mutationReceipt: auditId } : {}) };
      }
      // The target row supplies the product and result reference. A missing
      // target consumes a keyed command without creating an account audit.
      const where = { id: input.id, userId };
      const existing = await findSavedItem(tx, input.type, where);
      const deleted = existing && (input.type === "flight" ? await tx.savedFlight.deleteMany({ where })
        : input.type === "hotel" ? await tx.savedHotel.deleteMany({ where })
          : input.type === "car" ? await tx.savedCar.deleteMany({ where })
            : await tx.savedSearch.deleteMany({ where }));
      if (!existing || !deleted || deleted.count !== 1) {
        if (operation) await tx.savedMutationCommand.create({ data: { ...operation.data, savedItemId: null } });
        return { deleted: false };
      }
      const product = input.type === "search" ? (existing as { type: string }).type as "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE"
        : input.type.toUpperCase() as "FLIGHT" | "HOTEL" | "CAR";
      const auditId = operation ? scopedSavedMutationReceipt(operation.data, operation.searchRequestId) ?? randomUUID() : undefined;
      await writeOperationalAccountAudit(tx, {
        userId, type: "SAVE", name: "saved_item_removed", auditId,
        metadata: confirmedSavedActivityMetadata({
          savedType: input.type,
          savedItemId: input.id,
          product,
          payload: input.type === "search" ? undefined : (existing as { payload: unknown }).payload,
        }, attribution),
      });
      if (operation) await tx.savedMutationCommand.create({ data: { ...operation.data, savedItemId: input.id, auditId } });
      return { deleted: true, ...(auditId ? { mutationReceipt: auditId } : {}) };
    });
    if (!outcome.deleted) throw new SavedItemNotFoundError("Saved item was not found.");
    return outcome.mutationReceipt ? { mutationReceipt: outcome.mutationReceipt } : {};
  };
}
export function createSavedItemRemover(database: () => Pick<PrismaClient, "$transaction">) {
  const remove = createSavedItemReceiptRemover(database);
  return async (userId: string, input: DeleteSavedItemInput, attribution: ApplicationAttribution = {}) => {
    await remove(userId, input, attribution);
  };
}
const removeUserSavedItem = createSavedItemReceiptRemover(getPrisma);
export async function deleteUserSavedItem(
  userId: string, input: DeleteSavedItemInput, attribution: ApplicationAttribution = {},
) {
  await removeUserSavedItem(userId, input, attribution);
}
export function deleteUserSavedItemWithReceipt(userId: string, input: DeleteSavedItemInput, attribution: ApplicationAttribution, command: SavedMutationCommand) {
  return removeUserSavedItem(userId, input, attribution, command);
}
