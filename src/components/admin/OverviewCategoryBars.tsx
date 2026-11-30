type Category = { label: string; value: number; color: string };

const numberFormat = new Intl.NumberFormat("en-US");
const compactFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function axisLabel(value: number) {
  return value >= 1_000_000 ? compactFormat.format(value) : numberFormat.format(value);
}

/** A compact, display-only comparison of the exact same category counts as
 * its adjacent donut. Zero values are baseline markers, not positive bars. */
export function OverviewCategoryBars({ total, segments, label }: {
  total: number;
  segments: readonly Category[];
  label: string;
}) {
  const valid = Number.isSafeInteger(total) && total >= 0
    && segments.length > 0
    && segments.every(item => Number.isSafeInteger(item.value) && item.value >= 0)
    && segments.reduce((sum, item) => sum + item.value, 0) === total;
  if (!valid) {
    return <p role="status" className="text-xs text-slate-600">Graph unavailable: inconsistent breakdown.</p>;
  }

  const max = Math.max(...segments.map(item => item.value));
  const roughStep = Math.max(1, max / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 5, 10].find(value => value * magnitude >= roughStep) ?? 10) * magnitude;
  const divisions = Math.max(1, Math.ceil(max / step));
  const ceiling = divisions * step;
  const ticks = Array.from({ length: divisions + 1 }, (_, index) => index * step);
  const percent = (value: number) => value / ceiling * 100 + "%";
  const columns = { gridTemplateColumns: "repeat(" + segments.length + ", minmax(0, 1fr))" };
  const description = label + ": " + segments.map(item => item.label + " " + numberFormat.format(item.value)).join(", ") + "; total " + numberFormat.format(total);
  const axisWidth = Math.max(...ticks.map(tick => axisLabel(tick).length)) + "ch";

  return (
    <div role="img" aria-label={description} data-testid="overview-category-bars" className="min-w-0">
      <div aria-hidden="true" className={"grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 " + (numberFormat.format(max).length > 8 ? "pt-8" : "pt-4")}>
        <div className="relative h-20 text-right text-[10px] leading-3 tabular-nums text-slate-500" style={{ width: axisWidth }}>
          {ticks.map(tick => (
            <span key={tick} data-axis-tick={tick} className="absolute right-0 translate-y-1/2" style={{ bottom: percent(tick) }}>
              {axisLabel(tick)}
            </span>
          ))}
        </div>
        <div className="relative h-20 min-w-0">
          {ticks.map(tick => (
            <div key={tick} className="absolute inset-x-0 h-px bg-slate-200" style={{ bottom: percent(tick) }} />
          ))}
          <div className="relative grid h-full min-w-0" style={columns}>
            {segments.map(item => (
              <div key={item.label} data-bar-category={item.label} data-bar-value={item.value} className="relative h-full min-w-0">
                {item.value === 0 ? (
                  <div data-bar-zero="true" className="absolute bottom-0 left-1/2 h-px w-1/2 max-w-[44px] -translate-x-1/2" style={{ backgroundColor: item.color }} />
                ) : (
                  <div data-bar-fill="true" className="absolute bottom-0 left-1/2 w-1/2 max-w-[44px] -translate-x-1/2 rounded-t-sm" style={{ height: percent(item.value), backgroundColor: item.color }} />
                )}
                <span className="absolute inset-x-0 mb-1 break-all text-center text-[11px] font-semibold leading-3 tabular-nums text-slate-950" style={{ bottom: percent(item.value) }}>
                  {numberFormat.format(item.value)}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="grid min-w-0 gap-1 text-center text-[10px] leading-3 text-slate-600" style={{ gridColumn: 2, ...columns }}>
          {segments.map(item => <span key={item.label} className="min-w-0 break-words">{item.label}</span>)}
        </div>
      </div>
    </div>
  );
}
