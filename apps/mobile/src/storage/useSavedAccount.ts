import { useCallback, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { getSessionRevision } from "./sessionEvents";
import { readSession, subscribeSession } from "./sessionStorage";
import { savedRepositoryFor, type SavedRepository } from "./savedRepository";

let account: SavedRepository | null | undefined;
let pending: Promise<SavedRepository | null> | undefined;
let focusedScreens = 0;
let foreground: ReturnType<typeof AppState.addEventListener> | undefined;
const listeners = new Set<() => void>();

function setAccount(userId: string | null) {
  const next = userId ? savedRepositoryFor(userId) : null;
  if (account !== next) {
    account = next;
    listeners.forEach(listener => listener());
  }
  return next;
}

subscribeSession(session => {
  const repository = setAccount(session && Date.parse(session.expires) > Date.now() ? session.user.id : null);
  if (focusedScreens && repository) void repository.refresh();
});

export function resolveSavedAccount() {
  if (pending) return pending;
  const revision = getSessionRevision();
  pending = readSession()
    .then(session => revision === getSessionRevision() ? setAccount(session?.user.id ?? null) : account ?? null)
    .catch(() => revision === getSessionRevision() ? setAccount(null) : account ?? null)
    .finally(() => { pending = undefined; });
  return pending;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSavedAccount() {
  return useSyncExternalStore(subscribe, () => account, () => undefined);
}

function refreshSavedAccount() {
  return resolveSavedAccount().then(repository => repository?.refresh());
}

/** Install at the screen level. Card subscriptions never initiate a refresh. */
export function useSavedAccountRefresh(enabled = true) {
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    focusedScreens++;
    foreground ??= AppState.addEventListener("change", state => {
      if (state === "active") void refreshSavedAccount();
    });
    void refreshSavedAccount();
    return () => {
      if (--focusedScreens === 0) {
        foreground?.remove();
        foreground = undefined;
      }
    };
  }, [enabled]));
}
