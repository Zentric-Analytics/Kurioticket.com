# Flight cache batch experiment: initial PostgreSQL18 measurements

PR7055 original head1bf05a31f completed all CI, including actual isolated PostgreSQL18 correctness and profiling. The branch was subsequently refreshed to5c4612cb99c8aa6b2e690f360f71c9bae2660761 against concurrent dev dee7fdf28; fresh-head CI is pending. Independent review confirmed the six experiment files unchanged by that merge.

The experiment produced120 insert/update profile runs: five cohort sizes, three batch sizes, one warmup plus three balanced measured repetitions. All independent row/context/expiry checks passed; six injected later-statement rollback cases and six duplicate-ID cases passed their expected assertions.

Median caller time, milliseconds (three measured samples per cell):

| Synthetic cohort | Operation | Batch50 | Batch100 | Batch200 |
|---|---|---:|---:|---:|
|1719|insert|368.98|340.10|323.01|
|1719|conflict update|358.89|328.58|402.87|
|5000|insert|1139.15|1046.70|935.86|
|5000|conflict update|1129.66|1054.79|1041.94|

These are synthetic loopback CI timings, not Render or Android latencies, and only three measured repetitions. Larger batches show modest improvements in several cases, but200 regressed the1719-row conflict-update caller median. A builder-only probe is separate from actual caller time; medians of separate phases are not additive decompositions.

Decision: retain runtime default50. There is no demonstrated multi-second staging recovery from this experiment alone. Batch-boundary duplicate-ID behavior differs and the cache boundary does not currently enforce a public-ID uniqueness contract; changing that behavior requires an explicit correctness decision and regression coverage. No timeout, supplier identity, credential, H1 setting or production configuration changed.

Evidence: evidence/R07-pr7055-original-pg18-ci.log and evidence/R07-pr7055-original-pg18-profile-summary.json. Full raw profile is synthetic and contains no supplier/customer inventory.
