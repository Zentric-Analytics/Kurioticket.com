# Price-alert attribution rollback

Use the reviewed Phase 2D revision with `PRICE_ALERT_OPTIONAL_ACTIVITY_MODE=off` at runtime. Build the revision with the expanded Prisma journey enum. Retain the additive migration and the records it supports. An older application that was generated before the new enum stages is outside this rollback procedure.

In `off` mode, price-alert creation, pause, reactivation and deletion still write their essential account audits with the authenticated action platform. Existing command keys keep their original account, session, fingerprint and replay semantics. The optional route still validates request admission and acknowledges a well-formed report as unrecorded. It skips Visitor resolution. The mutation writer omits new optional evidence, and both completion-driven and periodic recovery skip optional links. Expiry cleanup and the other search and Saved activity paths continue.

Previously linked price-alert events remain readable under the existing Admin ownership, environment and consent checks. An observation accepted before the switch remains eligible for recovery if normal recording resumes within its original consent, session and expiry limits. Keep the rollback setting in effect through the five-minute evidence window if those accepted observations should expire before recording resumes. Actions committed while the switch was off have no optional evidence and cannot later acquire a search link through a replay.

## Reproduce the candidate

1. Check out the reviewed commit in a clean directory. Record the commit SHA and Node.js version. Use the repository lockfile and the Node.js release used by CI.
2. Run `npm ci` and `npm run build`. Record the resulting Next.js build ID alongside the commit SHA. Keep the generated Prisma Client and build output from that exact build together.
3. Run the scoped integration against an isolated local PostgreSQL instance. Supply a connection string ending in `/kurioticket_journey_test` through `DATABASE_URL`. The test creates and removes that database and refuses remote hosts and an existing database.

```sh
JITI_TSCONFIG_PATHS=./tsconfig.json JITI_JSX=true node --test --import jiti/register \
  --test-name-pattern 'price-alert attribution rollback' scripts/search-journey.integration.ts
```

The regression writes and reads all four optional stages before disabling attribution. In rollback mode it verifies all essential actions, replay of a command issued before rollback, both pending-recovery paths, no new optional evidence, and continued Admin readability of the existing stages. A re-enable check verifies that commands completed while off cannot become optional events.

For any separately authorized rollback, confirm the effective runtime value on every applicable application instance, including instances that handle search completion or periodic recovery. Test an existing recorded alert and a new independent action in the approved environment before treating the rollback as complete. Restoring `record` or leaving the setting unset restores the current recording behavior. An unrecognized explicit value keeps recording disabled. The Price Alerts and Price Alert Processing feature controls govern customer operations and scheduled price checks independently of this rollback.
