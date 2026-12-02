type LabelScope = "label" | "facility-label" | "normalized" | "provider-room";
type MaskScope = "propertyTypes" | "roomTypes" | "bedTypes" | "meals" | "cancellationPolicies" | "facility-exclusion";
export type HotelOptionWorkCache = {
  clear: () => void;
  string: (scope: LabelScope, value: string, compute: () => string) => string;
  mask: (scope: MaskScope, value: string, compute: () => number) => number;
};

/** One options calculation; strings and fixed-size term masks only. No rate objects or closures are retained. */
export function createHotelOptionWorkCache(): HotelOptionWorkCache {
  const entries = new Map<string, string | number>();
  let admittedCodeUnits = 0;
  function read<T extends string | number>(scope: string, value: string, compute: () => T): T {
    const key = `${scope}:${value}`;
    const cached = entries.get(key);
    if (cached !== undefined) return cached as T;
    const result = compute();
    const cost = key.length + (typeof result === "string" ? result.length : 0);
    // Aggregate string admission, not engine heap bytes. The entry bound also
    // bounds numeric masks. Saturation computes normally; no eviction or truncation.
    if (entries.size < 4096 && admittedCodeUnits + cost <= 262_144) {
      entries.set(key, result);
      admittedCodeUnits += cost;
    }
    return result;
  }
  return {
    clear: () => { entries.clear(); admittedCodeUnits = 0; },
    string: (scope, value, compute) => read(`string:${scope}`, value, compute),
    mask: (scope, value, compute) => read(`mask:${scope}`, value, compute),
  };
}
