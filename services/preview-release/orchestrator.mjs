import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { classifyChangeSet } from "./classifier.mjs";
import { planPlatformOta, resolveRootDependencyEvaluation } from "./platform-ota.mjs";
import { PREVIEW_IDENTITY, assertPreviewIdentity } from "./config.mjs";
import { reconcileBuilds, reconcileSubmissionHistory, inspectHistoricalAndroidBuilds } from "./eas-state.mjs";
import { exactChangeSet, exactCheckout, EasClient, EasRemoteObjectUnavailableError, EasUpdateRuntimeMismatchError, nativeFingerprints, prepareCheckout } from "./remote-clients.mjs";
import { canonicalPreviewOtaRemoteIdentity, inspectPreviewUpdateHistory, waitForStaging } from "../../apps/mobile/scripts/preview-ota-automation.mjs";

const OTA_RUNTIME_CONTEXT_VERSION = "native-platform-v1";
import { AppStoreConnectClient } from "./app-store-connect.mjs";
import { unexpectedBuilds, validateAdoptableBuild, validateAdoptableIosSubmission } from "./native-ownership.mjs";

export class PreviewOrchestrator {
  historicalReportTimes = new Map();

  async reportHistoricalAndroidReservation(action, eas) {
    const key = action.identity_key;
    const now = Date.now();
    if (now - (this.historicalReportTimes.get(key) ?? -Infinity) < 30 * 60_000) return;
    // Set before awaiting, so errors and overlapping calls also observe cooldown.
    if (this.historicalReportTimes.size >= 100) this.historicalReportTimes.clear();
    this.historicalReportTimes.set(key, now);
    let report = { outcome: "INSUFFICIENT_EVIDENCE", candidates: [] };
    try {
      const history = await eas.historicalAndroidHistory(action);
      report = inspectHistoricalAndroidBuilds(history.builds, action, history.projectId);
    } catch { /* Never log raw provider errors, tokens or artifact URLs. */ }
    console.log(JSON.stringify({ event: "historical-android-reservation-report", actionId: action.id,
      sourceSha: action.source_sha, ...report, decision: "WAIT_FOR_DURABLE_OWNER", reportOnly: true }));
  }
  constructor({ config, ledger, github, render, easFactory = (cwd) => new EasClient({ expoToken: config.expoToken, cwd }), appleFactory = () => new AppStoreConnectClient(config.appStoreConnect), checkoutFactory = exactCheckout, changeSetFactory = exactChangeSet, prepareCheckoutFactory = prepareCheckout, identityFactory = resolvedIdentity, fingerprintsFactory = (directory) => nativeFingerprints(directory, { expoToken: config.expoToken }), stagingWait = waitForStaging, sleep = delay }) {
    this.config = config; this.ledger = ledger; this.github = github; this.render = render; this.easFactory = easFactory; this.appleFactory = appleFactory; this.checkoutFactory = checkoutFactory; this.changeSetFactory = changeSetFactory; this.prepareCheckoutFactory = prepareCheckoutFactory; this.identityFactory = identityFactory; this.fingerprintsFactory = fingerprintsFactory; this.stagingWait = stagingWait; this.sleep = sleep;
  }

  async withExactCurrentNativeContext({ sourceSha, platform, expectedFingerprint }, operation) {
    const platformLabel = platform === "ios" ? "iOS" : platform === "android" ? "Android" : null;
    if (!platformLabel) throw new Error("Current native recovery platform is invalid.");
    if (!/^[0-9a-f]{40}$/.test(String(sourceSha ?? ""))) throw new Error("Current native recovery source SHA is malformed.");
    if (!/^[0-9a-f]{40}$/.test(String(expectedFingerprint ?? ""))) throw new Error("Current native recovery fingerprint is malformed.");
    if (typeof operation !== "function") throw new Error("Current native recovery operation is missing.");
    const assertCurrentDev = async () => {
      if (await this.github.latestDevSha() !== sourceSha) {
        throw new Error("Current dev changed during native recovery verification; replacement build is blocked.");
      }
    };
    await assertCurrentDev();

    const checkout = await this.checkoutFactory({ repository: this.config.repository, token: this.config.githubReadToken, sha: sourceSha });
    try {
      await this.prepareCheckoutFactory(checkout.directory, { allowRootScriptDrift: true });
      assertPreviewIdentity(await this.identityFactory(checkout.directory));
      const fingerprints = await this.fingerprintsFactory(checkout.directory);
      if (fingerprints[platform] !== expectedFingerprint) {
        throw new Error(`Current dev ${platformLabel} fingerprint no longer matches the abandoned reservation; replacement build is blocked.`);
      }
      await assertCurrentDev();
      const eas = this.easFactory(join(checkout.directory, "apps/mobile"));
      return await operation({ directory: checkout.directory, eas, fingerprint: fingerprints[platform], assertCurrentDev });
    } finally {
      await checkout.cleanup();
    }
  }

  async cycle() {
    const decision = await this.deriveDecision({ allowProgressionRepair: true });
    console.log(JSON.stringify({ event: "PREVIEW_DECISION", ...decision.trace }));
    if (decision.noChange) return { state: "NO_CHANGE", sourceSha: decision.sourceSha };
    const { sourceSha, previous, deliveredNative, pendingNative, pendingOta, iosNativeBackfill, iosDistributionPending } = decision;
    const claim = { sourceSha, previousSha: previous?.source_sha ?? null, workerId: this.config.workerId, leaseMs: this.config.leaseMs, mode: this.config.mode };
    const record = iosNativeBackfill
      ? await this.ledger.claimIosNativeBackfill({ ...claim, identityKey: `${sourceSha}:${PREVIEW_IDENTITY.easProjectId}:ios:preview` })
      : iosDistributionPending
        ? await this.ledger.claimIosDistribution(claim)
      : pendingNative.length
        ? await this.ledger.claimNativeDrift(claim)
      : pendingOta.length && previous?.source_sha === sourceSha
        ? await this.ledger.claimOtaGap(claim)
      : await this.ledger.claim(claim);
    if (!record) return { state: "LOCKED_OR_COMPLETE", sourceSha };
    const lease = maintainLease({ ledger: this.ledger, sourceSha, workerId: this.config.workerId, leaseMs: this.config.leaseMs, maxDurationMs: this.config.cycleDeadlineMs });
    try {
      await this.github.report(sourceSha, "pending", `Preview release ${this.config.mode} evaluation started`);
      if (iosDistributionPending) return await this.reconcileIosDistribution(record, lease);
      return await this.process(record, iosNativeBackfill ? null : previous, lease, deliveredNative, pendingNative, pendingOta);
    } catch (error) {
      const safe = redact(error instanceof Error ? error.message : String(error));
      await this.ledger.transition(sourceSha, this.config.workerId, [record.state, "VALIDATING", "PLANNED", "DELIVERING"], "FAILED", { failure_reason: safe, recovery_action: "Retry the same ledger record after correcting the reported cause." }).catch(() => {});
      await this.github.report(sourceSha, "failure", `Preview release failed: ${safe}`).catch(() => {});
      throw error;
    } finally { await lease.stop(); }
  }

  async reconcileNativeOwnership() {
    const sourceSha = await this.github.latestDevSha();
    const release = await this.ledger.releaseBySha(sourceSha);
    const fingerprints = release?.evidence?.fingerprints;
    if (!fingerprints?.ios || !fingerprints?.android) return { sourceSha, inspected: 0, violations: 0 };
    const eas = this.easFactory(join(process.cwd(), "apps/mobile"));
    const owned = await this.ledger.nativeBuildRemoteIdsForSource(sourceSha);
    let inspected = 0;
    let violations = 0;
    for (const platform of ["android", "ios"]) {
      const builds = platform === "android" ? await eas.listAndroidBuilds(sourceSha) : await eas.listIosBuilds(sourceSha);
      for (const build of unexpectedBuilds(builds, owned)) {
        inspected += 1;
        const common = { platform, buildId: build.id, sourceSha, buildNumber: build.appBuildVersion ?? null, fingerprint: build.fingerprint?.hash ?? null };
        console.warn(JSON.stringify({ event: "unexpected-native-build-detected", ...common }));
        try {
          const delivered = await this.ledger.currentDeliveredNative(platform);
          validateAdoptableBuild({ build, platform, sourceSha, fingerprint: fingerprints[platform], delivered });
          await this.ledger.recordNativeOwnershipIncident({ platform, buildId: build.id, sourceSha, state: "DETECTED", reason: "strictly-valid-build-requires-explicit-operator-adoption", evidence: common });
        } catch (error) {
          violations += 1;
          const reason = String(error?.message ?? error).slice(0, 500);
          await this.ledger.recordNativeOwnershipIncident({ platform, buildId: build.id, sourceSha, state: "REJECTED", reason, evidence: { ...common, problems: error?.evidence?.problems ?? [] } });
          console.error(JSON.stringify({ event: "ownership-violation-rejected", ...common, reason }));
        }
      }
    }
    return { sourceSha, inspected, violations };
  }

  async adoptNativeBuild({ sourceSha, platform, buildId, submissionId = null }) {
    const release = await this.ledger.releaseBySha(sourceSha);
    const fingerprint = release?.evidence?.fingerprints?.[platform];
    if (!fingerprint) throw new Error(`Release ${sourceSha} has no durable ${platform} fingerprint.`);
    const eas = this.easFactory(join(process.cwd(), "apps/mobile"));
    const build = await eas.viewBuild(buildId);
    const existingAction = await this.ledger.getAction(platform === "ios" ? "IOS_BUILD" : "ANDROID_BUILD", nativeBuildIdentityKey(platform, fingerprint));
    const delivered = await this.ledger.currentDeliveredNative(platform);
    validateAdoptableBuild({ build, platform, sourceSha, fingerprint, existingAction, delivered });

    let submission = null;
    if (platform === "ios") {
      const matches = (await eas.listIosSubmissions()).filter((item) => item?.id === submissionId && item?.submittedBuild?.id === buildId);
      if (matches.length !== 1) throw new Error("Strict iOS adoption requires one exact EAS submission relationship.");
      submission = validateAdoptableIosSubmission({ submission: matches[0], buildId });
      const apple = this.appleFactory();
      await apple.previewContext();
      const appleBuild = await apple.resolveBuild({ version: build.appVersion, buildNumber: build.appBuildVersion });
      if (appleBuild.state !== "VALID" || !appleBuild.build?.id) throw new Error("Strict iOS adoption requires one valid exact App Store Connect build mapping.");
    }
    const action = await this.ledger.adoptNativeBuild({ platform, sourceSha, fingerprint, build });
    if (submission) await this.ledger.recordAction({ sourceSha, kind: "IOS_SUBMISSION", identityKey: `ios-submission:${buildId}`, remoteId: submission.id, state: submission.status, evidence: { ...submission, ownershipSource: "SAFE_VERIFIED_ADOPTION" } });
    if (platform === "android" && String(build.status).toUpperCase() === "FINISHED") {
      await this.ledger.advanceDeliveredNative({ platform, sourceSha, fingerprint, buildId, appVersion: build.appVersion, buildNumber: build.appBuildVersion });
    }
    console.log(JSON.stringify({ event: "native-build-safely-adopted", sourceSha, platform, fingerprint, buildId, buildNumber: build.appBuildVersion, submissionId: submission?.id ?? null }));
    return { action, submission };
  }

  async recoverCanonicalNativeBuild({ sourceSha, platform, artifactBackfill = false }) {
    if (!['ios', 'android'].includes(platform)) throw new Error("Canonical recovery platform is invalid.");
    if (await this.github.latestDevSha() !== sourceSha) throw new Error("Canonical recovery is restricted to the exact current dev SHA.");
    const release = await this.ledger.releaseBySha(sourceSha);
    const plannedFingerprint = release?.evidence?.fingerprints?.[platform];
    if (!plannedFingerprint) throw new Error(`Release ${sourceSha} has no durable ${platform} fingerprint.`);

    const checkout = await this.checkoutFactory({ repository: this.config.repository, token: this.config.githubReadToken, sha: sourceSha });
    try {
      await this.prepareCheckoutFactory(checkout.directory, { allowRootScriptDrift: true });
      assertPreviewIdentity(await this.identityFactory(checkout.directory));
      const currentFingerprints = await this.fingerprintsFactory(checkout.directory);
      if (currentFingerprints[platform] !== plannedFingerprint) throw new Error(`Canonical ${platform} recovery fingerprint no longer matches the exact current dev release plan.`);

      if (artifactBackfill) {
        if (platform !== "android") throw new Error("Artifact-availability backfill is Android-only.");
        const identityKey = nativeBuildIdentityKey(platform, plannedFingerprint);
        const existing = await this.ledger.getAction("ANDROID_BUILD", identityKey);
        const delivered = await this.ledger.currentDeliveredNative("android");
        if (!existing?.remote_id || delivered?.native_build_id !== existing.remote_id || delivered?.native_fingerprint !== plannedFingerprint) {
          throw new Error("Android artifact backfill requires the exact currently delivered canonical build identity.");
        }
        try {
          await this.easFactory(join(checkout.directory, "apps/mobile")).viewBuild(existing.remote_id);
          throw new Error("Canonical Android artifact is still retrievable; backfill is forbidden.");
        } catch (error) {
          if (!(error instanceof EasRemoteObjectUnavailableError)) throw error;
          await this.ledger.markRemoteObjectUnavailable({ kind: "ANDROID_BUILD", identityKey, remoteId: existing.remote_id, reason: error.message });
        }
      }

      const reservation = await this.ledger.reserveNativeBuildRecovery({ sourceSha, platform, fingerprint: plannedFingerprint, allowUnavailableDelivered: artifactBackfill });
      let action = reservation.action;
      const eas = this.easFactory(join(checkout.directory, "apps/mobile"));
      if (!action.remote_id) {
        const created = platform === "ios" ? await eas.createIosBuild() : await eas.createAndroidBuild();
        action = await this.ledger.recordAction({ sourceSha, kind: platform === "ios" ? "IOS_BUILD" : "ANDROID_BUILD", identityKey: action.identity_key, remoteId: created.id, state: "CREATED", evidence: { ...created, nativeFingerprint: plannedFingerprint, nativeArtifactSourceSha: sourceSha, latestCompatibleSourceSha: sourceSha, ownershipSource: "OWNER_AUTHORIZED_TERMINAL_REPLACEMENT", recoveryAttempt: action.evidence?.recoveryAttempt } });
        console.log(JSON.stringify({ event: "canonical-native-replacement-created", platform, sourceSha, fingerprint: plannedFingerprint, buildId: created.id }));
      }
      const lease = { checkpoint: async () => {} };
      const result = platform === "ios"
        ? await this.deliverIos(sourceSha, checkout.directory, lease, plannedFingerprint)
        : await this.deliverAndroid(sourceSha, checkout.directory, lease, plannedFingerprint);
      const finished = await eas.viewBuild(result.buildId);
      const fingerprintComparison = await eas.compareBuildFingerprint(result.buildId, plannedFingerprint);
      validateAdoptableBuild({ build: { ...finished, fingerprintHash: fingerprintComparison.buildHash }, platform, sourceSha, fingerprint: plannedFingerprint, existingAction: action, delivered: null });
      console.log(JSON.stringify({ event: "canonical-native-replacement-verified", platform, sourceSha, fingerprint: plannedFingerprint, buildId: result.buildId, buildNumber: result.buildNumber }));
      return { ...result, fingerprint: plannedFingerprint };
    } finally { await checkout.cleanup(); }
  }

  async deriveDecision({ allowProgressionRepair = false } = {}) {
    const currentDevSha = await retry(() => this.github.latestDevSha(), { attempts: 4, sleep: this.sleep });
    let previous = await this.ledger.lastSuccessful();
    const pendingOta = typeof this.ledger.pendingPlatformOta === "function" ? await this.ledger.pendingPlatformOta() : [];
    let progressionRepairRequired = null;
    if (previous?.source_sha !== currentDevSha
      && typeof this.ledger.completedCurrentDevProgressionCandidate === "function"
      && (allowProgressionRepair !== true || typeof this.ledger.reconcileCompletedCurrentDevProgression === "function")) {
      const candidate = await this.ledger.completedCurrentDevProgressionCandidate(currentDevSha);
      if (candidate) {
        if (!candidate.previous_sha || !previous?.source_sha) throw new Error("Completed current dev progression repair lacks immutable ancestry anchors.");
        if (candidate.previous_sha === currentDevSha) throw new Error("Completed current dev progression repair has a self-referential stored baseline.");
        await this.github.compare(candidate.previous_sha, currentDevSha);
        await this.github.compare(previous.source_sha, currentDevSha);
        const anchors = { sourceSha: currentDevSha, storedPreviousSha: candidate.previous_sha, latestProgressionSha: previous.source_sha };
        if (allowProgressionRepair === true) {
          const reconciled = await this.ledger.reconcileCompletedCurrentDevProgression(anchors);
          if (reconciled) previous = reconciled;
        } else {
          // A diagnostic reports the missing progression fact; only the active
          // cycle may apply the existing ancestry/CAS-bound repair.
          progressionRepairRequired = anchors;
        }
      }
    }
    const deliveredNative = await this.deliveredNativeBaselines();
    const currentRecord = typeof this.ledger.releaseBySha === "function"
      ? await this.ledger.releaseBySha(currentDevSha)
      : previous?.source_sha === currentDevSha ? previous : null;
    const currentFingerprints = currentRecord?.evidence?.fingerprints ?? null;
    const nativeBuildRecovery = {};
    if (currentFingerprints && typeof this.ledger.nativeRecoveryState === "function") {
      for (const platform of ["ios", "android"]) {
        if (currentFingerprints[platform]) nativeBuildRecovery[platform] = await this.ledger.nativeRecoveryState({ platform, fingerprint: currentFingerprints[platform] });
      }
    }
    const deliveredChangeTargets = previous?.source_sha === currentDevSha
      ? await this.nativeChangeTargets(currentDevSha, deliveredNative, currentFingerprints)
      : [];
    const pendingNative = previous?.source_sha === currentDevSha
      ? [...new Set([...nativeDriftTargets(currentFingerprints, deliveredNative), ...deliveredChangeTargets])]
      : [];
    const pendingDistribution = !this.config.iosNativeBackfillSha && typeof this.ledger.pendingIosDistribution === "function" ? await this.ledger.pendingIosDistribution() : null;
    const currentDevNeedsEvaluation = previous?.source_sha !== currentDevSha;
    // Current repository progression and its platform-native requirements always
    // outrank delayed historical side effects. Historical distribution recovery
    // is selected only when current dev is fully evaluated against both canonical
    // delivered-platform pointers.
    const currentDevHasPriority = currentDevNeedsEvaluation || pendingNative.length > 0 || pendingOta.length > 0;
    const sourceSha = this.config.iosNativeBackfillSha ?? (!currentDevHasPriority ? pendingDistribution?.source_sha : null) ?? currentDevSha;
    if (sourceSha !== currentDevSha) await this.github.compare(sourceSha, currentDevSha);
    const iosNativeBackfill = Boolean(this.config.iosNativeBackfillSha);
    const iosDistributionPending = !iosNativeBackfill && (pendingDistribution?.source_sha === sourceSha || (typeof this.ledger.requiresIosDistribution === "function" && await this.ledger.requiresIosDistribution(sourceSha)));
    const noChange = previous?.source_sha === sourceSha && !iosNativeBackfill && !pendingNative.length && !pendingOta.length && !iosDistributionPending;
    const selectedOperation = progressionRepairRequired ? "PROGRESSION_REPAIR_REQUIRED" : noChange ? "NO_CHANGE" : iosDistributionPending ? "IOS_DISTRIBUTION_RECONCILIATION" : pendingNative.length ? "CURRENT_NATIVE_RECONCILIATION" : pendingOta.length && previous?.source_sha === sourceSha ? "CURRENT_OTA_RECONCILIATION" : "CURRENT_RELEASE_EVALUATION";
    const claimEligibility = !progressionRepairRequired && !noChange && typeof this.ledger.claimEligibility === "function" ? await this.ledger.claimEligibility(sourceSha, selectedOperation) : null;
    return {
      sourceSha, previous, deliveredNative, pendingNative, pendingOta, iosNativeBackfill, iosDistributionPending, noChange,
      trace: {
        currentDevSha,
        ...(progressionRepairRequired ? { progressionRepairRequired } : {}),
        ordinaryProgressionSha: previous?.source_sha ?? null,
        iosDeliveredSha: deliveredNative.ios?.sourceSha ?? null,
        iosBuildId: deliveredNative.ios?.buildId ?? null,
        iosBuildNumber: deliveredNative.ios?.buildNumber ?? null,
        iosFingerprint: deliveredNative.ios?.fingerprint ?? null,
        androidDeliveredSha: deliveredNative.android?.sourceSha ?? null,
        androidBuildId: deliveredNative.android?.buildId ?? null,
        androidBuildNumber: deliveredNative.android?.buildNumber ?? null,
        androidFingerprint: deliveredNative.android?.fingerprint ?? null,
        currentFingerprints,
        nativeBuildRecovery,
        sourceRangeNativeTargets: deliveredChangeTargets,
        fingerprintNativeTargets: nativeDriftTargets(currentFingerprints, deliveredNative),
        requiredNativeTargets: pendingNative,
        pendingOtaPlatforms: pendingOta,
        pendingHistoricalDistributionSha: pendingDistribution?.source_sha ?? null,
        selectedSourceSha: sourceSha,
        selectedOperation,
        claimEligibility,
      },
    };
  }

  async process(record, previous, lease, deliveredNative = null, requiredNativeTargets = [], pendingOta = []) {
    const sha = record.source_sha;
    await this.ledger.transition(sha, this.config.workerId, [record.state], "VALIDATING", { validation_state: "IN_PROGRESS" });
    const checkout = await this.checkoutFactory({ repository: this.config.repository, token: this.config.githubReadToken, sha });
    try {
      const files = previous ? await this.changeSetFactory({ directory: checkout.directory, repository: this.config.repository, token: this.config.githubReadToken, previousSha: previous.source_sha, targetSha: sha }) : [];
      let classification = previous ? classifyChangeSet(files) : { classification: "NO_DELIVERY", reason: "initial-baseline", files: [] };
      classification = applyCutoverBaseline({ classification, files, sha, config: this.config });
      classification = applyIosNativeBackfill({ classification, files, sha, config: this.config });
      if (classification.classification === "UNSAFE") throw new Error(`Release classification failed closed: ${classification.reason}.`);
      await this.prepareCheckoutFactory(checkout.directory, { allowRootScriptDrift: true });
      const identity = await this.identityFactory(checkout.directory);
      assertPreviewIdentity(identity);
      const fingerprints = await this.fingerprintsFactory(checkout.directory);
      await lease.checkpoint();
      const nativeBaselines = deliveredNative ?? await this.deliveredNativeBaselines();
      classification = resolveRootDependencyEvaluation(classification, fingerprints, nativeBaselines);
      classification = enforceDeliveredNativeBaseline({ classification, fingerprints, deliveredNative: nativeBaselines, requiredNativeTargets });
      const otaPlan = planPlatformOta({ classification, fingerprints, deliveredNative: nativeBaselines, previous, pendingOta });
      classification = otaPlan.classification;
      // Every mobile release needs an exact-source staging backend. This also
      // covers mobile-only changes and native coalescing that needs a JS overlay.
      if (classification.classification.split("+").some((target) => target === "OTA" || target.endsWith("_NATIVE"))) {
        classification = { ...classification, classification: [...new Set([...classification.classification.split("+"), "WEB"])].sort().join("+") };
      }
      const planned = await this.ledger.transition(sha, this.config.workerId, ["VALIDATING"], "PLANNED", { classification: classification.classification, validation_state: "PASSED", evidence: { files, identity, fingerprints } });
      if (this.config.mode === "dry-run" || classification.classification === "NO_DELIVERY") {
        const complete = await this.ledger.transition(sha, this.config.workerId, [planned.state], "COMPLETE", { evidence: { files, identity, fingerprints, plan: classification, submissionPerformed: false } });
        await this.github.report(sha, "success", `Preview ${this.config.mode} plan: ${classification.classification}`);
        return complete;
      }
      await this.ledger.transition(sha, this.config.workerId, [planned.state], "DELIVERING");
      const evidence = { files, identity, fingerprints, classification, pendingOtaPlatforms: otaPlan.pendingOtaPlatforms };
      const deliveries = {};
      let stagingDelivery;
      const stagingReady = () => stagingDelivery ??= this.deliverWeb(sha, lease);
      if (classification.classification.includes("WEB")) deliveries.web = stagingReady;
      if (otaPlan.otaPlatforms.length) deliveries.ota = async () => {
        await stagingReady();
        await lease.checkpoint();
        return this.deliverOta(sha, checkout.directory, lease, otaPlan.otaPlatforms, fingerprints);
      };
      if (classification.classification.includes("IOS_NATIVE")) deliveries.ios = () => this.deliverIos(sha, checkout.directory, lease, fingerprints.ios);
      if (classification.classification.includes("ANDROID_NATIVE")) deliveries.android = () => this.deliverAndroid(sha, checkout.directory, lease, fingerprints.android);
      const { results: deliveryResults, failures: deliveryFailures } = await settleDeliveries(deliveries);
      Object.assign(evidence, deliveryResults);
      const coalescedPlatforms = ["ios", "android"].filter((platform) => {
        const result = deliveryResults[platform];
        return result?.nativeArtifactSourceSha && result.nativeArtifactSourceSha !== sha;
      });
      if (coalescedPlatforms.length) {
        const coalescedOtaPlatforms = [];
        const coalescedNoDeliveryPlatforms = [];
        const coalescedOverlayEvidence = {};
        for (const platform of coalescedPlatforms) {
          const artifactSourceSha = deliveryResults[platform].nativeArtifactSourceSha;
          const overlayFiles = await this.changeSetFactory({ directory: checkout.directory, repository: this.config.repository, token: this.config.githubReadToken, previousSha: artifactSourceSha, targetSha: sha });
          const overlay = classifyChangeSet(overlayFiles);
          const disposition = assertCoalescedOtaCompatibility({
            platform,
            artifactSourceSha,
            targetSourceSha: sha,
            artifactFingerprint: deliveryResults[platform].nativeFingerprint,
            targetFingerprint: fingerprints[platform],
            overlay,
            artifactBuildId: deliveryResults[platform].buildId,
            artifactBuildNumber: deliveryResults[platform].buildNumber,
            deliveredNative: nativeBaselines[platform],
          });
          const platformEvidence = {
            platform,
            nativeArtifactSourceSha: artifactSourceSha,
            targetSourceSha: sha,
            artifactFingerprint: deliveryResults[platform].nativeFingerprint,
            targetFingerprint: fingerprints[platform],
            overlayClassification: overlay.classification,
            deliveryAction: disposition === "OTA" ? "OTA" : "NONE",
          };
          coalescedOverlayEvidence[platform] = platformEvidence;
          if (disposition === "OTA") coalescedOtaPlatforms.push(platform);
          else coalescedNoDeliveryPlatforms.push(platform);
        }
        if (coalescedOtaPlatforms.length) {
          try {
            await stagingReady();
            await lease.checkpoint();
            const overlay = await this.deliverOta(sha, checkout.directory, lease, coalescedOtaPlatforms, fingerprints);
            evidence.ota = { ...overlay, updates: [...(evidence.ota?.updates ?? []), ...(overlay.updates ?? [])] };
            evidence.coalescedOtaPlatforms = coalescedOtaPlatforms;
          } catch (error) { deliveryFailures.push({ target: "ota", error }); }
        }
        if (coalescedNoDeliveryPlatforms.length) evidence.coalescedNoDeliveryPlatforms = coalescedNoDeliveryPlatforms;
        evidence.coalescedOverlayEvidence = coalescedOverlayEvidence;
      }
      if (deliveryFailures.length) {
        evidence.platformFailures = Object.fromEntries(deliveryFailures.map(({ target, error }) => [target, {
          state: "RECOVERY_REQUIRED",
          reason: redact(error instanceof Error ? error.message : String(error)),
        }]));
        if (typeof this.ledger.recordDeliveryEvidence === "function") await this.ledger.recordDeliveryEvidence({ sourceSha: sha, workerId: this.config.workerId, evidence });
        throwDeliveryFailures(deliveryFailures);
      }
      const complete = await this.ledger.transition(sha, this.config.workerId, ["DELIVERING"], "COMPLETE", { evidence });
      await this.github.report(sha, "success", `Preview delivery complete: ${classification.classification}`);
      return complete;
    } finally { await checkout.cleanup(); }
  }

  async deliveredNativeBaselines() {
    const result = {};
    if (typeof this.ledger.lastSuccessfulNative !== "function") return result;
    for (const platform of ["ios", "android"]) {
      const record = await this.ledger.lastSuccessfulNative(platform);
      if (record) result[platform] = { sourceSha: record.source_sha, buildId: record.native_build_id, buildNumber: String(record.build_number), fingerprint: record.native_fingerprint };
    }
    return result;
  }

  async nativeChangeTargets(sourceSha, deliveredNative, fingerprints) {
    const targets = [];
    for (const [platform, target] of [["ios", "IOS_NATIVE"], ["android", "ANDROID_NATIVE"]]) {
      const deliveredSha = deliveredNative?.[platform]?.sourceSha;
      if (!deliveredSha || deliveredSha === sourceSha) continue;
      const files = await this.github.compare(deliveredSha, sourceSha);
      const classification = resolveRootDependencyEvaluation(classifyChangeSet(files), fingerprints, deliveredNative).classification;
      if (classification === "UNSAFE") throw new Error(`Native delivery baseline comparison failed closed for ${platform}.`);
      if (classification.split("+").includes(target)) targets.push(target);
    }
    return targets;
  }

  async reconcileIosDistribution(record, lease) {
    assertNativeDeliveryAllowed(this.config);
    const sha = record.source_sha;
    await lease.checkpoint();
    // This is provider/ledger reconciliation, not a rebuild. Historical package
    // manifests can legitimately differ from the worker that is doing cleanup.
    const eas = this.easFactory(join(process.cwd(), "apps/mobile"));
    const buildAction = typeof this.ledger.getNativeBuildActionForRelease === "function"
      ? await this.ledger.getNativeBuildActionForRelease(sha, "ios")
      : await this.ledger.getAction("IOS_BUILD", `${sha}:${PREVIEW_IDENTITY.easProjectId}:ios:preview`);
      if (!buildAction?.remote_id) throw new Error("Pending TestFlight distribution is missing its durable iOS build identity.");
      let remoteBuild;
      try { remoteBuild = await eas.viewBuild(buildAction.remote_id); }
      catch (error) {
        if (!(error instanceof EasRemoteObjectUnavailableError)) throw error;
        await this.ledger.markRemoteObjectUnavailable({ kind: "IOS_BUILD", identityKey: buildAction.identity_key, remoteId: buildAction.remote_id, reason: error.message });
        await this.ledger.transition(sha, this.config.workerId, [record.state, "DETECTED"], "FAILED", { failure_reason: error.message, recovery_action: "Historical EAS object is unavailable; strict adoption or an owner-approved replacement is required. Unrelated reconciliation continues." });
        console.error(JSON.stringify({ event: "remote-object-unavailable", platform: "ios", sourceSha: sha, buildId: buildAction.remote_id }));
        console.warn(JSON.stringify({ event: "historical-action-isolated", platform: "ios", sourceSha: sha, buildId: buildAction.remote_id }));
        return { state: "OPERATOR_ATTENTION_REQUIRED", sourceSha: sha, buildId: buildAction.remote_id };
      }
      const fingerprint = nativeFingerprintFromAction(buildAction);
      const buildDecision = reconcileBuilds([remoteBuild], sha, "ios", fingerprint);
      if (buildDecision.decision !== "FINISHED_MATCH") {
        throw new Error(`Pending TestFlight distribution requires one finished exact-SHA iOS build; found ${buildDecision.decision}.`);
      }

      const build = buildDecision.build;
      const submissionAction = await this.ledger.getAction("IOS_SUBMISSION", `ios-submission:${build.id}`);
      if (!submissionAction?.remote_id) throw new Error("Pending TestFlight distribution is missing its durable iOS submission identity.");
      const submission = reconcileSubmissionHistory(await eas.listIosSubmissions(), build.id);
      if (submission.state !== "FINISHED" || submission.submission.id !== submissionAction.remote_id) {
        throw new Error("Pending TestFlight distribution requires its exact finished durable iOS submission.");
      }

      const distribution = await this.distributeIosToInternalGroup({ sha, build, current: build, submission: submission.submission, lease });
      if (typeof this.ledger.advanceDeliveredNative === "function") await this.ledger.advanceDeliveredNative({
        platform: "ios", sourceSha: sha, fingerprint, buildId: build.id,
        appVersion: build.appVersion, buildNumber: build.appBuildVersion,
        submissionId: submission.submission.id, appleBuildId: distribution.appleBuildId,
        distributionId: `${distribution.appleBuildId}:${distribution.betaGroupId}`,
      });
      const complete = await this.ledger.completeIosDistribution({ sourceSha: sha, workerId: this.config.workerId });
      await this.github.report(sha, "success", "Preview TestFlight internal distribution reconciliation complete");
      return { ...complete, distribution };
  }

  async createOwnedWebDeploy(sha, options = {}) {
    await this.render.getService();
    return this.render.createDeploy(sha, options);
  }

  async deliverWeb(sha, lease) {
    await lease.checkpoint();
    const recorded = await this.ledger.getAction("WEB", sha);
    const remoteMatches = recorded?.remote_id ? [] : await this.render.findDeploysBySha(sha);
    let deploy = recorded?.remote_id
      ? await this.render.getDeploy(recorded.remote_id)
      : remoteMatches[0] ?? await this.createOwnedWebDeploy(sha);
    if (!deploy?.id || (recorded?.remote_id && deploy.id !== recorded.remote_id)) throw new Error("Recorded Render deployment identity is malformed or mismatched.");
    const initialStatus = String(deploy.status ?? "CREATED").toUpperCase();
    if (["BUILD_FAILED", "UPDATE_FAILED", "CANCELED", "DEACTIVATED"].includes(initialStatus)) {
      await this.ledger.recordAction({ sourceSha: sha, kind: "WEB", identityKey: sha, remoteId: deploy.id, state: initialStatus, evidence: deploy });
      await lease.checkpoint();
      const existingReplacements = (await this.render.findDeploysBySha(sha)).filter(({ id }) => id !== deploy.id);
      const replacement = existingReplacements[0] ?? await this.createOwnedWebDeploy(sha, { excludeIds: [deploy.id] });
      if (!replacement?.id || replacement.id === deploy.id) throw new Error("Replacement Render deployment identity is malformed or unchanged.");
      await this.ledger.replaceTerminalAction({ sourceSha: sha, kind: "WEB", identityKey: sha, expectedRemoteId: deploy.id, remoteId: replacement.id, state: replacement.status ?? "CREATED", evidence: replacement });
      deploy = replacement;
    } else {
      await this.ledger.recordAction({ sourceSha: sha, kind: "WEB", identityKey: sha, remoteId: deploy.id, state: initialStatus, evidence: deploy });
    }
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await lease.checkpoint();
      const current = await retry(() => this.render.getDeploy(deploy.id), { attempts: 3, sleep: this.sleep });
      const status = String(current.status ?? "").toLowerCase();
      if (["live", "succeeded"].includes(status)) {
        const deployedSha = current.commit?.id ?? current.commitId;
        if (deployedSha !== sha) throw new Error("Render deployed SHA does not match the requested SHA.");
        const health = await this.stagingWait({ origin: PREVIEW_IDENTITY.apiOrigin, targetSha: sha, attempts: 20, delayMs: 5_000, sleep: this.sleep });
        await this.ledger.recordAction({ sourceSha: sha, kind: "WEB", identityKey: sha, remoteId: deploy.id, state: status.toUpperCase(), evidence: current });
        return { deployId: deploy.id, deployedSha, status, health };
      }
      if (["build_failed", "update_failed", "canceled", "deactivated"].includes(status)) throw new Error(`Render deployment ${deploy.id} ended in ${status}.`);
      await this.sleep(15_000);
    }
    throw new Error(`Render deployment ${deploy.id} exceeded its bounded polling window.`);
  }

  async deliverOta(sha, cwd, lease, platforms = ["ios", "android"], runtimeByPlatform = null) {
    const eas = this.easFactory(join(cwd, "apps/mobile"));
    const runtimes = Object.fromEntries(platforms.map((platform) => [platform, runtimeByPlatform?.[platform] ?? PREVIEW_IDENTITY.runtime]));
    // A release owns one OTA action even when native reconciliation later asks
    // for a platform-only overlay. Keep the durable identity independent of the
    // requested subset so the per-SHA ledger constraint and replay agree.
    const identityKey = `${sha}:${PREVIEW_IDENTITY.channel}`;
    const recorded = typeof this.ledger.getAction === "function" ? await this.ledger.getAction("OTA", identityKey) : null;
    const recordedEvidence = parseActionEvidence(recorded?.evidence);
    const providerVerifiedPlatforms = new Set(
      Array.isArray(recordedEvidence?.providerVerifiedPlatforms)
        ? recordedEvidence.providerVerifiedPlatforms.filter((platform) => platform === "ios" || platform === "android")
        : [],
    );
    const correctingLegacyMismatch = recorded?.state === "RUNTIME_MISMATCH" && recordedEvidence?.runtimeContextVersion !== OTA_RUNTIME_CONTEXT_VERSION;
    if (recorded?.state === "RUNTIME_MISMATCH" && !correctingLegacyMismatch) {
      throw new Error(`EAS Update runtime mismatch is already recorded for ${sha}; automatic republication is blocked.`);
    }
    const history = await eas.listUpdates();
    const recordedUpdates = Array.isArray(recordedEvidence?.updates) ? recordedEvidence.updates : [];
    const updatesByPlatform = {};
    for (const update of recordedUpdates) {
      for (const platform of Array.isArray(update?.platforms) ? update.platforms : []) {
        if (platform === "ios" || platform === "android") (updatesByPlatform[platform] ??= []).push(update);
      }
    }
    for (const platform of platforms) {
      const expectedRuntime = runtimeByPlatform?.[platform] ?? PREVIEW_IDENTITY.runtime;
      const replay = inspectPreviewUpdateHistory(history, sha, platform, expectedRuntime);
      if (replay.matchingUpdates > 1) throw new Error(`EAS update history contains conflicting exact-SHA ${platform} groups.`);
      if (replay.alreadyPublished) {
        const replayed = history.filter((entry) => entry.message.includes(sha) && entry.runtimeVersion === expectedRuntime && entry.platforms.includes(platform));
        const previouslyRecorded = updatesByPlatform[platform];
        if (previouslyRecorded?.length
          && canonicalPreviewOtaRemoteIdentity({ [platform]: previouslyRecorded }) !== canonicalPreviewOtaRemoteIdentity({ [platform]: replayed })) {
          throw new Error(`Conflicting remote identity in EAS update history for OTA:${identityKey}:${platform}.`);
        }
        updatesByPlatform[platform] = replayed;
        providerVerifiedPlatforms.add(platform);
        continue;
      }
      await lease.checkpoint();
      const message = `Automatic Preview ${platform === "ios" ? "iOS" : "Android"} OTA for ${sha}; audit run 0`;
      let published;
      try {
        published = await eas.publishUpdate(message, platform, expectedRuntime, sha);
      } catch (error) {
        if (correctingLegacyMismatch) {
          await this.ledger.recordAction({
            sourceSha: sha, kind: "OTA", identityKey, remoteId: recorded.remote_id, state: "RUNTIME_MISMATCH",
            evidence: {
              ...recordedEvidence, runtimeContextVersion: OTA_RUNTIME_CONTEXT_VERSION,
              correctivePublication: "FAILED", correctiveFailureType: error?.name ?? "Error",
            },
          });
          throw error;
        }
        if (!(error instanceof EasUpdateRuntimeMismatchError)) throw error;
        const retainedUpdates = Object.values(updatesByPlatform).flat();
        const mutatedUpdates = [...retainedUpdates, ...error.updates];
        const mismatchUpdatesByPlatform = { ...updatesByPlatform, [platform]: error.updates };
        await this.ledger.recordAction({
          sourceSha: sha,
          kind: "OTA",
          identityKey,
          remoteId: recorded?.remote_id ?? canonicalPreviewOtaRemoteIdentity(mismatchUpdatesByPlatform),
          state: "RUNTIME_MISMATCH",
          evidence: { updates: mutatedUpdates, mismatchPlatform: error.platform, expectedRuntime: error.expectedRuntime, runtimeContextVersion: OTA_RUNTIME_CONTEXT_VERSION },
        });
        throw error;
      }
      updatesByPlatform[platform] = published;
      providerVerifiedPlatforms.add(platform);
    }
    const updates = Object.values(updatesByPlatform).flat();
    const ids = updates.map((entry) => entry.id ?? entry.group);
    const correctedRemoteId = canonicalPreviewOtaRemoteIdentity(updatesByPlatform);
    const evidence = {
      updates,
      runtimeContextVersion: OTA_RUNTIME_CONTEXT_VERSION,
      providerVerifiedPlatforms: [...providerVerifiedPlatforms].sort(),
    };
    if (correctingLegacyMismatch) {
      if (!recorded.remote_id || typeof this.ledger.replaceTerminalAction !== "function") {
        throw new Error("Legacy OTA runtime correction requires atomic durable identity replacement.");
      }
      if (correctedRemoteId === recorded.remote_id) {
        throw new Error("Legacy OTA runtime correction did not produce a distinct durable remote identity.");
      }
      await this.ledger.replaceTerminalAction({
        sourceSha: sha, kind: "OTA", identityKey, expectedRemoteId: recorded.remote_id,
        remoteId: correctedRemoteId, state: "PUBLISHED",
        evidence: {
          ...evidence,
          replacementReason: "corrected-native-platform-runtime-context",
          previousRemoteId: recorded.remote_id,
          previousState: recorded.state,
          previousEvidence: recordedEvidence,
        },
      });
    } else {
      // One OTA ledger action can accumulate platform-specific update groups
      // across reconciliation passes. Its original remote id is the durable
      // action identity; the complete, evolving group set lives in evidence.
      await this.ledger.recordAction({ sourceSha: sha, kind: "OTA", identityKey, remoteId: recorded?.remote_id ?? correctedRemoteId, state: "PUBLISHED", evidence });
    }
    return { updateIds: ids, updates, runtimes, channel: PREVIEW_IDENTITY.channel };
  }

  async deliverIos(sha, cwd, lease, fingerprint) {
    assertNativeDeliveryAllowed(this.config);
    const eas = this.easFactory(join(cwd, "apps/mobile"));
    const buildIdentityKey = fingerprint ? nativeBuildIdentityKey("ios", fingerprint) : `${sha}:${PREVIEW_IDENTITY.easProjectId}:ios:preview`;
    const reservation = typeof this.ledger.reserveNativeBuild === "function"
      ? await this.ledger.reserveNativeBuild({ sourceSha: sha, platform: "ios", identityKey: buildIdentityKey })
      : null;
    let recordedBuildAction = reservation?.action ?? await this.ledger.getAction("IOS_BUILD", buildIdentityKey);
    let selectedExistingOwner = Boolean(recordedBuildAction) && reservation?.created !== true;
    if (recordedBuildAction && isTerminalNativeAction(recordedBuildAction) && typeof this.ledger.latestNativeBuildRecovery === "function") {
      const recovery = await this.ledger.latestNativeBuildRecovery({ platform: "ios", fingerprint });
      if (recovery) { recordedBuildAction = recovery; selectedExistingOwner = true; }
    }
    const recordedBuildIdentityKey = recordedBuildAction?.identity_key ?? buildIdentityKey;
    const artifactSourceSha = recordedBuildAction?.source_sha ?? sha;
    console.log(JSON.stringify({ event: reservation?.created ? "native-build-created" : recordedBuildAction ? "native-build-coalesced" : "native-build-reconciled", platform: "ios", sourceSha: sha, nativeArtifactSourceSha: artifactSourceSha, fingerprint, buildId: recordedBuildAction?.remote_id ?? null }));
    if (selectedExistingOwner) {
      recordedBuildAction = await waitForOwnedNativeRemoteId({
        action: recordedBuildAction, platform: "ios", ledger: this.ledger, lease, sleep: this.sleep,
      });
    }
    let decision;
    if (recordedBuildAction?.remote_id) {
      decision = reconcileBuilds([await eas.viewBuild(recordedBuildAction.remote_id)], artifactSourceSha, "ios", fingerprint ?? PREVIEW_IDENTITY.runtime);
      if (!["ACTIVE_MATCH", "FINISHED_MATCH"].includes(decision.decision)) {
        if (["FAILED_MATCH", "CANCELED_MATCH"].includes(decision.decision)) throw new Error(`Persisted iOS build requires explicit owner-authorized recovery: ${decision.decision}.`);
        throw new Error(`Persisted iOS build failed identity reconciliation: ${decision.decision}.`);
      }
    } else {
      decision = reconcileBuilds(await eas.listIosBuilds(artifactSourceSha), artifactSourceSha, "ios", fingerprint ?? PREVIEW_IDENTITY.runtime);
    }
    if (["CONFLICT", "MALFORMED_RESPONSE"].includes(decision.decision)) throw new Error(`EAS iOS reconciliation failed closed: ${decision.decision}.`);
    if (["FAILED_MATCH", "CANCELED_MATCH"].includes(decision.decision)) throw new Error(`iOS native delivery requires explicit owner-authorized recovery: ${decision.decision}.`);
    let build = decision.build;
    if (decision.decision === "NONE") {
      await lease.checkpoint();
      build = await eas.createIosBuild();
      decision = { decision: "CREATED", build };
    }
    await this.ledger.recordAction({ sourceSha: artifactSourceSha, kind: "IOS_BUILD", identityKey: recordedBuildIdentityKey, remoteId: build.id, state: decision.decision, evidence: { ...build, nativeFingerprint: fingerprint, nativeArtifactSourceSha: artifactSourceSha, latestCompatibleSourceSha: sha } });
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await lease.checkpoint();
      const current = await eas.viewBuild(build.id);
      const status = String(current.status ?? "").toUpperCase();
      await this.ledger.recordAction({ sourceSha: artifactSourceSha, kind: "IOS_BUILD", identityKey: recordedBuildIdentityKey, remoteId: build.id, state: status, evidence: { ...current, nativeFingerprint: fingerprint, nativeArtifactSourceSha: artifactSourceSha, latestCompatibleSourceSha: sha } });
      if (status === "FINISHED") {
        const submission = reconcileSubmissionHistory(await eas.listIosSubmissions(), build.id);
        if (["CONFLICT", "UNKNOWN", "FAILED"].includes(submission.state)) throw new Error(`TestFlight auto-submit state is ${submission.state}; no duplicate recovery submission was attempted.`);
        if (submission.state === "NOT_CREATED") {
          await this.sleep(15_000);
          continue;
        }
        await this.ledger.recordAction({ sourceSha: artifactSourceSha, kind: "IOS_SUBMISSION", identityKey: `ios-submission:${build.id}`, remoteId: submission.submission.id, state: submission.state, evidence: { ...submission.submission, nativeArtifactSourceSha: artifactSourceSha, latestCompatibleSourceSha: sha } });
        if (submission.state === "FINISHED") {
          const distribution = await this.distributeIosToInternalGroup({ sha: artifactSourceSha, build, current, submission: submission.submission, lease });
          if (typeof this.ledger.advanceDeliveredNative === "function") await this.ledger.advanceDeliveredNative({
            platform: "ios", sourceSha: artifactSourceSha, fingerprint, buildId: build.id,
            appVersion: current.appVersion, buildNumber: current.appBuildVersion,
            submissionId: submission.submission.id, appleBuildId: distribution.appleBuildId,
            distributionId: `${distribution.appleBuildId}:${distribution.betaGroupId}`,
          });
          return { buildId: build.id, buildNumber: current.appBuildVersion, submissionState: submission.state, submissionId: submission.submission.id, distribution, nativeArtifactSourceSha: artifactSourceSha, nativeFingerprint: fingerprint };
        }
        await this.sleep(15_000);
        continue;
      }
      if (["ERRORED", "FAILED", "CANCELED"].includes(status)) throw new Error(`EAS iOS build ${build.id} ended in ${status}.`);
      await this.sleep(30_000);
    }
    throw new Error(`EAS iOS build ${build.id} exceeded its bounded monitoring window.`);
  }

  async distributeIosToInternalGroup({ sha, build, current, submission, lease }) {
    const apple = this.appleFactory();
    const context = await apple.previewContext();
    const version = String(current.appVersion ?? build.appVersion ?? "");
    const buildNumber = String(current.appBuildVersion ?? build.appBuildVersion ?? "");
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await lease.checkpoint();
      const resolved = await apple.resolveBuild({ version, buildNumber });
      if (resolved.state === "PROCESSING") { await this.sleep(30_000); continue; }
      const appleBuildId = resolved.build.id;
      const identityKey = `${appleBuildId}:${context.group.id}`;
      const associated = await apple.isAssociated(appleBuildId);
      if (!associated) {
        await this.ledger.recordAction({ sourceSha: sha, kind: "IOS_TESTFLIGHT_DISTRIBUTION", identityKey, remoteId: appleBuildId, state: "PLANNED", evidence: { appleBuildId, betaGroupId: context.group.id, version, buildNumber, processingState: resolved.state, easBuildId: build.id, easSubmissionId: submission.id } });
        try { await apple.associate(appleBuildId); } catch (error) {
          if (!await apple.isAssociated(appleBuildId)) throw error;
        }
      }
      if (!await apple.isAssociated(appleBuildId)) throw new Error("Apple accepted TestFlight association but read-back verification failed.");
      await this.ledger.recordAction({ sourceSha: sha, kind: "IOS_TESTFLIGHT_DISTRIBUTION", identityKey, remoteId: appleBuildId, state: "FINISHED", evidence: { appleBuildId, betaGroupId: context.group.id, betaGroupName: context.group.attributes.name, appId: context.app.id, bundleIdentifier: context.app.attributes.bundleId, version, buildNumber, processingState: resolved.state, easBuildId: build.id, easSubmissionId: submission.id, associated: true } });
      return { appleBuildId, betaGroupId: context.group.id, state: "FINISHED", associated: true };
    }
    throw new Error("Apple build processing exceeded its bounded polling window.");
  }

  async deliverAndroid(sha, cwd, lease, fingerprint) {
    assertNativeDeliveryAllowed(this.config);
    const eas = this.easFactory(join(cwd, "apps/mobile"));
    const identityKey = fingerprint ? nativeBuildIdentityKey("android", fingerprint) : `${sha}:${PREVIEW_IDENTITY.easProjectId}:android:preview`;
    const reservation = typeof this.ledger.reserveNativeBuild === "function"
      ? await this.ledger.reserveNativeBuild({ sourceSha: sha, platform: "android", identityKey })
      : null;
    let recordedBuildAction = reservation?.action ?? await this.ledger.getAction("ANDROID_BUILD", identityKey);
    let selectedExistingOwner = Boolean(recordedBuildAction) && reservation?.created !== true;
    if (recordedBuildAction && isTerminalNativeAction(recordedBuildAction) && typeof this.ledger.latestNativeBuildRecovery === "function") {
      const recovery = await this.ledger.latestNativeBuildRecovery({ platform: "android", fingerprint });
      if (recovery) { recordedBuildAction = recovery; selectedExistingOwner = true; }
    }
    const recordedBuildIdentityKey = recordedBuildAction?.identity_key ?? identityKey;
    const artifactSourceSha = recordedBuildAction?.source_sha ?? sha;
    console.log(JSON.stringify({ event: reservation?.created ? "native-build-created" : recordedBuildAction ? "native-build-coalesced" : "native-build-reconciled", platform: "android", sourceSha: sha, nativeArtifactSourceSha: artifactSourceSha, fingerprint, buildId: recordedBuildAction?.remote_id ?? null }));
    if (selectedExistingOwner) {
      recordedBuildAction = await waitForOwnedNativeRemoteId({
        action: recordedBuildAction, platform: "android", ledger: this.ledger, lease, sleep: this.sleep,
        reportPending: (action) => this.reportHistoricalAndroidReservation(action, eas),
      });
    }
    let decision = recordedBuildAction?.remote_id
      ? reconcileBuilds([await eas.viewBuild(recordedBuildAction.remote_id)], artifactSourceSha, "android", fingerprint ?? PREVIEW_IDENTITY.runtime)
      : reconcileBuilds(await eas.listAndroidBuilds(artifactSourceSha), artifactSourceSha, "android", fingerprint ?? PREVIEW_IDENTITY.runtime);
    if (["CONFLICT", "MALFORMED_RESPONSE"].includes(decision.decision)) throw new Error(`EAS Android reconciliation failed closed: ${decision.decision}.`);
    if (["FAILED_MATCH", "CANCELED_MATCH"].includes(decision.decision)) throw new Error(`Android native delivery requires explicit owner-authorized recovery: ${decision.decision}.`);
    let build = decision.build;
    if (decision.decision === "NONE") {
      await lease.checkpoint();
      build = await eas.createAndroidBuild();
      decision = { decision: "CREATED", build };
    }
    await this.ledger.recordAction({ sourceSha: artifactSourceSha, kind: "ANDROID_BUILD", identityKey: recordedBuildIdentityKey, remoteId: build.id, state: decision.decision, evidence: { ...build, nativeFingerprint: fingerprint, nativeArtifactSourceSha: artifactSourceSha, latestCompatibleSourceSha: sha } });
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await lease.checkpoint();
      const current = await eas.viewBuild(build.id);
      const status = String(current.status ?? "").toUpperCase();
      await this.ledger.recordAction({ sourceSha: artifactSourceSha, kind: "ANDROID_BUILD", identityKey: recordedBuildIdentityKey, remoteId: build.id, state: status, evidence: { ...current, nativeFingerprint: fingerprint, nativeArtifactSourceSha: artifactSourceSha, latestCompatibleSourceSha: sha } });
      if (status === "FINISHED") {
        if (typeof this.ledger.advanceDeliveredNative === "function") await this.ledger.advanceDeliveredNative({ platform: "android", sourceSha: artifactSourceSha, fingerprint, buildId: build.id, appVersion: current.appVersion, buildNumber: current.appBuildVersion });
        return { buildId: build.id, buildNumber: current.appBuildVersion, status, nativeArtifactSourceSha: artifactSourceSha, nativeFingerprint: fingerprint };
      }
      if (["ERRORED", "FAILED", "CANCELED"].includes(status)) throw new Error(`EAS Android build ${build.id} ended in ${status}.`);
      await this.sleep(30_000);
    }
    throw new Error(`EAS Android build ${build.id} exceeded its bounded monitoring window.`);
  }
}

export function assertNativeDeliveryAllowed(config) {
  if (config.nativeDeliveryAllowed === false) {
    throw new Error("Native delivery requires separate operator authorization; compatible Preview OTA delivery remains enabled.");
  }
}

export function nativeBuildIdentityKey(platform, fingerprint) {
  if (!['ios', 'android'].includes(platform) || !/^[a-z0-9._-]{3,128}$/i.test(String(fingerprint ?? ''))) throw new Error('Native build fingerprint identity is malformed.');
  return `native-build:${platform}:${PREVIEW_IDENTITY.easProjectId}:${fingerprint}`;
}

export function nativeFingerprintFromAction(action) {
  let evidence = action?.evidence;
  if (typeof evidence === "string") {
    try { evidence = JSON.parse(evidence); } catch { evidence = null; }
  }
  const fingerprint = evidence?.nativeFingerprint;
  if (!/^[a-z0-9._-]{3,128}$/i.test(String(fingerprint ?? ""))) {
    throw new Error("Pending TestFlight distribution is missing its durable native fingerprint evidence.");
  }
  return fingerprint;
}

async function resolvedIdentity(root) {
  const policy = JSON.parse(await readFile(join(root, "apps/mobile/release-policy.json"), "utf8"));
  const eas = JSON.parse(await readFile(join(root, "apps/mobile/eas.json"), "utf8"));
  return { appName: policy.preview.displayName, bundleIdentifier: policy.preview.bundleIdentifier, scheme: policy.preview.scheme, projectId: "89f6fd88-c0d7-495a-9e2b-8301b09f407d", profile: "preview", channel: eas.build.preview.channel, runtimePolicy: "fingerprint", apiOrigin: eas.build.preview.env.EXPO_PUBLIC_API_BASE_URL };
}

export async function runDeliveries(deliveries) {
  const { results, failures } = await settleDeliveries(deliveries);
  if (failures.length) throwDeliveryFailures(failures);
  return results;
}

export async function waitForOwnedNativeRemoteId({ action, platform, ledger, lease, sleep, attempts = 120, reportPending }) {
  if (!action || action.remote_id) return action;
  if (!['ios', 'android'].includes(platform)) throw new Error("Owned native build platform is invalid.");
  if (!action.identity_key) throw new Error(`Owned ${platform} native build action has no durable identity.`);
  const kind = platform === "ios" ? "IOS_BUILD" : "ANDROID_BUILD";
  const identityKey = action.identity_key;
  console.log(JSON.stringify({
    event: "native-build-remote-id-pending", platform, sourceSha: action.source_sha ?? null,
    selectedActionIdentity: identityKey, remoteIdPresent: false, decision: "WAIT_FOR_DURABLE_OWNER",
  }));
  let refreshed = action;
  for (let attempt = 0; attempt < attempts && !refreshed?.remote_id; attempt += 1) {
    await lease.checkpoint();
    await sleep(1_000);
    refreshed = await ledger.getAction(kind, identityKey);
    if (refreshed && refreshed.identity_key !== identityKey) {
      throw new Error(`Owned ${platform} native build identity changed during remote-ID publication.`);
    }
  }
  if (!refreshed?.remote_id) {
    if (platform === "android" && refreshed) await reportPending?.(refreshed);
    throw new Error(`Owned ${platform} native build action has not published its durable EAS build ID yet; automatic build creation is blocked.`);
  }
  return refreshed;
}

function parseActionEvidence(evidence) {
  if (!evidence || typeof evidence === "object") return evidence ?? null;
  try { return JSON.parse(evidence); } catch { return null; }
}

export async function settleDeliveries(deliveries) {
  const entries = Object.entries(deliveries);
  if (!entries.length) return { results: {}, failures: [] };
  const settled = await Promise.allSettled(entries.map(([, deliver]) => Promise.resolve().then(deliver)));
  const results = {};
  const failures = [];
  for (let index = 0; index < entries.length; index += 1) {
    const [target] = entries[index];
    const outcome = settled[index];
    if (outcome.status === "fulfilled") results[target] = outcome.value;
    else failures.push({ target, error: outcome.reason });
  }
  return { results, failures };
}

function throwDeliveryFailures(failures) {
  if (failures.length === 1) throw failures[0].error;
  const details = failures.map(({ target, error }) => `${target}: ${error instanceof Error ? error.message : String(error)}`).join("; ");
  throw new AggregateError(failures.map(({ error }) => error), `Parallel delivery failed for ${failures.map(({ target }) => target).join(", ")}: ${details}`);
}

function isTerminalNativeAction(action) {
  return ["ERRORED", "FAILED", "CANCELED", "CANCELLED", "REMOTE_OBJECT_UNAVAILABLE"].includes(String(action?.state ?? "").toUpperCase());
}

export const runNativeDeliveries = runDeliveries;

export async function retry(operation, { attempts, sleep, baseMs = 1_000 }) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try { return await operation(); } catch (error) { last = error; if (attempt + 1 < attempts) await sleep(baseMs * 2 ** attempt); }
  }
  throw last;
}

export function maintainLease({ ledger, sourceSha, workerId, leaseMs, maxDurationMs = 18_000_000 }) {
  let stopped = false;
  let lost = null;
  let renewing = Promise.resolve();
  const renew = () => {
    renewing = renewing.then(() => ledger.heartbeat(sourceSha, workerId, leaseMs)).catch((error) => { lost = error; });
    return renewing;
  };
  const timer = setInterval(renew, Math.max(5_000, Math.floor(leaseMs / 3)));
  timer.unref?.();
  const deadline = setTimeout(() => {
    lost = new Error(`Preview release cycle exceeded ${maxDurationMs}ms; lease renewal stopped for automatic recovery.`);
    clearInterval(timer);
  }, maxDurationMs);
  deadline.unref?.();
  return {
    async checkpoint() {
      if (stopped) throw new Error("Preview release lease keeper is stopped.");
      if (lost) throw new Error(`Preview release lease renewal failed: ${lost.message ?? lost}`);
      await renew();
      if (lost) throw new Error(`Preview release lease renewal failed: ${lost.message ?? lost}`);
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      clearTimeout(deadline);
      await renewing;
    },
  };
}

export function applyCutoverBaseline({ classification, files, sha, config }) {
  if (config.cutoverBaselineSha !== sha) return classification;
  if (config.mode !== "dry-run") throw new Error("Cutover baseline may only be established in dry-run mode.");
  return { classification: "NO_DELIVERY", reason: "approved-cutover-baseline", files };
}

export function applyIosNativeBackfill({ classification, files, sha, config }) {
  if (config.iosNativeBackfillSha !== sha) return classification;
  if (config.mode !== "active") throw new Error("iOS native backfill requires active Preview release mode.");
  return { classification: "IOS_NATIVE", reason: "approved-ios-native-backfill", files };
}

export function nativeDriftTargets(fingerprints, deliveredNative) {
  if (!fingerprints || typeof fingerprints !== "object") return [];
  const targets = [];
  for (const [platform, target] of [["ios", "IOS_NATIVE"], ["android", "ANDROID_NATIVE"]]) {
    const current = fingerprints[platform];
    const delivered = deliveredNative?.[platform]?.fingerprint;
    if (current && delivered && current !== delivered) targets.push(target);
  }
  return targets;
}

const CANONICAL_FINGERPRINT = /^[0-9a-f]{40,128}$/;

export function assertCoalescedOtaCompatibility({ platform, artifactSourceSha, targetSourceSha, artifactFingerprint, targetFingerprint, overlay, artifactBuildId, artifactBuildNumber, deliveredNative }) {
  if (!CANONICAL_FINGERPRINT.test(String(artifactFingerprint ?? ""))) {
    throw new Error(`Coalesced ${platform} artifact ${artifactSourceSha} has no valid canonical fingerprint.`);
  }
  if (!CANONICAL_FINGERPRINT.test(String(targetFingerprint ?? ""))) {
    throw new Error(`Coalesced ${platform} target ${targetSourceSha} has no valid canonical fingerprint.`);
  }
  if (artifactFingerprint !== targetFingerprint) {
    throw new Error(`Coalesced ${platform} artifact fingerprint does not match target ${targetSourceSha}.`);
  }
  if (overlay?.classification === "NO_DELIVERY" && (!Array.isArray(overlay.otaCandidates) || overlay.otaCandidates.length === 0)) {
    if (deliveredNative && deliveredNative.buildId !== artifactBuildId) {
      const artifactNumber = String(artifactBuildNumber ?? "");
      const deliveredNumber = String(deliveredNative.buildNumber ?? "");
      if (!/^\d+$/.test(artifactNumber) || !/^\d+$/.test(deliveredNumber) || BigInt(artifactNumber) <= BigInt(deliveredNumber)) {
        throw new Error(`Coalesced ${platform} artifact ${artifactSourceSha} cannot advance the delivered-native baseline.`);
      }
    }
    return "NO_DELIVERY";
  }
  const hasOtaSource = String(overlay?.classification ?? "").split("+").includes("OTA")
    || (Array.isArray(overlay?.otaCandidates) && overlay.otaCandidates.length > 0);
  if (overlay?.classification === "UNSAFE" || !hasOtaSource) {
    throw new Error(`Coalesced ${platform} artifact ${artifactSourceSha} cannot receive a safe OTA overlay for ${targetSourceSha}.`);
  }
  return "OTA";
}

export function enforceDeliveredNativeBaseline({ classification, fingerprints, deliveredNative, requiredNativeTargets = [] }) {
  const drift = [...new Set([...nativeDriftTargets(fingerprints, deliveredNative), ...requiredNativeTargets])];
  if (!drift.length) return classification;
  const targets = new Set(String(classification.classification).split("+").filter((value) => value && value !== "NO_DELIVERY"));
  for (const target of drift) targets.add(target);
  return { ...classification, classification: [...targets].sort().join("+"), reason: "delivered-native-fingerprint-changed", deliveredNative, nativeDrift: drift };
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const redact = (message) => message.replace(/(?:Bearer|token|password|secret)\s*[:=]?\s*[^\s,;]+/gi, "$1 [REDACTED]").slice(0, 500);
