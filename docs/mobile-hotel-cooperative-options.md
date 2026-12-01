# Cooperative hotel filter options

This changes local facet calculation, not supplier search or inventory delivery. Existing synchronous callers and iOS keep synchronous scheduling. Android Preview can opt into a resumable calculation after a separately recorded staging activation.

## Contract

One facet engine preserves existing labels, aliases, per-rate counts, ordering, price bounds and converted values. Synchronous execution retains native sorting; cooperative execution yields during accumulation, nested collections, materialization and stable merge sorting. Invocation-local lookup admission remains bounded; output grows with actual inventory and is never truncated.

The runner owns one timer callback, observes an 8ms slice target and a 2,048-unit cap, and disposes superseded work. Individual string operations and comparisons are not preemptible. Missing or regressing clocks produce unavailable duration metrics. Completion publishes complete options atomically.

Results, destination, actual search attempt/retry, FX snapshot and locale identify a calculation generation. Input arrays/rows and exchange-rate records must remain immutable. The screen publishes fresh accepted arrays; progressive merges replace array snapshots and rate objects rather than mutating earlier snapshots. Current sorting copies its input; display-price helpers read rows. No render-time deep clone is introduced.

Inventory, current price evaluation and transport status are independent of facet readiness. Selected price predicates use current FX immediately. Pending/error sheets show explicit status, retain Close/Reset, and offer local-only retry. Pending facets are never empty inventory or zero-valued price bounds. Facet-dependent quick drafts reset on generation/FX changes. The independent sort draft survives those updates and does not retain an obsolete facet generation. Generation-tagged reducer actions reject old queued Apply updates during React transition rebasing; ordinary same-generation Apply survives urgent sheet dismissal. Context-free Clear remains available.

## Rollout control

`MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS` is **unset/false by default**. The public mobile config's additive `clientExecution` version 1 field is true only when all of these match:

- Flag is exactly `true`.
- Render is enabled and service is the canonical staging web service.
- Provider mode is `staging`.
- Both canonical app/auth URLs are exactly the staging origin with root path and no credentials/query/fragment.

The app additionally requires Android, Preview variant, actual Preview update channel, the exact staging API URL, config environment `staging`, API/config version compatibility and maintenance disabled. Other contexts never poll this control. This field grants no supplier, session or data access; existing search/provider controls are unchanged. Old clients ignore the additive field.

The observer refreshes on mount/foreground and every 60 seconds while active. One unfinished public config read is shared across remounts. An independent eight-second logical deadline resolves policy failure even if transport/body parsing ignores abort. An unfinished timed-out transport remains shared rather than accumulating new hung requests, and its late positive response cannot enable the feature. Failed, invalid, off or expired results select synchronous compatibility. Revocation depends on refresh interval, logical timeout and JS scheduling availability; it is not an exact 60-second guarantee. Background cancels unfinished facet work. The last policy value can remain in memory until foreground revalidation.

## Delivery and rollback

Do not activate merely because code merges. Before activation, complete independent review, source-preservation checks, regression/CI, exact staging deployment verification and compatible OTA/runtime verification. Record the affected service, flag value, source, active update and rollback evidence. No native dependency or database migration is part of this change; actual fingerprints still require verification before publication.

After activation, use minimum genuine hotel acceptance with exact existing criteria. Correlate active software, canonical request, supplier responses and displayed inventory. Verify details during/after loading, internal rates, Back, criteria, facets, clearing and complete inventory. Measure computation, maximum observed slice, viewport callbacks and details interaction separately from supplier/network time. JS markers do not prove pixel paint or hardware touch timing.

Rollback sets the flag false/unset and verifies refreshed synchronous behavior, or publishes the prior compatible mobile source through the approved workflow. No database rollback is needed. A hung read keeps the experiment off after logical expiry; it does not authorize transport retries or supplier calls. H1 remains disabled. No main/production, supplier identity, credentials, native binary publication or provider authorization change is included.

## Diagnostics and validation

Staging-only existing performance handles emit a bounded `cooperative-complete` hotel-options event with allowlisted numeric count, work units, slice count, maximum slice and computation time. Invalid timing values are omitted. There are no per-rate/per-slice logs or supplier payloads.

Reference parity covers complete facet arrays/order/counts/bounds and every converted price through 12,000 synthetic rates, including lookup saturation. Tests cover incremental finalization, nested collections, cancellation, stale callbacks, clocks, local failure/retry, StrictMode, background/resume, FX/attempt supersession, actual mounted sheet readiness, transition rebasing, policy refresh/expiry and compatibility fallback. Mounted tests use the repository's React DOM pair; native timing and acceptance require the active compatible app.
