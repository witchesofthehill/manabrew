import { randomBytes } from "node:crypto";
import type { PlayerDeckInfo } from "../../../src/protocol/lobby/index.ts";
import type { PromptOutput } from "../../../src/protocol/index.ts";
import type {
  ExternalSeat,
  GameOutcomeReport,
  RelayRoomInfo,
  ServerMessage,
} from "./relay/messages.ts";
import type { RelayClient } from "./relay/relayClient.ts";
import { SeatSlots } from "./seatIds.ts";
import type { SeatSession, SeatSessionOptions } from "./seatSession.ts";
import type { OpenTable } from "./tables.ts";

const DUEL_START_TIMEOUT_MS = 5 * 60_000;
const POD_START_TIMEOUT_MS = 20 * 60_000;
const LINGER_MS = 120_000;

export type RoomSession = Pick<SeatSession, "start" | "respond" | "concede" | "leave" | "resend">;

export type RoomSessionOptions = Omit<SeatSessionOptions, "limit">;

export interface RoomDeps {
  relayPassword: string;
  proxyUrl: string;
  host: string;
  port: number;
  createRelay: () => RelayClient;
  createSession: (options: RoomSessionOptions) => RoomSession;
  onClosed: () => void;
}

interface SeatedPlayer {
  slot: string;
  alias: () => string | undefined;
  session: RoomSession;
  playing: boolean;
}

export class TableRoom {
  private table: OpenTable;
  private readonly deps: RoomDeps;
  private readonly relay: RelayClient;
  private readonly players = new Map<string, SeatedPlayer>();
  private room: RelayRoomInfo | null = null;
  private outcome: GameOutcomeReport | null = null;
  private gameId: string | null = null;
  private lingerTimer: ReturnType<typeof setTimeout> | undefined;
  private closing: Promise<void> | null = null;

  constructor(table: OpenTable, deps: RoomDeps) {
    this.table = table;
    this.deps = deps;
    this.relay = deps.createRelay();
  }

  get busy(): boolean {
    return this.gameId !== null;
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
    relay.onResume(() => {
      for (const { session, playing } of this.players.values()) if (playing) session.resend();
    });
    try {
      await relay.authenticate({
        username: `xmage-${randomBytes(4).toString("hex")}`,
        password: deps.relayPassword,
      });
      await relay.createRoom({
        roomName: table.name,
        format: table.format,
        maxPlayers: table.size,
        hostedBy: `XMage, ${deps.host}`,
      });
      relay.setExternalSeats(this.externalSeats());
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  update(table: OpenTable): void {
    this.table = table;
    this.syncSeats();
  }

  /** Whether the seats XMage lists include all of ours, so the free ones are really free. */
  allSeated({ seats }: OpenTable): boolean {
    return [...this.players.values()].every(
      ({ alias, playing }) => !playing || seats.some(({ name }) => name === alias()),
    );
  }

  close(): Promise<void> {
    this.closing ??= this.shutDown();
    return this.closing;
  }

  private async shutDown(): Promise<void> {
    clearTimeout(this.lingerTimer);
    await Promise.all([...this.players.values()].map(({ session }) => session.leave()));
    if (this.gameId) this.relay.endGame(this.gameId);
    this.relay.close();
    this.deps.onClosed();
  }

  private handle(message: ServerMessage): void {
    if (this.closing) return;
    switch (message.type) {
      case "RoomUpdate":
        this.room = message.room;
        if (this.wasReset(message.room)) void this.close();
        else this.syncSeats();
        return;
      case "GameStarted":
        this.startGame(message.game_id, message.player_order, message.player_decks);
        return;
      case "StateUpdate":
        this.handleEnvelope(message.from_player, message.state);
        return;
      case "PlayerLeft":
        this.playerLeft(message.username);
        return;
      case "GameAborted":
        void this.close();
        return;
    }
  }

  private wasReset(room: RelayRoomInfo): boolean {
    if (this.busy || room.status !== "Lobby" || room.players.length > 0) return false;
    return room.format !== this.table.format || room.max_players !== this.table.size;
  }

  /** XMage and the relay seat people independently, so a seat may already be held on our side. */
  private externalSeats(): ExternalSeat[] {
    const taken = new Set(this.room?.players.map(({ seat_index }) => seat_index));
    const { seats, size } = this.table;
    const clashes = seats.filter(({ seat_index }) => taken.has(seat_index));
    for (const { seat_index } of seats) taken.add(seat_index);
    const free = Array.from({ length: size }, (_, index) => index).filter((i) => !taken.has(i));
    return seats.map((seat) =>
      clashes.includes(seat) ? { ...seat, seat_index: free.shift() ?? seat.seat_index } : seat,
    );
  }

  private syncSeats(): void {
    if (this.busy || this.closing || this.room?.status !== "Lobby") return;
    const seats = this.externalSeats();
    const key = (entries: ExternalSeat[] = []) =>
      JSON.stringify(entries.map(({ seat_index, name }) => [seat_index, name]));
    if (key(seats) !== key(this.room.external_seats)) this.relay.setExternalSeats(seats);
  }

  private startGame(gameId: string, order: string[], decks: PlayerDeckInfo[]): void {
    if (this.busy || decks.length === 0) return;
    this.gameId = gameId;
    this.relay.surviveDrops();
    const ours = new Set(decks.map(({ username }) => username));
    const slots = new SeatSlots(
      ours.size,
      order.filter((name) => !ours.has(name)),
    );
    const starting = decks.map((entry) =>
      this.sitDown(entry, order.indexOf(entry.username), slots),
    );
    void Promise.all(starting).then(() => {
      if (this.anyonePlaying() && !this.closing) {
        const { owner, size } = this.table;
        const text = `You are at ${owner}'s table. The match begins when they start it.`;
        const invite = " Friends can still join from the lobby while it has free seats.";
        this.relay.chat(size > order.length ? text + invite : text);
      }
    });
  }

  private sitDown(
    { username, deck }: PlayerDeckInfo,
    slot: number,
    slots: SeatSlots,
  ): Promise<void> {
    const { table, deps, relay } = this;
    const name = `player-${slot}`;
    const session = deps.createSession({
      proxyUrl: deps.proxyUrl,
      host: deps.host,
      port: deps.port,
      username,
      slot,
      slots,
      table,
      deck,
      startTimeoutMs: table.size > 2 ? POD_START_TIMEOUT_MS : DUEL_START_TIMEOUT_MS,
      events: {
        state: (view) => relay.sendState(username, name, view),
        prompt: (prompt) => relay.sendPrompt(username, name, prompt),
        ended: (outcome) => {
          this.record(outcome);
          this.stopPlaying(username);
        },
        notice: (text) => relay.chat(text),
        failed: (reason, expected) => {
          relay.sendFatal(username, reason, expected);
          this.stopPlaying(username);
        },
      },
    });
    const alias = () => slots.nameAt(slot);
    this.players.set(username, { slot: name, alias, session, playing: true });
    return session.start();
  }

  private record(outcome: GameOutcomeReport): void {
    const conceded = [...(this.outcome?.conceded_slots ?? []), ...(outcome.conceded_slots ?? [])];
    this.outcome = {
      ...this.outcome,
      ...outcome,
      ...(conceded.length > 0 ? { conceded_slots: conceded } : {}),
    };
  }

  private anyonePlaying(): boolean {
    return [...this.players.values()].some(({ playing }) => playing);
  }

  private stopPlaying(username: string): void {
    const player = this.players.get(username);
    if (!player?.playing) return;
    player.playing = false;
    this.settle();
  }

  private settle(): void {
    if (this.anyonePlaying() || this.lingerTimer || !this.gameId) return;
    if (this.outcome) this.relay.finish(this.gameId, this.outcome);
    this.lingerTimer = setTimeout(() => void this.close(), LINGER_MS);
  }

  private playerLeft(username: string): void {
    const player = this.players.get(username);
    if (!player) return;
    if (this.players.size === 1) {
      void this.close();
      return;
    }
    this.players.delete(username);
    void player.session.leave();
    this.settle();
  }

  private handleEnvelope(sender: string, envelope: Record<string, unknown>): void {
    const player = this.players.get(sender);
    if (!player?.playing || envelope.fromPlayer !== player.slot) return;
    const { session } = player;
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
