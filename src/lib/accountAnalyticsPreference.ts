/** Shared wire contract. A local cache or an absent decision is never an account grant. */
export type AccountAnalyticsChoice = "granted" | "declined";
export type AccountAnalyticsPreference = {
  accountId: string;
  choice: AccountAnalyticsChoice | null;
  revision: number;
  updatedAt: string | null;
  everGranted: boolean;
};

export function parseAccountAnalyticsPreference(value: unknown): AccountAnalyticsPreference | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<AccountAnalyticsPreference>;
  if (typeof row.accountId !== "string" || !row.accountId ||
      (row.choice !== null && row.choice !== "granted" && row.choice !== "declined") ||
      !Number.isSafeInteger(row.revision) || row.revision! < 0 ||
      typeof row.everGranted !== "boolean") return null;
  if (row.choice === null ? row.revision !== 0 || row.updatedAt !== null :
      row.revision === 0 || typeof row.updatedAt !== "string" || !Number.isFinite(Date.parse(row.updatedAt))) return null;
  return row as AccountAnalyticsPreference;
}
