# Controlled renderer recovery — awaiting owner decision

Verified emulator36.6.11.0/build15507667; WHPX installed/usable. Running qemuPID3828 forces-gpu swiftshader_indirect and-memory2560. Google's current acceleration documentation deprecates swiftshader_indirect from36.4.9; installed vendor-help lists auto/host/software/lavapipe/swiftshader/swangle and omits the deprecated mode. The actual blank launcher/SystemUI ANR and earlier HardwareRenderer/QEMUOpenGL waits make a supported renderer a justified controlled recovery experiment, not a confirmed root cause or promised fix. Host AMD graphics driver is2022; no host driver/security/hypervisor change is proposed.

Existing target: KurioticketProductionPlay6/emulator-5554, Android35 GooglePlayx86_64. Vendor ADB emu avd path resolves [local authoritative workspace] Persistent userdata overlay is5,161,353,216bytes, encryption overlay2,883,584bytes at this sample; sourceconfig.ini unchanged sinceNov23. No app storage, credentials or customer data were copied. Installed PreviewAPK previously verified0.3.0/build53/runtime7cf9. Active downloaded OTA remains unknown.

Previous one-cold-boot permission from attachmentec57db08 was already consumed onNov26. It reused the same deprecated renderer. Do not treat that consumed operation as permission for another reboot. The latest owner instruction keeps the emulator running; a new controlled renderer relaunch therefore awaits explicit owner approval while independent mission work continues.

Proposed operation, only after approval:

1. Reverify target PID/AVD, no active search, storage/config metadata and existing fitted window. Preserve bounded ANR evidence and copy only non-secret configuration/window-state files for rollback.
2. Gracefully stop only this AVD using the vendor CLI; verify exit, without force termination, wipe/data-clear/uninstall or replacement. Do not alter persistent disk contents directly.
3. Verify saved window geometry supports the already observed fitted rectangle before launching. The vendor says-scale is obsolete/ignored; do not rely on that flag. Preserve fitted native window settings and primary-monitor placement; if safe initial geometry cannot be established, hold launch and request the specific manual positioning step rather than knowingly opening oversized/offscreen.
4. Relaunch the same AVD/data path with supported-gpu software, existing2560MB/no-audio settings and data-preserving-no-snapshot-load. No new AVD/image, app installation, host driver, hypervisor or security change. Do not reload/save an unhealthy RAM snapshot as a workaround.
5. Keep the window visible and fitted; verify launcher/SystemUI responsiveness through real UI, not boot_completed alone. Then verify Preview startup, private bootstrap active-update observation and staging connectivity before any supplier test. Stop after a failed recovery and investigate; no repeated speculative reboot loop.
6. Retain original launch/config records for rollback. No production/main, native publication, supplier identity or H1 changes.

Primary reference: https://developer.android.com/studio/run/emulator-acceleration . Existing prior recovery evidence: outputs/android-connectivity-update-kayak-recovery-2026-11-26/emulator-recovery/02-emulator-recovery.md.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
