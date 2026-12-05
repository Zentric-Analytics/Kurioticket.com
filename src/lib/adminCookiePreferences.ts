/** A consent observation is not an account-wide setting or a tracking credential. */
export type AdminAnalyticsPreference = {
  status: "accepted" | "declined" | "undecided" | "unknown";
  scope: "visitor" | "operation" | "unverified";
  observedAt?: Date;
};

export const unknownAnalyticsPreference: AdminAnalyticsPreference = {
  status: "unknown", scope: "unverified",
};

export function recordedOperationalAnalyticsPreference(
  observation: { refused: boolean; undecided?: boolean; at: Date } | null | undefined,
): AdminAnalyticsPreference {
  if (!observation || !(observation.at instanceof Date) || !Number.isFinite(+observation.at)) return unknownAnalyticsPreference;
  if (observation.refused === true && observation.undecided !== true) return { status: "declined", scope: "operation", observedAt: observation.at };
  if (observation.undecided === true && observation.refused !== true) return { status: "undecided", scope: "operation", observedAt: observation.at };
  return unknownAnalyticsPreference;
}
