import { packageModeLabels } from "@/lib/deals/packageSearchRecord";
import type { adminOperationalReads } from "@/services/adminOperationalReadService";

type Result = Awaited<ReturnType<typeof adminOperationalReads.packageInsights>>;

const labels: Record<string, string> = {
  flight: "Flight", hotel: "Hotel", car: "Car", success: "Complete",
  partial: "Partial", empty: "Zero results", not_run: "Pending", unavailable: "Unavailable",
  failed: "Failed", skipped: "Skipped", unknown: "Not recorded",
};

function combinationLabel(mode: string | null) {
  return mode && Object.hasOwn(packageModeLabels, mode) ? packageModeLabels[mode as keyof typeof packageModeLabels] : "Unknown combination";
}

export function AdminPackageInsights({ result }: { result: Result }) {
  return <section aria-label="Package operations" className="grid gap-5 border-b border-slate-200 py-4 md:grid-cols-2">
    {result.status !== "ok" ? <p>Package operations data is unavailable.</p> : <>
      <div>
        <h2 className="font-semibold">Package search outcomes</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {result.data.packages.map(({ mode, outcome, count }) => <li key={JSON.stringify([mode, outcome])}>
            {combinationLabel(mode)}{" · "}{labels[outcome]}{" · "}{count.toLocaleString()}
          </li>)}
        </ul>
        <h3 className="mt-4 font-semibold">Package component outcomes</h3>
        <ul className="mt-2 space-y-1 text-sm">
          {result.data.combinations.map(({ mode, stage, outcome, count }) => <li key={JSON.stringify([mode, stage, outcome])}>
            {combinationLabel(mode)}
            {" · "}{labels[stage ?? ""] ?? "Component not recorded"}{" · "}{labels[outcome ?? ""] ?? "Outcome not recorded"}{" · "}{count.toLocaleString()}
          </li>)}
        </ul>
        {!result.data.combinations.length ? <p>No package outcomes in this scope.</p> : null}
      </div>
      <AdminPackageProviderEvidence result={result} />
    </>}
  </section>;
}


export function AdminPackageProviderEvidence({ result }: { result: Result }) {
  if (result.status !== "ok") return <p>Package provider evidence is unavailable.</p>;
  return (
      <div id="package-provider-health">
        <h2 className="font-semibold">Package provider evidence</h2>
        <p className="text-sm text-slate-600">Provider responses from the latest recorded run of each component.</p>
        <ul className="mt-2 space-y-1 text-sm">
          {result.data.providers.map(({ stage, provider, status, count }) => <li key={JSON.stringify([stage, provider, status])}>
            {labels[stage]}{" · "}{provider}{" · "}{status === "success" ? "Responded" : labels[status]}{" · "}{count.toLocaleString()}
          </li>)}
        </ul>
        {!result.data.providers.length ? <p>No provider evidence in this scope.</p> : null}
      </div>
  );
}
