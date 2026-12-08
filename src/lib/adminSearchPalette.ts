import type { ApplicationSource } from "./application-source";

/** Shared search-only category meanings, with surface-specific contrast. */
export const adminSearchDarkPalette = {
  WEB: "#448BFF",
  IOS: "#BE76FF",
  ANDROID: "#FF8A24",
  BOT: "#25D9ED",
  UNKNOWN: "#A4AFBC",
  SUCCESS: "#34D06B",
  PARTIAL: "#F5DB24",
  FAILED: "#FF4599",
} as const satisfies Record<ApplicationSource | "SUCCESS" | "PARTIAL" | "FAILED", string>;

export const adminSearchLightPalette = {
  WEB: "#005CE6",
  IOS: "#8426D4",
  ANDROID: "#C65D00",
  BOT: "#007F95",
  UNKNOWN: "#64748B",
  SUCCESS: "#16803D",
  PARTIAL: "#947700",
  FAILED: "#D41478",
} as const satisfies Record<ApplicationSource | "SUCCESS" | "PARTIAL" | "FAILED", string>;

function relativeLuminance(color: string): number | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return null;
  const channels = [0, 2, 4].map(offset => {
    const value = parseInt(match[1].slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

const navyLuminance = relativeLuminance("#0C1B2B") ?? 0;

/** Keep approved hues exact. Only low-contrast dots need a thin slate border on navy; chart lines have no casing. */
export function needsNavyMarkerBorder(color: string): boolean {
  const foreground = relativeLuminance(color);
  if (foreground === null) return false;
  const contrast = (Math.max(foreground, navyLuminance) + 0.05)
    / (Math.min(foreground, navyLuminance) + 0.05);
  // Use the stronger 4.5:1 threshold for tiny markers on the navy chart.
  // Palette hues stay exact; only the small contrasting edge is affected.
  return contrast < 4.5;
}
