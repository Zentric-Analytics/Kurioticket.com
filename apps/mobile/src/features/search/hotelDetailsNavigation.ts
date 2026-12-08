type HotelDetailsRoute = {
  key: string;
  name: string;
  openingId?: unknown;
  result?: unknown;
};

type Dependencies = {
  isFocused: () => boolean;
  currentRoute: () => HotelDetailsRoute | undefined;
  listen: (observe: () => void) => () => void;
  push: (params: Record<string, string>) => void;
  schedule?: (release: () => void) => () => void;
};

const navigationDeadlineMs = 2_000;
let hotelDetailsOpeningSequence = 0;

function scheduleRelease(release: () => void) {
  const timeout = setTimeout(release, navigationDeadlineMs);
  return () => clearTimeout(timeout);
}

/** One admission guard per originating screen, shared by all its Hotel controls. */
export function createHotelDetailsNavigation(dependencies: Dependencies) {
  let pending: (() => void) | undefined;

  function open(buildParams: () => Record<string, string>, onCommit?: () => void) {
    if (pending || !dependencies.isFocused()) return;
    const source = dependencies.currentRoute();
    if (!source) return;
    const openingId = String(++hotelDetailsOpeningSequence);
    let stopListening: (() => void) | undefined;
    let stopDeadline: (() => void) | undefined;
    const release = () => {
      if (pending !== release) return;
      pending = undefined;
      stopListening?.();
      stopDeadline?.();
    };
    pending = release;

    try {
      const params = buildParams();
      const observe = () => {
        if (pending !== release) return;
        const destination = dependencies.currentRoute();
        if (!destination || destination.key === source.key) return;
        release();
        // The route marker matches this push only. It carries no Analytics
        // context, and matching the selected result prevents a stale route
        // parameter from turning an unrelated opening into this occurrence.
        if (destination.name === "hotel-details" && destination.openingId === openingId
          && destination.result === params.result) onCommit?.();
      };
      stopListening = dependencies.listen(observe);
      // A void push can be ignored without changing route state.
      stopDeadline = (dependencies.schedule ?? scheduleRelease)(() => {
        observe();
        release();
      });
      dependencies.push({ ...params, hotelDetailsOpeningId: openingId });
      observe();
    } catch {
      // Expo Router can throw before dispatch. Release so another tap can retry.
      release();
    }
  }

  return { open, cancel: () => pending?.() };
}
