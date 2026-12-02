# MF020 — review delivery checkpoint

MF020 review delivery: 48 staged new files on isolated branch fix/readonly-source-guard-integration-20261202 at current dev5552a203, preserving old b1 worktree. Assembled fixed creator/source task, isolated config, live worktree attribute validation, two-group cleanup and hash-pinned CI fixture pass226tests225PASS0FAIL1intentionalskip. Full-guard racy regression and4234-entry single/concurrent workload pass with source index unchanged. No commit/PR/deploy yet; lint prerequisites installing. Existing callers and runtime policy unintegrated.

Finish isolated locked-dependency lint, apply any review corrections, create a reviewable protected-dev draft PR and verify actual CI. Continue remaining fault/target runtime attestation and caller integration before any live source-guard/catalog/historical retry. Main, production, worker mode, mobile identities/flags/native publication remain protected.

The creator minimizes original environment before serialization, fixes module/deadline and copies reviewed internal policy fields. Actor execution success still requires explicit clean=true for source acceptance. Runtime policy and deployed compiled paths remain independently unverified.

External configuration/default attributes are consumed privately. Worktree attributes remain live Git reads through held roots/index, preserving fallback with before/after change detection. This is not an atomic lease. Combined limits are acceptance caps, with higher temporary retention documented in docs/readonly-git-source-guard.md. Conservative racy checks can add content work and reject more than the original predicate.

The dedicated read-only PR workflow verifies an official hash-pinned Debian archive and selectively extracts one executable; it installs no system package. Only fixture paths/digests enter the job environment, and Git overrides are test-step-local. The revised setup passed locally; actual GitHub CI remains unrun. Local4234-entry measurements follow; they are not target capacity evidence.

[
  {
    "scope": "Local synthetic 4234-entry source workload, not Render capacity",
    "concurrency": 1,
    "elapsedMs": 769.412172,
    "results": [
      {
        "ok": true,
        "clean": true,
        "summary": {
          "configFiles": 2,
          "configRecords": 5,
          "externalFiles": 2,
          "attributeFiles": 130,
          "headEntries": 4234,
          "capturedFileBytes": 19,
          "capturedMetadataBytes": 126621
        }
      }
    ]
  },
  {
    "scope": "Local synthetic 4234-entry source workload, not Render capacity",
    "concurrency": 2,
    "elapsedMs": 904.146681,
    "results": [
      {
        "ok": true,
        "clean": true,
        "summary": {
          "configFiles": 2,
          "configRecords": 5,
          "externalFiles": 2,
          "attributeFiles": 130,
          "headEntries": 4234,
          "capturedFileBytes": 19,
          "capturedMetadataBytes": 126621
        }
      },
      {
        "ok": true,
        "clean": true,
        "summary": {
          "configFiles": 2,
          "configRecords": 5,
          "externalFiles": 2,
          "attributeFiles": 130,
          "headEntries": 4234,
          "capturedFileBytes": 19,
          "capturedMetadataBytes": 126621
        }
      }
    ]
  }
]

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
