import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { operationalSearchTransport, type OperationalSessionReference, type PreparedOperationalSession } from "@/lib/operationalSearchSession";
import { getPublicEnvironment, type PublicEnvironment } from "@/lib/stagingSafety";

export const handoffSearchMaxLifetimeMs = 60 * 60_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const proofPattern = /^[A-Za-z0-9_-]{43}$/;

export type HandoffSearchBinding = {
  requestId: string;
  bindingId: string;
  originProduct: "flight" | "hotel" | "car";
  userId: string | null;
  sessionId: string;
  transport: "web" | "ios" | "android";
  environment: PublicEnvironment;
  expiresAt: number;
  /** Private candidate. The history writer establishes the authoritative parent relationship. */
  packageComponent?: { parentRequestId: string; stage: HandoffSearchBinding["originProduct"] };
};

export type VerifiedHandoffSearch = {
  requestId: string;
  bindingId: string;
  owner: "registered" | "guest" | "guest-to-registered";
};

export type HandoffCorrelationReason = "invalid_result_reference" | "expired_result_reference"
  | "identity_mismatch" | "conflicting_evidence" | "search_persistence_pending" | "missing_search_reference";

export function readStoredHandoffSearchBinding(value: unknown): HandoffSearchBinding | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const binding = value as HandoffSearchBinding;
  if (typeof binding.requestId !== "string" || !uuid.test(binding.requestId)
    || typeof binding.bindingId !== "string" || !uuid.test(binding.bindingId)
    || typeof binding.sessionId !== "string" || !uuid.test(binding.sessionId)
    || (binding.userId !== null && (typeof binding.userId !== "string" || !binding.userId))
    || !["flight", "hotel", "car"].includes(binding.originProduct)
    || !["web", "ios", "android"].includes(binding.transport)
    || !["staging", "production"].includes(binding.environment)
    || !Number.isSafeInteger(binding.expiresAt)) return;
  if (binding.packageComponent !== undefined) {
    const component = binding.packageComponent;
    if (!component || typeof component !== "object" || Array.isArray(component)
      || typeof component.parentRequestId !== "string" || !uuid.test(component.parentRequestId)
      || component.parentRequestId === binding.requestId || component.stage !== binding.originProduct) return;
  }
  return binding;
}

export function createHandoffSearchBinding({ requestId, originProduct, identity, session, request, now = Date.now(), packageComponent }: {
  requestId: string;
  originProduct: HandoffSearchBinding["originProduct"];
  identity: { userId: string | null };
  session: PreparedOperationalSession | null;
  request: Request;
  now?: number;
  packageComponent?: HandoffSearchBinding["packageComponent"];
}): HandoffSearchBinding | undefined {
  const transport = operationalSearchTransport(request);
  if (!session || !transport || (!identity.userId && request.headers.has("authorization"))) return;
  return readStoredHandoffSearchBinding({ requestId, bindingId: randomUUID(), originProduct,
    userId: identity.userId, sessionId: session.reference.id, transport,
    environment: session.reference.environment, expiresAt: now + handoffSearchMaxLifetimeMs,
    ...(packageComponent ? { packageComponent } : {}) });
}

function sign(binding: HandoffSearchBinding): string | undefined {
  const key = [process.env.AUTH_SECRET, process.env.NEXTAUTH_SECRET].find(value => value && value.length >= 32);
  if (!key) return;
  return createHmac("sha256", key).update(JSON.stringify([
    "handoff-search-result-v1", binding.bindingId, binding.requestId, binding.originProduct, binding.userId,
    binding.sessionId, binding.transport, binding.environment, binding.expiresAt,
  ])).digest("base64url");
}

export function handoffSearchProof(binding: HandoffSearchBinding | undefined) {
  const correlationProof = binding && sign(binding);
  return correlationProof && binding ? { correlationProof, correlationProofExpiresAt: binding.expiresAt } : {};
}

export function handoffSearchHistoryMetadata(binding: HandoffSearchBinding | undefined) {
  return binding ? { handoffBindingId: binding.bindingId } : {};
}

/** The caller must supply the binding read from the exact live selected offer. */
export function verifyHandoffSearchBinding({ request, binding, proof, product, userId, session, references, now = Date.now() }: {
  request: Request;
  binding: HandoffSearchBinding;
  proof: unknown;
  product: "flight" | "hotel" | "car";
  userId: string | null;
  session: OperationalSessionReference | null;
  references: readonly unknown[];
  now?: number;
}): { verified: VerifiedHandoffSearch } | { reason: HandoffCorrelationReason } {
  const proofPresent = proof !== undefined;
  if (binding.environment !== getPublicEnvironment() || binding.transport !== operationalSearchTransport(request)
    || binding.originProduct !== product) return { reason: "conflicting_evidence" };
  if (binding.expiresAt <= now || binding.expiresAt > now + handoffSearchMaxLifetimeMs) return { reason: "expired_result_reference" };
  if (references.some(reference => reference !== undefined &&
    (typeof reference !== "string" || reference.toLowerCase() !== binding.requestId))) return { reason: "conflicting_evidence" };
  const expected = proofPresent ? sign(binding) : undefined;
  if (proofPresent && (typeof proof !== "string" || !proofPattern.test(proof) || !expected
    || !timingSafeEqual(Buffer.from(proof), Buffer.from(expected)))) return { reason: "invalid_result_reference" };

  return verifyHandoffSearchOwnership({ request, binding, userId, session, proofPresent, now });
}

/** Call only after validating the selected offer's provenance and any presented proof. */
export function verifyHandoffSearchOwnership({ request, binding, userId, session, proofPresent, now }: {
  request: Request;
  binding: HandoffSearchBinding;
  userId: string | null;
  session: OperationalSessionReference | null;
  proofPresent: boolean;
  now: number;
}): { verified: VerifiedHandoffSearch } | { reason: HandoffCorrelationReason } {
  const sameSession = session?.id === binding.sessionId && session.environment === binding.environment
    && session.expiresAt.getTime() > now;
  if (binding.userId ? binding.userId !== userId
    // The result proof alone does not transfer guest history to an account.
    : userId ? !sameSession || !proofPresent : (!sameSession && !proofPresent) || request.headers.has("authorization")) {
    return { reason: !binding.userId && !userId && !proofPresent && !session ? "missing_search_reference" : "identity_mismatch" };
  }
  return { verified: { requestId: binding.requestId, bindingId: binding.bindingId,
    owner: binding.userId ? "registered" : userId ? "guest-to-registered" : "guest" } };
}
