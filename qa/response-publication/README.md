# Policy projection regression controls

The candidate changes copying inside the existing final production policy projector. It preserves Response serialization, parsing, final policy reads, headers/cookies, session decoration and deferred history. No route or supplier API changes. The separate prepared-publication prototype is not included.

`baseline-policy.txt` is the unmodified policy at dev commit `2c769947a85565156969be90b4f53537a04d8731`, Git blob `c111bf9919ed513a77d046c3d621c4a5c00eae5c`. The loader verifies this hash and executes the original source in an isolated VM. Retaining the fixture allows the same differential control in shallow CI checkouts. It is not an alternative projector or a runtime dependency.

`route-publication.test.mjs` executes actual flight, hotel and car handler sources, classifiers, diagnostic response serialization, operational-session decoration, hotel accounting and installed NextResponse. The public cache projection functions are selected unmodified by AST to avoid loading cache/database capabilities. Provider I/O, auth/session admission, schema validation, bot admission, analytics/persistence and diagnostic context are isolated seams. There is no fetch or usable database. The 45 paired scenarios compare full body, status/statusText, headers, cookie boundaries, provider-call records, final policy-read counts and after-response history across synthetic platform labels and five policy/error cases. This is response integration evidence, not genuine device, supplier, HTTP server, authorization or database acceptance.

The standard backend suite includes the checks through `src/lib/productionSandboxPublication.test.ts`. They can also run directly:

```sh
node --test qa/response-publication/route-publication.test.mjs
```

The ownership regression establishes that the current public flight/hotel projections are shallow. Canonicalization remains required before asynchronous policy authorization. Copy-on-write reuses only branches of the private parsed snapshot. It does not transfer ownership from providers, change inventory or broaden the existing array-member filtering contract into universal root/object redaction.
