import { useEffect } from "react";

import { useAuthStore } from "@/stores/useAuthStore";
import { useCollectionStore } from "@/stores/useCollectionStore";

let retryAccountId: string | null = null;
let retries = 0;

export function useCardCollection(): void {
  const accountId = useAuthStore((state) => state.account?.id ?? null);
  const initialize = useCollectionStore((state) => state.initialize);
  const failure = useCollectionStore((state) =>
    state.accountId === accountId ? (state.loadError ?? state.syncError) : null,
  );
  const loading = useCollectionStore((state) => state.loading);

  useEffect(() => {
    if (retryAccountId !== accountId) {
      retryAccountId = accountId;
      retries = 0;
    }
    const state = useCollectionStore.getState();
    if (
      state.accountId !== accountId ||
      (!state.accountLoaded && !state.loading && !state.loadError)
    ) {
      void initialize(accountId);
    }
  }, [accountId, initialize]);

  useEffect(() => {
    if (!failure && !loading) retries = 0;
    if (!accountId || loading || (failure !== "transient" && failure !== "rate-limit")) return;
    let timer: number | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (!navigator.onLine || retries >= 3) return;
      timer = window.setTimeout(
        () => {
          const state = useCollectionStore.getState();
          if (
            !navigator.onLine ||
            state.loading ||
            state.accountId !== accountId ||
            (state.loadError ?? state.syncError) !== failure ||
            useAuthStore.getState().account?.id !== accountId ||
            retries >= 3
          )
            return;
          retries += 1;
          void initialize(accountId);
        },
        (failure === "rate-limit" ? 15_000 : 2_000) * 2 ** retries,
      );
    };
    const onReconnect = () => {
      retries = 0;
      schedule();
    };
    schedule();
    window.addEventListener("online", onReconnect);
    return () => {
      window.removeEventListener("online", onReconnect);
      clearTimeout(timer);
    };
  }, [accountId, failure, initialize, loading]);
}
