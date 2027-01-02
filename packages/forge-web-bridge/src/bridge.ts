import { ForgeWebConnection } from "./forgeweb/connection.ts";
import type { ForgeWebAddress } from "./forgeweb/invite.ts";
import type { ToBrowser } from "./forgeweb/messages.ts";
import { TableRoom } from "./tableRoom.ts";

const FIRST_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 30_000;
const RELIST_MS = 5_000;

export interface BridgeConfig {
  relayUrl: string;
  relayPassword: string;
  address: ForgeWebAddress;
}

export class Bridge {
  private readonly config: BridgeConfig;
  private watcher: ForgeWebConnection | null = null;
  private room: TableRoom | null = null;
  private presence: Extract<ToBrowser, { t: "presence" }> | null = null;
  private opening = false;
  private reconnectMs = FIRST_RECONNECT_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private relistTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(config: BridgeConfig) {
    this.config = config;
  }

  async start(): Promise<void> {
    await this.watch();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.relistTimer);
    this.room?.close();
    this.watcher?.close();
  }

  private async watch(): Promise<void> {
    const watcher = new ForgeWebConnection(this.config.address);
    this.watcher = watcher;
    try {
      const { protocol } = await watcher.connect();
      log(`Forge Web protocol ${protocol}`);
    } catch (error) {
      log(`Forge Web unreachable: ${error instanceof Error ? error.message : error}`);
      this.retry();
      return;
    }
    this.reconnectMs = FIRST_RECONNECT_MS;
    log(`Watching Forge Web at ${this.config.address.host}`);
    watcher.onMessage((message) => this.handle(message));
    watcher.onClose(() => {
      log("Lost Forge Web");
      this.presence = null;
      if (this.room && !this.room.busy) this.room.close();
      this.retry();
    });
  }

  private retry(): void {
    if (this.stopped) return;
    this.reconnectTimer = setTimeout(() => void this.watch(), this.reconnectMs);
    this.reconnectMs = Math.min(this.reconnectMs * 2, MAX_RECONNECT_MS);
  }

  private handle(message: ToBrowser): void {
    if (message.t !== "presence") return;
    this.presence = message;
    this.sync();
  }

  private sync(): void {
    if (this.stopped || !this.presence) return;
    const host = this.presence.people.find((person) => person.host && person.doing === "table");
    if (host && !this.room && !this.opening) void this.openRoom(host.name);
    if (!host && this.room && !this.room.busy) this.room.close();
  }

  private async openRoom(hostName: string): Promise<void> {
    this.opening = true;
    const room = new TableRoom({
      relayUrl: this.config.relayUrl,
      relayPassword: this.config.relayPassword,
      address: this.config.address,
      hostName,
      onClosed: () => {
        if (this.room === room) this.room = null;
        log(`Closed the room for ${hostName}'s table`);
        this.sync();
      },
    });
    try {
      await room.open();
      this.room = room;
      log(`Listed ${hostName}'s table`);
    } catch (error) {
      log(`Could not list the table: ${error instanceof Error ? error.message : error}`);
      room.close();
      clearTimeout(this.relistTimer);
      this.relistTimer = setTimeout(() => this.sync(), RELIST_MS);
    } finally {
      this.opening = false;
    }
  }
}

function log(message: string): void {
  console.log(`${new Date().toISOString()} ${message}`);
}
