# Read-only historical ledger report

This operator CLI reports dated, allowlisted release/action ledger facts for one to eight explicit full source hashes. It does not repair records or make delivery, publication, current-health, ancestry, entitlement or device-adoption decisions. It is not called by the orchestrator or exposed to customer clients.

Run only from the existing authorized staging Preview worker Shell at the independently verified deployed source. First run the no-connection preflight, then the report with the same arguments:

```sh
node services/preview-release/historical-report-cli.mjs --staging --check \
  --expected-source FULL_DEPLOYED_WORKER_SHA --expected-tree FULL_DEPLOYED_WORKER_TREE --source FULL_HISTORICAL_SHA
node services/preview-release/historical-report-cli.mjs --staging \
  --expected-source FULL_DEPLOYED_WORKER_SHA --expected-tree FULL_DEPLOYED_WORKER_TREE --source FULL_HISTORICAL_SHA
```

Repeat `--source` for additional distinct hashes. There is no all-history, production, URL, SQL, repair, publish or database-policy override. The process verifies the protected HEAD/tree and working tree against HEAD through the private read-only source guard, then checks Render source and staging worker identity, repository/branch configuration, consistent database URL aliases, approved resource/name digest and port before importing the database driver. It does not read delivery credentials or change existing connection policy. Existing database credentials are reused only inside the already authorized service.

One owned pool connection opens a repeatable-read read-only transaction. Database identity and `transaction_read_only=on` are checked before the two bounded parameterized ledger SELECTs. More than 64 action rows fails rather than truncates. Existing snapshot limits enforce eight seconds total, three seconds per statement/idle transaction and bounded rollback/release. Pool shutdown must succeed before bounded callback-complete output. A dedicated 20-second process deadline suppresses late output; fatal exit closes only this diagnostic's handles. A nonzero exit, partial output or stderr failure means no successful report was confirmed. Do not reinterpret that as an empty history or repeatedly retry unchanged failures.

Output excludes arbitrary evidence, private native fingerprints, identity keys, remote IDs, failure strings and customer information. It preserves recorded state, classification and timestamps. A recorded COMPLETE or WEB/LIVE row is not independent delivery proof. Missing OTA rows are not proof that publication never occurred. Descendant completion does not complete an ancestor. The report explicitly marks independent delivery verification, current runtime health and device adoption `NOT_COLLECTED`; every delivery conclusion remains unknown.

Separately authenticated, source/platform/service-specific observations may be presented alongside this ledger-only output with their acquisition provenance and timestamps. Do not modify this output to imply that such evidence was acquired by the CLI. A prior independently verified historical iOS publication remains valid external evidence even when the CLI has no OTA action row. Current distribution and physical adoption require separate proof. Admin/health consumer integration and any later ledger disposition are not supplied by this CLI.

Validation: `node --test services/preview-release/historical-release-report.test.mjs services/preview-release/historical-report-cli.test.mjs`. The standard `npm run test:preview-release` CI job additionally runs isolated PostgreSQL preservation and read-only enforcement tests against its disposable database. Never point those fixture tests at staging or production. Local skipped PostgreSQL tests do not establish database acceptance.
