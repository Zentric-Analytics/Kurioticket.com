import { createHmac, timingSafeEqual } from "node:crypto";
import { operationalSearchTransport, type OperationalSessionReference } from "@/lib/operationalSearchSession";
import {
  resultHandoffAuthorizationPattern, resultHandoffProtocol, resultHandoffProtocolHeader, type ResultHandoffAuthorizationResponse,
} from "@/lib/resultHandoffAuthorizationWire";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { verifyHandoffSearchOwnership, type HandoffCorrelationReason, type HandoffSearchBinding, type VerifiedHandoffSearch } from "./handoffSearchBinding";
import { isResultHandoffActivationEnabled, supportsStagingResultHandoff } from "./resultHandoffActivation";
import { deriveStagingResultHandoffSigningKey, readLegacyResultHandoffSigningKey } from "./resultHandoffSigningKey";

const scopePattern = /^[a-zA-Z0-9:_-]{1,200}$/;
const deadlinePattern = /^[0-9]{13}$/;

function validScope(scope: unknown): scope is string {
  return typeof scope === "string" && scopePattern.test(scope);
}

function supportsResultAuthorization(request: Request) {
  return request.headers.get(resultHandoffProtocolHeader) === resultHandoffProtocol;
}

export async function canIssueResultHandoffAuthorization(request: Request) {
  return supportsStagingResultHandoff(request) && Boolean(deriveStagingResultHandoffSigningKey(getPublicEnvironment()))
    && await isResultHandoffActivationEnabled(request);
}

function signedAuthority(binding: HandoffSearchBinding, scope: string, expiresAt: number, key: string | Buffer) {
  return createHmac("sha256", key).update(JSON.stringify([
    "travel-result-handoff-v2", binding.requestId, binding.bindingId, binding.originProduct,
    binding.userId, binding.sessionId, binding.transport, binding.environment,
    binding.packageComponent?.parentRequestId ?? null, binding.packageComponent?.stage ?? null, scope, expiresAt,
  ])).digest("base64url");
}

/** Only call after a trusted search or an authorized refresh has published this exact scope. */
export async function issueResultHandoffAuthorization(
  binding: HandoffSearchBinding | undefined, scope: string, expiresAt: number, request: Request,
): Promise<ResultHandoffAuthorizationResponse> {
  if (!binding || !supportsStagingResultHandoff(request) || binding.environment !== getPublicEnvironment()
    || binding.transport !== operationalSearchTransport(request)
    || !validScope(scope) || !Number.isSafeInteger(expiresAt) || !deadlinePattern.test(String(expiresAt))
    || expiresAt <= Date.now()) return {};
  const key = deriveStagingResultHandoffSigningKey(binding.environment);
  if (!key || !await isResultHandoffActivationEnabled(request) || expiresAt <= Date.now()) return {};
  return {
    resultHandoffAuthorization: `v2.${expiresAt}.${signedAuthority(binding, scope, expiresAt, key)}`,
    resultHandoffAuthorizationExpiresAt: expiresAt,
  };
}

type AuthorizationDecision = { verified: VerifiedHandoffSearch; authorizationExpiresAt: number }
  | { reason: HandoffCorrelationReason };

/** Scope and selected expiry must come from the exact published result read by the caller. */
export function verifyResultHandoffAuthorization({
  request, binding, scope, proof, resultExpiresAt, product = binding.originProduct, userId, session, references,
  trustedTransport, allowAccountRecovery, now = Date.now(),
}: {
  request: Request;
  binding: HandoffSearchBinding;
  scope: string;
  proof: unknown;
  resultExpiresAt: number;
  product?: HandoffSearchBinding["originProduct"];
  userId: string | null;
  session: OperationalSessionReference | null;
  references: readonly unknown[];
  trustedTransport?: HandoffSearchBinding["transport"];
  allowAccountRecovery?: boolean;
  now?: number;
}): AuthorizationDecision {
  if (binding.environment !== getPublicEnvironment() || binding.transport !== operationalSearchTransport(request)
    || (trustedTransport && binding.transport !== trustedTransport) || binding.originProduct !== product
    || references.some(reference => reference !== undefined &&
      (typeof reference !== "string" || reference.toLowerCase() !== binding.requestId))) return { reason: "conflicting_evidence" };
  if (!supportsResultAuthorization(request) || !validScope(scope)) return { reason: "invalid_result_reference" };
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(resultExpiresAt) || resultExpiresAt <= now) {
    return { reason: "expired_result_reference" };
  }

  if (proof === undefined) {
    // An updated client may recover its authenticated account's exact result.
    // Guest ownership and account transfers always need the supplied grant.
    if (!allowAccountRecovery || !supportsStagingResultHandoff(request) || !binding.userId) {
      return { reason: "missing_search_reference" };
    }
    const owner = verifyHandoffSearchOwnership({ request, binding, userId, session, proofPresent: false, now });
    return "verified" in owner ? { ...owner, authorizationExpiresAt: resultExpiresAt } : owner;
  }
  const parsed = typeof proof === "string" && resultHandoffAuthorizationPattern.test(proof) ? proof.split(".") : undefined;
  if (!parsed) return { reason: "invalid_result_reference" };
  const expiresAt = Number(parsed[1]);
  const derivedKey = supportsStagingResultHandoff(request) ? deriveStagingResultHandoffSigningKey(binding.environment) : undefined;
  const legacyKey = readLegacyResultHandoffSigningKey();
  const received = Buffer.from(parsed[2]);
  if (![derivedKey, legacyKey].some(key => key &&
    timingSafeEqual(received, Buffer.from(signedAuthority(binding, scope, expiresAt, key))))) {
    return { reason: "invalid_result_reference" };
  }
  if (expiresAt <= now) return { reason: "expired_result_reference" };
  const owner = verifyHandoffSearchOwnership({ request, binding, userId, session, proofPresent: true, now });
  return "verified" in owner ? { ...owner, authorizationExpiresAt: expiresAt } : owner;
}
