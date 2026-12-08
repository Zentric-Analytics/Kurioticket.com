export const priceAlertJourneyStages = ["PRICE_ALERT_CREATED", "PRICE_ALERT_PAUSED", "PRICE_ALERT_REACTIVATED", "PRICE_ALERT_DELETED"] as const;
export type PriceAlertJourneyStage = (typeof priceAlertJourneyStages)[number];

const priceAlertActionStages = {
  price_alert_created: "PRICE_ALERT_CREATED",
  price_alert_paused: "PRICE_ALERT_PAUSED",
  price_alert_reactivated: "PRICE_ALERT_REACTIVATED",
  price_alert_deleted: "PRICE_ALERT_DELETED",
} as const satisfies Record<string, PriceAlertJourneyStage>;

export const priceAlertJourneyLabels = {
  PRICE_ALERT_CREATED: "Price alert created",
  PRICE_ALERT_PAUSED: "Price alert paused",
  PRICE_ALERT_REACTIVATED: "Price alert resumed",
  PRICE_ALERT_DELETED: "Price alert deleted",
} as const satisfies Record<PriceAlertJourneyStage, string>;

export function priceAlertJourneyStage(action: string): PriceAlertJourneyStage | undefined {
  if (Object.hasOwn(priceAlertActionStages, action)) return priceAlertActionStages[action as keyof typeof priceAlertActionStages];
}

export function isPriceAlertJourneyStage(stage: unknown): stage is PriceAlertJourneyStage {
  return typeof stage === "string" && Object.hasOwn(priceAlertJourneyLabels, stage);
}

export type PriceAlertActionPlatform = "Website" | "Desktop web (reported)" | "Mobile web (reported)" | "iOS app" | "Android app";

/** Display only attribution recorded on the price-alert action itself. */
export function priceAlertActionPlatform(metadata: unknown): PriceAlertActionPlatform | undefined {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;
  const { applicationSource, platform } = metadata as Record<string, unknown>;
  if (applicationSource === "IOS") return "iOS app";
  if (applicationSource === "ANDROID") return "Android app";
  if (applicationSource === "WEB") {
    return platform === "Desktop web (reported)" || platform === "Mobile web (reported)" ? platform : "Website";
  }
}
