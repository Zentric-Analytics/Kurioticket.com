# Android hotel acceptance — PR #7067

## Outcome

**Retain the correction.** The verified Android Preview app returned all 10,204 KAYAK sandbox rates. Hotel details, the internal room/rate popup, Back navigation, preserved criteria and a facet-count check passed.

Option construction is materially faster, but the final calculation still blocks JavaScript for about six seconds. R07 and the wider mission remain incomplete. H1 remains disabled.

## Integration and delivery

PR #7067 passed all applicable CI at reviewed head `89fad8b8028e127be31df97fef1f3491d86397e4`. Fresh local validation passed the build, native types, 2,625 native tests, 6,348 root tests (21 database skips) and secret scan. Independent architecture/security reviews cleared the correction. A separate preservation review verified all 18 concurrent admin/activity files from PR #7066 and the four hotel files byte-for-byte.

The expected-head protected merge produced `d253db1ee2b2385856b6b7824ff38322646fbb25` at 16:25:47 UTC. Its parents are the current dev base `cb9013991` and reviewed head `89fad8b80`; its tree matches the reviewed tree.

Canonical staging deploy `dep-dc7fat6k1f9s73dk5ca0` became live at 16:32:58.026772 UTC. Fresh checks at 16:34:15 verified HTTP 200 health, database connectivity, staging environment and exact source `d253db1ee`. The release timestamp was 16:33:00.478 UTC.

The worker completed at 16:38:40.504469 UTC with only WEB and OTA actions. Native fingerprints remained unchanged:

- Android: `7cf9b5771cae58bd5eda70aedd0856616c7b6910`
- iOS: `27981e57481f1ff4f79037bb8b38ad5f1ccd7739`

Published updates were independently verified through EAS:

| Platform | Update ID | Group |
|---|---|---|
| Android | `01a23278-c88a-7647-993d-a6f28eaa262d` | `7ab307ba-051d-4cf8-b972-5e13b6fb49c2` |
| iOS | `01a23276-6d34-79a3-9d11-c5fd97bc9df9` | `f857a6b2-f8a1-4eca-bed9-0201efd78bc1` |

There was no duplicate manual deploy, native build or native distribution. H1 was read as `false` on the refreshed Render page after deployment, then remasked without changing it. Main remained `71a893bee24f53f2ab5c037f05e33f12f012becc`; this mission performed no production action.

## Actual Android identity

The same fitted 304 × 703 emulator remained running: process 10276, window 7276776. Preview process 3548 and installed APK version 0.3.0/build 53 were independently verified read-only. No reset, reinstall, emulator relaunch or data clearing occurred.

Normal Home → Overview → existing Preview task foregrounding activated the compatible OTA. Startup at 08:39:37.742 PST reported Android update `01a23278`, runtime `7cf9…`, channel `preview`, and `embedded=false`. Health succeeded in 141 ms and configuration in 165 ms. Matching staging bootstrap and search observations reported the same software and exact server source. Client-reported metadata is not device attestation.

## Genuine search and functional acceptance

One search used an ordinary authoritative New York city suggestion and explicit criteria: December 25–29, 2026; 2 adults; 0 children; 1 room. It was submitted at 16:42:05.501 UTC.

- Native request: `6a2312d9-9a08-45e2-a88d-bb47c5eea995`
- Canonical request: `41ef0448-63f4-424b-9eca-985face69d1d`

Ten matching KAYAK sandbox responses were HTTP 200 across initial, polling, metadata and page operations. The server record confirms the exact criteria, SUCCESS and 10,204 rates, with stored whole-search latency 37,174 ms. This proves genuine upstream sandbox execution, not real bookability or permission for other products.

[Oversight redaction: Generalize selected property identity; preserve counts and navigation outcomes. Detailed contemporaneous evidence remains in the local authoritative record.]

[Oversight redaction: Remove selected-rate monetary/breakdown values; retain unresolved finding. Detailed contemporaneous evidence remains in the local authoritative record.]

## Measured performance

These are sequential real cohorts on the same emulator and criteria, not a statistical benchmark. Initial inventory, supplier content, full requests and network conditions differ. The latest run had ten supplier responses rather than nine.

| Native metric | Source 54a9bde | Source 8d687569b | Source d253db1ee |
|---|---:|---:|---:|
| Initial rates | 3,805 | 3,805 | 3,710 |
| First state publication | 19.430 s | 20.736 s | 17.367 s |
| First viewport callback | 27.842 s | 27.406 s | 20.899 s |
| Final state, 10,204 rates | 46.872 s | 39.424 s | 39.001 s |
| Initial option construction | 7,362.656 ms | 5,458.827 ms | 2,302.252 ms |
| Final option construction | 16,867.416 ms | 12,979.369 ms | 6,023.655 ms |

The latest initial/final filter evaluations took 3.624/9.402 ms, sort 68.188/371.082 ms, and price calculation for 24 visible rates 84.932/144.775 ms.

**State publication is not pixel paint.** The final state was published before another six-second option calculation. The viewport callback is also not proof of a presented frame.

Details were selected while the screen still showed partial inventory, but final state publication had already occurred before the details handler. The handler ran after the final option calculation. Pre-final details execution was therefore **not proved**. No extra supplier search was submitted solely to repeat that timing gate.

Within the shared JavaScript monotonic clock, details handler → effect took 708.669 ms, effect → fetch 817.998 ms, fetch → response 2,957.860 ms and effect → state 3,779.617 ms. These are not physical-touch or native-storage execution timings.

Sanitized HTTP observations:

| Request | Status | Server duration | Response bytes |
|---|---:|---:|---:|
| Initial progressive POST | 200 | 15,050 ms | 541,364 |
| Continuation POST | 200 | 20,235 ms | 951,651 |
| Details GET | 200 | 2,853 ms | 6,877 |

The first broad HTTP query was paginated; details were separately checked in a narrower complete window. This is not a claim that all unrelated HTTP traffic was exhausted. IPs, User-Agents, Render request IDs and dynamic URLs were omitted. Whole-search database latency is not one HTTP duration.

## Concurrent rollout qualification

PR #7068 subsequently supplied nine admin Overview files at dev `7c5c3fa4f4c8fcd3a36cd5d7092f06450c43553a`. Its independently triggered deploy `dep-dc7ffpt9fdbs73ad8jpg` became live at 16:42:57.390483 UTC, overlapping the acceptance window. The observed details HTTP response completed at 16:42:56.212861 UTC. Search/software observations report `d253db1ee`; do not relabel that cohort with the later source.

Mobile and provider subtrees are byte-identical between those sources. The concurrent rollout is another reason not to attribute all wall-time changes to this client correction. Fresh health/config checks now confirm staging `7c5c3fa4f`. All concurrent work is preserved on the next clean design branch.

## Remaining work

Retain bounded work reuse. Investigate the remaining 2.3-second initial and six-second final blocking calculations. Compare further pure-work reduction with cooperative/incremental derivation. Any correction must retain every rate, publish complete facets atomically, handle generation changes/cancellation/supersession, and preserve labels, counts, prices and filtering semantics.

Latest iOS update `01a23276` is published but physical adoption/acceptance is unverified. The earlier owner hotel-check response remains pending; correlate actual software and request records if it arrives. Do not request unavailable in-app metadata again.

Android flight/car 403 experiments remain stopped. No flight identity restoration, supplier contact, H1 activation, native build or production permission is inferred from this hotel result.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
