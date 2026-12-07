import { useCallback } from "react";
import { showFavoriteSignInPrompt } from "./favoriteSignInPrompt";
import { useSavedSelection } from "./useCanonicalSaved";
import { resolveSavedAccount, useSavedAccount, useSavedAccountRefresh } from "./useSavedAccount";

export function useSavedDestinations(refreshOnFocus = true) {
  useSavedAccountRefresh(refreshOnFocus);
  const account = useSavedAccount();
  const savedIds = useSavedSelection(value => value.destinationIds);
  const refresh = useCallback(() => resolveSavedAccount().then(repository => repository?.refresh()), []);
  const toggle = useCallback((id: string) => {
    if (!account) {
      showFavoriteSignInPrompt("/saved");
      return;
    }
    void account.toggleDestination(id).catch(() => undefined);
  }, [account]);
  return { savedIds, toggle, refresh, isAuthenticated: !!account, authResolved: account !== undefined };
}
