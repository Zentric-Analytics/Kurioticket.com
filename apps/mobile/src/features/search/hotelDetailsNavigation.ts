export type HotelDetailsRoute = {
  key: string;
  name: string;
  openingId?: unknown;
  result?: unknown;
};

type Dependencies = {
  isFocused: () => boolean;
  currentRoute: () => HotelDetailsRoute | undefined;
  listen: (observe: (route: HotelDetailsRoute | undefined) => void) => () => void;
  // Dispatch directly and return the active stack route after the action is reduced.
  push: (params: Record<string, string>, sourceKey: string) => HotelDetailsRoute | undefined;
};

let hotelDetailsOpeningSequence = 0;

/** One admission guard per originating screen, shared by all its Hotel controls. */
export function createHotelDetailsNavigation(dependencies: Dependencies) {
  let pending: (() => void) | undefined;

  function open(buildParams: () => Record<string, string>, onCommit?: () => void) {
    if (pending || !dependencies.isFocused()) return;
    const source = dependencies.currentRoute();
    if (!source) return;
    const openingId = String(++hotelDetailsOpeningSequence);
    let stopListening: (() => void) | undefined;
    const release = () => {
      if (pending !== release) return;
      pending = undefined;
      stopListening?.();
    };
    pending = release;

    try {
      const params = buildParams();
      const result = params.result;
      // The marker belongs to this push and carries no Analytics context.
      const matchesOpening = (route: HotelDetailsRoute | undefined) =>
        route?.name === "hotel-details" && route.key !== source.key
        && route.openingId === openingId && route.result === result;
      let acceptedKey: string | undefined;
      let publishedDuringPush: HotelDetailsRoute | undefined;
      const observe = (destination: HotelDetailsRoute | undefined) => {
        if (pending !== release || !destination) return;
        if (!acceptedKey) {
          if (destination.key !== source.key) publishedDuringPush ??= destination;
          return;
        }
        // A queued source snapshot can arrive after dispatch. It only abandons
        // the opening when the live stack has actually returned to that source.
        if (destination.key === source.key && dependencies.currentRoute()?.key !== source.key) return;
        release();
        if (destination.key === acceptedKey && matchesOpening(destination)) onCommit?.();
      };
      stopListening = dependencies.listen(observe);
      const accepted = dependencies.push({ ...params, hotelDetailsOpeningId: openingId }, source.key);
      // Publication can lag behind a successful dispatch. Keep that opening
      // guarded until the matching route or an intervening route is published.
      if (!accepted || !matchesOpening(accepted)) {
        release();
        return;
      }
      acceptedKey = accepted.key;
      observe(publishedDuringPush);
    } catch {
      // A failed dispatch or payload leaves the source free to retry.
      release();
    }
  }

  return { open, cancel: () => pending?.() };
}
