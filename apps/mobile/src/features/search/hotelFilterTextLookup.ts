export type HotelFilterTextLookup = {
  lower: (value: string) => string;
  normalize: (value: string) => string;
  includesTerms: (text: string, terms: readonly string[]) => boolean;
};

/** One options calculation only; never retain data between searches/renders. */
export function createHotelFilterTextLookup(locale?: string, cooperativeAscii = false): HotelFilterTextLookup & { clear: () => void } {
  const lowered = new Map<string, string>();
  let admittedCodeUnits = 0;
  const nativeLower = (value: string) => locale === undefined ? value.toLocaleLowerCase() : value.toLocaleLowerCase(locale);
  let checkedAscii = false, asciiWithoutI = false, asciiWithI = false;
  const lower = (value: string) => {
    const cached = lowered.get(value);
    if (cached !== undefined) return cached;
    // Preserve the existing default-locale operation, including Unicode expansion.
    // Supported Unicode/ICU ASCII casing has no combining-context rules. Probes
    // check observed mappings, not arbitrary tailorings; Unicode stays native.
    // An implicit default never accelerates I, whose locale can change externally.
    const fast = cooperativeAscii && asciiWithoutI && !/[^\x00-\x7f]/.test(value)
      && (asciiWithI || !value.includes("I"));
    const result = fast ? value.toLowerCase() : nativeLower(value);
    // Preserve the original first-call error: probe only after it succeeds.
    // Capabilities belong to the calculation and survive facet cache clears.
    if (cooperativeAscii && !checkedAscii) {
      checkedAscii = true;
      try {
        const withoutI = "ABCDEFGHJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 -_,.";
        asciiWithoutI = nativeLower(withoutI) === withoutI.toLowerCase();
        asciiWithI = locale !== undefined && asciiWithoutI && nativeLower("I " + withoutI) === ("I " + withoutI).toLowerCase();
      } catch { asciiWithoutI = false; asciiWithI = false; }
    }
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
