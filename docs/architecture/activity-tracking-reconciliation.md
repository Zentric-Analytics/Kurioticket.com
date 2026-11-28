# Activity tracking inventory reconciliation

The original inspection counted 1,085 workbook records. The PR #7031 matrix counted 526 route, section and scenario rows, with shared interfaces repeated by platform. These totals describe different evidence. The source crosswalk retains every discovered action and route occurrence under its file and source position. The control evidence records the runtime behavior observed or established for individual controls. [PR #7031 matrix](activity-tracking-coverage.csv) · [Source crosswalk](activity-tracking-source-crosswalk.csv) · [Control evidence](activity-tracking-control-evidence.csv)

## Original and grouped totals

| Surface | Original workbook records | PR #7031 route rows | PR #7031 section rows | PR #7031 scenario rows | PR #7031 total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Admin web | 598 | 132 | 134 | 4 | 270 |
| Customer web | 325 | 132 | 0 | 20 | 152 |
| Customer native | 162 | 86 | 0 | 18 | 104 |
| Total | 1,085 | 350 | 134 | 42 | 526 |

The original workbook classified 730 records as untracked, 269 as partial, 50 as intentionally restricted and 36 as unverified. Its three sheet hashes remain pinned in the registry. The Pages connector returned `page_read_forbidden` for the private inspection Page. The workbook and original row identifiers were unavailable in the repository and workspace. Row-level attribution to that workbook remains unverified. The November 23 customer interaction audit covers its own earlier code baseline and provides additional evidence about product-specific flows. [Original inspection Page](https://chatgpt.com/space/page_4eaa90872648819186f15da8e0c17ce8) · [Pinned registry](../../config/activity-tracking/definitions.json) · [November 23 customer audit](../customer-interaction-tracking-audit-2026-11-23.md)

## Source crosswalk

The guard reconstructs 1,990 distinct file and expression pairs and 2,289 individual source occurrences across 431 files from the audited revision `598bef7cbe9dc51aade5923023f7483c479c9a91`. The crosswalk pairs source occurrences by repository path and normalized expression identifier, preserving their order within a file. It lists both sides by source position and retains occurrences that appear on only one side. Route files are aligned by exact path. A changed expression or moved file can appear as one audited-only and one current-only entry even when the underlying UI action survives. The audit rows and checksums retain their original values. [Pinned source manifest](../../config/activity-tracking/audited-signals.json) · [Source crosswalk](activity-tracking-source-crosswalk.csv)

The follow-up crosswalk contains 2,543 entries, including 2,368 signal occurrences and 175 route paths. The separate control inventory contains 261 reviewed rows. Seven rows account for the merged Bot report changes. They identify six in-place reporting controls excluded from employee behavioral activity and one committed Search Activity destination eligible only under the separate employee authorization. Both inventories use current repository evidence units and are independent of the workbook totals. [Bot detail reporting change](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7032)

Source candidates include functional callbacks, links, route declarations and calls that need review to establish whether an eligible control exists. A source match leaves runtime evidence open. A registry review can nominate an approved definition or an explicit exclusion. The control evidence follows the actual UI or successful server mutation to its writer or reader, including the applicable authorization, platform and evidence limits. It links exact current source positions, including multiple uses of the same handler. [Reviewed control definitions](../../config/activity-tracking/control-evidence.json) · [Control evidence](activity-tracking-control-evidence.csv)

## Runtime scope

| Status | Evidence required |
| --- | --- |
| Implemented and end-to-end verified | Named browser and database scenario exercised the actual producer, persistence and reader. The referenced scenario establishes its tested platform and build. |
| Implemented, runtime acceptance pending | The specific control or authoritative outcome is wired to the guarded runtime. Supplier, breakpoint or physical-device acceptance remains open where stated. |
| Implemented but disabled pending approval | The runtime exists behind separate employee-monitoring authorization. The live policy supplies no scope. |
| Definition or contract only | A closed route or section declaration exists. An independently committed runtime observation remains absent or unestablished. |
| Partially implemented | Some outcomes or controls are available. Each row names the specific limit. |
| Intentionally restricted | An explicit privacy, authorization or supported-behavior decision excludes this collection. |
| Unverified | The inventory has source evidence alone or the required evidence is unavailable. |

Admin has 56 committed canonical page wrappers and 10 redirect-only exclusions. The control inventory enumerates all 60 route-specific section keys. It traces 55 wired sections, including 33 query-backed selections and 22 explicit controls, plus seven shared workspace controls. Five inline or co-rendered section definitions have individual explanations. The live employee policy returns no authorization. A separately approved viewer can see synthetic records in the Admin-filtered Activity History pages category. The existing customer Pages Visited directory keeps its own scope. [Admin behavioral activity](admin-behavioral-activity.md)

The customer inventory traces visible results, choices and loaded details separately from supplier operations. It includes the specific changed-filter, sort and search-edit producers, account action boundaries, verified save and alert sources, support creation and platform report limits. The unresolved workbook references, direct external provider outcomes and pending physical-device scenarios limit broader acceptance claims. The source ledger exposes unverified occurrences for further targeted review. [Implementation report](activity-tracking-implementation.md)

## Verification commands

```bash
node --test scripts/check-activity-coverage.test.mjs
node scripts/check-activity-coverage.mjs
node scripts/build-activity-control-evidence.mjs --check
```

Run the last command without `--check` to refresh the two source inventories after approved code and control-definition changes. The pinned guard continues to reject changes to the original audited manifest, revision and workbook hashes.
