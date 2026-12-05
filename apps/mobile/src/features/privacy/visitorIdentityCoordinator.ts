import type { AccountAnalyticsPreference } from "../../../../../src/lib/accountAnalyticsPreference";

export type AnalyticsChoice = "unknown" | "granted" | "declined";
export type IdentitySession = { token: string; user: { id: string } } | null;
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
  return nativeJourneySearchPaths.has(path) || ["/api/redirect", "/api/cars/handoff", "/api/journey/events", "/api/activity/interactions", "/api/activity/page-views"].includes(path);
}

const nativeAccountActivityPath = /^\/api\/mobile\/v1\/(?:profile|travel-preferences|customization-preferences|email-preferences|security\/preferences|notifications(?:\/[A-Za-z0-9_-]+)?)$/;

export class VisitorIdentityCoordinator {
  private state = empty();
  private loaded = false;
  private loadTask?: Promise<void>;
  private session: IdentitySession = null;
  private sessionKnown = false;
  private revision = 0;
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
  private accountMutation: { session: NonNullable<IdentitySession>; revision: number; choice: "granted" | "declined" } | null = null;
  private accountMutationTask?: Promise<void>;
  private get accountSyncEnabled() { return Boolean(this.dependencies.readAccountPreference && this.dependencies.writeAccountPreference); }

  constructor(private readonly dependencies: Dependencies) {}

  private reviewRequired() {
    // With account sync, loading local storage alone does not establish whether
    // this is a guest or a returning signed-in user with a saved preference.
    if (this.accountSyncEnabled && !this.sessionKnown) return false;
    if (this.accountSyncEnabled && this.session && !this.accountPreference && !this.accountMutation) return false;
    return this.state.choice === "unknown" || Boolean(this.dependencies.reviewVersion && this.state.reviewVersion !== this.dependencies.reviewVersion);
  }

  snapshot = (): AnalyticsSnapshot => ({
    loaded: this.loaded,
    choice: this.accountSyncEnabled && this.session && !this.accountPreference && !this.accountMutation ? "unknown" : this.state.choice,
    tracking: this.loaded && (!this.accountSyncEnabled || !this.session || (this.accountPreference?.accountId === this.session.user.id && this.accountPreference.choice === "granted" && !this.accountMutation)) && !this.reviewRequired() && (!this.dependencies.reviewVersion || (!this.storageDirty && this.state.confirmedReviewVersion === this.dependencies.reviewVersion)) && this.state.choice === "granted" && Boolean(this.state.visitorToken) && this.sessionKnown && this.state.userId === (this.session?.user.id ?? null),
    pending: Boolean(this.task || this.accountMutation) || this.state.pendingWithdrawals.length > 0,
    error: this.failed,
    reviewRequired: this.reviewRequired(),
  });

  /** Local generation only; never an identity credential or a value sent to the server. */
  trackingContext = () => this.snapshot().tracking ? this.revision : null;

  /** Read an already-confirmed guest identity without loading, granting,
   * refreshing, merging, or extending analytics activity from a heartbeat. */
  existingGuestToken = (): string | null => this.sessionKnown && this.session === null
    && this.state.userId === null && this.snapshot().tracking ? this.state.visitorToken : null;

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish() { this.listeners.forEach(listener => listener()); }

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

  private adoptSession(session: IdentitySession) {
    const previousUserId = this.session?.user.id;
    const changed = !this.sessionKnown || this.session?.user.id !== session?.user.id;
    const refreshed = this.session?.token !== session?.token;
    this.session = session;
    this.sessionKnown = true;
    if (changed) {
      this.revision += 1;
      if (this.accountSyncEnabled) {
        const target = session?.user.id;
        const priorOwner = this.state.accountChoiceOwner ?? this.state.userId ?? this.state.pendingUserId ?? undefined;
        this.accountPreference = null;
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
    return changed || refreshed;
  }

  async transition(session: IdentitySession) {
    await this.load();
    if (!this.loaded) return;
    if (this.adoptSession(session)) await this.refresh();
  }

  private async applyAccountPreference(session: NonNullable<IdentitySession>, preference: AccountAnalyticsPreference) {
    if (preference.accountId !== session.user.id || this.session?.token !== session.token) return false;
    if (this.accountPreference && preference.revision < this.accountPreference.revision) return false;
    const next = preference.choice ?? "unknown";
    const changed = this.state.accountChoiceRevision !== preference.revision || this.state.accountChoiceOwner !== session.user.id || this.state.choice !== next || (Boolean(preference.choice) && this.state.reviewVersion !== this.dependencies.reviewVersion);
    this.accountPreference = preference;
    if (changed) {
      this.revision += 1;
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
        if (this.accountMutation !== pending || this.session?.token !== pending.session.token) return;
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
    if (this.accountSyncEnabled && !this.sessionKnown) throw new Error("Account preferences are still loading.");
    if (this.accountSyncEnabled && this.session) {
      const session = this.session;
      if (this.accountMutation) {
        if (this.accountMutation.choice !== (enabled ? "granted" : "declined")) throw new Error("Resolve the pending account preference first.");
        await this.commitAccountChoice();
        await this.refresh();
        return;
      }
      if (!this.accountPreference) await this.refresh();
      if (!this.accountPreference || this.session?.token !== session.token) throw new Error("Account preferences unavailable.");
      this.revision += 1;
      this.accountMutation = { session, revision: this.accountPreference.revision, choice: enabled ? "granted" : "declined" };
      this.state.choice = enabled ? "granted" : "declined";
      this.state.confirmedReviewVersion = undefined;
      this.publish();
      await this.commitAccountChoice();
      await this.refresh();
      return;
    }
    this.revision += 1;
    const previousChoice = this.state.choice;
    const version = this.dependencies.reviewVersion;
    this.state.choice = enabled ? "granted" : "declined";
    if (version) {
      this.state.reviewVersion = version;
      this.state.confirmedReviewVersion = undefined;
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

  async headers(path: string, session: IdentitySession, accountActivity = false): Promise<Record<string, string>> {
    if (!isVisitorTrackedPath(path) && !(accountActivity && session && nativeAccountActivityPath.test(path))) return {};
    await this.load();
    if (!this.loaded) return {};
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
    return this.snapshot().tracking && this.session?.token === session?.token
      ? { "x-kt-visitor": this.state.visitorToken! } : {};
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
    if (this.accountSyncEnabled && this.session) {
      const session = this.session;
      if (this.accountMutation) await this.commitAccountChoice();
      if (this.session?.token !== session.token || this.accountMutation) return;
      const generation = this.revision;
      let preference: AccountAnalyticsPreference;
      try { preference = await this.dependencies.readAccountPreference!(session); }
      catch (error) {
        if (generation === this.revision && this.session?.token === session.token) { this.accountPreference = null; this.publish(); }
        throw error;
      }
      if (generation !== this.revision || this.session?.token !== session.token || this.accountMutation) return;
      if (!(await this.applyAccountPreference(session, preference))) return;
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
    if (this.state.choice !== "granted" || this.reviewRequired() || !this.sessionKnown || (this.accountSyncEnabled && this.session && this.accountPreference?.choice !== "granted")) { this.failed = false; return; }
    if (this.snapshot().tracking) { this.failed = false; return; }

    const revision = this.revision;
    const session = this.session;
    let token = await this.dependencies.grant(this.state.pendingToken ?? this.state.visitorToken, session);
    if (!isMobileVisitorToken(token)) throw new Error("Invalid visitor response.");
    this.inFlightToken = token;
    try {
      if (revision !== this.revision || this.state.choice !== "granted") {
        if (this.state.choice !== "granted") { this.queueWithdrawal(token); await this.persist(); }
        this.rerun = true;
        return;
      }
      // Keep a successful grant through a failed/ambiguous merge response. This
      // candidate is never eligible for request headers until linking succeeds.
      this.state.pendingToken = token;
      this.state.pendingUserId = session?.user.id ?? null;
      await this.persist();
      if (revision === this.revision && this.state.choice === "granted" && session) {
        const merged = await this.dependencies.merge(token, session);
        if (!merged.merged) throw new Error("Visitor connection is pending.");
        if (merged.visitorToken) {
          if (!isMobileVisitorToken(merged.visitorToken)) throw new Error("Invalid visitor response.");
          token = merged.visitorToken;
          this.inFlightToken = token;
          if (revision === this.revision && this.state.choice === "granted") {
            this.state.pendingToken = token;
            await this.persist();
          }
        }
      }
      if (revision !== this.revision || this.state.choice !== "granted") {
        if (this.state.choice !== "granted") { this.queueWithdrawal(token); await this.persist(); }
        this.rerun = true;
        return;
      }
      this.state.visitorToken = token;
      this.state.userId = session?.user.id ?? null;
      this.state.pendingToken = null;
      this.state.pendingUserId = null;
      if (this.dependencies.reviewVersion) this.state.confirmedReviewVersion = this.dependencies.reviewVersion;
      await this.persist();
      this.failed = false;
    } finally {
      if (this.state.choice !== "granted") { this.queueWithdrawal(token); await this.persist(); this.rerun = true; }
      this.inFlightToken = null;
    }
  }
}
