# Preview software identity — staged acceptance checkpoint

PR7051 merged a982ce3796e093bdbf57a2762c529d9a16a69b75 after every applicable check passed. Existing worker completed OTA+WEB delivery at2026-12-01T05:46:27.951902Z. Web deploydep-dc75pq3rjlhs738vfp10 is live; public configuration source matches and health/database connection are healthy. No manual deployment or native binary was created.

Read-only authenticated EAS records establish these actual update UUIDs, independently of their update-group UUIDs:

| Platform | Published runtime | Actual update UUID | Adoption evidence |
| --- | --- | --- | --- |
| iOS Preview | 27981e57481f1ff4f79037bb8b38ad5f1ccd7739 | 01a23021-a39b-7173-bfba-99c03dd52c21 | Two owner-correlated staging bootstrap observations match |
| Android Preview | 7cf9b5771cae58bd5eda70aedd0856616c7b6910 | 01a23023-afa6-7652-9036-4977c494a50a | Active downloaded update unverified |

After the owner reopened physical iPhone Preview, server observations at05:55:22.672658 and05:55:38.170772UTC reported iOS native bundlebuild62, preview channel, OTA launch and the exact published runtime/update. These are private client-reported fields, correlated with the owner action and release records; they are not cryptographic attestation or independent screen capture. The earlier owner-reportedbuild6/version0.3.0/stagingAPI remains historical evidence and must not override the more specific active observation. No public diagnostics UI was restored.

The Android installed APK was independently read as Previewbuild53/version0.3.0, embedded runtime7cf9b5771cae58bd5eda70aedd0856616c7b6910 and preview channel. That proves installed configuration compatibility, not downloaded OTA adoption. The emulator is running with a blank launcher, a focused SystemUI ANR and no Preview PID; actual Android search acceptance remains blocked. No reset/reinstall/restart/config change was performed.

An owner-run iPhone hotel test has been requested with explicit NewYork,December25–29,2026,2adults/0children/1room and details/Back/criteria checks. No search outcome, supplier recovery or final inventory count is claimed until the owner observations and matching server request records are available. The reverted Android flight identity and H1false remain unchanged.

Evidence: R01c-pr7051-green-checks.json, R01c-release-delivery.json, ios-preview-bootstrap-adoption.json, android-installed-package-metadata.json.
