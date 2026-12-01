# Staging handoff and journey evidence for November 30, 2026

The checks used read-only PostgreSQL queries against the Kurioticket Staging Database in the Render Staging Workspace. The staging web service shares its Render environment. The November 30 reporting window in Los Angeles is `[2026-11-30T08:00:00Z, 2026-12-01T08:00:00Z)`. The full-history counts include every explicitly staging-tagged handoff present during the inspection, from October 22 through November 30 PST.

| Scope | Handoffs | Linked by legacy Referral Attribution | Linked by the previous handoff list/detail reader | Linked by the proposed shared reader |
| --- | ---: | ---: | ---: | ---: |
| November 30 PST | 17 | 11 | 16 | 17 |
| All explicitly tagged staging history | 111 | 64 | 79 | 80 |

The legacy summary missed five verified associations on November 30. Two had verified operational hotel requests and three had verified direct car requests. Fifteen associations were missed across the full tagged history. Comparing each existing search association kept all 79 previous matches and added only the Cambridge association. The proposed SQL returned 31 remaining unlinked records in the full history, matching its unlinked count. These results came from executing the proposed query against unchanged staging data.

| Remaining tagged history | Flights | Hotels | How much can be established |
| --- | ---: | ---: | --- |
| No exact request or operational session | 2 | 2 | No verified association survives. |
| One same-session, same-product, same-owner search | 11 | 12 | The session establishes context and leaves the originating search unresolved. |
| Multiple same-session, same-product, same-owner searches | 4 | 0 | The original search cannot be selected from this evidence. |
| Total | 17 | 14 | 31 unresolved handoffs. |

Each of the 31 lacks both request fields and an authoritative hotel snapshot marker. Thirty predate staging deployment of the Essential handoff reference changes in PR #6973. One web hotel handoff followed that deployment and preceded the snapshot binding deployed in PR #6974. The four rows without session evidence predate the October 27 operational session recording changes. Recorded application sources include 14 web, five iOS and three Android. Nine are unknown or unrecorded. Comparing same-session searches was diagnostic only. The historical version bounds explain which evidence the software could record, while the available data leaves each individual trigger unresolved. Another 98 legacy rows on this database have no environment tag, canonical search event, request or operational session evidence. Environment filters leave those rows outside both staging and production reports. [PR #6973](https://github.com/Zentric-Analytics/Kurioticket.com/pull/6973) · [PR #6974](https://github.com/Zentric-Analytics/Kurioticket.com/pull/6974)

## Cambridge handoff

Handoff `cmx3h1252000o2diggvyps9x3` was recorded at 08:17:08.630 AM PST. Search `cmx3h0mtd000n2digjqt8h93n` was recorded at 08:16:48.769 AM PST. Both records are KAYAK sandbox hotel evidence from staging with the same operational session and original signed-session expiry. Both carry the server-recorded guest access observation, with no user or visitor reference. The search is the only staging hotel search with that server-issued snapshot. The selected result reference embeds the exact snapshot and conforms to the KAYAK snapshot result ID format. The search has a valid request UUID and the handoff lacks both request fields. The credentials and raw operational IDs were omitted from the evidence output.

The known original deployment was `d48df53dc53255f4b79b0abd3b9f73ed8ed940f1`. Render logged the hotel search summary and a successful HTTP 200 for the redirect POST. The search writer stores the operational snapshot only after successfully creating its immutable cache binding. The verified redirect route extracts the snapshot from the selected cached provider offer. The handoff writer can lose the request if the temporary operational binding lookup returns no usable record. The original lookup suppressed failures, and the retained logs establish no database failure or other specific runtime trigger. The exact selected offer, snapshot lookup and transient binding were no longer present at inspection. The persisted expiry and binding lifetime rules exclude normal expiry at the time of this handoff. [PR #7041](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7041)

The search destination was Paris, France. The provider log for the exact search request records one successful KAYAK sandbox call. The handoff recorded 10 Canal Park, Cambridge and USD 302 from the selected offer. KAYAK titles and location come from provider offer fields, and the redirect stores the selected offer's location. The relationship follows server snapshot and session evidence. The original supplier payload was unavailable for rereading. [Offer mapping](../../src/components/results/kayakCardModels.ts) · [Redirect route](../../src/app/api/redirect/route.ts) · [Snapshot binding](../../src/services/travel/hotelOperationalBinding.ts)

The read-only detail query returned exactly the proposed search ID for the Cambridge handoff. The shared reader recovers this association on demand without a database update, an optional analytics identity, or a rewrite of historical ownership. The 31 other rows remain unlinked. No historical database repair is required for the associations found in this review. [Shared handoff reader](../../src/services/adminHandoffEvidence.ts) · [Snapshot evidence](../../src/services/travel/hotelHandoffSnapshotEvidence.ts)

## Controlled customer journey evidence

The reported two registered searches at 11:16 PM and 11:22 PM anchored one account. For the November 30 PST window, a read-only aggregate returned five searches and four provider handoffs, alongside one stored consented session journey. The proposed Activity journey count and History summary both returned three search journeys. Three associated page views bring the eligible timeline total to 12 events. The aggregate also reported three results views, zero offer selections, and two consented handoffs. An exact results-page association is enough to include the recorded page, while a handoff or details view retains its own action label. [Journey reader](../../src/services/adminJourneyCore.ts)

| Search in PST | Original identity | Recorded stages and associated page view |
| --- | --- | --- |
| 11:10:29 PM, Dubai hotel | Guest | Search completed, results viewed, page viewed |
| 11:16:15 PM, Dubai hotel | Registered | Search completed, results viewed, page viewed, result details opened, provider handoff |
| 11:22:42 PM, PAE car | Registered | Search completed, results viewed, page viewed, provider handoff |

## Repeatable read-only check

Run the current generated handoff queries through a read-only connection to the verified staging database. The following emits the actual Prisma SQL and bindings for the count, the explicit November 30 PST window, all unresolved rows and the known case. Prefer passing the bound values to the PostgreSQL driver. When using a console that accepts SQL text only, preserve escaped literals and convert UTC boundary values to PostgreSQL timestamps without time zone.

```sh
JITI_TSCONFIG_PATHS=./tsconfig.json node - <<'NODE'
const { createJiti } = require('jiti');
const load = createJiti(process.cwd() + '/package.json');
const { handoffAttributionGroupsSql, handoffEvidenceListSql, handoffEvidenceDetailSql } =
  load('./src/services/adminHandoffEvidence.ts');
const scope = { environment: 'staging' };
const window = { ...scope, from: '2026-11-30T08:00:00.000Z', to: '2026-12-01T08:00:00.000Z' };
const queries = [
  handoffAttributionGroupsSql(scope),
  handoffAttributionGroupsSql(window),
  handoffEvidenceListSql({ ...scope, correlation: 'unavailable' }, null, 100),
  handoffEvidenceDetailSql('cmx3h1252000o2diggvyps9x3', 'staging'),
];
for (const query of queries) console.log(JSON.stringify({ text: query.text, values: query.values }));
NODE
```

Sum `total` and `linkedToSearch` across the returned groups. Compare their difference to the complete unlinked list through its `(createdAt, id)` cursor when more than one page is needed. To compare against the original report, count staging redirects that have a `PROVIDER_HANDOFF_STARTED` event with a non-null `searchHistoryId` in the same date window. The baseline list/detail evidence also verifies exact operational requests or direct requests. [Original handoff reader](https://github.com/Zentric-Analytics/Kurioticket.com/blob/b9fa032a9ce46d329f0831ecc3f5c459ff59c6c2/src/services/adminHandoffEvidence.ts)

The Cloud browser and shell proxy could not reach the staging Admin URL. The database and Render log checks establish recorded behavior and query output. Authenticated staging UI and mobile or native runtime acceptance remain pending.

## Staging acceptance after an approved deployment

1. On desktop web and mobile web, repeat the same hotel destination and a second product in one session. Open results and details, open a rate where supported, and initiate only a sandbox handoff. Reload the hotel details and open the same result in a new tab before a further handoff. Check each exact Search History ID in Search Details and Provider Handoffs.
2. Run the Essential guest, consented guest, registered Analytics OFF and registered Analytics ON scenarios on each web and native platform. Check that searches and verified handoffs appear in all four. Verify optional stages, page visits and journeys only for eligible consented usage. Try iOS and Android flights and cars as well as hotels, including the installed native build's results, details and handoff paths. Check applicable Packages search and interactions without a booking.
3. With a dedicated test account, search as a consented guest and then sign in. Check that Activity includes the earlier guest search with its original identity. Sign out, switch to a second dedicated account, withdraw Analytics and exercise disabled tracking. Confirm new activity respects those boundaries and the second account's Activity omits the first account's search history.
4. In Referral Attribution, set the reporting range and provider/product filters and navigate to a subsequent results page where available. Open an unresolved handoff, check its authorized identity and search-association status, and return with the same range, filters and page. Check identity links and copy controls, chronological per-search details, and action visibility at 100% desktop zoom and a narrow viewport.
