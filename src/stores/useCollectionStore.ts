import { create } from "zustand";

import {
  fetchAccountCollection,
  HubRequestError,
  HubRequestNotDispatchedError,
  saveAccountCollection,
} from "@/api/hub";
import { useAuthStore } from "@/stores/useAuthStore";

const LOCAL_COLLECTION_KEY = "manabrew-card-collection";
const PENDING_ACCOUNT_COLLECTION_KEY = "manabrew-pending-account-collection";
let collectionQueue: Promise<unknown> = Promise.resolve();
let collectionLoad: Promise<void> | undefined;
let collectionGeneration = 0;

export class PendingCollectionSyncError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "Saved on this device. Waiting to sync.", {
      cause,
    });
    this.name = "PendingCollectionSyncError";
  }
}

export class CollectionReplacementError extends Error {}

class CollectionSyncUnconfirmedError extends Error {}

type SyncFailure = "transient" | "rate-limit" | "rejected" | "storage" | "unconfirmed";
type Quantities = Record<string, number>;

function syncFailure(error: unknown): SyncFailure {
  if (error instanceof CollectionSyncUnconfirmedError) return "unconfirmed";
  if (error instanceof DOMException && error.name === "QuotaExceededError") return "storage";
  if (error instanceof HubRequestError) {
    if (error.status === 429) return "rate-limit";
    if (error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status)) {
      return "rejected";
    }
  }
  return "transient";
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const task = collectionQueue.then(operation);
  collectionQueue = task.catch(() => undefined);
  return task;
}

function equalQuantities(a: Quantities, b: Quantities): boolean {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, quantity]) => b[key] === quantity)
  );
}

function mergeDeviceCollection(device: Quantities, remote: Quantities): Quantities {
  const quantities = { ...remote };
  for (const [key, quantity] of Object.entries(device)) {
    quantities[key] = Math.max(quantities[key] ?? 0, quantity);
  }
  return quantities;
}

async function readAccountCollection() {
  const { version, cards } = await fetchAccountCollection();
  return {
    version: version ?? 0,
    quantities: Object.fromEntries(cards.map(({ cardKey, quantity }) => [cardKey, quantity])),
  };
}

function readLocalCollection(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_COLLECTION_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function toPayload(quantities: Record<string, number>, version: number) {
  return {
    version,
    cards: Object.entries(quantities).map(([cardKey, quantity]) => ({ cardKey, quantity })),
  };
}

interface PendingAccountCollection {
  quantities: Record<string, number>;
  syncedQuantities?: Record<string, number>;
  attemptedVersion?: number;
  attemptedQuantities?: Quantities;
  rejected?: true;
}

function readPendingAccountCollections(): Record<string, PendingAccountCollection> {
  try {
    const parsed = JSON.parse(localStorage.getItem(PENDING_ACCOUNT_COLLECTION_KEY) ?? "{}") as {
      accountId?: string;
      quantities?: Record<string, number>;
      syncedQuantities?: Record<string, number>;
      [accountId: string]: unknown;
    };
    if (parsed.accountId && parsed.quantities) {
      return {
        [parsed.accountId]: {
          quantities: parsed.quantities,
          syncedQuantities: parsed.syncedQuantities,
        },
      };
    }
    return (parsed ?? {}) as Record<string, PendingAccountCollection>;
  } catch {
    return {};
  }
}

function writePendingAccountCollection(
  accountId: string,
  draft: PendingAccountCollection,
  expected?: PendingAccountCollection,
) {
  const pending = readPendingAccountCollections();
  if (expected && JSON.stringify(pending[accountId]) !== JSON.stringify(expected)) return;
  pending[accountId] = draft;
  localStorage.setItem(PENDING_ACCOUNT_COLLECTION_KEY, JSON.stringify(pending));
}

function readPendingAccountCollection(accountId: string): PendingAccountCollection | null {
  return readPendingAccountCollections()[accountId] ?? null;
}

function clearPendingAccountCollection(
  accountId: string,
  expected: PendingAccountCollection | null,
) {
  if (!expected) return;
  const pending = readPendingAccountCollections();
  if (JSON.stringify(pending[accountId]) !== JSON.stringify(expected)) return;
  delete pending[accountId];
  if (Object.keys(pending).length > 0) {
    localStorage.setItem(PENDING_ACCOUNT_COLLECTION_KEY, JSON.stringify(pending));
  } else {
    localStorage.removeItem(PENDING_ACCOUNT_COLLECTION_KEY);
  }
}

function applyCollectionDelta(
  base: Record<string, number>,
  desired: Record<string, number>,
  remote: Record<string, number>,
): Record<string, number> {
  const merged = { ...remote };
  for (const cardKey of new Set([...Object.keys(base), ...Object.keys(desired)])) {
    if ((base[cardKey] ?? 0) === (desired[cardKey] ?? 0)) continue;
    if ((desired[cardKey] ?? 0) > 0) merged[cardKey] = desired[cardKey];
    else delete merged[cardKey];
  }
  return merged;
}

function setAccountSnapshot(
  version: number,
  syncedQuantities: Quantities,
  quantities = syncedQuantities,
) {
  useCollectionStore.setState({
    accountLoaded: true,
    version,
    syncedQuantities,
    quantities,
    loadError: null,
  });
}

function isCurrentAccount(accountId: string, generation: number): boolean {
  return (
    collectionGeneration === generation &&
    useCollectionStore.getState().accountId === accountId &&
    useAuthStore.getState().account?.id === accountId
  );
}

function requireCurrentAccount(accountId: string, generation: number) {
  if (!isCurrentAccount(accountId, generation)) {
    throw new Error("Collection account changed before this edit could sync");
  }
}

function rebaseDraft(draft: PendingAccountCollection, remote: Quantities): Quantities {
  return draft.syncedQuantities
    ? applyCollectionDelta(draft.syncedQuantities, draft.quantities, remote)
    : mergeDeviceCollection(draft.quantities, remote);
}

async function uploadDraft(accountId: string, generation: number, draft: PendingAccountCollection) {
  requireCurrentAccount(accountId, generation);
  let { quantities, syncedQuantities, version } = useCollectionStore.getState();
  for (let attempt = 0; !equalQuantities(quantities, syncedQuantities); attempt++) {
    const uncertain = draft.attemptedVersion !== undefined;
    if (
      uncertain &&
      draft.attemptedVersion !== version &&
      !equalQuantities(
        rebaseDraft(
          {
            quantities: draft.attemptedQuantities ?? draft.quantities,
            syncedQuantities: draft.syncedQuantities,
          },
          syncedQuantities,
        ),
        syncedQuantities,
      )
    ) {
      throw new CollectionSyncUnconfirmedError();
    }
    const sending = {
      quantities,
      syncedQuantities,
      attemptedVersion: version,
      attemptedQuantities:
        uncertain && draft.attemptedVersion === version
          ? (draft.attemptedQuantities ?? draft.quantities)
          : undefined,
    };
    writePendingAccountCollection(accountId, sending);
    try {
      const saved = await saveAccountCollection(toPayload(quantities, version));
      draft = sending;
      version = saved.version ?? version + 1;
      break;
    } catch (error) {
      if (error instanceof HubRequestNotDispatchedError) {
        writePendingAccountCollection(
          accountId,
          uncertain ? draft : { quantities, syncedQuantities },
          sending,
        );
        throw error;
      }
      if (!(error instanceof HubRequestError)) throw error;
      const failure = syncFailure(error);
      if (error.status === 409 && attempt === 0) {
        draft = uncertain ? sending : { quantities, syncedQuantities };
        writePendingAccountCollection(accountId, draft);
        requireCurrentAccount(accountId, generation);
        let remote;
        try {
          remote = await readAccountCollection();
        } catch (readError) {
          if (isCurrentAccount(accountId, generation)) {
            useCollectionStore.setState({ loadError: syncFailure(readError) });
          }
          throw readError;
        }
        requireCurrentAccount(accountId, generation);
        quantities = rebaseDraft(draft, remote.quantities);
        syncedQuantities = remote.quantities;
        version = remote.version;
        setAccountSnapshot(version, syncedQuantities, quantities);
        continue;
      }
      if (
        !uncertain &&
        (error.status === 409 || failure === "rate-limit" || failure === "rejected")
      ) {
        writePendingAccountCollection(accountId, {
          quantities,
          syncedQuantities,
          rejected: failure === "rejected" && error.status !== 401 ? true : undefined,
        });
      }
      throw error;
    }
  }
  try {
    clearPendingAccountCollection(accountId, draft);
  } catch {
    // The persisted attempt still has its original version, so it cannot overwrite newer rows on retry.
  }
  if (isCurrentAccount(accountId, generation)) {
    setAccountSnapshot(version, quantities);
    useCollectionStore.setState({ pendingSync: false, syncError: null });
  }
}

function editCollection(
  update: (current: Quantities) => Quantities,
  expectedAccountId = useAuthStore.getState().account?.id ?? null,
): Promise<void> {
  const generation = collectionGeneration;
  return enqueue(async () => {
    const state = useCollectionStore.getState();
    if (!expectedAccountId) {
      if (useAuthStore.getState().account || state.accountId)
        throw new Error("Collection account changed");
      const quantities = update(state.quantities);
      localStorage.setItem(LOCAL_COLLECTION_KEY, JSON.stringify(quantities));
      useCollectionStore.setState({ quantities });
      return;
    }
    requireCurrentAccount(expectedAccountId, generation);
    if (
      !state.accountLoaded ||
      state.loadError ||
      state.syncError === "unconfirmed" ||
      (state.syncError === "storage" && !state.pendingSync)
    ) {
      throw new Error("Load your collection before editing it");
    }
    const quantities = update(state.quantities);
    if (equalQuantities(quantities, state.quantities)) return;
    const previous = state.pendingSync ? readPendingAccountCollection(expectedAccountId) : null;
    const draft = {
      quantities,
      syncedQuantities: state.syncedQuantities,
      attemptedVersion: previous?.attemptedVersion,
      attemptedQuantities:
        previous?.attemptedVersion !== undefined
          ? (previous.attemptedQuantities ?? previous.quantities)
          : undefined,
    };
    writePendingAccountCollection(expectedAccountId, draft);
    useCollectionStore.setState({ quantities, pendingSync: true });
    if (state.syncError && state.syncError !== "rejected" && state.syncError !== "storage") {
      throw new PendingCollectionSyncError(state.syncError);
    }
    try {
      await uploadDraft(expectedAccountId, generation, draft);
    } catch (error) {
      if (isCurrentAccount(expectedAccountId, generation)) {
        useCollectionStore.setState({ syncError: syncFailure(error) });
      }
      throw new PendingCollectionSyncError(error);
    }
  });
}

interface CollectionState {
  accountId: string | null;
  accountLoaded: boolean;
  version: number;
  quantities: Record<string, number>;
  syncedQuantities: Record<string, number>;
  loading: boolean;
  loadError: SyncFailure | null;
  syncError: SyncFailure | null;
  pendingSync: boolean;
  replacing: boolean;
  discardUnconfirmedChanges: (accountId: string) => Promise<void>;
  initialize: (accountId: string | null) => Promise<void>;
  setQuantity: (
    cardKey: string,
    quantity: number,
    expectedAccountId?: string | null,
    expectedQuantity?: number,
  ) => Promise<void>;
  mergeQuantities: (
    quantities: Record<string, number>,
    expectedAccountId?: string,
  ) => Promise<void>;
  replaceQuantities: (
    quantities: Quantities,
    expectedAccountId?: string,
    expectedVersion?: number,
  ) => Promise<void>;
}

export const useCollectionStore = create<CollectionState>((set, get) => ({
  accountId: null,
  accountLoaded: false,
  version: 0,
  quantities: {},
  syncedQuantities: {},
  loading: false,
  loadError: null,
  syncError: null,
  pendingSync: false,
  replacing: false,
  initialize: async (accountId) => {
    if (accountId !== (useAuthStore.getState().account?.id ?? null)) return;
    const previous = get();
    const sameAccount = previous.accountId === accountId;
    if (sameAccount && collectionLoad) return collectionLoad;
    if (!accountId) {
      collectionGeneration += 1;
      collectionLoad = undefined;
      set({
        accountId: null,
        accountLoaded: false,
        version: 0,
        quantities: readLocalCollection(),
        syncedQuantities: {},
        loading: false,
        loadError: null,
        syncError: null,
        pendingSync: false,
        replacing: false,
      });
      return;
    }
    if (
      sameAccount &&
      previous.accountLoaded &&
      !previous.loadError &&
      !previous.syncError &&
      !previous.pendingSync
    )
      return;
    const generation = sameAccount ? collectionGeneration : ++collectionGeneration;
    if (!sameAccount) {
      const pending = readPendingAccountCollection(accountId);
      set({
        accountId,
        accountLoaded: false,
        version: 0,
        quantities: {},
        syncedQuantities: {},
        loadError: null,
        syncError: null,
        pendingSync: !!pending,
        replacing: false,
      });
    }
    set({ loading: true });
    const task = enqueue(async () => {
      if (!isCurrentAccount(accountId, generation)) return;
      let remote;
      try {
        remote = await readAccountCollection();
      } catch (error) {
        if (isCurrentAccount(accountId, generation)) set({ loadError: syncFailure(error) });
        return;
      }
      if (!isCurrentAccount(accountId, generation)) return;
      let draft = readPendingAccountCollection(accountId);
      if (!draft) {
        const device = readLocalCollection();
        if (Object.keys(device).length > 0) {
          draft = {
            quantities: mergeDeviceCollection(device, remote.quantities),
            syncedQuantities: remote.quantities,
          };
          try {
            writePendingAccountCollection(accountId, draft);
          } catch {
            setAccountSnapshot(remote.version, remote.quantities);
            set({ syncError: "storage" });
            return;
          }
          try {
            localStorage.removeItem(LOCAL_COLLECTION_KEY);
          } catch {
            // The migrated rows are already durable in the account's pending draft.
          }
        }
      }
      const quantities = draft ? rebaseDraft(draft, remote.quantities) : remote.quantities;
      setAccountSnapshot(remote.version, remote.quantities, quantities);
      set({ pendingSync: !!draft });
      if (!draft) {
        set({ syncError: null });
        return;
      }
      if (draft.rejected) {
        set({ syncError: "rejected" });
        return;
      }
      try {
        await uploadDraft(accountId, generation, draft);
      } catch (error) {
        if (isCurrentAccount(accountId, generation)) set({ syncError: syncFailure(error) });
      }
    });
    collectionLoad = task;
    try {
      await task;
    } finally {
      if (collectionLoad === task) {
        collectionLoad = undefined;
        if (isCurrentAccount(accountId, generation)) set({ loading: false });
      }
    }
  },
  discardUnconfirmedChanges: (accountId) => {
    const generation = collectionGeneration;
    return enqueue(async () => {
      requireCurrentAccount(accountId, generation);
      const { loadError, syncError, syncedQuantities, loading } = get();
      if (loading || loadError || syncError !== "unconfirmed") {
        throw new Error("Reload your collection before discarding changes.");
      }
      clearPendingAccountCollection(accountId, readPendingAccountCollection(accountId));
      set({ quantities: syncedQuantities, pendingSync: false, syncError: null });
    });
  },
  setQuantity: (cardKey, quantity, expectedAccountId, expectedQuantity) =>
    editCollection((current) => {
      const key = cardKey.toLowerCase();
      if (expectedQuantity !== undefined && current[key] !== expectedQuantity) {
        throw new CollectionReplacementError(
          "The copy count changed. Close this editor and reopen the card.",
        );
      }
      const quantities = { ...current };
      if (quantity > 0) quantities[key] = Math.floor(quantity);
      else delete quantities[key];
      return quantities;
    }, expectedAccountId),
  mergeQuantities: (imported, expectedAccountId) =>
    editCollection((current) => {
      const quantities = { ...current };
      for (const [cardKey, quantity] of Object.entries(imported)) {
        const key = cardKey.toLowerCase();
        const amount = Math.max(0, Math.floor(quantity));
        if (amount > 0) quantities[key] = (quantities[key] ?? 0) + amount;
      }
      return quantities;
    }, expectedAccountId),
  replaceQuantities: (
    replacement,
    accountId = useAuthStore.getState().account?.id,
    expectedVersion = get().version,
  ) => {
    const generation = collectionGeneration;
    const quantities = Object.fromEntries(
      Object.entries(replacement)
        .map(([key, quantity]) => [key.toLowerCase(), Math.floor(quantity)] as const)
        .filter(([, quantity]) => quantity > 0),
    );
    return enqueue(async () => {
      if (!accountId || !isCurrentAccount(accountId, generation)) {
        throw new CollectionReplacementError("Sign in to the same account to continue.");
      }
      const state = get();
      if (!state.accountLoaded || state.loadError || state.pendingSync || state.syncError) {
        throw new CollectionReplacementError(
          "Load your collection and sync pending changes first.",
        );
      }
      if (state.version !== expectedVersion) {
        throw new CollectionReplacementError(
          "Your collection changed. Review it before trying again.",
        );
      }
      set({ replacing: true });
      try {
        try {
          const saved = await saveAccountCollection(toPayload(quantities, state.version));
          if (isCurrentAccount(accountId, generation)) {
            setAccountSnapshot(saved.version ?? state.version + 1, quantities);
          }
          return;
        } catch (error) {
          const failure = syncFailure(error);
          if (failure === "rejected" || failure === "rate-limit") {
            throw new CollectionReplacementError(
              failure === "rate-limit"
                ? "Too many sync requests. Wait a moment, then try again."
                : "The server rejected this change. Check the collection or import list before trying again.",
            );
          }
          const conflict = error instanceof HubRequestError && error.status === 409;
          let remote;
          try {
            requireCurrentAccount(accountId, generation);
            remote = await readAccountCollection();
            requireCurrentAccount(accountId, generation);
          } catch (readError) {
            if (isCurrentAccount(accountId, generation)) set({ loadError: syncFailure(readError) });
            throw new CollectionReplacementError(
              "Couldn’t confirm the change. Reload your collection before trying again.",
            );
          }
          setAccountSnapshot(remote.version, remote.quantities);
          if (!conflict && equalQuantities(quantities, remote.quantities)) return;
          throw new CollectionReplacementError(
            conflict
              ? "Your collection changed on another device. Review the latest collection before trying again."
              : "The change wasn’t confirmed. Review your collection before trying again.",
          );
        }
      } finally {
        if (isCurrentAccount(accountId, generation)) set({ replacing: false });
      }
    });
  },
}));
