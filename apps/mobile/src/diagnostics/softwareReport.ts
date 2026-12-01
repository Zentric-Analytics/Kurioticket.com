import { isPreviewSoftwareDestination, nativeSoftwareReportHeaders } from "../../../../src/shared/search/diagnostics";

/** The root supplies already-loaded constants. Core/bootstrap stays platform-neutral. */
export function createPreviewSoftwareReporter() {
  let reader: (() => unknown) | undefined;
  return {
    configure(read: () => unknown) { reader = read; },
    headers(path: string, origin: string): Record<string, string> {
      if (!isPreviewSoftwareDestination(path, origin)) return {};
      try {
        const raw = reader?.(); if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
        const { platform, runtime, updateId, channel, nativeBuild, buildSource, isEmbeddedLaunch } = raw as Record<string, unknown>;
        return nativeSoftwareReportHeaders({ platform, runtime, updateId, channel, nativeBuild, buildSource,
          ...(typeof isEmbeddedLaunch === "boolean" ? { launch: isEmbeddedLaunch ? "embedded" : "ota" } : {}) });
      } catch { return {}; }
    },
  };
}
const reporter = createPreviewSoftwareReporter();
export const configurePreviewSoftwareReader = reporter.configure;
export const previewSoftwareHeaders = reporter.headers;
