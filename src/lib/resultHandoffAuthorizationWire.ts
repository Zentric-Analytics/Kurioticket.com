export const resultHandoffProtocolHeader = "x-kt-result-handoff-protocol";
export const resultHandoffProtocol = "v2";
export const resultHandoffAuthorizationHeader = "x-kt-result-handoff-authorization";
export const resultHandoffAuthorizationPattern = /^v2\.([0-9]{13})\.([A-Za-z0-9_-]{43})$/;
export const resultHandoffTransferStorageKey = "kt:handoff-transfer:v2";

// Guide the Package search separately from the grants for individual results.
export const packageContinuityHeader = "x-kt-package-continuity";
export const packageContinuityPattern = /^[A-Za-z0-9_-]{32}\.(\d{13})\.[A-Za-z0-9_-]{43}$/;
export const nativePackageProtocolHeader = "x-kt-native-package-protocol";
export const nativePackageProtocol = "v1";
export const nativePackageOriginalSessionHeader = "x-kt-package-original-session";

export type NativePackageStagingHandoff = { resultId: string; rateId?: string };

export type ResultHandoffAuthorizationResponse = {
  resultHandoffAuthorization?: string;
  resultHandoffAuthorizationExpiresAt?: number;
};

export function readResultHandoffAuthorization(value: unknown): { proof: string; expiresAt: number } | undefined {
  if (!value || typeof value !== "object") return;
  const { resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expiresAt } = value as Record<string, unknown>;
  if (typeof proof !== "string" || typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt)
    || Number(resultHandoffAuthorizationPattern.exec(proof)?.[1]) !== expiresAt) return;
  return { proof, expiresAt };
}
