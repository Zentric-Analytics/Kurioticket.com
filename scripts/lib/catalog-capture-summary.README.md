# Private catalog capture summaries

This read-only summary path validates every record of a complete retained CLI
capture on the trusted server. It returns seven covered-class counts/digests,
unsupported counts, capture timestamp, execution/identity attestations and the
same file's byte length/SHA256. It does not open a database, repair anything,
write/delete files or retrieve the full live manifest locally.

All existing collection gates still apply: protected reviewed deployment,
authenticated expected CI artifact, exact deployed source/tree/query/migration
correspondence, approved database binding, no unfinished migration and stable
deployment before and after capture. First pass the existing no-connect check.
Do not repeat a failed capture unchanged, waive budgets or alter configuration
to make a diagnostic pass.

In the existing authorized staging Shell, create a fresh private directory and
preserve the collector's actual exit status. Substitute independently verified
full source/tree/query hashes in both invocations:

```sh
umask 077
kt_catalog_capture_dir="$(mktemp -d /tmp/kt-catalog.XXXXXXXX)" || exit 1
node scripts/staging-catalog-readonly.mjs --staging \
  --expected-source <verified-source> --expected-tree <verified-tree> --expected-query <verified-query> \
  >"$kt_catalog_capture_dir/catalog.json" 2>"$kt_catalog_capture_dir/catalog.stderr"
kt_catalog_capture_status=$?
node scripts/summarize-staging-catalog.mjs --staging \
  --expected-source <same-source> --expected-tree <same-tree> --expected-query <same-query> \
  --capture-directory "$kt_catalog_capture_dir" --exit-code "$kt_catalog_capture_status"
```

Never type credentials or copy environment values. No URL, SQL, repair or
production override is accepted. Isolated mode reuses the existing fixed CI
guards; it cannot select a live target or inherit application URLs.

The reader requires an owned0700 direct child of canonical `/tmp`, named
`kt-catalog.` followed by6–32 alphanumeric characters. Both fixed file names
must be owned, regular, nonsymlink0600 files with a single link. It uses
NOFOLLOW/NONBLOCK descriptors, bounds allocation, requires exact complete reads
and EOF, and rechecks directory/file identity, ownership, permissions, link
count, size and modification/change timestamps before returning. All owned
descriptors close on success and failure. These checks detect ordinary races;
they do not authenticate against a privileged or same-owner attacker.

Nonzero/missing process status, any stderr byte, changing files, malformed or
incomplete capture, mismatched identity/budgets/digests and output failure fail
closed with fixed diagnostics. The caller's actual exit status is authoritative;
a capture file's claimed success is insufficient. No successful summary is
confirmed until its complete stdout callback finishes within the deadline. A
failed attempt may already contain partial bytes: consumers require exit0 and
the complete canonical summary, not terminal scrollback fragments.

Locally use `parseCatalogCaptureSummary` on the complete canonical bytes, then
`compareCatalogCaptureSummary` with the authenticated expected artifact and
independently verified source/tree/query/deployment provenance. Caller-supplied
provenance booleans are external attestations, not authentication mechanisms.
An expected artifact's synthetic checkout may differ from the protected merge
SHA only when official immutable Git objects prove the exact tree correspondence.
Do not retag an older capture after a deployment change.

`COVERED_METADATA_DIGEST_MATCHES` assumes SHA256 collision resistance and trusted
complete server validation. `DIFFERENT` identifies covered classes only; detailed
row/field differences require separate full retrieval. Unsupported-count
differences are always returned separately, even when covered classes match.
Neither equal counts nor the comparison status verifies unsupported semantics.
Capture timestamps legitimately differ; whole-manifest hashes are unsuitable
for comparing metadata equality.

Retain the full private server capture for investigation. Its reported file hash
is server-reported until independently retrieved; never claim local possession
or independent local hashing of full live records. Migration-history/checksum
exceptions, global roles/ACLs, customer data, managed PITR and capacity remain
separate acceptance requirements. No wildcard exclusions or normalization may
hide a covered difference. Any later cleanup must target only the explicitly
created owned files and directory, with no recursive removal.
