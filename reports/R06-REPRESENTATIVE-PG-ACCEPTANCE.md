# R06 representative persistence acceptance

PR7048, source e7b8b8cfa1af52e5ef6d5f816a243a0ed16b7585, passed the complete existing PostgreSQL18 CI job before protected dev integration. The cache integration process passed4 tests, including the new10205-row synthetic cohort case. Its6.7s test duration includes the intentional5.1s circuit isolation wait and is not a search latency measurement.

The new case verifies full cohort equality; selected rows across the cohort with exact context; four property room variants and prices through the actual details route; absent individual rows; an optional individual write that reaches PostgreSQL and fails; continued exact cohort/details access; changed-criteria rejection and expiry. A nontransactional sequence proves the injected failing writer actually ran. The prior flight rollback's shared circuit is allowed to cool down before this independent case.

This is one-process durable fallback with missing individual rows. It is synthetic inventory, not upstream supplier or installed-device acceptance. H1 remains disabled. Ownership/progressive protocol, baseline performance, isolated configuration rollout and operational rollback conditions remain separate requirements.
