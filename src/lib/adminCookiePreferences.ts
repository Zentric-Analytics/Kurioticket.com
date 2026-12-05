/** A consent observation is not an account-wide setting or a tracking credential. */
export type AdminAnalyticsPreference = {
  status: "accepted" | "declined" | "unknown";
  scope: "visitor" | "operation" | "unverified";
  observedAt?: Date;
};

export const unknownAnalyticsPreference: AdminAnalyticsPreference = {
  status: "unknown", scope: "unverified",
};

export function recordedOperationalAnalyticsPreference(
  observation: { refused: boolean; at: Date } | null | undefined,
): AdminAnalyticsPreference {
  return observation?.refused === true && observation.at instanceof Date && Number.isFinite(+observation.at)
    ? { status: "declined", scope: "operation", observedAt: observation.at }
    : unknownAnalyticsPreference;
}
