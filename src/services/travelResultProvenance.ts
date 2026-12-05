import { getPublicEnvironment, type PublicEnvironment } from "@/lib/stagingSafety";
import type { HandoffSearchBinding, VerifiedHandoffSearch } from "./handoffSearchBinding";

export type TravelResultGeneration = {
  id: string;
  refreshedFrom?: { resultId: string; generationId: string };
};

/** Private selection from the exact cache read that authorized the product action. */
export type TravelResultSelection = {
  resultId: string;
  rateId?: string;
  expiresAt: number;
  generation?: TravelResultGeneration;
};

export type TravelResultProvenance = Readonly<{
  version: 2;
  requestId: string;
  bindingId: string;
  product: HandoffSearchBinding["originProduct"];
  environment: PublicEnvironment;
  transport: HandoffSearchBinding["transport"];
  selection: Readonly<TravelResultSelection>;
}>;

/** Server-side acceptance evidence. This format confers no authorization. */
export type AcceptedTravelHandoff = TravelResultProvenance & Readonly<{
  owner: VerifiedHandoffSearch["owner"];
  requestedAtMs: number;
  acceptedAtMs: number;
  authorization?: Readonly<{ scope: string; expiresAtMs: number }>;
}>;

function opaqueId(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit
    && !/[\s\p{Cc}]/u.test(value);
}

export function readTravelResultGeneration(value: unknown): TravelResultGeneration | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { id, refreshedFrom } = value as Partial<TravelResultGeneration>;
  if (!opaqueId(id, 512)) return undefined;
  if (refreshedFrom === undefined) return { id };
  if (!refreshedFrom || typeof refreshedFrom !== "object"
    || !opaqueId(refreshedFrom.resultId, 4096) || !opaqueId(refreshedFrom.generationId, 512)
    || refreshedFrom.generationId === id) return undefined;
  return { id, refreshedFrom: { resultId: refreshedFrom.resultId, generationId: refreshedFrom.generationId } };
}

/** Snapshot authoritative cache evidence before handing it to the recorder. */
export function captureTravelResultProvenance(
  binding: HandoffSearchBinding | undefined,
  selected: TravelResultSelection | undefined,
  product: HandoffSearchBinding["originProduct"],
  resultId: string,
  acceptedAt: number,
): TravelResultProvenance | undefined {
  if (!binding || !selected || binding.originProduct !== product || binding.environment !== getPublicEnvironment()
    || selected.resultId !== resultId || !opaqueId(resultId, 4096)
    || !Number.isSafeInteger(acceptedAt) || !Number.isSafeInteger(selected.expiresAt) || selected.expiresAt <= acceptedAt
    || (product === "car" ? !opaqueId(selected.rateId, 512) : selected.rateId !== undefined)) return undefined;

  const generation = readTravelResultGeneration(selected.generation);
  if (selected.generation !== undefined && !generation) return undefined;
  return {
    version: 2,
    requestId: binding.requestId,
    bindingId: binding.bindingId,
    product,
    environment: binding.environment,
    transport: binding.transport,
    selection: { resultId, expiresAt: selected.expiresAt,
      ...(selected.rateId !== undefined ? { rateId: selected.rateId } : {}),
      ...(generation ? { generation } : {}) },
  };
}

export function acceptTravelResult(
  provenance: TravelResultProvenance,
  authorized: VerifiedHandoffSearch,
  requestedAtMs: number,
  acceptedAtMs: number,
  authorization?: AcceptedTravelHandoff["authorization"],
): AcceptedTravelHandoff | undefined {
  if (!Number.isSafeInteger(requestedAtMs) || requestedAtMs > acceptedAtMs
    || !Number.isSafeInteger(acceptedAtMs) || acceptedAtMs >= provenance.selection.expiresAt
    || authorized.requestId !== provenance.requestId || authorized.bindingId !== provenance.bindingId
    || (authorization && (!provenance.selection.generation || typeof authorization.scope !== "string" || !/^[a-zA-Z0-9:_-]{1,200}$/.test(authorization.scope)
      || !Number.isSafeInteger(authorization.expiresAtMs) || authorization.expiresAtMs <= acceptedAtMs))) return undefined;
  return { ...provenance, owner: authorized.owner, requestedAtMs, acceptedAtMs, ...(authorization ? { authorization } : {}) };
}

/** The writer attaches facts only to the exact correlation it accepted. */
export function matchesAcceptedTravelHandoff(
  accepted: AcceptedTravelHandoff,
  verified: VerifiedHandoffSearch,
  product: HandoffSearchBinding["originProduct"],
  resultId: string,
  requestedAt: number | undefined,
): boolean {
  return accepted.version === 2 && accepted.environment === getPublicEnvironment()
    && accepted.product === product && accepted.selection.resultId === resultId
    && accepted.owner === verified.owner && accepted.requestedAtMs === requestedAt
    && acceptTravelResult(accepted, verified, accepted.requestedAtMs, accepted.acceptedAtMs, accepted.authorization) !== undefined;
}
