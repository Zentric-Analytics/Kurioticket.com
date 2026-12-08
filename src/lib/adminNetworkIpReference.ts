import type { PublicEnvironment } from "@/lib/stagingSafety";

export const adminNetworkIpKinds = [
  "account-session", "live-account", "live-guest", "guest-page", "search", "package-stage", "handoff",
] as const;

export type AdminNetworkIpKind = typeof adminNetworkIpKinds[number];
export type AdminNetworkIpStage = "flight" | "hotel" | "car";

/** A record locator contains no public address, device credential, or raw presence source. */
export type AdminNetworkIpReference = {
  id: string;
  observedAt?: string | null;
  environment?: PublicEnvironment;
} & (
  | { kind: "package-stage"; stage: AdminNetworkIpStage }
  | { kind: Exclude<AdminNetworkIpKind, "package-stage">; stage?: never }
);
