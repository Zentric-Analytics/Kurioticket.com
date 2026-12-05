export const packageContinuityHeader = "x-kt-package-continuity";
export const packageContinuityPattern = /^[A-Za-z0-9_-]{32}\.(\d{13})\.[A-Za-z0-9_-]{43}$/;
export const nativePackageProtocolHeader = "x-kt-native-package-protocol";
export const nativePackageProtocol = "v1";
export const nativePackageOriginalSessionHeader = "x-kt-package-original-session";

export type NativePackageStagingHandoff = { resultId: string; rateId?: string };
