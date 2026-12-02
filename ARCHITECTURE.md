# Current search architecture

Source baseline: dev/staging56b78ae75d6c33f68a4f6be60dab63187bf3dfb5. PR7048 adds diagnostic pool acquisition and isolated acceptance coverage; it is not yet deployed. No supplier identity behavior changed in these mission releases.

```mermaid
flowchart TD
  W[Website] --> C[Canonical search routes]
  I[iOS native] --> C
  A[Android native] --> C
  A --> P[Staging Android progressive hotels]
  P --> R[Shared provider registry and adapters]
  C --> R
  R --> K[Existing authorized supplier request contract]
  K --> N[Normalize and scope exact inventory IDs]
  N --> D[Durable publication and immutable cohorts]
  D --> S[Final sandbox authorization and accounting]
  S --> T[Response delivery and platform presentation]
  P --> B[Signed snapshot continuation and operational binding]
  B --> R
```

The registry, adapters, normalized inventory, canonical criteria and persistence are shared. Platform execution and presentation differ. Production progressive hotel entry bridges to canonical full search and rejects old continuations; it does not use staging's batched provider path.

| Platform/product | Entry | Source-defined identity/delivery distinction |
| --- | --- | --- |
| Web flights | /api/flights/search | Browser identity forwarded; canonical full response |
| Web hotels | /api/hotels/search | Canonical full response |
| Web cars | /api/cars/search | Canonical grouped results |
| iOS flights | /api/flights/search | No explicit Android app UA; native transport identity remains relevant |
| iOS hotels | /api/hotels/search | Canonical full response |
| iOS cars | /api/cars/search | Canonical grouped results |
| Android flights | /api/flights/search | Staging explicit flight app-UA restoration remains reverted; production constructs the real Android app identity |
| Android hotels | Progressive adapter where selected | Staging batch/continuation; production entry bridges to canonical; bare Android transport compatibility remains scoped |
| Android cars | /api/cars/search | Real app UA sent to Kurioticket; retained staging helper selects the existing affiliate client default |

The native header constructor applies the explicit Android app UA to cars and to production-origin flight/hotel paths. It does not impersonate another platform. On staging, the provider helper retains the car affiliate-default selection under the exact staging/sandbox conditions; flights preserve incoming identity. Hotels retain historical bare OkHttp/Dalvik compatibility. Production bypasses this helper and requires an existing fresh sandbox grant and incoming identity. These are source findings, not proof that a physical phone ran this source or that the supplier accepts every request.

Request UUIDs correlate attempts and are not authentication. Operational search-session credentials, signed continuation state, visitor consent and account epochs have distinct purposes. Supplier-facing UA/IP are not replaced with browser identities. Matching search payloads alone do not establish matching headers, cookies, IP, session, environment, grant or upstream request. Fingerprints can be compared only within the same diagnostic comparison scope; process/config/credential attestation limits must remain visible.

Current acceptance gaps: active Android/iOS update verification, emulator graphics-path ANR, genuine supplier recovery under approved conditions, trusted ingress flag attestation, pool/React/frame timings, complete recovery and capacity evidence. Preserve the existing website and iOS behavior while those are resolved.
