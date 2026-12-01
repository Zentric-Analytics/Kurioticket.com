const EXACT_SHA = /^[0-9a-f]{40}$/;

export const PREVIEW_IDENTITY = Object.freeze({
  repository: "Zentric-Analytics/Kurioticket.com",
  branch: "dev",
  appName: "Kurioticket Preview",
  bundleIdentifier: "com.kurioticket.app.preview",
  scheme: "kurioticket-preview",
  easProjectId: "89f6fd88-c0d7-495a-9e2b-8301b09f407d",
  easProjectFullName: "@zentric-analytics/kurioticket-mobile",
  buildProfile: "preview",
  submitProfile: "preview",
  channel: "preview",
  runtimePolicy: "fingerprint",
  // Retained only to recognize updates/builds produced before the fingerprint
  // runtime cutover. New Preview artifacts use their native fingerprint.
  runtime: "preview-0.3.0",
  apiOrigin: "https://staging.kurioticket.com",
  googleIosClientId: "459496589401-gi52kj4fscgf092pasrelkth2mal0mph.apps.googleusercontent.com",
  renderStagingServiceId: "srv-dabmo50jo6nc73881d60",
  renderWorkerServiceId: "srv-d9qisaaju40c73bbago0",
});

export const PREVIEW_WORKER_BUILD_PATHS = Object.freeze([
  "services/preview-release/**",
  "apps/mobile/scripts/**",
  "apps/mobile/plugins/**",
  "apps/mobile/config-plugins/**",
  "apps/mobile/app.config.*",
  "apps/mobile/app.json",
  "apps/mobile/eas.json",
  "apps/mobile/release-policy.json",
  "apps/mobile/package.json",
  "apps/mobile/package-lock.json",
  "package.json",
  "package-lock.json",
  "render.yaml",
]);

/** Diagnostic capability needs no delivery or commit-status credentials. */
export function requirePreviewDiagnosticEnvironment(env = process.env) {
  const missing = ["DATABASE_URL", "GITHUB_READ_TOKEN"].filter(key => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing Preview diagnostic environment: ${missing.join(", ")}`);
  const repository = env.PREVIEW_REPOSITORY || PREVIEW_IDENTITY.repository;
  const branch = env.PREVIEW_BRANCH || PREVIEW_IDENTITY.branch;
  if (repository !== PREVIEW_IDENTITY.repository || branch !== PREVIEW_IDENTITY.branch
    || (env.RENDER_STAGING_SERVICE_ID && env.RENDER_STAGING_SERVICE_ID !== PREVIEW_IDENTITY.renderStagingServiceId)) {
    throw new Error("Preview diagnostic source or service identity mismatch.");
  }
  return Object.freeze({
    databaseUrl: env.DATABASE_URL,
    githubReadToken: env.GITHUB_READ_TOKEN,
    repository,
    branch,
    mode: env.PREVIEW_RELEASE_MODE === "active" ? "active" : "dry-run",
    iosNativeBackfillSha: env.PREVIEW_IOS_NATIVE_BACKFILL_SHA ? assertExactSha(env.PREVIEW_IOS_NATIVE_BACKFILL_SHA, "iOS native backfill SHA") : null,
  });
}

export function requirePreviewEnvironment(env = process.env) {
  const required = [
    "DATABASE_URL",
    "GITHUB_READ_TOKEN",
    "RENDER_API_KEY",
    "RENDER_STAGING_SERVICE_ID",
    "EXPO_TOKEN",
    "APP_STORE_CONNECT_ISSUER_ID",
    "APP_STORE_CONNECT_KEY_ID",
    "APP_STORE_CONNECT_PRIVATE_KEY",
    "APP_STORE_CONNECT_PREVIEW_APP_ID",
    "APP_STORE_CONNECT_PREVIEW_BETA_GROUP_ID",
  ];
  const missing = required.filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing Preview release-service environment: ${missing.join(", ")}`);
  if (env.RENDER_STAGING_SERVICE_ID !== PREVIEW_IDENTITY.renderStagingServiceId) {
    throw new Error("Render service identity does not match the approved Preview staging service.");
  }
  return Object.freeze({
    databaseUrl: env.DATABASE_URL,
    githubReadToken: env.GITHUB_READ_TOKEN,
    githubStatusToken: env.GITHUB_STATUS_TOKEN || null,
    renderApiKey: env.RENDER_API_KEY,
    renderServiceId: env.RENDER_STAGING_SERVICE_ID,
    expoToken: env.EXPO_TOKEN,
    appStoreConnect: Object.freeze({
      issuerId: env.APP_STORE_CONNECT_ISSUER_ID,
      keyId: env.APP_STORE_CONNECT_KEY_ID,
      privateKey: env.APP_STORE_CONNECT_PRIVATE_KEY,
      appId: env.APP_STORE_CONNECT_PREVIEW_APP_ID,
      betaGroupId: env.APP_STORE_CONNECT_PREVIEW_BETA_GROUP_ID,
      betaGroupName: "Kurioticket Preview Internal",
    }),
    repository: env.PREVIEW_REPOSITORY || PREVIEW_IDENTITY.repository,
    branch: env.PREVIEW_BRANCH || PREVIEW_IDENTITY.branch,
    pollIntervalMs: parseBoundedInteger(env.PREVIEW_POLL_INTERVAL_MS, 60_000, 15_000, 300_000),
    // Keep abandoned Render-instance leases shorter than a normal deploy so a
    // replacement worker can resume promptly. Active workers renew every third
    // of the lease, including while provider commands are running.
    leaseMs: parseBoundedInteger(env.PREVIEW_LEASE_MS, 90_000, 60_000, 300_000),
    // Allows a complete native build + TestFlight processing window while still
    // guaranteeing that a live-but-stuck worker eventually releases ownership.
    cycleDeadlineMs: parseBoundedInteger(env.PREVIEW_CYCLE_DEADLINE_MS, 18_000_000, 900_000, 21_600_000),
    mode: env.PREVIEW_RELEASE_MODE === "active" ? "active" : "dry-run",
    // Active Preview OTA delivery does not authorize paid native builds or
    // native distribution. Operators must authorize that separate capability.
    nativeDeliveryAllowed: env.PREVIEW_NATIVE_DELIVERY_ALLOWED === "true",
    cutoverBaselineSha: env.PREVIEW_CUTOVER_BASELINE_SHA ? assertExactSha(env.PREVIEW_CUTOVER_BASELINE_SHA, "Cutover baseline SHA") : null,
    iosNativeBackfillSha: env.PREVIEW_IOS_NATIVE_BACKFILL_SHA ? assertExactSha(env.PREVIEW_IOS_NATIVE_BACKFILL_SHA, "iOS native backfill SHA") : null,
    workerId: env.RENDER_INSTANCE_ID || env.HOSTNAME || `worker-${process.pid}`,
  });
}

export function assertExactSha(value, label = "SHA") {
  if (!EXACT_SHA.test(value ?? "")) throw new Error(`${label} must be a full lowercase 40-character Git SHA.`);
  return value;
}

export function assertPreviewIdentity(value) {
  const checks = {
    appName: PREVIEW_IDENTITY.appName,
    bundleIdentifier: PREVIEW_IDENTITY.bundleIdentifier,
    scheme: PREVIEW_IDENTITY.scheme,
    projectId: PREVIEW_IDENTITY.easProjectId,
    profile: PREVIEW_IDENTITY.buildProfile,
    channel: PREVIEW_IDENTITY.channel,
    runtimePolicy: PREVIEW_IDENTITY.runtimePolicy,
    apiOrigin: PREVIEW_IDENTITY.apiOrigin,
  };
  for (const [key, expected] of Object.entries(checks)) {
    if (value?.[key] !== expected) throw new Error(`Preview identity mismatch for ${key}.`);
  }
  const serialized = JSON.stringify(value).toLowerCase();
  if (serialized.includes("com.kurioticket.app\"") || serialized.includes("production-0.3.0") || serialized.includes("https://kurioticket.com\"")) {
    throw new Error("Production identity is forbidden in Preview delivery.");
  }
  return true;
}

function parseBoundedInteger(raw, fallback, minimum, maximum) {
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`Configured integer must be between ${minimum} and ${maximum}.`);
  }
  return value;
}
