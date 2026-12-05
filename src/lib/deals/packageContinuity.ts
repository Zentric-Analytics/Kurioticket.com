import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { operationalSearchTransport } from "@/lib/operationalSearchSession";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { packageContinuityHeader, packageContinuityPattern } from "./packageContinuityWire";

const opaque = /^[A-Za-z0-9_-]{32}$/;
const submissionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type PackageHistoryContinuity = {
  parentRequestId: string;
  anchor: string;
  expiresAt: number;
} & ({ verified: false } | { verified: true; verifiedAt: number });

function key() {
  return [process.env.AUTH_SECRET, process.env.NEXTAUTH_SECRET].find(value => value && value.length >= 32);
}

function cookieName(parentRequestId: string) {
  return `kt_pkg_${parentRequestId}`;
}

function browserCookie(request: Request, parentRequestId: string) {
  const name = cookieName(parentRequestId);
  return request.headers.get("cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
}

function sign(secret: string, parentRequestId: string, userId: string | null, browser: string, anchor: string, expiresAt: number) {
  return createHmac("sha256", secret).update(JSON.stringify([
    "package-continuity-v1", getPublicEnvironment(), parentRequestId, userId, browser, anchor, expiresAt,
  ])).digest("base64url");
}

export function issuePackageContinuity(request: Request, parentRequestId: string, userId: string | null, expiresAt: number) {
  const secret = key();
  const now = Date.now();
  if (!secret || operationalSearchTransport(request) !== "web" || !submissionId.test(parentRequestId) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= now || browserCookie(request, parentRequestId) !== undefined) return;
  const browser = randomBytes(24).toString("base64url");
  const anchor = randomBytes(24).toString("base64url");
  const credential = `${anchor}.${expiresAt}.${sign(secret, parentRequestId, userId, browser, anchor, expiresAt)}`;
  const secure = process.env.NODE_ENV === "production" || new URL(request.url).protocol === "https:";
  const cookie = `${cookieName(parentRequestId)}=${browser}; Path=/api/packages; Max-Age=${Math.ceil((expiresAt - now) / 1000)}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
  return { credential, cookie, history: { parentRequestId, anchor, expiresAt, verified: false } satisfies PackageHistoryContinuity };
}

export function readPackageContinuity(request: Request, parentRequestId: string, userId: string | null, now = Date.now()): PackageHistoryContinuity | undefined {
  const secret = key();
  const credential = request.headers.get(packageContinuityHeader);
  if (!secret || !credential || !packageContinuityPattern.test(credential) || !submissionId.test(parentRequestId) || operationalSearchTransport(request) !== "web") return;
  const [anchor, deadline, mac] = credential.split(".");
  const expiresAt = Number(deadline);
  if (expiresAt <= now) return;
  const browser = browserCookie(request, parentRequestId);
  if (!browser || !opaque.test(browser)) return;
  const expected = sign(secret, parentRequestId, userId, browser, anchor, expiresAt);
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return;
  return { parentRequestId, anchor, expiresAt, verified: true, verifiedAt: now };
}
