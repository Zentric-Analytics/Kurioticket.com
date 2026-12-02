# Android Preview connectivity and adoption checkpoint

Owner reported network restored. Normal host TCP controls briefly connected to staging and Expo at21:49UTC; emulator name-based TCP controls timed out at roughly3seconds. Later per-address tests at21:52UTC found both host and emulator failed against both tested IPv4 addresses for staging and Expo, while both reached the two tested Expo IPv6 addresses. Staging had no IPv6 result in that resolver sample. Normal host HTTPS staging health subsequently failed with URLError after~12seconds. Expo root returned HTTP403 in~210ms: that is only a host Expo-root reachability response, not a KAYAK response or successful OTA update check.

These changing/resolver-specific results do not establish a stable repaired PC or emulator path, an emulator-only defect, or the historical supplier403 cause. No raw addresses or headers retained. No VPN, DNS, proxy, security or client identity changes were made in this continuation. Earlier reversible Wi-Fi reconnect did not establish recovery; do not cycle settings blindly.

Physical Android owner reopen correlates with two staging bootstrap observations21:47:46 and21:48:36UTC: source5ea57d5c7ebbc9421955950818a9ce490d0e392d, Preview OTA01a23366-6796-7aed-ac9d-cda53a0e12ec, runtime7cf9b5771cae58bd5eda70aedd0856616c7b6910. Client-reported headers are not binary attestation or emulator identity. No new supplier searches or physical navigation acceptance occurred.

The existing fitted emulator remains running, Preview PID26554; visual inspection preserves10,204 New York hotel results and December25–29 criteria. No reset, reinstall, AVD restart or resize. Emulator current OTA remains unverified. Private synthetic probe remains off/unexecuted; authorized native ADMIN session is pending confirmation. H1/customer cooperative remain false, and flight/car supplier403 experiments remain stopped.

Evidence: android-7073-restored-network-family-control.json, host-7073-restored-network-https.json, android-7073-physical-reopen-adoption.json. Full R01–R11 mission continues independently; no production/main change.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
