import "server-only";
import { getOptionalPrisma } from "@/lib/prisma";
import { createAccountAnalyticsPreferenceService } from "./accountAnalyticsPreferenceCore";

export const { readAccountAnalyticsPreference, setAccountAnalyticsPreference } =
  createAccountAnalyticsPreferenceService(getOptionalPrisma);
