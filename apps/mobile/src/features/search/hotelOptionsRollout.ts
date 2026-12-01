type Context = { platform: string; variant: string; channel: string; apiBaseUrl: string };
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object";

/** Reversible local scheduling experiment; this grants no data/provider permission. */
export function eligibleHotelOptionsRollout(context: Context) {
  return context.platform === "android" && context.variant === "preview" && context.channel === "preview"
    && context.apiBaseUrl === "https://staging.kurioticket.com";
}
export function cooperativeHotelOptionsEnabled(context: Context, config: unknown) {
  if (!eligibleHotelOptionsRollout(context) || !record(config) || config.apiVersion !== "v1" || config.environment !== "staging"
    || config.maintenanceMode !== false || !record(config.clientExecution)) return false;
  return config.clientExecution.version === 1 && config.clientExecution.androidHotelOptionsCooperative === true;
}
