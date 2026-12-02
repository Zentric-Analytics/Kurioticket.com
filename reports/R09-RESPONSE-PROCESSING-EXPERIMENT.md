# R09 response processing — isolated measurement and design gate

The actual current production sandbox wrapper serializes the handler result, clones/parses the JSON response, traverses inventory, rereads the fresh grant when sandbox inventory exists, projects and serializes again. A synthetic Windows Node experiment loaded the real wrapper with injected non-secret policy state and no network or database. All rows, prices and variants were compared exactly after every sample.

Five measured samples after two warmups:

| Rows | Payload bytes | Serialization/body lower bound median | Current wrapper/body median |
| --- | ---: | ---: | ---: |
| 500 | 648414 | 2.59ms | 12.26ms |
| 3779 | 4932779 | 17.43ms | 89.46ms |
| 10205 | 13361586 | 43.45ms | 231.14ms |

The serialization-only path omits security work and is not an implementation candidate. This measures host processing of a synthetic shape; it does not explain Android ANR, provider403, production search latency, native parse/render time or memory retention. No runtime code or operational setting changed.

A legitimate future design would retain an object until the final route publication boundary, apply the existing recursive sandbox classification and exact revision recheck there, publish final history/accounting from that same projected object, and serialize once. Existing Response-based callers must keep a compatible fallback. No response may escape before policy projection. Independent live rows must survive revocation; no stale grant cache is allowed. Non-JSON errors, status and headers, CDN no-store, cookies/session attachment, cursors, nested variants and received/public accounting need equivalence tests. Old clients remain supported.

Decision: preserve the current secure wrapper while R01 staging diagnostics and genuine acceptance establish actual cost. This isolated result motivates a measured object-boundary prototype; it does not justify bypassing policy or promising end-to-end gains. Before a runtime PR: compare object-boundary and current behavior under revision changes, unavailable state, absent opt-in, nested mixed providers and exact inventory; independently review; validate staging only. Main/production require separate approval.
