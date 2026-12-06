// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { account, fetchAccountCollection, saveAccountCollection } = vi.hoisted(() => ({
  account: { id: "acct-1" as string | null },
  fetchAccountCollection: vi.fn(),
  saveAccountCollection: vi.fn(),
}));

vi.mock("@/api/hub", () => {
  class HubRequestError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }

  class HubRequestNotDispatchedError extends Error {}

  return {
    fetchAccountCollection,
    HubRequestError,
    HubRequestNotDispatchedError,
    saveAccountCollection,
  };
});
vi.mock("@/stores/useAuthStore", () => ({
  useAuthStore: {
    getState: () => ({ account: account.id ? { id: account.id } : null }),
  },
}));

import { HubRequestError } from "@/api/hub";

import { PendingCollectionSyncError, useCollectionStore } from "./useCollectionStore";

describe("collection account saves", () => {
  beforeEach(() => {
    localStorage.clear();
    account.id = "acct-1";
    fetchAccountCollection.mockReset();
    saveAccountCollection.mockReset();
    useCollectionStore.setState({
      accountId: "acct-1",
      accountLoaded: true,
      version: 0,
      quantities: {},
      syncedQuantities: {},
      loading: false,
      loadError: null,
      syncError: null,
      pendingSync: false,
      replacing: false,
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("rebases a local edit and retries after a version conflict", async () => {
    useCollectionStore.setState({
      version: 2,
      quantities: { "lightning bolt": 4 },
      syncedQuantities: { "lightning bolt": 4 },
    });
    saveAccountCollection
      .mockRejectedValueOnce(new HubRequestError(409, "conflict"))
      .mockResolvedValueOnce({
        version: 4,
        cards: [
          { cardKey: "lightning bolt", quantity: 4 },
          { cardKey: "counterspell", quantity: 2 },
          { cardKey: "sol ring", quantity: 1 },
        ],
      });
    fetchAccountCollection.mockResolvedValue({
      version: 3,
      cards: [
        { cardKey: "lightning bolt", quantity: 4 },
        { cardKey: "sol ring", quantity: 1 },
      ],
    });

    await useCollectionStore.getState().setQuantity("counterspell", 2);

    expect(saveAccountCollection).toHaveBeenNthCalledWith(2, {
      version: 3,
      cards: [
        { cardKey: "lightning bolt", quantity: 4 },
        { cardKey: "sol ring", quantity: 1 },
        { cardKey: "counterspell", quantity: 2 },
      ],
    });
    expect(useCollectionStore.getState()).toMatchObject({
      version: 4,
      quantities: { "lightning bolt": 4, "sol ring": 1, counterspell: 2 },
      syncedQuantities: { "lightning bolt": 4, "sol ring": 1, counterspell: 2 },
      syncError: null,
    });
  });

  it("retries a pending snapshot when initialization conflicts", async () => {
    useCollectionStore.setState({ accountLoaded: false });
    localStorage.setItem(
      "manabrew-pending-account-collection",
      JSON.stringify({
        "acct-1": {
          quantities: { "lightning bolt": 3 },
          syncedQuantities: { "lightning bolt": 1 },
        },
      }),
    );
    fetchAccountCollection
      .mockResolvedValueOnce({
        version: 2,
        cards: [{ cardKey: "lightning bolt", quantity: 1 }],
      })
      .mockResolvedValueOnce({
        version: 3,
        cards: [
          { cardKey: "lightning bolt", quantity: 1 },
          { cardKey: "sol ring", quantity: 1 },
        ],
      });
    saveAccountCollection
      .mockRejectedValueOnce(new HubRequestError(409, "conflict"))
      .mockResolvedValueOnce({
        version: 4,
        cards: [{ cardKey: "lightning bolt", quantity: 3 }],
      });

    await useCollectionStore.getState().initialize("acct-1");

    expect(saveAccountCollection).toHaveBeenNthCalledWith(2, {
      version: 3,
      cards: [
        { cardKey: "lightning bolt", quantity: 3 },
        { cardKey: "sol ring", quantity: 1 },
      ],
    });
    expect(useCollectionStore.getState()).toMatchObject({
      version: 4,
      quantities: { "lightning bolt": 3, "sol ring": 1 },
      syncedQuantities: { "lightning bolt": 3, "sol ring": 1 },
      loading: false,
      syncError: null,
    });
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("reports a failed save and preserves the snapshot locally", async () => {
    saveAccountCollection.mockRejectedValue(new Error("offline"));

    await expect(useCollectionStore.getState().setQuantity("lightning bolt", 4)).rejects.toThrow(
      "offline",
    );

    expect(useCollectionStore.getState().accountId).toBe("acct-1");
    expect(useCollectionStore.getState().syncError).toBe("transient");
    expect(JSON.parse(localStorage.getItem("manabrew-pending-account-collection") ?? "{}")).toEqual(
      {
        "acct-1": {
          quantities: { "lightning bolt": 4 },
          syncedQuantities: {},
          changes: { "lightning bolt": { set: 4 } },
          attemptedVersion: 0,
        },
      },
    );

    await expect(
      useCollectionStore.getState().mergeQuantities({ counterspell: 2 }),
    ).rejects.toBeInstanceOf(PendingCollectionSyncError);
    expect(saveAccountCollection).toHaveBeenCalledTimes(1);
    fetchAccountCollection.mockResolvedValue({ version: 0, cards: [] });
    saveAccountCollection.mockResolvedValue({ version: 1, cards: [] });
    await useCollectionStore.getState().initialize("acct-1");

    expect(useCollectionStore.getState().quantities).toEqual({
      "lightning bolt": 4,
      counterspell: 2,
    });
    expect(useCollectionStore.getState().syncError).toBeNull();
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("keeps another account's pending snapshot after a successful save", async () => {
    localStorage.setItem(
      "manabrew-pending-account-collection",
      JSON.stringify({
        "acct-2": {
          quantities: { counterspell: 2 },
          syncedQuantities: { counterspell: 1 },
        },
      }),
    );
    saveAccountCollection.mockResolvedValue({ version: 1, cards: [] });

    await useCollectionStore.getState().setQuantity("lightning bolt", 4);

    expect(JSON.parse(localStorage.getItem("manabrew-pending-account-collection") ?? "{}")).toEqual(
      {
        "acct-2": {
          quantities: { counterspell: 2 },
          syncedQuantities: { counterspell: 1 },
        },
      },
    );
  });

  it("retains rebased changes if the conflict retry and its read-back cannot confirm the write", async () => {
    useCollectionStore.setState({
      version: 2,
      quantities: { "lightning bolt": 1 },
      syncedQuantities: { "lightning bolt": 1 },
    });
    saveAccountCollection
      .mockRejectedValueOnce(new HubRequestError(409, "conflict"))
      .mockRejectedValueOnce(new Error("offline"));
    fetchAccountCollection.mockResolvedValueOnce({
      version: 3,
      cards: [
        { cardKey: "lightning bolt", quantity: 1 },
        { cardKey: "sol ring", quantity: 1 },
      ],
    });

    await expect(useCollectionStore.getState().setQuantity("lightning bolt", 3)).rejects.toThrow(
      "offline",
    );

    expect(JSON.parse(localStorage.getItem("manabrew-pending-account-collection") ?? "{}")).toEqual(
      {
        "acct-1": {
          quantities: { "lightning bolt": 3, "sol ring": 1 },
          syncedQuantities: { "lightning bolt": 1, "sol ring": 1 },
          changes: { "lightning bolt": { set: 3 } },
          attemptedVersion: 3,
        },
      },
    );

    useCollectionStore.setState({ accountId: null, quantities: {}, syncedQuantities: {} });
    fetchAccountCollection.mockReset();
    saveAccountCollection.mockReset();
    fetchAccountCollection.mockResolvedValueOnce({
      version: 4,
      cards: [
        { cardKey: "lightning bolt", quantity: 1 },
        { cardKey: "sol ring", quantity: 2 },
        { cardKey: "counterspell", quantity: 1 },
      ],
    });

    await useCollectionStore.getState().initialize("acct-1");

    expect(saveAccountCollection).not.toHaveBeenCalled();
    expect(useCollectionStore.getState()).toMatchObject({
      pendingSync: true,
      syncError: "unconfirmed",
      quantities: { "lightning bolt": 3, "sol ring": 2, counterspell: 1 },
    });

    await useCollectionStore.getState().discardUnconfirmedChanges("acct-1");

    expect(useCollectionStore.getState()).toMatchObject({
      pendingSync: false,
      syncError: null,
      quantities: { "lightning bolt": 1, "sol ring": 2, counterspell: 1 },
    });
    expect(saveAccountCollection).not.toHaveBeenCalled();
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("keeps a lost additive response unconfirmed after the account advances", async () => {
    saveAccountCollection.mockRejectedValueOnce(new Error("connection lost"));
    await expect(
      useCollectionStore.getState().mergeQuantities({ counterspell: 2 }),
    ).rejects.toBeInstanceOf(PendingCollectionSyncError);
    fetchAccountCollection.mockResolvedValue({
      version: 2,
      cards: [
        { cardKey: "counterspell", quantity: 2 },
        { cardKey: "sol ring", quantity: 1 },
      ],
    });

    await useCollectionStore.getState().initialize("acct-1");

    expect(useCollectionStore.getState()).toMatchObject({
      quantities: { counterspell: 2, "sol ring": 1 },
      pendingSync: true,
      syncError: "unconfirmed",
    });
    expect(saveAccountCollection).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("manabrew-pending-account-collection")).not.toBeNull();
  });

  it("does not apply an unstarted edit to a different account", async () => {
    let finishFirstSave: ((value: { version: number; cards: never[] }) => void) | undefined;
    saveAccountCollection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirstSave = resolve;
        }),
    );

    const first = useCollectionStore.getState().setQuantity("lightning bolt", 4);
    await vi.waitFor(() => expect(saveAccountCollection).toHaveBeenCalledTimes(1));
    const second = useCollectionStore.getState().setQuantity("counterspell", 2);
    account.id = "acct-2";
    useCollectionStore.setState({ accountId: "acct-2", version: 0, quantities: {} });
    finishFirstSave?.({ version: 1, cards: [] });

    await first;
    await expect(second).rejects.toThrow("account changed");
    expect(saveAccountCollection).toHaveBeenCalledTimes(1);
    expect(useCollectionStore.getState().quantities).toEqual({});
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("preserves remote cards when an edit waits for initialization", async () => {
    let finishInitialization: ((value: unknown) => void) | undefined;
    fetchAccountCollection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInitialization = resolve;
        }),
    );
    saveAccountCollection.mockResolvedValue({ version: 4, cards: [] });
    useCollectionStore.setState({ accountId: null, quantities: {}, syncedQuantities: {} });

    const initialization = useCollectionStore.getState().initialize("acct-1");
    const edit = useCollectionStore.getState().setQuantity("counterspell", 2);
    await vi.waitFor(() => expect(fetchAccountCollection).toHaveBeenCalledTimes(1));
    finishInitialization?.({
      version: 3,
      cards: [{ cardKey: "sol ring", quantity: 1 }],
    });

    await initialization;
    await edit;

    expect(saveAccountCollection).toHaveBeenCalledWith({
      version: 3,
      cards: [
        { cardKey: "sol ring", quantity: 1 },
        { cardKey: "counterspell", quantity: 2 },
      ],
    });
  });

  it("merges imported quantities after initialization completes", async () => {
    let finishInitialization: ((value: unknown) => void) | undefined;
    fetchAccountCollection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInitialization = resolve;
        }),
    );
    saveAccountCollection.mockResolvedValue({ version: 4, cards: [] });
    useCollectionStore.setState({ accountId: null, quantities: {}, syncedQuantities: {} });

    const initialization = useCollectionStore.getState().initialize("acct-1");
    const merge = useCollectionStore.getState().mergeQuantities({ counterspell: 2 });
    await vi.waitFor(() => expect(fetchAccountCollection).toHaveBeenCalledTimes(1));
    finishInitialization?.({
      version: 3,
      cards: [
        { cardKey: "sol ring", quantity: 1 },
        { cardKey: "counterspell", quantity: 1 },
      ],
    });

    await initialization;
    await merge;

    expect(saveAccountCollection).toHaveBeenCalledWith({
      version: 3,
      cards: [
        { cardKey: "sol ring", quantity: 1 },
        { cardKey: "counterspell", quantity: 3 },
      ],
    });
  });

  it("does not import after the account changes during initialization", async () => {
    let finishInitialization: ((value: unknown) => void) | undefined;
    fetchAccountCollection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInitialization = resolve;
        }),
    );
    useCollectionStore.setState({ accountId: null, quantities: {}, syncedQuantities: {} });

    const initialization = useCollectionStore.getState().initialize("acct-1");
    const merge = useCollectionStore.getState().mergeQuantities({ counterspell: 2 });
    await vi.waitFor(() => expect(fetchAccountCollection).toHaveBeenCalledTimes(1));
    account.id = "acct-2";
    useCollectionStore.setState({ accountId: "acct-2", quantities: {}, syncedQuantities: {} });
    finishInitialization?.({ version: 3, cards: [{ cardKey: "sol ring", quantity: 1 }] });

    await initialization;
    await expect(merge).rejects.toThrow("account changed");
    expect(saveAccountCollection).not.toHaveBeenCalled();
    expect(useCollectionStore.getState().quantities).toEqual({});
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("blocks edits until the first account inventory is known", async () => {
    useCollectionStore.setState({ accountLoaded: false });
    fetchAccountCollection.mockRejectedValueOnce(new Error("unavailable"));
    await useCollectionStore.getState().initialize("acct-1");

    expect(useCollectionStore.getState()).toMatchObject({
      accountLoaded: false,
      loading: false,
      loadError: "transient",
      pendingSync: false,
    });
    await expect(
      useCollectionStore.getState().mergeQuantities({ counterspell: 2 }),
    ).rejects.toThrow("Load your collection");
    expect(saveAccountCollection).not.toHaveBeenCalled();
  });

  it("keeps fetched cards visible if uploading pending changes fails on login", async () => {
    useCollectionStore.setState({ accountId: null, accountLoaded: false });
    localStorage.setItem(
      "manabrew-pending-account-collection",
      JSON.stringify({ "acct-1": { quantities: { counterspell: 2 }, syncedQuantities: {} } }),
    );
    fetchAccountCollection.mockResolvedValue({
      version: 3,
      cards: [{ cardKey: "sol ring", quantity: 1 }],
    });
    saveAccountCollection.mockRejectedValue(new HubRequestError(503, "unavailable"));
    await useCollectionStore.getState().initialize("acct-1");

    expect(useCollectionStore.getState()).toMatchObject({
      accountLoaded: true,
      loading: false,
      loadError: null,
      pendingSync: true,
      syncError: "transient",
      quantities: { "sol ring": 1, counterspell: 2 },
    });
  });

  it("does not apply an import when device storage cannot keep it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });

    await expect(
      useCollectionStore.getState().mergeQuantities({ counterspell: 2 }),
    ).rejects.toThrow("Storage full");
    expect(useCollectionStore.getState()).toMatchObject({ quantities: {}, pendingSync: false });
    expect(saveAccountCollection).not.toHaveBeenCalled();
  });

  it("checks the server after losing a delete response without replaying it", async () => {
    useCollectionStore.setState({
      version: 2,
      quantities: { counterspell: 2 },
      syncedQuantities: { counterspell: 2 },
    });
    saveAccountCollection.mockRejectedValue(new Error("connection lost"));
    fetchAccountCollection.mockResolvedValue({ version: 3, cards: [] });
    await useCollectionStore.getState().replaceQuantities({});

    expect(useCollectionStore.getState()).toMatchObject({ version: 3, quantities: {} });
    expect(saveAccountCollection).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("shows the latest inventory instead of replaying a conflicting replacement", async () => {
    saveAccountCollection.mockRejectedValue(new HubRequestError(409, "conflict"));
    fetchAccountCollection.mockResolvedValue({
      version: 2,
      cards: [{ cardKey: "sol ring", quantity: 3 }],
    });

    await expect(
      useCollectionStore.getState().replaceQuantities({ counterspell: 4 }),
    ).rejects.toThrow("changed on another device");
    expect(useCollectionStore.getState()).toMatchObject({
      version: 2,
      quantities: { "sol ring": 3 },
    });
    expect(saveAccountCollection).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("manabrew-pending-account-collection")).toBeNull();
  });

  it("does not replace the collection using a confirmation from before a local edit", async () => {
    saveAccountCollection.mockResolvedValue({ version: 1, cards: [] });
    await useCollectionStore.getState().setQuantity("counterspell", 2);

    await expect(useCollectionStore.getState().replaceQuantities({}, "acct-1", 0)).rejects.toThrow(
      "Your collection changed",
    );
    expect(saveAccountCollection).toHaveBeenCalledTimes(1);
    expect(useCollectionStore.getState().quantities).toEqual({ counterspell: 2 });
  });
});
