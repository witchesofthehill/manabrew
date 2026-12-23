import type { Deck, GameViewDto, Prompt, PromptOutput } from "../../../src/protocol/index.ts";
import { ForgeWebConnection } from "./forgeweb/connection.ts";
import { toDeckText } from "./forgeweb/deckText.ts";
import { GameState, refKeys } from "./forgeweb/gameState.ts";
import type { ForgeWebAddress } from "./forgeweb/invite.ts";
import type { LobbyTable, ToBrowser } from "./forgeweb/messages.ts";
import { projectGame, SeatIdMap } from "./forgeweb/projection.ts";
import { PromptTranslator } from "./forgeweb/prompts.ts";
import type { GameOutcomeReport } from "../../xmage-bridge/src/relay/messages.ts";

const DECK_ID = "manabrew";
const DECK_KEY = `device:${DECK_ID}`;
const PLAYER_SLOT = "player-0";
const OWNER_SLOT = "player-1";
const SEAT_TIMEOUT_MS = 15_000;

export interface SeatEvents {
  state(view: GameViewDto): void;
  prompt(prompt: Prompt): void;
  ended(outcome: GameOutcomeReport): void;
  failed(reason: string, expected: boolean): void;
  notice(text: string): void;
}

export interface SeatSessionOptions {
  address: ForgeWebAddress;
  name: string;
  deck: Deck;
  gameId: string;
  startTimeoutMs: number;
  events: SeatEvents;
}

export class SeatSession {
  private readonly options: SeatSessionOptions;
  private readonly connection: ForgeWebConnection;
  private readonly state = new GameState();
  private readonly translator: PromptTranslator;
  private ids: SeatIdMap | null = null;
  private deckSent = false;
  private readied = false;
  private deckChosen = false;
  private seatIndex: number | null = null;
  private playing = false;
  private conceded = false;
  private done = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: SeatSessionOptions) {
    this.options = options;
    this.connection = new ForgeWebConnection(options.address);
    this.translator = new PromptTranslator({
      state: this.state,
      ids: () => this.seatIds(),
      send: (command) => this.connection.send(command),
      emit: (prompt) => options.events.prompt(prompt),
      unsupported: (what) => options.events.notice(`The bridge cannot show ${what} yet.`),
      notice: (text) => options.events.notice(text),
    });
  }

  async start(): Promise<void> {
    try {
      const hello = await this.connection.connect();
      this.connection.onMessage((message) => this.handle(message));
      this.connection.onClose(() => this.fail("Lost the connection to Forge Web", false));
      if (!hello.networked) throw new Error("This Forge Web server has no table open");
      this.connection.send({ t: "setName", name: this.options.name, avatar: null, sleeve: null });
      this.timer = setTimeout(
        () => this.fail("Forge Web did not give you a seat", false),
        SEAT_TIMEOUT_MS,
      );
    } catch (error) {
      this.fail(error instanceof Error ? error.message : "Could not reach Forge Web", false);
    }
  }

  respond(promptId: number, output: PromptOutput): void {
    if (!this.done) this.translator.respond(promptId, output);
  }

  concede(): void {
    if (!this.playing || this.done) return;
    this.conceded = true;
    this.connection.send({ t: "concede" });
  }

  leave(): void {
    if (this.done) return;
    this.done = true;
    this.shutDown();
  }

  private handle(message: ToBrowser): void {
    if (this.done) return;
    switch (message.t) {
      case "lobby":
        this.handleLobby(message.table);
        return;
      case "nameTaken":
        this.fail("Forge Web already has a player with your name", true);
        return;
      case "decks":
        this.handleDecks(message.decks.map((deck) => deck.key));
        return;
      case "error":
        this.options.events.notice(message.message);
        return;
      case "state":
        this.enterGame();
        this.state.apply(message);
        this.translator.handle(message);
        this.options.events.state(this.view());
        this.checkGameOver();
        return;
      case "gameOver":
        this.endGame();
        return;
      case "hello":
        if (this.playing && message.screen !== "playing") this.leftGame();
        return;
      default:
        if (this.playing || message.t === "playable") this.translator.handle(message);
    }
  }

  private handleLobby(table: LobbyTable | null): void {
    if (this.playing) return;
    if (!table) {
      if (this.readied) this.fail("The host closed the Forge Web table", true);
      return;
    }
    const seat = table.seats[table.mySeat];
    if (!seat?.mine) return;
    if (!this.deckSent) {
      this.deckSent = true;
      clearTimeout(this.timer);
      this.seatIndex = table.mySeat;
      this.connection.send({
        t: "deviceDecks",
        decks: [{ id: DECK_ID, text: toDeckText(this.options.deck), format: null }],
      });
      return;
    }
    if (seat.problem) {
      this.fail(`Forge Web refused your deck: ${seat.problem}`, true);
      return;
    }
    if (!this.readied && seat.deck === DECK_KEY) {
      this.readied = true;
      this.connection.send({ t: "ready", ready: true });
      this.options.events.notice(
        "You are seated at the Forge Web table. The game begins when the host starts it.",
      );
      this.timer = setTimeout(
        () => this.fail("The host did not start the game in time", true),
        this.options.startTimeoutMs,
      );
    }
  }

  private handleDecks(keys: string[]): void {
    if (this.deckChosen || this.seatIndex === null || !keys.includes(DECK_KEY)) return;
    this.deckChosen = true;
    this.connection.send({ t: "setSeat", index: this.seatIndex, deck: DECK_KEY });
  }

  private enterGame(): void {
    if (this.playing) return;
    this.playing = true;
    clearTimeout(this.timer);
  }

  private seatIds(): SeatIdMap {
    if (!this.ids) {
      const players = refKeys(this.state.game()?.Players);
      this.ids = new SeatIdMap(this.state.localPlayers[0] ?? players[0] ?? 0, players);
    }
    return this.ids;
  }

  private view(): GameViewDto {
    return projectGame(this.state, this.seatIds(), this.options.gameId);
  }

  private leftGame(): void {
    if (this.state.game()?.GameOver === true) this.endGame();
    else this.fail("The game ended because the host left the Forge Web table", true);
  }

  private checkGameOver(): void {
    if (this.state.game()?.GameOver === true) this.endGame();
  }

  private endGame(): void {
    if (this.done || !this.playing) return;
    this.done = true;
    const ids = this.seatIds();
    const players = refKeys(this.state.game()?.Players);
    const winner = players.find(
      (key) =>
        this.state.get(key)?.HasLost !== true &&
        players.some((other) => this.state.get(other)?.HasLost === true),
    );
    const winnerSlot =
      winner === undefined
        ? undefined
        : ids.player(winner) === PLAYER_SLOT
          ? PLAYER_SLOT
          : OWNER_SLOT;
    const view = this.view();
    this.options.events.state({ ...view, gameOver: true, winnerId: winnerSlot ?? null });
    this.options.events.ended({
      game_over: true,
      ...(winnerSlot ? { winner_slot: winnerSlot } : {}),
      ...(this.conceded ? { conceded_slots: [PLAYER_SLOT] } : {}),
      turns: view.turn,
    });
    this.shutDown();
  }

  private fail(reason: string, expected: boolean): void {
    if (this.done) return;
    this.done = true;
    this.options.events.failed(reason, expected);
    this.shutDown();
  }

  private shutDown(): void {
    clearTimeout(this.timer);
    this.translator.stop();
    if (this.connection.open) this.connection.send({ t: "leave" });
    this.connection.close();
  }
}
