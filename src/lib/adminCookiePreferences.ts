/** A consent observation is not an account-wide setting or a tracking credential. */
export type AdminAnalyticsPreference = {
  status: "accepted" | "declined" | "withdrawn" | "undecided" | "unknown";
  scope: "visitor" | "operation" | "account" | "unverified";
  observedAt?: Date;
};

export const unknownAnalyticsPreference: AdminAnalyticsPreference = {
  status: "unknown", scope: "unverified",
};

export function recordedOperationalAnalyticsPreference(
  observation: { refused: boolean; undecided?: boolean; retired?: boolean; accepted?: boolean; at: Date } | null | undefined,
): AdminAnalyticsPreference {
  if (!observation || !(observation.at instanceof Date) || !Number.isFinite(+observation.at)) return unknownAnalyticsPreference;
  if (observation.accepted === true) return observation.refused || observation.undecided || observation.retired ? unknownAnalyticsPreference : { status: "accepted", scope: "operation", observedAt: observation.at };
  if (observation.refused === true && observation.undecided !== true) return { status: "declined", scope: "operation", observedAt: observation.at };
  if (observation.undecided === true && observation.refused !== true) return { status: "undecided", scope: "operation", observedAt: observation.at };
  if (!observation.refused && !observation.undecided && observation.retired === true) return { status: "withdrawn", scope: "operation", observedAt: observation.at };
  return unknownAnalyticsPreference;
}

/** A verified absence of an account-wide decision is distinct from read failure. */
export function recordedAccountAnalyticsPreference(row: { choice: "granted" | "declined" | null; everGranted: boolean; updatedAt: string | null } | null): AdminAnalyticsPreference {
  if (!row) return unknownAnalyticsPreference;
  if (row.choice === null) return { status: "undecided", scope: "account" };
  const at = row.updatedAt ? new Date(row.updatedAt) : null;
  if (!at || !Number.isFinite(+at)) return unknownAnalyticsPreference;
  return { status: row.choice === "granted" ? "accepted" : row.everGranted ? "withdrawn" : "declined", scope: "account", observedAt: at };
}
