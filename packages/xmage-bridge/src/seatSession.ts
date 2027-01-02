import { randomBytes } from "node:crypto";
import type { Deck, GameViewDto, Prompt, PromptOutput } from "../../../src/protocol/index.ts";
import { xmageAlias } from "./alias.ts";
import type { GameOutcomeReport } from "./relay/messages.ts";
import type { SeatLimit } from "./seatLimit.ts";
import { SeatIds, type SeatSlots } from "./seatIds.ts";
import type { OpenTable } from "./tables.ts";
import {
  XmageConnection,
  XmageError,
  type XmageEvent,
  type XmageLobbyFrame,
} from "./xmage/xmageConnection.ts";
import { withKnownPrintings } from "./xmage/knownPrintings.ts";
import { toProxyDeck } from "./xmage/xmageDeck.ts";
import type { XmageGameView } from "./xmage/xmageProjection.ts";
import { gameViewOf, isRollbackDialog, plainText, PromptTranslator } from "./xmage/xmagePrompts.ts";

const FULL = "The XMage bridge is full. Try again in a few minutes";
const ALIAS_ATTEMPTS = 5;
const GOODBYE_TIMEOUT_MS = 5_000;
const NEXT_GAME_TIMEOUT_MS = 15 * 60_000;
const RESULT_TIMEOUT_MS = 10_000;

export interface SeatEvents {
  state(view: GameViewDto): void;
  prompt(prompt: Prompt): void;
  ended(outcome: GameOutcomeReport): void;
  failed(reason: string, expected: boolean): void;
  notice(text: string): void;
}

export interface SeatSessionOptions {
  proxyUrl: string;
  host: string;
  port: number;
  username: string;
  slot: number;
  slots: SeatSlots;
  table: OpenTable;
  deck: Deck;
  startTimeoutMs: number;
  limit: SeatLimit;
  events: SeatEvents;
  connect?: () => XmageConnection;
}

export class SeatSession {
  private readonly options: SeatSessionOptions;
  private deck: ReturnType<typeof toProxyDeck>;
  private readonly slot: string;
  private connection: XmageConnection | null = null;
  private giveBackSeat: (() => void) | null = null;
  private starting: Promise<void> | null = null;
  private goodbye: Promise<void> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private nextGameTimer: ReturnType<typeof setTimeout> | undefined;
  private resultTimer: ReturnType<typeof setTimeout> | undefined;
  private betweenGames = false;
  private done = false;
  private seated = false;
  private matchOver = false;
  private conceded = false;
  private gameId: string | null = null;
  private translator: PromptTranslator | null = null;
  private promptBase = 0;
  private lastPromptId = 0;
  private ids = new SeatIds({});
  private lastView: GameViewDto | null = null;

  constructor(options: SeatSessionOptions) {
    this.options = options;
    this.deck = toProxyDeck(options.deck);
    this.slot = `player-${options.slot}`;
  }

  start(): Promise<void> {
    this.starting ??= this.sitDown().catch((error: unknown) =>
      this.fail(describe(error), isExpected(error)),
    );
    return this.starting;
  }

  async respond(promptId: number, action: PromptOutput): Promise<void> {
    await this.translator?.respond(promptId - this.promptBase, this.ids.toXmage(action));
  }

  /** Repeats what the player should see now. */
  resend(): void {
    if (this.lastView) this.options.events.state(this.lastView);
    const prompt = this.translator?.current();
    if (prompt) this.sendPrompt(prompt);
  }

  async concede(): Promise<void> {
    if (!this.gameId || this.done) return;
    this.conceded = true;
    await this.connection?.request("sendPlayerAction", { gameId: this.gameId, action: "CONCEDE" });
  }

  async leave(): Promise<void> {
    this.done = true;
    clearTimeout(this.startTimer);
    clearTimeout(this.nextGameTimer);
    clearTimeout(this.resultTimer);
    await this.starting;
    await this.sayGoodbye();
  }

  private async sitDown(): Promise<void> {
    const { table, limit } = this.options;
    this.giveBackSeat = limit.take();
    if (!this.giveBackSeat) throw new XmageError("FULL", FULL);
    const playerName = await this.logIn();
    const connection = this.connection;
    if (this.done || !connection) return;
    this.options.slots.assign(playerName, this.options.slot);
    connection.onEvent((event) => {
      try {
        this.handleEvent(event);
      } catch {
        this.fail("The bridge could not follow this game", false);
      }
    });
    connection.onLobby((frame) => this.handleLobby(frame));
    connection.onDisconnect(() => this.fail("Lost the connection to XMage", false));
    connection.onLink((state) => {
      if (state === "failed") this.fail("Lost the connection to XMage", false);
    });
    this.deck = await withKnownPrintings(connection, this.deck);
    if (this.done) return;
    await connection.request("joinTable", {
      tableId: table.tableId,
      playerName,
      playerType: "HUMAN",
      skill: 1,
      deck: this.deck,
      deckType: table.deckType,
      gameType: table.gameType,
      password: "",
    });
    this.seated = true;
    connection.surviveDrops();
    if (this.done || this.gameId) return;
    this.startTimer = setTimeout(
      () => this.fail(`${table.owner} did not start the match in time`, true),
      this.options.startTimeoutMs,
    );
  }

  private async logIn(): Promise<string> {
    const { host, port, username, proxyUrl } = this.options;
    const sessionSecret = randomBytes(24).toString("hex");
    for (let attempt = 0; attempt < ALIAS_ATTEMPTS && !this.done; attempt++) {
      const alias = xmageAlias(username, attempt);
      const connection = this.options.connect?.() ?? new XmageConnection(proxyUrl);
      try {
        const login = { host, port, username: alias, password: "", sessionSecret };
        const { attached } = await connection.connect(login);
        if (!attached) {
          this.connection = connection;
          return alias;
        }
      } catch (error) {
        if (!isNameTaken(error)) throw error;
      }
      connection.close();
    }
    throw new XmageError("NAME_TAKEN", "XMage already has a player with your name");
  }

  private handleLobby(frame: XmageLobbyFrame): void {
    if (!this.seated || this.gameId || !Array.isArray(frame.tables)) return;
    const { tableId, owner } = this.options.table;
    const listed = frame.tables.some((row) => (row as { tableId?: string })?.tableId === tableId);
    if (!listed) this.fail(`${owner} closed the table`, true);
  }

  private handleEvent(event: XmageEvent): void {
    if (this.done) return;
    const data = (event.data ?? {}) as Record<string, unknown>;
    switch (event.method) {
      case "START_GAME":
        this.enterGame(String(data.gameId ?? event.objectId ?? ""));
        return;
      case "SIDEBOARD":
        this.tell("submitDeck", { tableId: data.currentTableId, deck: this.deck });
        return;
      case "GAME_OVER":
        clearTimeout(this.resultTimer);
        this.resultTimer = setTimeout(
          () => this.fail(`${this.options.table.owner} closed the table`, true),
          RESULT_TIMEOUT_MS,
        );
        return;
      case "GAME_ERROR":
        this.fail("XMage stopped the game because of an error", false);
        return;
      case "END_GAME_INFO":
        this.handleGameEnd(data);
        return;
      case "SHOW_USERMESSAGE":
        if (this.betweenGames && /opponent has quit the match/i.test(JSON.stringify(data))) {
          this.endMatch(this.slot);
        }
        return;
      case "GAME_INFORM_PERSONAL":
        if (data.message) this.options.events.notice(plainText(data.message));
        break;
    }
    if (event.method === "USER_REQUEST_DIALOG" && isRollbackDialog(data)) {
      this.tell("sendPlayerAction", {
        gameId: this.gameId,
        action: "DENY_PERMISSION_TO_ROLLBACK_TURN",
        data: data.relatedUserId,
      });
      return;
    }
    if (!this.translator) return;
    this.learnSeats(gameViewOf(data));
    const { state, prompt } = this.translator.handleEvent({ method: event.method, data });
    if (state) {
      this.lastView = this.ids.toRelay(state);
      this.options.events.state(this.lastView);
    }
    if (prompt) this.sendPrompt(prompt);
  }

  private enterGame(gameId: string): void {
    if (!gameId || gameId === this.gameId || !this.connection) return;
    clearTimeout(this.startTimer);
    clearTimeout(this.nextGameTimer);
    clearTimeout(this.resultTimer);
    this.betweenGames = false;
    this.gameId = gameId;
    this.promptBase = this.lastPromptId;
    this.translator = new PromptTranslator(
      this.connection,
      gameId,
      (prompt) => this.sendPrompt(prompt),
      (text) => this.options.events.notice(text),
    );
    this.connection
      .request("joinGame", { gameId })
      .catch((error: unknown) => this.fail(describe(error), false));
  }

  private learnSeats(view: XmageGameView | undefined): void {
    if (view) this.ids = this.options.slots.idsOf(view.players);
  }

  private sendPrompt(prompt: Prompt): void {
    if (this.done) return;
    this.lastPromptId = this.promptBase + Number(prompt.promptId);
    this.options.events.prompt({
      ...this.ids.toRelay(prompt),
      promptId: String(this.lastPromptId),
    });
  }

  private handleGameEnd(data: Record<string, unknown>): void {
    const match = data.matchView as { endTime?: unknown } | undefined;
    if (!match?.endTime && !/won the match/i.test(String(data.matchInfo ?? ""))) {
      this.awaitNextGame();
      return;
    }
    const lost = /^you lost/i.test(String(data.gameInfo ?? ""));
    const winner = lost ? /^(.+) won the match/i.exec(plainText(data.matchInfo))?.[1] : undefined;
    this.endMatch(data.won === true ? this.slot : this.options.slots.slotOf(winner ?? ""));
  }

  private awaitNextGame(): void {
    this.betweenGames = true;
    this.conceded = false;
    clearTimeout(this.nextGameTimer);
    clearTimeout(this.resultTimer);
    this.nextGameTimer = setTimeout(
      () => this.fail("The next game of the match did not start", false),
      NEXT_GAME_TIMEOUT_MS,
    );
  }

  private endMatch(winner: string | undefined): void {
    clearTimeout(this.nextGameTimer);
    clearTimeout(this.resultTimer);
    this.matchOver = true;
    this.done = true;
    if (this.lastView) {
      this.options.events.state({ ...this.lastView, gameOver: true, winnerId: winner ?? null });
    }
    this.options.events.ended({
      game_over: true,
      ...(winner ? { winner_slot: winner } : {}),
      ...(this.conceded ? { conceded_slots: [this.slot] } : {}),
      ...(this.lastView ? { turns: this.lastView.turn } : {}),
    });
    void this.sayGoodbye();
  }

  private fail(reason: string, expected: boolean): void {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.startTimer);
    clearTimeout(this.nextGameTimer);
    clearTimeout(this.resultTimer);
    this.options.events.failed(reason, expected);
    void this.sayGoodbye();
  }

  private sayGoodbye(): Promise<void> {
    this.goodbye ??= this.release().finally(() => this.giveBackSeat?.());
    return this.goodbye;
  }

  private async release(): Promise<void> {
    const connection = this.connection;
    if (!connection) return;
    const { tableId } = this.options.table;
    if (this.seated && !this.matchOver) {
      const { gameId } = this;
      const goodbye = gameId
        ? connection.request("quitMatch", { gameId })
        : connection.request("leaveTable", { tableId });
      await politely(goodbye);
    }
    await politely(connection.request("disconnect"));
    connection.close();
  }

  private tell(action: string, args: object): void {
    this.connection?.request(action, args).catch(() => undefined);
  }
}

function politely(request: Promise<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, GOODBYE_TIMEOUT_MS);
  });
  return Promise.race([request.catch(() => undefined), timeout]).finally(() => clearTimeout(timer));
}

function isNameTaken(error: unknown): boolean {
  if (!(error instanceof XmageError)) return false;
  return error.code === "PASSWORD" || /already (connected|in use)/i.test(error.message);
}

function isExpected(error: unknown): boolean {
  return (
    error instanceof XmageError && ["INVALID_DECK", "CARD_NOT_FOUND", "FULL"].includes(error.code)
  );
}

function describe(error: unknown): string {
  if (error instanceof XmageError && error.message !== error.code) return error.message;
  return "XMage did not let you join this table";
}
