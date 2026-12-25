import { randomBytes } from "node:crypto";
import type { PlayerDeckInfo } from "../../../src/protocol/lobby/index.ts";
import type { PromptOutput } from "../../../src/protocol/index.ts";
import type { RelayRoomInfo, ServerMessage } from "./relay/messages.ts";
import type { RelayClient } from "./relay/relayClient.ts";
import type { SeatSession, SeatSessionOptions } from "./seatSession.ts";
import type { OpenTable } from "./tables.ts";

const PLAYER_SLOT = "player-0";
const SEATS = 2;
const START_TIMEOUT_MS = 300_000;
const LINGER_MS = 120_000;

export type RoomSession = Pick<SeatSession, "start" | "respond" | "concede" | "leave">;

export interface RoomDeps {
  relayPassword: string;
  proxyUrl: string;
  host: string;
  port: number;
  createRelay: () => RelayClient;
  createSession: (options: SeatSessionOptions) => RoomSession;
  onClosed: () => void;
}

export class TableRoom {
  private readonly table: OpenTable;
  private readonly deps: RoomDeps;
  private readonly relay: RelayClient;
  private session: RoomSession | null = null;
  private player: string | null = null;
  private gameId: string | null = null;
  private playing = false;
  private lingerTimer: ReturnType<typeof setTimeout> | undefined;
  private closing: Promise<void> | null = null;

  constructor(table: OpenTable, deps: RoomDeps) {
    this.table = table;
    this.deps = deps;
    this.relay = deps.createRelay();
  }

  get busy(): boolean {
    return this.player !== null;
  }

  async open(): Promise<void> {
    const { table, deps, relay } = this;
    relay.onMessage((message) => {
      try {
        this.handle(message);
      } catch {
        void this.close();
      }
    });
    relay.onClose(() => void this.close());
    try {
      await relay.authenticate({
        username: `xmage-${randomBytes(4).toString("hex")}`,
        password: deps.relayPassword,
      });
      await relay.createRoom({
        roomName: table.name,
        format: table.format,
        hostedBy: `XMage, ${deps.host}`,
      });
      relay.setExternalSeats([{ seat_index: table.ownerSeat, name: table.owner }]);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  close(): Promise<void> {
    this.closing ??= this.shutDown();
    return this.closing;
  }

  private async shutDown(): Promise<void> {
    clearTimeout(this.lingerTimer);
    await this.session?.leave();
    if (this.gameId) this.relay.endGame(this.gameId);
    this.relay.close();
    this.deps.onClosed();
  }

  private handle(message: ServerMessage): void {
    if (this.closing) return;
    switch (message.type) {
      case "RoomUpdate":
        if (this.wasReset(message.room)) void this.close();
        return;
      case "GameStarted":
        this.startGame(message.game_id, message.player_decks);
        return;
      case "StateUpdate":
        this.handleEnvelope(message.from_player, message.state);
        return;
      case "PlayerLeft":
        if (this.busy && message.username === this.player) void this.close();
        return;
      case "GameAborted":
        void this.close();
        return;
    }
  }

  private wasReset(room: RelayRoomInfo): boolean {
    if (this.busy || room.status !== "Lobby" || room.players.length > 0) return false;
    return room.format !== this.table.format || room.max_players !== SEATS;
  }

  private startGame(gameId: string, decks: PlayerDeckInfo[]): void {
    const { table, deps, relay } = this;
    if (this.busy || decks.length === 0) return;
    const username = decks[0].username;
    this.player = username;
    this.gameId = gameId;
    if (decks.length > 1) {
      for (const deck of decks) {
        relay.sendFatal(deck.username, "Only one player can join an XMage table from here", true);
      }
      this.linger();
      return;
    }
    this.playing = true;
    const session = deps.createSession({
      proxyUrl: deps.proxyUrl,
      host: deps.host,
      port: deps.port,
      username,
      table,
      deck: decks[0].deck,
      startTimeoutMs: START_TIMEOUT_MS,
      events: {
        state: (view) => relay.sendState(username, PLAYER_SLOT, view),
        prompt: (prompt) => relay.sendPrompt(username, PLAYER_SLOT, prompt),
        ended: (outcome) => {
          relay.finish(gameId, outcome);
          this.linger();
        },
        notice: (text) => relay.chat(text),
        failed: (reason, expected) => {
          relay.sendFatal(username, reason, expected);
          this.linger();
        },
      },
    });
    this.session = session;
    void session.start().then(() => {
      if (this.playing && !this.closing) {
        relay.chat(`You are at ${table.owner}'s table. The match begins when they start it.`);
      }
    });
  }

  private linger(): void {
    this.playing = false;
    this.lingerTimer = setTimeout(() => void this.close(), LINGER_MS);
  }

  private handleEnvelope(sender: string, envelope: Record<string, unknown>): void {
    const { session } = this;
    if (!session || !this.playing) return;
    if (sender !== this.player || envelope.fromPlayer !== PLAYER_SLOT) return;
    if (envelope.kind === "response") {
      session
        .respond(Number(envelope.promptId), envelope.action as PromptOutput)
        .catch(() => undefined);
      return;
    }
    const directive = envelope.directive as { type?: string } | undefined;
    if (envelope.kind === "directive" && directive?.type === "concede") {
      session.concede().catch(() => undefined);
    }
  }
}
