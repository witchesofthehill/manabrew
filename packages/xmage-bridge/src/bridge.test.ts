import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bridge, type BridgeRoom } from "./bridge.ts";
import type { SeatLimit } from "./seatLimit.ts";
import type { OpenTable } from "./tables.ts";
import type { XmageConnection, XmageLobbyFrame, XmageLogin } from "./xmage/xmageConnection.ts";

const lobby = JSON.parse(
  readFileSync(new URL("./__fixtures__/lobby.json", import.meta.url), "utf8"),
) as { tables: Array<{ tableId: string; tableName: string }> };
const plain = lobby.tables.find((table) => table.tableName === "T mbPlain") as object;
const table = (tableId: string) => ({ ...plain, tableId });
const CONFIG = {
  relayUrl: "ws://relay",
  relayPassword: "forge",
  proxyUrl: "ws://proxy",
  xmageHost: "beta.xmage.today",
  xmagePort: 17171,
  maxRooms: 3,
  maxPlayers: 2,
};

class FakeWatcher {
  logins: XmageLogin[] = [];
  refuse = false;
  closed = false;
  actions: string[] = [];
  private lobby = new Set<(frame: XmageLobbyFrame) => void>();
  private lost = new Set<() => void>();
  private links = new Set<(state: string) => void>();
  async connect(login: XmageLogin) {
    this.logins.push(login);
    if (this.refuse) throw new Error("down");
    return {};
  }
  async request(action: string) {
    this.actions.push(action);
  }
  onLobby(handler: (frame: XmageLobbyFrame) => void) {
    this.lobby.add(handler);
  }
  onDisconnect(handler: () => void) {
    this.lost.add(handler);
  }
  onLink(handler: (state: string) => void) {
    this.links.add(handler);
  }
  close() {
    this.closed = true;
  }
  show(...tables: unknown[]) {
    for (const handler of this.lobby) handler({ tables });
  }
  drop() {
    for (const handler of this.lost) handler();
  }
  link(state: string) {
    for (const handler of this.links) handler(state);
  }
}

class FakeRoom implements BridgeRoom {
  busy = false;
  seated = false;
  closed = false;
  table: OpenTable;
  private readonly onClosed: () => void;
  private readonly refuse: boolean;
  constructor(openTable: OpenTable, onClosed: () => void, refuse: boolean) {
    this.table = openTable;
    this.onClosed = onClosed;
    this.refuse = refuse;
  }
  update(openTable: OpenTable) {
    this.table = openTable;
  }
  allSeated() {
    return this.seated;
  }
  async open() {
    if (!this.refuse) return;
    await this.close();
    throw new Error("relay said no");
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.onClosed();
  }
}

async function setup() {
  const watchers: FakeWatcher[] = [];
  const rooms: FakeRoom[] = [];
  const limits: SeatLimit[] = [];
  const refused = new Set<string>();
  const nextRefused = { login: false };
  const bridge = new Bridge(CONFIG, {
    log: () => undefined,
    createWatcher: () => {
      const watcher = new FakeWatcher();
      watcher.refuse = nextRefused.login;
      watchers.push(watcher);
      return watcher as unknown as XmageConnection;
    },
    createRoom: (openTable, limit, onClosed) => {
      limits.push(limit);
      const room = new FakeRoom(openTable, onClosed, refused.has(openTable.tableId));
      rooms.push(room);
      return room;
    },
  });
  await bridge.start();
  const open = () => rooms.filter((room) => !room.closed).map((room) => room.table.tableId);
  return { bridge, watchers, rooms, limits, refused, nextRefused, open };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Bridge", () => {
  it("watches the lobby under a short private name", async () => {
    const { watchers } = await setup();
    expect(watchers[0].logins[0]).toMatchObject({ host: "beta.xmage.today", port: 17171 });
    expect(watchers[0].logins[0].username).toMatch(/^mbwatch_[a-z0-9]{1,6}$/);
    expect(watchers[0].logins[0].sessionSecret?.length).toBeGreaterThanOrEqual(32);
  });

  it("opens a room for a new table and closes it when the table goes", async () => {
    const { watchers, rooms, open } = await setup();
    watchers[0].show(table("a"));
    watchers[0].show(table("a"), table("b"));
    expect(open()).toEqual(["a", "b"]);
    expect(rooms).toHaveLength(2);
    watchers[0].show(table("b"));
    expect(open()).toEqual(["b"]);
  });

  it("tells a room who sits at its table now", async () => {
    const { watchers, rooms } = await setup();
    const pod = (...names: string[]) => ({
      ...table("a"),
      gameType: "Commander Free For All",
      deckType: "Commander",
      seats: Array.from({ length: 4 }, (_, index) => ({
        playerName: names[index] ?? "",
        playerType: "HUMAN",
      })),
    });
    watchers[0].show(pod("Bob"));
    watchers[0].show(pod("Bob", "Cat"));
    expect(rooms).toHaveLength(1);
    expect(rooms[0].table.seats.map((seat) => seat.name)).toEqual(["Bob", "Cat"]);
  });

  it("keeps a room whose table our own player filled", async () => {
    const { watchers, rooms, open } = await setup();
    watchers[0].show(table("a"));
    rooms[0].busy = true;
    watchers[0].show();
    expect(open()).toEqual(["a"]);
  });

  it("lists a table again for friends once our own player shows up at it", async () => {
    const { watchers, rooms, open } = await setup();
    watchers[0].show(table("a"));
    rooms[0].busy = true;
    watchers[0].show(table("a"));
    expect(rooms).toHaveLength(1);
    rooms[0].seated = true;
    watchers[0].show(table("a"));
    watchers[0].show(table("a"));
    expect(open()).toEqual(["a", "a"]);
    watchers[0].show();
    expect(rooms.map((room) => room.closed)).toEqual([false, true]);
  });

  it("never holds more rooms than allowed, busy ones included", async () => {
    const { watchers, rooms, open } = await setup();
    watchers[0].show(table("a"), table("b"), table("c"), table("d"));
    expect(open()).toEqual(["a", "b", "c"]);
    rooms[0].busy = true;
    watchers[0].show(table("b"), table("c"), table("d"));
    expect(open()).toEqual(["a", "b", "c"]);
  });

  it("lists no new tables while every player seat is taken", async () => {
    const { watchers, limits, open } = await setup();
    watchers[0].show(table("a"));
    limits[0].take();
    const giveBack = limits[0].take();
    watchers[0].show(table("a"), table("b"));
    expect(open()).toEqual(["a"]);
    giveBack?.();
    watchers[0].show(table("a"), table("b"));
    expect(open()).toEqual(["a", "b"]);
    expect(limits[1]).toBe(limits[0]);
  });

  it("publishes a waiting table again after its room closed", async () => {
    const { watchers, rooms, open } = await setup();
    watchers[0].show(table("a"));
    await rooms[0].close();
    watchers[0].show(table("a"));
    expect(rooms).toHaveLength(2);
    expect(open()).toEqual(["a"]);
  });

  it("one refused room does not stop the others and is retried later", async () => {
    const { watchers, rooms, refused, open } = await setup();
    refused.add("a");
    watchers[0].show(table("a"), table("b"));
    await vi.advanceTimersByTimeAsync(0);
    expect(open()).toEqual(["b"]);
    watchers[0].show(table("a"), table("b"));
    expect(rooms).toHaveLength(2);
    refused.clear();
    await vi.advanceTimersByTimeAsync(30_000);
    watchers[0].show(table("a"), table("b"));
    expect(open().sort()).toEqual(["a", "b"]);
  });

  it("ignores a frame without tables", async () => {
    const { watchers, open } = await setup();
    watchers[0].show(table("a"));
    for (const handler of (watchers[0] as unknown as { lobby: Set<(f: object) => void> }).lobby) {
      handler({ users: [] });
    }
    expect(open()).toEqual(["a"]);
  });

  it.each([
    ["the proxy socket drops", (watcher: FakeWatcher) => watcher.drop()],
    ["the server link fails", (watcher: FakeWatcher) => watcher.link("failed")],
  ])("reconnects with growing waits when %s, keeping its rooms", async (_reason, lose) => {
    const { watchers, nextRefused, open } = await setup();
    watchers[0].show(table("a"));
    nextRefused.login = true;
    lose(watchers[0]);
    expect(watchers[0].closed).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(watchers).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(watchers).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(watchers).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(watchers).toHaveLength(3);
    nextRefused.login = false;
    await vi.advanceTimersByTimeAsync(60_000);
    const count = watchers.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watchers).toHaveLength(count);
    expect(open()).toEqual(["a"]);
    watchers[count - 1].drop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(watchers).toHaveLength(count + 1);
  });

  it("never waits more than thirty seconds", async () => {
    const { watchers, nextRefused } = await setup();
    nextRefused.login = true;
    watchers[0].drop();
    await vi.advanceTimersByTimeAsync(300_000);
    const count = watchers.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(watchers).toHaveLength(count + 1);
  });

  it("stopping closes every room and the watcher for good", async () => {
    const { bridge, watchers, rooms } = await setup();
    watchers[0].show(table("a"), table("b"));
    rooms[0].busy = true;
    await bridge.stop();
    expect(rooms.every((room) => room.closed)).toBe(true);
    expect(watchers[0].actions).toEqual(["disconnect"]);
    expect(watchers[0].closed).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(watchers).toHaveLength(1);
  });
});
