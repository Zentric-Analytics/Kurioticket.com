# Android startup observation — November 30, 2026

Preview package com.kurioticket.app.preview is installed as version0.3.0 build53 (ADB package metadata). UI launch reached the hotel homepage and later Profile. Active runtime/update is not yet verified; the installed package version does not identify the running OTA.

Android reported input dispatch timeout waiting5013ms for focus, and an app-not-responding dialog was visible. Selected Wait to preserve the process. No reset, reinstall, force-stop, emulator launch or resize. No supplier search submitted.

Nearby guest events include frame skipping in app, system_server, SystemUI and launcher; app reported940/254 skipped frames. Guest cpuinfo interval reported97% app CPU predominantly kernel,59% system_server, with major faults. Host snapshot showed11% CPU and approximately6.8GiB free physical memory; guest approximately935MiB available. These observations do not prove a code bottleneck or rule out virtualization/graphics/I/O stalls. Timing from this startup must not be used as genuine search acceptance latency.

Further evidence: actual active update/runtime/API from UI; sustained guest/host measurements; readable app main-thread stack for the ANR. Existing ANR files are system-owned; no privilege change was attempted. Keep the emulator running and continue independent engineering while it recovers.

Follow-up: Android's ordinary dropbox diagnostics exposed the app main/RenderThread stacks without privilege changes. Main thread waits in HardwareRenderer.syncAndDrawFrame/DrawFrameTask; RenderThread is in qemu_pipe_write/glBufferDataSyncAEMU/SkiaOpenGLPipeline. This confirms a graphics submission wait in the sampled ANR, not its ultimate driver/virtualization cause. JS also has an ART/JNI wait sample; do not infer the entire stall is JS work. Filtered stack evidence is saved. No runtime graphic settings changed.

December1 follow-up: foreground Android remains blank. Read-only dumpsys now reports top-resumed NexusLauncher and focused window "Application Not Responding: com.android.systemui"; Preview has no running PID. This is a system UI ANR outside the Preview process and strengthens the need to separate emulator graphics/OS responsiveness from application search latency. It does not establish the ultimate graphics cause, active OTA or supplier behavior. No emulator restart, reset, reinstall or configuration change was performed.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
