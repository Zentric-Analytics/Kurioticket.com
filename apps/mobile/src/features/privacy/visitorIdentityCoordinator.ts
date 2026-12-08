import type { AccountAnalyticsPreference } from "../../../../../src/lib/accountAnalyticsPreference";

export type AnalyticsChoice = "unknown" | "granted" | "declined";
export type IdentitySession = { token: string; user: { id: string }; expires?: string } | null;
export class AccountAnalyticsAuthorityRejected extends Error {}
export type StoredVisitorIdentity = {
  choice: AnalyticsChoice;
  visitorToken: string | null;
  userId: string | null;
  pendingToken: string | null;
  pendingUserId: string | null;
  pendingWithdrawals: string[];
  reviewVersion?: string;
  confirmedReviewVersion?: string;
  accountChoiceOwner?: string;
  accountChoiceRevision?: number;
  guestChoice?: AnalyticsChoice;
  guestReviewVersion?: string;
};
export type AnalyticsSnapshot = {
  loaded: boolean;
  choice: AnalyticsChoice;
  tracking: boolean;
  pending: boolean;
  error: boolean;
  reviewRequired: boolean;
};
type Dependencies = {
  read: () => Promise<unknown>;
  write: (value: StoredVisitorIdentity) => Promise<void>;
  grant: (token: string | null, session: IdentitySession) => Promise<string>;
  merge: (token: string, session: NonNullable<IdentitySession>) => Promise<{ merged: boolean; visitorToken?: string }>;
  verifyVisitor?: (token: string, session: IdentitySession) => Promise<boolean>;
  withdraw: (token: string) => Promise<void>;
  now?: () => number;
  /** Required presentation version, independent of the storage key. */
  reviewVersion?: string;
  readAccountPreference?: (session: NonNullable<IdentitySession>) => Promise<AccountAnalyticsPreference>;
  writeAccountPreference?: (session: NonNullable<IdentitySession>, revision: number, choice: "granted" | "declined") => Promise<{ preference: AccountAnalyticsPreference; conflict: boolean }>;
};

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const isMobileVisitorToken = (value: unknown): value is string => typeof value === "string" && tokenPattern.test(value);
const empty = (): StoredVisitorIdentity => ({ choice: "unknown", visitorToken: null, userId: null, pendingToken: null, pendingUserId: null, pendingWithdrawals: [] });

export function parseStoredVisitorIdentity(value: unknown): StoredVisitorIdentity {
  if (!value || typeof value !== "object") return empty();
  const stored = value as Partial<StoredVisitorIdentity>;
  const choice = stored.choice === "granted" || stored.choice === "declined" ? stored.choice : "unknown";
  const token = isMobileVisitorToken(stored.visitorToken) ? stored.visitorToken : null;
  const pendingToken = isMobileVisitorToken(stored.pendingToken) ? stored.pendingToken : null;
  const pendingWithdrawals = Array.isArray(stored.pendingWithdrawals) ? stored.pendingWithdrawals.filter(isMobileVisitorToken) : [];
  // A saved refusal must never restore its former token as an active identity.
  if (choice !== "granted" && token) pendingWithdrawals.push(token);
  if (choice !== "granted" && pendingToken) pendingWithdrawals.push(pendingToken);
  return {
    choice,
    visitorToken: choice === "granted" ? token : null,
    userId: choice === "granted" && token && typeof stored.userId === "string" ? stored.userId : null,
    pendingToken: choice === "granted" ? pendingToken : null,
    pendingUserId: choice === "granted" && pendingToken && typeof stored.pendingUserId === "string" ? stored.pendingUserId : null,
    pendingWithdrawals: [...new Set(pendingWithdrawals)],
    ...(typeof stored.reviewVersion === "string" ? { reviewVersion: stored.reviewVersion } : {}),
    ...(typeof stored.confirmedReviewVersion === "string" ? { confirmedReviewVersion: stored.confirmedReviewVersion } : {}),
    ...(typeof stored.accountChoiceOwner === "string" ? { accountChoiceOwner: stored.accountChoiceOwner } : {}),
    ...(Number.isSafeInteger(stored.accountChoiceRevision) && stored.accountChoiceRevision! >= 0 ? { accountChoiceRevision: stored.accountChoiceRevision } : {}),
    ...(stored.guestChoice === "granted" || stored.guestChoice === "declined" || stored.guestChoice === "unknown" ? { guestChoice: stored.guestChoice } : {}),
    ...(typeof stored.guestReviewVersion === "string" ? { guestReviewVersion: stored.guestReviewVersion } : {}),
  };
}

// A short, bounded bridge covers a previously granted identity still being
// restored or linked when the user's first native search starts. This is never
// used for visitors who have not expressly opted in.
export const nativeJourneySearchPaths = new Set([
  "/api/flights/search", "/api/hotels/search", "/api/cars/search",
  "/api/mobile/v1/hotels/progressive", "/api/packages/search",
]);
export const nativeSearchIdentityWaitMs = 750;

/** Only these first-party producers receive the optional visitor reference. */
export function isVisitorTrackedPath(path: string) {
  return nativeJourneySearchPaths.has(path) || ["/api/redirect", "/api/cars/handoff", "/api/journey/events", "/api/activity/interactions", "/api/activity/page-views", "/api/activity/price-alerts"].includes(path);
}

const nativeAccountActivityPath = /^\/api\/mobile\/v1\/(?:profile|travel-preferences|customization-preferences|email-preferences|security\/preferences|notifications(?:\/[A-Za-z0-9_-]+)?)$/;

export class VisitorIdentityCoordinator {
  private state = empty();
  private loaded = false;
  private loadTask?: Promise<void>;
  private session: IdentitySession = null;
  private sessionKnown = false;
  private sessionUnconfirmed = false;
  private sessionExpiryObserved = false;
  private revision = 0;
  private referenceEpoch = 0;
  private deliveryGeneration = 0;
  private deliveryRevision: number | null = null;
  private deliveryReferenceEpoch = 0;
  private headerContexts = new WeakMap<object, number>();
  private task?: Promise<void>;
  private rerun = false;
  private lastAttempt = -Infinity;
  private storageTask: Promise<void> = Promise.resolve();
  private storageRevision = 0;
  private storageDirty = false;
  private inFlightToken: string | null = null;
  private failed = false;
  private listeners = new Set<() => void>();
  private accountPreference: AccountAnalyticsPreference | null = null;
  private accountPreferenceConfirmed = false;
  private visitorRevalidationRequired = false;
  private accountMutation: { session: NonNullable<IdentitySession>; revision: number; choice: "granted" | "declined" } | null = null;
  private accountMutationTask?: Promise<void>;
  private get accountSyncEnabled() { return Boolean(this.dependencies.readAccountPreference && this.dependencies.writeAccountPreference); }

  constructor(private readonly dependencies: Dependencies) {}

  private reviewRequired() {
    // With account sync, loading local storage alone does not establish whether
    // this is a guest or a returning signed-in user with a saved preference.
    if (this.accountSyncEnabled && !this.sessionKnown) return false;
    if (this.accountSyncEnabled && this.session && !this.accountPreferenceConfirmed && !this.accountMutation) return false;
    return this.state.choice === "unknown" || Boolean(this.dependencies.reviewVersion && this.state.reviewVersion !== this.dependencies.reviewVersion);
  }

  snapshot = (): AnalyticsSnapshot => ({
    loaded: this.loaded,
    choice: this.accountSyncEnabled && this.session && !this.accountPreferenceConfirmed && !this.accountMutation ? "unknown" : this.state.choice,
    tracking: this.loaded && this.sessionKnown && !this.sessionUnconfirmed && !this.observeSessionExpiry()
      && !this.visitorRevalidationRequired
      && (!this.accountSyncEnabled || !this.session || (this.accountPreferenceConfirmed
        && this.accountPreference?.accountId === this.session.user.id && this.accountPreference.choice === "granted" && !this.accountMutation))
      && !this.reviewRequired() && (!this.dependencies.reviewVersion || (!this.storageDirty && this.state.confirmedReviewVersion === this.dependencies.reviewVersion))
      && this.state.choice === "granted" && Boolean(this.state.visitorToken) && this.state.userId === (this.session?.user.id ?? null),
    pending: Boolean(this.task || this.accountMutation) || this.state.pendingWithdrawals.length > 0,
    error: this.failed,
    reviewRequired: this.reviewRequired(),
  });

  private sessionExpired(session: IdentitySession) {
    return session?.expires !== undefined && !(Date.parse(session.expires) > (this.dependencies.now?.() ?? Date.now()));
  }

  private observeSessionExpiry() {
    if (!this.sessionExpiryObserved && this.sessionExpired(this.session)) {
      this.sessionExpiryObserved = true;
      this.referenceEpoch += 1;
    }
    return this.sessionExpiryObserved;
  }

  /** References may survive unavailable authority only while this epoch stays the same. */
  journeyReferenceEpoch = () => {
    this.observeSessionExpiry();
    return this.referenceEpoch;
  };

  /** Every eligible interval has its own delivery generation, even after same-authority recovery. */
  trackingContext = () => {
    const revision = this.snapshot().tracking ? this.revision : null;
    const referenceEpoch = this.journeyReferenceEpoch();
    if (revision !== this.deliveryRevision || referenceEpoch !== this.deliveryReferenceEpoch) {
      this.deliveryRevision = revision;
      this.deliveryReferenceEpoch = referenceEpoch;
      this.deliveryGeneration += 1;
    }
    return revision === null ? null : this.deliveryGeneration;
  };

  /** Bind an actual prepared Visitor header to the exact eligible interval that issued it. */
  trackingContextForHeaders(headers: Record<string, string>) {
    const context = this.trackingContext();
    return context !== null && this.headerContexts.get(headers) === context ? context : null;
  }

  /** Read an already-confirmed guest identity without loading, granting,
   * refreshing, merging, or extending analytics activity from a heartbeat. */
  existingGuestToken = (): string | null => this.sessionKnown && this.session === null
    && this.state.userId === null && this.snapshot().tracking ? this.state.visitorToken : null;

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish() {
    this.trackingContext();
    this.listeners.forEach(listener => listener());
  }

  async load() {
    if (this.loaded) return;
    if (!this.loadTask) {
      // A temporary SecureStore read failure is not a new installation.
      // Do not publish "unknown" as a loaded choice or overwrite an existing
      // identity until the original storage has actually been read.
      this.loadTask = Promise.resolve().then(() => this.dependencies.read()).then(value => {
        this.state = parseStoredVisitorIdentity(value);
        this.loaded = true;
        this.failed = false;
      }).catch(() => {
        this.failed = true;
      }).finally(() => {
        this.loadTask = undefined;
        this.publish();
      });
    }
    await this.loadTask;
  }

  private persist() {
    const value = { ...this.state, pendingWithdrawals: [...this.state.pendingWithdrawals] };
    const revision = ++this.storageRevision;
    this.storageDirty = true;
    const write = this.storageTask.catch(() => undefined).then(() => this.dependencies.write(value)).then(() => {
      if (revision === this.storageRevision) this.storageDirty = false;
    });
    this.storageTask = write;
    return write;
  }

  private queueWithdrawal(token: string | null) {
    if (token && !this.state.pendingWithdrawals.includes(token)) this.state.pendingWithdrawals.push(token);
  }

  /** A failed session read is uncertainty, distinct from a confirmed guest session. */
  sessionUnavailable() {
    if (this.sessionUnconfirmed) return;
    this.sessionUnconfirmed = true;
    this.revision += 1;
    this.suspendPreference();
  }

  private suspendPreference() {
    this.accountPreferenceConfirmed = false;
    this.visitorRevalidationRequired = true;
    this.publish();
  }

  private adoptSession(candidate: IdentitySession) {
    const expired = this.observeSessionExpiry();
    const repeatsExpiredSession = expired && candidate?.token === this.session?.token && candidate?.expires === this.session?.expires;
    const session = repeatsExpiredSession || this.sessionExpired(candidate) ? null : candidate;
    const previousUserId = this.session?.user.id;
    const changed = !this.sessionKnown || expired || previousUserId !== session?.user.id;
    const refreshed = this.session?.token !== session?.token;
    const recovered = this.sessionUnconfirmed;
    this.session = session;
    this.sessionKnown = true;
    this.sessionUnconfirmed = false;
    this.sessionExpiryObserved = false;
    if (!changed && refreshed && session && this.accountMutation) {
      this.accountMutation = { ...this.accountMutation, session };
    }
    if (changed) {
      this.revision += 1;
      this.referenceEpoch += 1;
      if (expired) this.visitorRevalidationRequired = true;
      if (this.accountSyncEnabled) {
        const target = session?.user.id;
        const priorOwner = this.state.accountChoiceOwner ?? this.state.userId ?? this.state.pendingUserId ?? undefined;
        this.accountPreference = null;
        this.accountPreferenceConfirmed = false;
        this.accountMutation = null;
        if (priorOwner !== target) {
          // Keep the anonymous choice distinct from any account decision. A
          // signed-out phone must not inherit another account\u0027s Analytics grant.
          if (!priorOwner) {
            this.state.guestChoice = this.state.choice;
            this.state.guestReviewVersion = this.state.reviewVersion;
          }
          this.state.accountChoiceOwner = target;
          this.state.accountChoiceRevision = undefined;
          this.state.choice = target ? "unknown" : this.state.guestChoice ?? "unknown";
          this.state.reviewVersion = target ? undefined : this.state.guestReviewVersion;
          this.state.confirmedReviewVersion = undefined;
          this.state.visitorToken = null;
          this.state.userId = null;
          this.state.pendingToken = null;
          this.state.pendingUserId = null;
          void this.persist().catch(() => { this.failed = true; this.publish(); });
        }
      }
      // Anonymous -> signed in can be linked. An account-bound token cannot be
      // carried into a signed-out session or a different account on this device.
      if ((this.state.userId && this.state.userId !== session?.user.id) || (previousUserId && previousUserId !== session?.user.id)) {
        this.state.visitorToken = null;
        this.state.userId = null;
        this.state.pendingToken = null;
        this.state.pendingUserId = null;
        void this.persist().catch(() => { this.failed = true; this.publish(); });
      } else if (this.state.pendingUserId && this.state.pendingUserId !== session?.user.id) {
        this.state.visitorToken = null;
        this.state.userId = null;
        this.state.pendingToken = null;
        this.state.pendingUserId = null;
        void this.persist().catch(() => { this.failed = true; this.publish(); });
      }
      this.publish();
    }
    return changed || refreshed || recovered;
  }

  async transition(session: IdentitySession) {
    await this.load();
    if (!this.loaded) return;
    if (this.adoptSession(session)) await this.refresh();
  }

  private async applyAccountPreference(session: NonNullable<IdentitySession>, preference: AccountAnalyticsPreference) {
    if (this.session?.token !== session.token || this.sessionUnconfirmed || this.observeSessionExpiry()) return false;
    const next = preference.choice ?? "unknown";
    const previousRevision = this.accountPreference?.revision ?? (this.state.accountChoiceOwner === session.user.id ? this.state.accountChoiceRevision : undefined);
    const previousChoice = this.accountPreference ? this.accountPreference.choice ?? "unknown" : this.state.choice;
    if (preference.accountId !== session.user.id || (previousRevision !== undefined
      && (preference.revision < previousRevision || (preference.revision === previousRevision && next !== previousChoice)))) {
      this.suspendPreference();
      return false;
    }
    const changed = this.state.accountChoiceRevision !== preference.revision || this.state.accountChoiceOwner !== session.user.id || this.state.choice !== next || (Boolean(preference.choice) && this.state.reviewVersion !== this.dependencies.reviewVersion);
    this.accountPreference = preference;
    this.accountPreferenceConfirmed = true;
    if (changed) {
      this.revision += 1;
      this.referenceEpoch += 1;
      this.state.accountChoiceOwner = session.user.id;
      this.state.accountChoiceRevision = preference.revision;
      this.state.choice = next;
      this.state.reviewVersion = preference.choice ? this.dependencies.reviewVersion : undefined;
      this.state.confirmedReviewVersion = undefined;
      // A newer revision may have revoked the old token while this phone was
      // offline. Never reuse it or backfill previously untracked activity.
      this.state.visitorToken = null;
      this.state.userId = null;
      this.state.pendingToken = null;
      this.state.pendingUserId = null;
      await this.persist();
    }
    this.publish();
    return true;
  }

  private async commitAccountChoice() {
    const pending = this.accountMutation;
    if (!pending) return;
    if (this.accountMutationTask) return this.accountMutationTask;
    this.accountMutationTask = (async () => {
      try {
        const result = await this.dependencies.writeAccountPreference!(pending.session, pending.revision, pending.choice);
      if (this.accountMutation !== pending || this.session?.token !== pending.session.token
        || this.sessionUnconfirmed || this.observeSessionExpiry()) return;
        this.accountMutation = null;
        if (!(await this.applyAccountPreference(pending.session, result.preference))) throw new Error("Account changed.");
        // A conflicting decision is not automatically replayed on a newer revision.
        if (result.conflict && result.preference.choice !== pending.choice) throw new Error("Account preferences changed. Review the current choice.");
        this.failed = false;
      } catch (error) {
        if (this.session?.token === pending.session.token) { this.failed = true; this.publish(); }
        throw error;
      }
    })().finally(() => { this.accountMutationTask = undefined; this.publish(); });
    return this.accountMutationTask;
  }

  async choose(enabled: boolean) {
    await this.load();
    if (!this.loaded) throw new Error("Unable to read existing analytics preferences.");
    if (this.observeSessionExpiry() || (this.accountSyncEnabled && !this.sessionKnown)) throw new Error("Account preferences are still loading.");
    if (this.accountSyncEnabled && this.session) {
      const session = this.session;
      const choice = enabled ? "granted" : "declined";
      if (this.accountMutation) {
        if (this.accountMutation.choice !== choice) throw new Error("Resolve the pending account preference first.");
      } else {
        // A previously confirmed revision can carry a refusal while a refresh
        // is unavailable. The server still checks that revision before changing it.
        if (!this.accountPreferenceConfirmed && (enabled || !this.accountPreference)) await this.refresh();
        if (!this.accountPreference || (enabled && !this.accountPreferenceConfirmed) || this.session?.token !== session.token) {
          throw new Error("Account preferences unavailable.");
        }
        const unchangedGrant = enabled && this.accountPreference.choice === "granted" && !this.reviewRequired();
        this.revision += 1;
        if (!enabled) this.referenceEpoch += 1;
        this.visitorRevalidationRequired = true;
        this.accountMutation = { session, revision: this.accountPreference.revision, choice };
        this.state.choice = choice;
        if (!unchangedGrant) this.state.confirmedReviewVersion = undefined;
        this.publish();
      }
      if (this.sessionUnconfirmed) throw new Error("Account preferences are still loading.");
      await this.commitAccountChoice();
      await this.refresh();
      return;
    }
    if (enabled && this.sessionUnconfirmed) throw new Error("Account preferences are still loading.");
    this.revision += 1;
    const previousChoice = this.state.choice;
    const unchangedGrant = enabled && previousChoice === "granted" && !this.reviewRequired();
    if (!unchangedGrant) this.referenceEpoch += 1;
    this.visitorRevalidationRequired = true;
    const version = this.dependencies.reviewVersion;
    this.state.choice = enabled ? "granted" : "declined";
    if (version) {
      this.state.reviewVersion = version;
      if (!unchangedGrant) this.state.confirmedReviewVersion = undefined;
    }
    this.failed = false;
    if (!enabled) {
      this.queueWithdrawal(this.state.visitorToken);
      this.queueWithdrawal(this.state.pendingToken);
      this.queueWithdrawal(this.inFlightToken);
      this.state.visitorToken = null;
      this.state.userId = null;
      this.state.pendingToken = null;
      this.state.pendingUserId = null;
    }
    // Queue the durable write before publishing; a grant cannot become active while saving.
    const write = this.persist();
    this.publish();
    try { await write; }
    catch {
      // Never enable tracking if the explicit choice could not be retained.
      if (version) {
        this.state.reviewVersion = undefined;
        this.state.confirmedReviewVersion = undefined;
        if (enabled) this.state.choice = previousChoice;
      } else if (enabled) { this.state.choice = "declined"; this.state.visitorToken = null; this.state.userId = null; }
      this.failed = true;
      this.publish();
      if (!enabled) await this.refresh();
      throw new Error("Unable to save the analytics choice.");
    }
    await this.refresh();
  }

  async headers(path: string, session: IdentitySession, accountActivity = false, currentSession = () => true): Promise<Record<string, string>> {
    if (!isVisitorTrackedPath(path) && !(accountActivity && session && nativeAccountActivityPath.test(path))) return {};
    await this.load();
    if (!this.loaded || !currentSession()) return {};
    const changed = this.adoptSession(session);
    const pendingSearchIdentity = nativeJourneySearchPaths.has(path)
      && this.state.choice === "granted" && !this.reviewRequired() && !this.snapshot().tracking;
    // Retry when an already-consented search starts, even if an earlier
    // background identity connection failed. Unknown/declined consent never
    // starts a visitor request.
    const sync = this.refresh(changed || pendingSearchIdentity);
    if (pendingSearchIdentity) {
      // Give an in-flight grant/account merge a small opportunity to finish
      // before the search. On slow/offline networks the search still proceeds
      // without optional visitor analytics, and no past search is relinked.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          sync,
          new Promise<void>(resolve => { timer = setTimeout(resolve, nativeSearchIdentityWaitMs); }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    // A different account may have signed in while this request waited.
    // Never attach its visitor credential to the previous account's request.
    const context = this.trackingContext();
    if (context === null || this.session?.token !== session?.token || !currentSession()) return {};
    const headers = { "x-kt-visitor": this.state.visitorToken! };
    this.headerContexts.set(headers, context);
    return headers;
  }

  refresh(force = true): Promise<void> {
    if (this.task) { if (force) this.rerun = true; return this.task; }
    const now = this.dependencies.now?.() ?? Date.now();
    if (!force && now - this.lastAttempt < 30_000) return Promise.resolve();
    this.lastAttempt = now;
    this.task = this.run().finally(() => { this.task = undefined; this.publish(); });
    this.publish();
    return this.task;
  }

  private async run() {
    do {
      this.rerun = false;
      try { await this.synchronize(); }
      catch { this.failed = true; }
      this.publish();
    } while (this.rerun);
  }

  private async synchronize() {
    await this.load();
    if (!this.loaded) throw new Error("Unable to read existing analytics preferences.");
    if (this.sessionUnconfirmed || this.observeSessionExpiry()) return;
    if (this.accountSyncEnabled && this.session) {
      const session = this.session;
      if (this.accountMutation) await this.commitAccountChoice();
      if (this.session?.token !== session.token || this.accountMutation) return;
      const generation = this.revision;
      let preference: AccountAnalyticsPreference;
      try { preference = await this.dependencies.readAccountPreference!(session); }
      catch (error) {
        if (generation === this.revision && this.session?.token === session.token) {
          if (error instanceof AccountAnalyticsAuthorityRejected) this.referenceEpoch += 1;
          this.suspendPreference();
        }
        throw error;
      }
      if (generation !== this.revision || this.session?.token !== session.token || this.accountMutation) return;
      if (!(await this.applyAccountPreference(session, preference))) throw new Error("Account preferences unavailable.");
    }
    // Save a local refusal as soon as storage recovers, even while the server is
    // offline. A storage failure must not prevent attempted remote withdrawal.
    if (this.storageDirty) await this.persist().catch(() => undefined);
    for (const token of [...this.state.pendingWithdrawals]) {
      await this.dependencies.withdraw(token);
      this.state.pendingWithdrawals = this.state.pendingWithdrawals.filter(value => value !== token);
      await this.persist();
    }
    if (this.storageDirty) throw new Error("The analytics choice is not saved yet.");
    if (this.state.choice !== "granted" || this.reviewRequired() || !this.sessionKnown || (this.accountSyncEnabled && this.session
      && (!this.accountPreferenceConfirmed || this.accountPreference?.choice !== "granted"))) { this.failed = false; return; }
    if (this.snapshot().tracking) { this.failed = false; return; }

    const revision = this.revision;
    const session = this.session;
    const current = () => revision === this.revision && this.state.choice === "granted" && !this.sessionUnconfirmed
      && this.session?.token === session?.token && !this.observeSessionExpiry();
    const existingToken = this.state.visitorToken;
    if (this.visitorRevalidationRequired && this.dependencies.verifyVisitor && existingToken
      && this.state.userId === (session?.user.id ?? null)
      && this.state.confirmedReviewVersion === this.dependencies.reviewVersion) {
      const confirmed = await this.dependencies.verifyVisitor(existingToken, session);
      if (!current()) return;
      if (confirmed) {
        this.visitorRevalidationRequired = false;
        this.failed = false;
        return;
      }
      // A definitive denial ends this authority even if a fresh Visitor can
      // later be created under the same account preference.
      this.referenceEpoch += 1;
      this.state.visitorToken = null;
      this.state.userId = null;
      this.state.pendingToken = null;
      this.state.pendingUserId = null;
      this.publish();
      await this.persist();
      this.rerun = true;
      return;
    }
    let token = await this.dependencies.grant(this.state.pendingToken ?? this.state.visitorToken, session);
    if (!isMobileVisitorToken(token)) throw new Error("Invalid visitor response.");
    this.inFlightToken = token;
    try {
      if (!current()) {
        if (this.state.choice !== "granted") { this.queueWithdrawal(token); await this.persist(); }
        this.rerun = true;
        return;
      }
      // Keep a successful grant through a failed/ambiguous merge response. This
      // candidate is never eligible for request headers until linking succeeds.
      this.state.pendingToken = token;
      this.state.pendingUserId = session?.user.id ?? null;
      await this.persist();
      if (current() && session) {
        const merged = await this.dependencies.merge(token, session);
        if (!merged.merged) throw new Error("Visitor connection is pending.");
        if (merged.visitorToken) {
          if (!isMobileVisitorToken(merged.visitorToken)) throw new Error("Invalid visitor response.");
          token = merged.visitorToken;
          this.inFlightToken = token;
          if (current()) {
            this.state.pendingToken = token;
            await this.persist();
          }
        }
      }
      if (!current()) {
        if (this.state.choice !== "granted") { this.queueWithdrawal(token); await this.persist(); }
        this.rerun = true;
        return;
      }
      if (this.state.visitorToken && this.state.visitorToken !== token) this.referenceEpoch += 1;
      this.state.visitorToken = token;
      this.state.userId = session?.user.id ?? null;
      this.state.pendingToken = null;
      this.state.pendingUserId = null;
      if (this.dependencies.reviewVersion) this.state.confirmedReviewVersion = this.dependencies.reviewVersion;
      await this.persist();
      if (current()) this.visitorRevalidationRequired = false;
      this.failed = false;
    } finally {
      if (this.state.choice !== "granted") { this.queueWithdrawal(token); await this.persist(); this.rerun = true; }
      this.inFlightToken = null;
    }
  }
}
