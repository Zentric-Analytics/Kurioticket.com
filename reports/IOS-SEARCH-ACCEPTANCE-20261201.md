# Physical iPhone Preview search acceptance checkpoint

Owner-operated tests on staging sourcea982ce3796e093bdbf57a2762c529d9a16a69b75, with matching per-search private software observations: iOSbuild62, preview channel, runtime27981e57481f1ff4f79037bb8b38ad5f1ccd7739, active OTA01a23021-a39b-7173-bfba-99c03dd52c21. This is owner-correlated client-reported software evidence, not attestation or independent screen capture.

| Product | Owner observation | Verified server result | Supplier / origin response |
| --- | --- | --- | --- |
| Hotels | About25s;8535 displayed; no error; results/criteria remain afterBack |8535rate offers /908properties; exactNewYork Dec25–29,2adults/1room | KAYAK11.505s; originHTTP200 in13.784s |
| Cars | About20s;551 displayed; no error/empty message; original51 corrected as typo |2552normalized rates /551public groups; LHR Dec25–29,10:00both,age25,same return | KAYAK7.027s; originHTTP200 in11.330s |
| Flights | About20s;1719displayed; KAYAK+Duffel visible; no errors; criteria retained afterBack | KAYAK1601 +Duffel120 before dedup;1719public; LAX–SFO Dec25–29,roundtrip,1adult,economy | KAYAK10.933s /Duffel4.021s inparallel; originHTTP200 in14.945s |

Canonical request correlations: hotel13a7e26e-6562-4b53-b64d-14158ec6edc6; carc9d3c656-bd6f-4419-9282-d0d47f64d593; flighta0b5ec99-40cb-4daa-a70b-b6dd0b89ed78. All observed KAYAK HTTP responses for these requests were200:11hotel,14car,11flight, including normal polling/pages. No rejection retry was introduced. Existing client identity and supplier configuration were unchanged.

Client-originated results-view activities reached the server at06:18:26.142hotel,06:21:06.435car and06:23:28.852flightUTC. Hotel details-open activity at06:18:53.334 and KAYAK flight-details-view activity at06:24:14.840 support those navigation actions. These are activity receipt times, not instrumented first frames. The owner subsequently explicitly confirmed hotel room/rate and car details/rate→Back checks worked, including preserved results/criteria. These are owner observations, not independent video or screen capture. No booking/handoff/payment was attempted.

## Measured performance findings

Hotel normalization601ms is inside its supplier duration, not additive. Required cohort encoding809ms and eight required cohort writes completed around13.119s after service admission; no required pool queue was observed (acquisitions<=0.220ms). JSON serialization190ms produced24,780,818uncompressed bytes; the transport reports1,290,089bytes. Existing optional individual-row writes continued after response serialization, with a transient pool queue and up to297ms acquisition/1305ms batch duration; an optional timeout appeared at23.9s. This does not prove those background writes caused the owner's display delay. H1false was unchanged; the existing iOS canonical deferral behavior must not be confused with Android H1 activation.

Flight supplier completion at10.933s was followed by durable cache work through14.805s, including one3.392s write transaction. Projection5.4ms and serialization24.3ms were small in this run. Required acquisition was<=0.289ms, so pool waiting is not established as the response-path bottleneck. Exact atomic cache publication/certification cannot be removed merely to reduce time.

Car supplier completion at7.027s was followed by the aggregator's awaited individual-result/cohort persistence, with the response around11.330s. The source awaits both branches viaPromise.allSettled. Its pool acquisitions were<=0.239ms. JSONserialization35.8ms produced9,104,587bytes; transport reports259,061bytes. This points toward persistence/processing after supplier completion for further isolated measurement, not an automatic pool-size or infrastructure change.

Owner approximate total times, origin response durations, JSON byte counts and compressed transport byte counts measure different boundaries. Network transfer, native preparation/parse/state/render and telemetry transport remain incompletely separated on the physical phone. No pure render-time claim, SLO pass, Android recovery or production readiness is inferred.

## Remaining acceptance

Owner-run functional staging iPhone acceptance passes for the tested criteria across all three products, including the subsequently confirmed hotel-rate/car navigation checks. Performance/SLO acceptance remains open. Android startup/adoption/search acceptance is still blocked by blank launcher/SystemUI ANR. Website and production claims remain governed by their separate evidence; these are staging physical-iPhone results only. Main/production, H1false, reverted Android flight identity and native publication gates remain untouched.

Evidence: ios-acceptance-owner-and-server-summary.json; ios-hotel-acceptance-lifecycle.json; ios-car-acceptance-lifecycle.json; ios-flight-acceptance-lifecycle.json; ios-hotel-car-supplier-phases-verified.json; ios-hotel-car-transport-summary.json.


Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
