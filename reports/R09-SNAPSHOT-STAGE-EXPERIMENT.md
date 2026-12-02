# R09 snapshot-stage prototype and decision

The isolated experiment is on branch `perf/owned-json-publication-prototype-20261201`, based on freshly verified dev2c. Local commitdff8ba52d preserves the correctness prototype;565929903 preserves varied-workload measurement. Only `qa/response-publication/` changed. No route, provider, mobile, policy, environment, database or runtime publication path was changed or deployed.

The copier owns a JSON-equivalent tree before any future asynchronous authorization read. Ordinary data can be copied; getters, toJSON, proxies, nonstandard prototypes, native raw JSON, cycles and traversal-limit overflow use the established serializer fallback. Undefined optional values, sparse arrays, nonfinite numbers and negative zero retain JSON semantics. Limits bound the attempted walk only; they do not bound initial allocation or fallback serialization and never truncate inventory.

Independent review found that ordinary array assignment could invoke inherited numeric setters or fail on inherited nonwritable indices. Both regressions failed before correction. Explicit own data properties now preserve those values; both reviewers independently passed12/12 tests afterward. This defect was confined to the unused QA prototype. Ordinary and null-prototype candidates remain representation experiments, not universal object validators.

Each size/strategy has its own Node24.18 child, two warmups and five measured samples. Every sample compares complete canonical bytes outside timing, covering all synthetic row IDs, prices and variants. The revised harness rotates strategy order by size/round, runs independent rounds sequentially and retains its exact source text/digests in each report. The mixed fixture contains high-cardinality synthetic provider provenance, property groups, image strings, optional fields, variable rate variants and nested policies; it is not supplier/customer replay.

Large-cohort snapshot medians, milliseconds:

| Strategy | Repetitive10205 rows, run03 | Varied10205 rows, run04 | Varied10205 rows, run05 |
|---|---:|---:|---:|
| Response.json → clone → json | 71.24 | 135.93 | 149.05 |
| Built-in JSON round trip | 33.38 | 82.24 | 84.23 |
| Ordinary owned copy | 63.00 | 249.17 | 281.74 |
| Null-prototype owned copy | 38.69 | 167.64 | 180.18 |

Earlier runs01/02 preceded the inherited-array correction and are historical evidence only. Their apparent null-prototype timing advantage must not be presented as current safe-candidate performance. Run03 uses the corrected copier. Runs04/05 retain exact current sources and demonstrate consistent preliminary ordering on the varied fixture.

Memory deltas are observed retained/uncollected values; GC can occur inside the measured operation, so they do not establish total allocation. Whole-child maximum RSS includes fixture creation, GC and parity validation. Interpret byte/KiB fields according to the [Node process API](https://nodejs.org/api/process.html#processresourceusage). The complete report records these metrics; they are not per-request capacity or device-memory evidence. Fixed sample counts and synthetic schema coverage do not establish production SLOs or statistical confidence across workloads.

Decision: reject the generic descriptor walkers as the default candidate on this evidence. Built-in canonicalization is the next shared-publication experiment's snapshot control because it retains serializer semantics and outperforms both walkers in both varied runs. This is not a final runtime publisher choice, an end-to-end gain or R09 completion. The snapshot-stage benchmark excludes policy reads, recursive authorization projection, final history/accounting and body publication.

Next implement and measure a shared final-publication prototype with one authoritative policy projector and a compatible Response path. The prepared representation must be privately owned at construction, before producer/request awaits; preserve exact revision revalidation, independent live inventory, complete variants/prices/selection IDs, final accounting/history and status/header/cookie/no-store/error behavior. Aliased modules and concurrent requests must retain request-local ownership without a process-global inventory cache. A producer-certified handoff still needs a demonstrated JSON/ownership contract and measured construction cost; no zero-cost assumption is accepted. Current wrapped array-inventory shapes and future object DTOs must keep the previously recorded contract distinctions. No route adoption or rollout follows until differential correctness, security, full-path performance and independent review gates pass.

Artifacts: `R09-snapshot-stage-benchmark-03.json`, `R09-snapshot-stage-benchmark-04-mixed.json`, `R09-snapshot-stage-benchmark-05-mixed.json`; local QA sources/tests/README at the recorded commits. The full R01–R11 mission, actual historical CLI acceptance, live catalog comparison, supplier recovery and cross-platform acceptance remain open.
