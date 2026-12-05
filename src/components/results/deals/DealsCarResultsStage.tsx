"use client";

import { useOperationalHandoff } from "@/components/auth/OperationalHandoffProvider";
import { guidedPackageStage } from "@/lib/deals/guidedPackageSearchClient";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useJourneyEvents } from "@/components/privacy/JourneyEventsProvider";
import { journeyRequestId } from "@/lib/journeyEventClient";
import { CarsResultsExperience } from "@/components/results/CarsResultsClient";
import { useLocale } from "@/components/layout/LocaleProvider";
import { translations as en } from "@/lib/i18n/en";
import { getPrimaryCarOffer } from "@/lib/cars/carResults";
import type { NormalizedCarResult } from "@/lib/cars/types";
import type { DealsTripPlanCar } from "@/lib/deals/dealsTripPlan";
import { buildDealsCarDetailsSelection } from "@/lib/deals/dealsCarDetails";
import type { TravelSearchResponse } from "@/lib/travel/searchContract";
import type { DealsSearch } from "@/lib/deals/dealsSearchParams";
import {
  buildDealsCarRequestIdentity,
} from "@/lib/deals/dealsCarResults";

type GuidedCarResponse = TravelSearchResponse<NormalizedCarResult> & {
  warningCategory?: "unsupported_search";
  correlationProof?: string;
  correlationProofExpiresAt?: number;
};

type LoadState = "loading" | "available" | "empty" | "error";

function isNormalizedCarResult(value: unknown): value is NormalizedCarResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const car = value as Partial<NormalizedCarResult>;
  return (
    typeof car.id === "string" &&
    typeof car.modelName === "string" &&
    typeof car.pickupLocation === "string" &&
    Array.isArray(car.offers)
  );
}

export function DealsCarResultsStage({
  search,
  onSelectCar,
  onModifySearch,
}: {
  search: DealsSearch;
  onModifySearch?: () => void;
  onSelectCar: (car: DealsTripPlanCar, requestId?: string | null, offerId?: string) => void;
}) {
  const journeyEvents = useJourneyEvents();
  const { captureProof } = useOperationalHandoff();
  const { t: dictionary } = useLocale();
  const t = useCallback(
    (key: string) => dictionary[key] ?? en[key] ?? key,
    [dictionary],
  );
  const requestIdentity = useMemo(
    () => `${search.submissionId ?? ""}::${buildDealsCarRequestIdentity(search)}`,
    [search],
  );
  const [retryGeneration, setRetryGeneration] = useState(0);
  const [state, setState] = useState<LoadState>("loading");
  const [results, setResults] = useState<NormalizedCarResult[]>([]);
  const [error, setError] = useState("");
  const [resultReceivedAt, setResultReceivedAt] = useState<number | null>(null);
  const [searchReceipt, setSearchReceipt] = useState<{ lifecycleId: string; requestId: string | null } | null>(null);
  const lifecycleId = `${requestIdentity}::${retryGeneration}`;
  const searchRequestId = state === "available" && searchReceipt?.lifecycleId === lifecycleId ? searchReceipt.requestId : null;
  const latestRequestRef = useRef("");
  const loadingRef = useRef<HTMLDivElement | null>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const emptyHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const errorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const retryFocusRef = useRef(false);

  const fetchPackageCars = useEffectEvent((retry: boolean) => guidedPackageStage(search, "car", retry));

  useEffect(() => {
    const controller = new AbortController();
    latestRequestRef.current = lifecycleId;
    queueMicrotask(() => {
      if (controller.signal.aborted || latestRequestRef.current !== lifecycleId)
        return;
      setState("loading");
      setResults([]);
      setResultReceivedAt(null);
      setError("");
      if (retryFocusRef.current)
        loadingRef.current?.focus({ preventScroll: true });
    });
    const rememberProof = captureProof();
    fetchPackageCars(retryGeneration > 0)
      .then(async (response) => {
        let data: GuidedCarResponse | null = null;
        try {
          data =
            (await response.json()) as GuidedCarResponse;
        } catch {
          data = null;
        }
        if (
          controller.signal.aborted ||
          latestRequestRef.current !== lifecycleId
        )
          return;
        if (data?.warningCategory === "unsupported_search")
          throw new Error("unsupported_search");
        if (!response.ok || !data || !Array.isArray(data.results))
          throw new Error("unavailable");
        const validResults = data.results.filter(isNormalizedCarResult);
        rememberProof("car", validResults, data);
        setSearchReceipt({ lifecycleId, requestId: journeyRequestId(data.requestId) });
        setResults(validResults);
        setResultReceivedAt(validResults.length ? Date.now() : null);
        setState(validResults.length ? "available" : "empty");
      })
      .catch((reason: unknown) => {
        if (
          controller.signal.aborted ||
          latestRequestRef.current !== lifecycleId
        )
          return;
        setResults([]);
        setResultReceivedAt(null);
        setError(reason instanceof Error ? reason.message : "unavailable");
        setState("error");
      });
    return () => controller.abort();
  }, [captureProof, lifecycleId, retryGeneration]);

  useEffect(() => {
    if (results.length) journeyEvents.resultsViewed(searchRequestId);
  }, [journeyEvents, results.length, searchRequestId]);

  useEffect(() => {
    if (!retryFocusRef.current || state === "loading") return;
    if (state === "available")
      resultsHeadingRef.current?.focus({ preventScroll: true });
    if (state === "empty")
      emptyHeadingRef.current?.focus({ preventScroll: true });
    if (state === "error")
      errorHeadingRef.current?.focus({ preventScroll: true });
    retryFocusRef.current = false;
  }, [state]);

  const retry = () => {
    retryFocusRef.current = true;
    setState("loading");
    setResults([]);
    setResultReceivedAt(null);
    setError("");
    setRetryGeneration((value) => value + 1);
  };
  if (state === "loading")
    return (
      <div
        ref={loadingRef}
        tabIndex={-1}
        role="status"
        className="mt-6 space-y-4 outline-none"
        data-deals-guided-car-results-loading
        aria-label={t("deals.guided.carResults.loading")}
      >
        <p className="text-lg font-bold text-slate-950">
          {t("deals.guided.carResults.loading")}
        </p>
        {[0, 1, 2].map((item) => (
          <div
            key={item}
            className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white"
          />
        ))}
      </div>
    );
  if (state === "error")
    return (
      <div
        data-deals-guided-car-results-error
        className="mt-6 rounded-2xl border border-red-200 bg-white p-5 shadow-sm sm:p-8"
      >
        <h2
          ref={errorHeadingRef}
          tabIndex={-1}
          className="text-xl font-extrabold text-slate-950 outline-none"
        >
          {t("deals.guided.carResults.errorTitle")}
        </h2>
        <p className="mt-2 max-w-2xl leading-7 text-slate-600">
          {t(error === "unsupported_search" ? "deals.guided.carResults.unsupportedSearch" : "deals.guided.carResults.errorBody")}
        </p>
        {error === "unsupported_search" && onModifySearch ? (
          <Button type="button" className="mt-4 min-h-11" onClick={onModifySearch}>
            {t("deals.results.modifySearch")}
          </Button>
        ) : (
          <Button type="button" className="mt-4 min-h-11" onClick={retry}>
            {t("deals.guided.carResults.retry")}
          </Button>
        )}
        <span className="sr-only">{error}</span>
      </div>
    );
  if (state === "empty")
    return (
      <div
        data-deals-guided-car-results-empty
        className="mt-6 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm sm:p-8"
      >
        <h2
          ref={emptyHeadingRef}
          tabIndex={-1}
          className="text-xl font-extrabold text-slate-950 outline-none"
        >
          {t("deals.guided.carResults.emptyTitle")}
        </h2>
        <p className="mt-2 max-w-2xl leading-7 text-slate-600">
          {t("deals.guided.carResults.emptyBody")}
        </p>
        <Button type="button" className="mt-4 min-h-11" onClick={retry}>
          {t("deals.guided.carResults.retry")}
        </Button>
      </div>
    );
  const buildSelection = (car: NormalizedCarResult) =>
    resultReceivedAt === null
      ? null
      : buildDealsCarDetailsSelection({
          car,
          primaryOffer: getPrimaryCarOffer(car),
          requestedCarId: car.id,
          search,
          resultReceivedAt,
        });
  return (
    <CarsResultsExperience
      results={results}
      search={{
        pickupLocation: search.carPickupLocation,
        dropoffLocation: search.carReturnToDifferentLocation ? search.carReturnLocation : search.carPickupLocation,
        pickupDate: search.carPickupDate,
        pickupTime: search.carPickupTime,
        dropoffDate: search.carReturnDate,
        dropoffTime: search.carReturnTime,
        driverAge: String(search.carDriverAge),
      }}
      inventoryStatus="available"
      requestId={searchRequestId}
      hasSearchContext
      resultHeadingId="guided-car-results-heading"
      embedded
      presentation="guided-planning"
      detailsHrefForCar={() => null}
      isCarSelectable={(car) => buildSelection(car) !== null}
      onSelectCar={(car) => {
        const selection = buildSelection(car);
        if (selection) onSelectCar(selection, searchRequestId, getPrimaryCarOffer(car)?.id);
      }}
      actionLabel={t("deals.guided.carResults.actionLabel")}
      resultHeadingRef={resultsHeadingRef}
      actionAriaLabelForCar={(car) =>
        t("deals.guided.carResults.actionAriaLabel").replace(
          "{model}",
          `${car.modelName}${car.orSimilar ? ` ${t("deals.guided.carResults.orSimilar")}` : ""}`,
        )
      }
    />
  );
}
