import { getPrisma } from "../src/lib/prisma";
import { pruneExpiredGuestServiceProfiles } from "../src/services/guestServiceProfile";
import { getPublicEnvironment } from "../src/lib/stagingSafety";

async function main() {
  if (process.env.KT_GUEST_PROFILE_CLEANUP_ENV !== getPublicEnvironment()) {
    throw new Error("Set KT_GUEST_PROFILE_CLEANUP_ENV to this deployment's environment before cleanup.");
  }
  let removed = 0;
  // Bound every transaction and every invocation. Schedule repeatedly.
  for (let batch = 0; batch < 100; batch++) {
    const count = await pruneExpiredGuestServiceProfiles();
    removed += count;
    if (count < 100) break;
  }
  console.info("Expired guest workspaces removed:", removed);
}
void main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { await getPrisma().$disconnect(); } catch { /* Database configuration failure was reported above. */ }
});
