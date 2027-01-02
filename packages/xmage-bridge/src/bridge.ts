import { randomBytes } from "node:crypto";
import type { BridgeConfig } from "./config.ts";
import { RelayClient } from "./relay/relayClient.ts";
import { SeatLimit } from "./seatLimit.ts";
import { SeatSession } from "./seatSession.ts";
import { TableRoom } from "./tableRoom.ts";
import { eligibleTables, type OpenTable } from "./tables.ts";
import { XmageConnection, type XmageLobbyFrame } from "./xmage/xmageConnection.ts";

const FIRST_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 30_000;
const ROOM_RETRY_MS = 30_000;

export type BridgeRoom = Pick<TableRoom, "open" | "close" | "update" | "busy" | "allSeated">;

export interface BridgeDeps {
  createWatcher: () => XmageConnection;
  createRoom: (table: OpenTable, limit: SeatLimit, onClosed: () => void) => BridgeRoom;
  log: (message: string) => void;
}

export class Bridge {
  private readonly config: BridgeConfig;
  private readonly deps: BridgeDeps;
  private readonly limit: SeatLimit;
  private readonly rooms = new Map<BridgeRoom, string>();
  private readonly retryAt = new Map<string, number>();
  private readonly watcherName = `mbwatch_${randomBytes(3).toString("hex")}`;
  private readonly watcherSecret = randomBytes(24).toString("hex");
  private watcher: XmageConnection | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectMs = FIRST_RECONNECT_MS;
  private stopped = false;

  constructor(config: BridgeConfig, deps: Partial<BridgeDeps> = {}) {
    this.config = config;
    this.limit = new SeatLimit(config.maxPlayers);
    this.deps = {
      createWatcher: () => new XmageConnection(config.proxyUrl),
      createRoom: (table, limit, onClosed) => createTableRoom(config, table, limit, onClosed),
      log: (message) => console.log(`${new Date().toISOString()} ${message}`),
      ...deps,
    };
  }

  async start(): Promise<void> {
    await this.watch();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    const watcher = this.watcher;
    this.watcher = null;
    await Promise.all([...this.rooms.keys()].map((room) => room.close()));
    await watcher?.request("disconnect").catch(() => undefined);
    watcher?.close();
  }

  private async watch(): Promise<void> {
    const { config, deps } = this;
    const watcher = deps.createWatcher();
    this.watcher = watcher;
    watcher.onLobby((frame) => this.sync(frame));
    watcher.onDisconnect(() => this.lose(watcher, "the proxy closed the connection"));
    watcher.onLink((state) => {
      if (state === "failed") this.lose(watcher, "the proxy lost the XMage server");
    });
    try {
      await watcher.connect({
        host: config.xmageHost,
        port: config.xmagePort,
        username: this.watcherName,
        password: "",
        sessionSecret: this.watcherSecret,
      });
      this.reconnectMs = FIRST_RECONNECT_MS;
      deps.log(`watching ${config.xmageHost}:${config.xmagePort}`);
    } catch (error) {
      this.lose(watcher, String(error));
    }
  }

  private lose(watcher: XmageConnection, reason: string): void {
    if (this.watcher !== watcher || this.stopped) return;
    this.watcher = null;
    watcher.close();
    this.deps.log(`lost the XMage lobby (${reason}); retrying in ${this.reconnectMs} ms`);
    this.reconnectTimer = setTimeout(() => void this.watch(), this.reconnectMs);
    this.reconnectMs = Math.min(this.reconnectMs * 2, MAX_RECONNECT_MS);
  }

  private sync(frame: XmageLobbyFrame): void {
    if (this.stopped || !Array.isArray(frame.tables)) return;
    const waiting = eligibleTables(frame.tables, {
      limit: Number.POSITIVE_INFINITY,
      ownNames: new Set([this.watcherName]),
    });
    const waitingIds = new Set(waiting.map((table) => table.tableId));
    for (const [room, tableId] of this.rooms) {
      if (!waitingIds.has(tableId) && !room.busy) void room.close();
    }
    for (const tableId of this.retryAt.keys()) {
      if (!waitingIds.has(tableId)) this.retryAt.delete(tableId);
    }
    for (const table of waiting) {
      const rooms = [...this.rooms].flatMap(([room, id]) => (id === table.tableId ? [room] : []));
      for (const room of rooms) room.update(table);
      // A table our players sat down at is listed again, so their friends can take the free seats.
      if (rooms.some((room) => !room.busy || !room.allSeated(table))) continue;
      if (this.rooms.size >= this.config.maxRooms || this.limit.full) continue;
      if ((this.retryAt.get(table.tableId) ?? 0) > Date.now()) continue;
      this.publish(table);
    }
  }

  private publish(table: OpenTable): void {
    const { tableId } = table;
    const room = this.deps.createRoom(table, this.limit, () => this.rooms.delete(room));
    this.rooms.set(room, tableId);
    room.open().then(
      () => this.deps.log(`published ${tableId} (${table.format})`),
      (error: unknown) => {
        this.retryAt.set(tableId, Date.now() + ROOM_RETRY_MS);
        this.deps.log(`could not publish ${tableId}: ${String(error)}`);
      },
    );
  }
}

function createTableRoom(
  config: BridgeConfig,
  table: OpenTable,
  limit: SeatLimit,
  onClosed: () => void,
): BridgeRoom {
  return new TableRoom(table, {
    relayPassword: config.relayPassword,
    proxyUrl: config.proxyUrl,
    host: config.xmageHost,
    port: config.xmagePort,
    createRelay: () => new RelayClient(config.relayUrl, "Xmage"),
    createSession: (options) => new SeatSession({ ...options, limit }),
    onClosed,
  });
}
