# Package search activity verification

Base dev commit 31a58d26a6924127b6e5f41f7176a2f8a0b05be7.

| Behavior | Flights, Hotels, and Cars on dev | Packages before | Packages with this change | Verification |
| --- | --- | --- | --- | --- |
| Search entry points | Desktop and mobile web use their product form and search API. iOS and Android use travelApi. Native Hotels supports progressive continuation. | Native used the grouped Packages API. The main website flow used standalone search endpoints for guided stages. The earlier hotel-first preview already used Packages. | The existing guided stages call Packages one component at a time in their established order. Native still receives grouped components and packageOffers. | Browser trace, route tests, native transport tests |
| Identity and platform | Validated web and mobile accounts, signed operational guest continuity, consented visitor links, and verified crawler policy. Eligible web searches retain device evidence. | Packages generally required an account or a visitor and did not negotiate the signed native guest session. | Packages uses the same identity, session, device, and bot helpers. Native operational searches can be counted without optional visitor tracking. | iOS and Android transport harnesses, registered and web route tests, staging read-only comparison |
| Submission counting | SearchHistory is keyed by request ID. Product results flows can restore prior results and native search lifecycles carry their request IDs. | Native generated an ID inside the results effect. Guided components could count as standalone searches. | Search creates the ID before navigation. Retries reuse it and returning to retained results reuses the response. Stages update one parent record. An intentional repeat gets a new ID. | Browser Search trace, native retry tests, concurrent history test |
| Search evidence | Route or location, dates, result counts, duration, and request-correlated provider diagnostics. | Admin had an aggregate count and little provider evidence. The itinerary was absent from the parent record. | Admin shows combination, locations, dates, outcome, duration, and total component results. Each component preserves its own itinerary, count, outcome, and provider evidence. | All four combinations in route tests, local partial result and Admin screenshots |
| Empty, failed, and staged | Admin distinguishes zero results and failures using terminal status and provider evidence. | Staged responses could omit future products, with no way to see what ran or what caused a partial result in Admin. | Admin shows **Not run yet**, **Zero results**, or an unavailable component with its recorded evidence. Older records retain the mode and other available evidence. | Staged and legacy tests, local Admin details |

## Before and after

| | Search Records | Search Details |
| --- | --- | --- |
| Before, staging example | Package · Search request · Guest · platform unknown · 16 results · Partial | Mode was stored. Destination, dates, and the affected component were missing. |
| After, local partial fixture | Hotel + Flight + Car · JFK → London · Guest · iOS · 5 component results · Partial | May 12–19, 2027. Hotel returned 3 options for May 13–18. Flight returned 2 options from JFK to LHR for May 12–19. Car was unavailable in Heathrow for May 14–19. Its provider reported a timeout. |

The total counts flight, hotel, and car options across executed stages. The grouped response reserves package offers for provider-backed bundles.

## Screenshots

Existing Admin pages against a local database with controlled provider responses.

| Surface | Desktop | Mobile |
| --- | --- | --- |
| Search Records | [Desktop](records-desktop.png) | [Mobile](records-mobile.png) |
| Search Details | [Desktop](details-desktop.png) | [Mobile](details-mobile.png) |

## Staging investigation

A read-only query confirmed five counted guest Package rows with a visitor link and UNKNOWN platform. None had signed operational-session evidence, destination, or component outcomes. Two rows for the same guest held 16 results each, one complete Hotel + Flight and one partial Hotel + Flight + Car. They had different request IDs and were written 26.908 seconds apart.

The other pair had different request IDs, identical Hotel + Flight modes, and one result each. Their writes were 9 ms apart. Neither pair had exact provider logs keyed by its stored request IDs. The records establish that the server wrote two rows. The historical evidence cannot establish how many times someone tapped Search or which OS the guests used. The change leaves those records in place.

Live verification of the new build is pending staging deployment. The read-only investigation used records from the existing staging build.

## Local and simulated checks

- Local Chromium and PostgreSQL, with fixture provider responses. The Hotel + Car Search button sent request 26aa2d6b-d02e-446e-8a7d-2ccbe8af6f70 and created one counted Package row. The Website guest searched London for May 12–19, 2027. The Hotel stage returned three options for May 13–18 and Car had yet to run. Opening a stay's details and returning to results left the API request count and counted-row total unchanged. Submitting the same form again sent request 063b264f-e345-48ca-a5e9-24b9f625a189 and added exactly one row.
- Local staged API replay with the signed website session. Request 96c014bd-e9fc-4cb7-af59-70a4b0a8c7b2 executed Flight, Hotel, and Car and retried Hotel. PostgreSQL held one counted parent with two Flight results, three Hotel results, and the Car failure. No component created a standalone row.
- Simulated native guest against the local API. Request bbd1e077-1066-4c84-a6a9-0ae81f7bfca3 negotiated a signed iOS session without an account or visitor. The Admin screenshots show the resulting partial record. The native transport suite exercises both iOS and Android, including response grouping, stable retries, and retained results.
- The local Admin checks opened Search Records and Search Details at desktop and mobile widths, checked the Car failure and provider reason, and checked **Not recorded** on an older record and **Not run yet** on a staged record.
- Local API without a provider fixture or supplier credentials. Android guest request 23d9d563-2936-480f-8926-a855b25e6c09 created one counted failed record with three unavailable components and zero results.
- Automated tests passed. The web/server selection passed 350 tests across package orchestration, request identity and signed transport, standalone Flight and Car history, Admin, crawler policy, and guided results. The native selection passed 141 tests across API transport, package forms and navigation, attribution, and account/session behavior. TypeScript and the targeted ESLint selection also passed. These checks used no physical iOS or Android device.
