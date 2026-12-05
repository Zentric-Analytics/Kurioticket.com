import { timingSafeEqual } from "node:crypto";

type CleanupResult = { deleted: number; batchLimitReached: boolean };
type Dependencies = {
  enabled: () => boolean;
  secret: () => string;
  cleanup: (now: Date) => Promise<CleanupResult>;
  now?: () => Date;
};

export function guestCleanupStagingEnabled(env: NodeJS.ProcessEnv = process.env) {
  // Exact configured staging URLs and explicit opt-in, not a client-supplied
  // Host header, provider mode alone, or the guest issuance release gate.
  return env.KT_CANONICAL_GUEST_CLEANUP_ENABLED === "true"
    && [env.NEXT_PUBLIC_APP_URL, env.NEXTAUTH_URL].every(url => {
      try { return new URL(url || "").origin === "https://staging.kurioticket.com"; }
      catch { return false; }
    });
}

export function createGuestCleanupCronHandler(dependencies: Dependencies) {
  const json = (body: unknown, status: number) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  return async function POST(request: Request) {
    if (!dependencies.enabled()) return json({ error: "Guest cleanup disabled." }, 404);
    const secret = dependencies.secret().trim();
    if (secret.length < 32) return json({ error: "Guest cleanup not configured." }, 503);
    const authorization = request.headers.get("authorization") || "";
    const supplied = Buffer.from(authorization);
    const expected = Buffer.from("Bearer " + secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return json({ error: "Unauthorized." }, 401);
    try {
      // Neither the cutoff nor environment can come from client parameters.
      const result = await dependencies.cleanup(dependencies.now?.() ?? new Date());
      return json(result, 200);
    } catch {
      console.error("[guest-identity:cleanup-failed]");
      return json({ error: "Guest cleanup failed." }, 500);
    }
  };
}
