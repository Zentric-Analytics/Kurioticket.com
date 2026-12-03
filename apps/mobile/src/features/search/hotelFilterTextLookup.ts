export type HotelFilterTextLookup = {
  lower: (value: string) => string;
  normalize: (value: string) => string;
  includesTerms: (text: string, terms: readonly string[]) => boolean;
};

/** One options calculation only; never retain data between searches/renders. */
export function createHotelFilterTextLookup(locale?: string): HotelFilterTextLookup & { clear: () => void } {
  const lowered = new Map<string, string>();
  let admittedCodeUnits = 0;
  const lower = (value: string) => {
    const cached = lowered.get(value);
    if (cached !== undefined) return cached;
    // Preserve the existing default-locale operation, including Unicode expansion.
    const result = locale === undefined ? value.toLocaleLowerCase() : value.toLocaleLowerCase(locale);
    const cost = value.length + result.length;
    // Entry and character-admission bounds, not an assertion about engine heap bytes.
    // Saturation never evicts entries or changes matching; compute uncached instead.
    if (lowered.size < 4096 && admittedCodeUnits + cost <= 262_144) {
      lowered.set(value, result);
      admittedCodeUnits += cost;
    }
    return result;
  };
  return {
    lower,
    clear: () => { lowered.clear(); admittedCodeUnits = 0; },
    normalize: value => lower(value.trim().replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ")),
    includesTerms: (text, terms) => {
      if (!terms.length) return false;
      const value = lower(text);
      return terms.some(term => value.includes(term));
    },
  };
}
