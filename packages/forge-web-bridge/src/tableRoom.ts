import { randomBytes } from "node:crypto";
import type { PlayerDeckInfo } from "../../../src/protocol/lobby/index.ts";
import type { PromptOutput } from "../../../src/protocol/index.ts";
import type { ServerMessage } from "../../xmage-bridge/src/relay/messages.ts";
import { RelayClient } from "../../xmage-bridge/src/relay/relayClient.ts";
import type { ForgeWebAddress } from "./forgeweb/invite.ts";
import { SeatSession } from "./seatSession.ts";

const PLAYER_SLOT = "player-0";
const HOST_SEAT = 0;
const START_TIMEOUT_MS = 300_000;
const LINGER_MS = 120_000;

export interface RoomOptions {
  relayUrl: string;
  relayPassword: string;
  address: ForgeWebAddress;
  hostName: string;
  onClosed: () => void;
}

export class TableRoom {
  private readonly options: RoomOptions;
  private readonly relay: RelayClient;
  private session: SeatSession | null = null;
  private player: string | null = null;
  private gameId: string | null = null;
  private playing = false;
  private lingerTimer: ReturnType<typeof setTimeout> | undefined;
  private closing = false;

  constructor(options: RoomOptions) {
    this.options = options;
    this.relay = new RelayClient(options.relayUrl, undefined, "ForgeWeb");
  }

  get busy(): boolean {
    return this.player !== null;
  }

  async open(): Promise<void> {
    const { relay, options } = this;
    relay.onMessage((message) => this.handle(message));
    relay.onClose(() => this.close());
    await relay.authenticate({
      username: `forgeweb-${randomBytes(4).toString("hex")}`,
      password: options.relayPassword,
    });
    await relay.createRoom({
      roomName: `${options.hostName}'s table`,
      format: "Vintage",
      hostedBy: `Forge Web, ${options.address.host}`,
    });
    relay.setExternalSeats([{ seat_index: HOST_SEAT, name: options.hostName }]);
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    clearTimeout(this.lingerTimer);
    this.session?.leave();
    if (this.gameId && this.playing) this.relay.endGame(this.gameId);
    this.relay.close();
    this.options.onClosed();
  }

  private handle(message: ServerMessage): void {
    if (this.closing) return;
    switch (message.type) {
      case "GameStarted":
        this.startGame(message.game_id, message.player_decks);
        return;
      case "StateUpdate":
        this.handleEnvelope(message.from_player, message.state);
        return;
      case "PlayerLeft":
        if (message.username === this.player) this.close();
        return;
      case "GameAborted":
        this.close();
        return;
    }
  }

  private startGame(gameId: string, decks: PlayerDeckInfo[]): void {
    const { relay, options } = this;
    if (this.busy || decks.length !== 1) {
      for (const deck of decks)
        relay.sendFatal(
          deck.username,
          "Only one player can join a Forge Web table from here",
          true,
        );
      this.linger();
      return;
    }
    const username = decks[0].username;
    this.player = username;
    this.gameId = gameId;
    this.playing = true;
    this.session = new SeatSession({
      address: options.address,
      name: username,
      deck: decks[0].deck,
      gameId,
      startTimeoutMs: START_TIMEOUT_MS,
      events: {
        state: (view) => relay.sendState(username, PLAYER_SLOT, view),
        prompt: (prompt) => relay.sendPrompt(username, PLAYER_SLOT, prompt),
        ended: (outcome) => {
          relay.finish(gameId, outcome);
          this.linger();
        },
        failed: (reason, expected) => {
          relay.sendFatal(username, reason, expected);
          this.linger();
        },
        notice: (text) => relay.chat(text),
      },
    });
    void this.session.start();
  }

  private linger(): void {
    this.playing = false;
    clearTimeout(this.lingerTimer);
    this.lingerTimer = setTimeout(() => this.close(), LINGER_MS);
  }

  private handleEnvelope(sender: string, envelope: Record<string, unknown>): void {
    const { session } = this;
    if (!session || !this.playing || sender !== this.player || envelope.fromPlayer !== PLAYER_SLOT)
      return;
    if (envelope.kind === "response") {
      session.respond(Number(envelope.promptId), envelope.action as PromptOutput);
      return;
    }
    const directive = envelope.directive as { type?: string } | undefined;
    if (envelope.kind === "directive" && directive?.type === "concede") session.concede();
  }
}
