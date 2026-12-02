# Android Preview hotel acceptance — December 2

Functional hotel acceptance passed for the one submitted staging journey. Performance readiness remains open. Flight and car recovery were not retested; unchanged denial experiments remain stopped.

The fitted, existing emulator remained running. Independently read package metadata shows com.kurioticket.app.preview, version0.3.0/build53. Matching startup and search provenance reports OTA01a2371c-9d47-774a-a3ca-6acb2f3f6d3c, runtime7cf9b5771cae58bd5eda70aedd0856616c7b6910, preview channel. Active software reports are client-reported and time-correlated, not device attestation. Server process source was1bd12ec556729fcc69f56a3142778814fffe9473; a later concurrent6b565 staging deployment does not retag those search requests. Details and Back occurred after that rollout; a matching details request returned200 in1352ms, with a6b565 bootstrap in the navigation window. This was not a single unchanged serving-source journey. The six concurrent changes did not touch hotel code.

## Criteria and results

One search submitted15:13:12UTC: New York city, December25–29,2026,2adults,0children,1room. UI selections and final criteria were independently observed. Canonical server request90a71bc7-dcfe-4599-9000-221d78a8555a correlates to native e9f7ed59-0e13-4a66-8935-790cc7ef48b3. Nine KAYAK sandbox initialization/poll/metadata/page responses returned200. Native transport accepted3710 initial offers and6494 continuation offers, publishing10204 final offers. Both3710 and10204 were independently visible. This is genuine upstream sandbox traffic, not production-bookable inventory or a broader entitlement claim.

Hotel details and internal rate-information popup opened; popup closed normally. Back preserved10204 results and New York/December25–29/2guests/1room. No booking, external checkout, retry or probe was submitted. Destination clipboard input did not commit; hardware-key input succeeded. This was a UI-input observation, not evidence of supplier rejection.

## Measured timing

| Observation | Measured duration |
|---|---:|
| Initial native response received, since initiation |23.177s|
| Initial response body processing |1.470s|
| Initial state publication, since initiation |24.713s|
| First reported viewport, since initiation |31.128s|
| Continuation session preparation |6.386s|
| Overlapping reported session event-loop lag |6.133s|
| Final inventory publication, since initial initiation |54.621s|
| Synchronous options,3710 offers |2.853s|
| Synchronous options,10204 offers |8.335s|
| Sum of individual-row cache completion spans, both legs |20.443s|
| Sum of required-cohort cache completion spans, both legs |3.065s|

Final state publication is not final visible-render timing. Summed cache spans are not a wall-clock critical path or predicted H1 benefit. Session work overlaps JS scheduling delay; it is not an isolated secure-storage I/O measurement. Emulator timing does not establish physical Android performance. The experiment remains off: this run measured the synchronous path, not cooperative scheduling or H1 activation.

## Remaining work

Retain the existing functional hotel fixes. Keep H1/cooperative/private probe settings unchanged and flight identity reverted. Investigate synchronous option work and persistence independently, with semantic, cancellation and ownership parity before any new rollout. Supplier flight/car denial-rule and authorization evidence remain separate. PR7094 is an operator diagnostic integrity change, not an Android performance correction; its protected delivery and R10/R11 gates remain independent.

Evidence: evidence/ANDROID-HOTEL-20261202-151312-ACCEPTANCE.json, evidence/ANDROID-HOTEL-20261202-151312-NATIVE.json and evidence/ANDROID-HOTEL-20261202-151312-SERVER.json. Raw request-log IPs, credentials and customer data were not retained in these artifacts.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
