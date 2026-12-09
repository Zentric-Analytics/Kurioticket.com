import * as crypto from "node:crypto";
import * as session from "@/lib/operationalSearchSession";
import * as wire from "@/lib/resultHandoffAuthorizationWire";
import * as environment from "@/lib/stagingSafety";
import * as searchBinding from "@/services/handoffSearchBinding";
import * as activation from "@/services/resultHandoffActivation";
import * as signing from "@/services/resultHandoffSigningKey";
import { loadIsolatedModule } from "./loadIsolatedModule";

export function makeResultHandoffAuthorizationFixture(enabled: (request: Request) => boolean | Promise<boolean>) {
  return loadIsolatedModule<typeof import("@/services/resultHandoffAuthorization")>("src/services/resultHandoffAuthorization.ts", {
    "node:crypto": crypto,
    "@/lib/operationalSearchSession": session,
    "@/lib/resultHandoffAuthorizationWire": wire,
    "@/lib/stagingSafety": environment,
    "./handoffSearchBinding": searchBinding,
    "./resultHandoffActivation": { ...activation, isResultHandoffActivationEnabled: async (request: Request) => enabled(request) },
    "./resultHandoffSigningKey": signing,
  });
}

/** Builds a grant issued by the old dedicated-key implementation for compatibility checks. */
export function makeLegacyResultHandoffAuthorizationFixture(
  binding: searchBinding.HandoffSearchBinding, scope: string, expiresAt: number, secret: string,
) {
  const signature = crypto.createHmac("sha256", secret).update(JSON.stringify([
    "travel-result-handoff-v2", binding.requestId, binding.bindingId, binding.originProduct,
    binding.userId, binding.sessionId, binding.transport, binding.environment,
    binding.packageComponent?.parentRequestId ?? null, binding.packageComponent?.stage ?? null, scope, expiresAt,
  ])).digest("base64url");
  return `v2.${expiresAt}.${signature}`;
}
