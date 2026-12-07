import { redirect } from "next/navigation";
import { safeAuthCallback } from "@/lib/auth-callback";
import { requireUserSession } from "@/lib/auth-guards";

export async function GET(request: Request) {
  const callbackUrl = safeAuthCallback(new URL(request.url).searchParams.get("callbackUrl"));
  await requireUserSession(callbackUrl);
  redirect(callbackUrl);
}
