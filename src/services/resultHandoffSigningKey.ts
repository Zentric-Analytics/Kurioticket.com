import { hkdfSync } from "node:crypto";
import { resolveAuthSecret } from "@/lib/authSecret";
import type { PublicEnvironment } from "@/lib/stagingSafety";

const derivationSalt = "kurioticket.com/server-signing/hkdf-sha256/v1";
const derivationPurpose = "kurioticket.com/travel-result-handoff/v2/staging";

export function deriveStagingResultHandoffSigningKey(environment: PublicEnvironment): Buffer | undefined {
  if (environment !== "staging") return;
  // Use the same canonical secret on every instance. A present but invalid
  // primary secret must not cause some instances to sign under another root.
  const root = resolveAuthSecret(process.env);
  if (root.length < 32 || root !== root.trim()) return;
  return Buffer.from(hkdfSync("sha256", root, derivationSalt, derivationPurpose, 32));
}

/** Verify grants from the earlier dedicated key, if one was configured. */
export function readLegacyResultHandoffSigningKey(): string | undefined {
  const key = process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET;
  if (!key || key.length < 32 || key === process.env.AUTH_SECRET || key === process.env.NEXTAUTH_SECRET) return;
  return key;
}
