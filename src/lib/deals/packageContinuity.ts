import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { operationalSearchTransport, type PreparedOperationalSession } from "@/lib/operationalSearchSession";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { nativePackageOriginalSessionHeader, nativePackageProtocol, nativePackageProtocolHeader,
  packageContinuityHeader, packageContinuityPattern } from "@/lib/resultHandoffAuthorizationWire";

const opaque = /^[A-Za-z0-9_-]{32}$/;
const submissionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const originalNativeCredentialPattern = /^v2\.([0-9a-f-]{36})\.(\d{13})\.(staging|production)\.(ios|android)\.[A-Za-z0-9_-]{43}$/;

export type PackageHistoryContinuity = {
  parentRequestId: string;
  anchor: string;
  expiresAt: number;
  native?: { platform: "ios" | "android"; originalSessionId: string };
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

export function nativePackagePlatform(request: Request) {
  if (request.headers.get(nativePackageProtocolHeader) !== nativePackageProtocol) return;
  const transport = operationalSearchTransport(request);
  return transport === "ios" || transport === "android" ? transport : undefined;
}

function signNative(secret: string, parentRequestId: string, userId: string | null, originalCredential: string, anchor: string, expiresAt: number) {
  // The original signed credential is a possession factor here. Its former
  // session is never accepted as current or renewed for any other operation.
  return createHmac("sha256", secret).update(JSON.stringify([
    "native-package-continuity-v1", getPublicEnvironment(), parentRequestId, userId, originalCredential, anchor, expiresAt,
  ])).digest("base64url");
}

export function issueNativePackageContinuity(request: Request, session: PreparedOperationalSession, parentRequestId: string, userId: string | null, expiresAt: number, now = Date.now()) {
  const secret = key();
  const platform = nativePackagePlatform(request);
  if (!secret || !platform || session.reference.nativePlatform !== platform || session.transport !== "native" ||
      session.reference.environment !== getPublicEnvironment() || !submissionId.test(parentRequestId) ||
      session.reference.expiresAt.getTime() <= now || !Number.isSafeInteger(expiresAt) || expiresAt <= now ||
      request.headers.has(packageContinuityHeader) || request.headers.has(nativePackageOriginalSessionHeader)) return;
  const anchor = randomBytes(24).toString("base64url");
  const credential = `${anchor}.${expiresAt}.${signNative(secret, parentRequestId, userId, session.credential, anchor, expiresAt)}`;
  const history = { parentRequestId, anchor, expiresAt, verified: false,
    native: { platform, originalSessionId: session.reference.id } } satisfies PackageHistoryContinuity;
  return { credential, history };
}

export function readNativePackageContinuity(request: Request, session: PreparedOperationalSession, parentRequestId: string, userId: string | null, now = Date.now()): PackageHistoryContinuity | undefined {
  const secret = key();
  const platform = nativePackagePlatform(request);
  const proof = request.headers.get(packageContinuityHeader);
  const originalCredential = request.headers.get(nativePackageOriginalSessionHeader);
  if (!secret || !platform || session.reference.nativePlatform !== platform || session.transport !== "native" ||
      session.reference.environment !== getPublicEnvironment() || session.reference.expiresAt.getTime() <= now ||
      !submissionId.test(parentRequestId) || !proof || !packageContinuityPattern.test(proof) || !originalCredential) return;
  const original = originalNativeCredentialPattern.exec(originalCredential);
  if (!original || !submissionId.test(original[1]) || original[3] !== session.reference.environment || original[4] !== platform) return;
  const [anchor, deadline, mac] = proof.split(".");
  const expiresAt = Number(deadline);
  if (expiresAt <= now) return;
  const expected = signNative(secret, parentRequestId, userId, originalCredential, anchor, expiresAt);
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return;
  return { parentRequestId, anchor, expiresAt, verified: true, verifiedAt: now,
    native: { platform, originalSessionId: original[1] } };
}
