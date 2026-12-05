export const resultHandoffProtocolHeader = "x-kt-result-handoff-protocol";
export const resultHandoffProtocol = "v2";
export const resultHandoffAuthorizationHeader = "x-kt-result-handoff-authorization";
export const resultHandoffAuthorizationPattern = /^v2\.([0-9]{13})\.([A-Za-z0-9_-]{43})$/;
export const resultHandoffTransferStorageKey = "kt:handoff-transfer:v2";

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
