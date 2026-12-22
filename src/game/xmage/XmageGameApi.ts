import type {
  IEventBus,
  IGameApi,
  RespondParams,
  SendDirectiveParams,
  StartGameParams,
  StartMultiplayerGameParams,
} from "@/platform/types";
import type { DirectiveInput, Prompt } from "@/protocol";
import type { CheckpointDto, GameViewDto, RestoreVoteDto } from "@/protocol/game";
import {
  XmageError,
  type XmageEvent,
  type XmageLinkState,
  type XmageLobbyFrame,
} from "./xmageConnection";
import type { MatchEndSummary, SideboardOffer } from "./xmageConnectModel";
import { toProxyDeck } from "./xmageDeck";
import { isRollbackDialog, parseRollbackTurns, PromptTranslator } from "./xmagePrompts";

export interface XmageApiConnection {
  request<T = unknown>(action: string, args?: object): Promise<T>;
  onEvent(handler: (event: XmageEvent) => void): () => void;
  onLink?(handler: (state: XmageLinkState, reason?: string) => void): () => void;
  onLobby?(handler: (frame: XmageLobbyFrame) => void): () => void;
}

export type XmageSeating =
  | { kind: "ai" }
  | { kind: "join"; tableId: string; gameType: string; deckType: string; password?: string }
  | { kind: "attach"; tableId: string; gameId: string; spectating?: boolean };

export interface XmageGameApiOptions {
  connection: XmageApiConnection;
  username: string;
  events: IEventBus;
  gameType?: string;
  deckType?: string;
  botType?: string;
  startTimeoutMs?: number;
  joinWaitMs?: number;
  onSideboard?: (offer: SideboardOffer | null) => void;
  onMatchInfo?: (summary: MatchEndSummary | null) => void;
  onLinkChange?: (state: XmageLinkState, reason?: string) => void;
}

const DEFAULT_GAME_TYPE = "Two Player Duel";
const DEFAULT_DECK_TYPE = "Constructed - Freeform";
const DEFAULT_BOT_TYPE = "COMPUTER_MAD";
const DEFAULT_START_TIMEOUT_MS = 30000;
const DEFAULT_JOIN_WAIT_MS = 15 * 60 * 1000;

export class XmageGameApi implements IGameApi {
  private readonly connection: XmageApiConnection;
  private readonly username: string;
  private readonly eventBus: IEventBus;
  private readonly gameType: string;
  private readonly deckType: string;
  private readonly botType: string;
  private readonly startTimeoutMs: number;
  private readonly joinWaitMs: number;
  private readonly onSideboard?: (offer: SideboardOffer | null) => void;
  private readonly onMatchInfo?: (summary: MatchEndSummary | null) => void;
  private readonly onLinkChange?: (state: XmageLinkState, reason?: string) => void;
  private tableId: string | null = null;
  private gameId: string | null = null;
  private spectating = false;
  private translator: PromptTranslator | null = null;
  private lastState: GameViewDto | null = null;
  private checkpoints: CheckpointDto[] = [];
  private restoreVote: RestoreVoteDto | null = null;
  private pendingRollbackUserId: string | null = null;
  private nextVoteId = 0;
  private stopListening: (() => void) | null = null;
  private stopLink: (() => void) | null = null;
  private stopLobby: (() => void) | null = null;
  private started: ((gameId: string) => void) | null = null;
  private cancelStart: ((error: XmageError) => void) | null = null;
  private overPromptId = 0;
  private seating: XmageSeating = { kind: "ai" };
  private joinedTableId: string | null = null;

  constructor(options: XmageGameApiOptions) {
    this.connection = options.connection;
    this.username = options.username;
    this.eventBus = options.events;
    this.gameType = options.gameType ?? DEFAULT_GAME_TYPE;
    this.deckType = options.deckType ?? DEFAULT_DECK_TYPE;
    this.botType = options.botType ?? DEFAULT_BOT_TYPE;
    this.startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    this.joinWaitMs = options.joinWaitMs ?? DEFAULT_JOIN_WAIT_MS;
    this.onSideboard = options.onSideboard;
    this.onMatchInfo = options.onMatchInfo;
    this.onLinkChange = options.onLinkChange;
  }

  setSeating(seating: XmageSeating): void {
    this.seating = seating;
  }

  async startGame(params: StartGameParams): Promise<string> {
    this.reset();
    if (this.seating.kind === "attach") return this.attachToGame(this.seating);
    if (this.seating.kind === "join") return this.joinOpenTable(params, this.seating);
    this.stopListening = this.connection.onEvent((event) => this.handleEvent(event));
    this.stopLink =
      this.connection.onLink?.((state, reason) => this.handleLink(state, reason)) ?? null;
    const deck = toProxyDeck(params.deck);
    const botDeck = toProxyDeck(params.opponentDecks?.[0] ?? params.deck);
    const table = { deckType: this.deckType, gameType: this.gameType };
    const offered = await this.connection.request<string[]>("getPlayerTypes");
    const botType = this.pickBotType(offered);
    if (!botType) {
      this.reset();
      throw new XmageError(
        "NO_AI_AVAILABLE",
        "This XMage server has no AI opponents. Pick a server that offers them, such as a local one.",
      );
    }
    try {
      const created = await this.connection.request<{ tableId: string }>("createTable", {
        name: `manabrew-${Date.now() % 1000000}`,
        gameType: this.gameType,
        deckType: this.deckType,
        winsNeeded: 1,
        playerTypes: ["HUMAN", botType],
        password: "",
      });
      this.tableId = created.tableId;
      await this.connection.request("joinTable", {
        tableId: this.tableId,
        playerName: "Computer",
        playerType: botType,
        skill: 2,
        deck: botDeck,
        ...table,
      });
      await this.connection.request("joinTable", {
        tableId: this.tableId,
        playerName: this.username,
        playerType: "HUMAN",
        skill: 1,
        deck,
        ...table,
      });
      const started = this.waitForStart();
      started.catch(() => undefined);
      await this.connection.request("startMatch", { tableId: this.tableId });
      const gameId = await started;
      this.gameId = gameId;
      this.translator = new PromptTranslator(this.connection, gameId, (prompt) =>
        this.bus().emit("game:prompt", prompt),
      );
      await this.connection.request("joinGame", { gameId });
      return gameId;
    } catch (error) {
      await this.discardTable();
      this.reset();
      throw error;
    }
  }

  private async attachToGame(seating: Extract<XmageSeating, { kind: "attach" }>): Promise<string> {
    this.stopListening = this.connection.onEvent((event) => this.handleEvent(event));
    this.stopLink =
      this.connection.onLink?.((state, reason) => this.handleLink(state, reason)) ?? null;
    this.tableId = seating.tableId;
    this.gameId = seating.gameId;
    this.spectating = seating.spectating === true;
    this.translator = new PromptTranslator(this.connection, seating.gameId, (prompt) =>
      this.bus().emit("game:prompt", prompt),
    );
    try {
      if (this.spectating) {
        await this.connection.request("watchGame", { gameId: seating.gameId });
      } else {
        await this.connection.request("joinGame", { gameId: seating.gameId });
      }
      return seating.gameId;
    } catch (error) {
      this.reset();
      throw error;
    }
  }

  private async joinOpenTable(
    params: StartGameParams,
    seating: Extract<XmageSeating, { kind: "join" }>,
  ): Promise<string> {
    this.stopListening = this.connection.onEvent((event) => this.handleEvent(event));
    this.stopLink =
      this.connection.onLink?.((state, reason) => this.handleLink(state, reason)) ?? null;
    this.stopLobby = this.connection.onLobby?.((frame) => this.handleLobby(frame)) ?? null;
    try {
      const started = this.waitForStart(this.joinWaitMs);
      started.catch(() => undefined);
      await this.connection.request("joinTable", {
        tableId: seating.tableId,
        playerName: this.username,
        playerType: "HUMAN",
        skill: 1,
        deck: toProxyDeck(params.deck),
        deckType: seating.deckType,
        gameType: seating.gameType,
        password: seating.password ?? "",
      });
      this.joinedTableId = seating.tableId;
      const gameId = await started;
      this.gameId = gameId;
      this.translator = new PromptTranslator(this.connection, gameId, (prompt) =>
        this.bus().emit("game:prompt", prompt),
      );
      await this.connection.request("joinGame", { gameId });
      return gameId;
    } catch (error) {
      await this.leaveJoinedTable();
      this.reset();
      throw error;
    }
  }

  private handleLobby(frame: XmageLobbyFrame): void {
    if (!this.joinedTableId || this.gameId || !Array.isArray(frame.tables)) return;
    const stillThere = frame.tables.some(
      (entry) => (entry as { tableId?: string })?.tableId === this.joinedTableId,
    );
    if (!stillThere) {
      const tableId = this.joinedTableId;
      this.joinedTableId = null;
      this.cancelStart?.(
        new XmageError("TABLE_REMOVED", `Table ${tableId} was removed by its owner.`),
      );
    }
  }

  private async leaveJoinedTable(): Promise<void> {
    const tableId = this.joinedTableId;
    this.joinedTableId = null;
    if (tableId) await this.connection.request("leaveTable", { tableId }).catch(() => undefined);
  }

  startMultiplayerGame(_params: StartMultiplayerGameParams): Promise<void> {
    return Promise.reject(
      new XmageError("UNSUPPORTED", "The XMage runtime does not host multiplayer rooms"),
    );
  }

  async respond(params: RespondParams): Promise<void> {
    if (this.spectating) return;
    await this.translator?.respond(params.promptId, params.action);
  }

  async sendDirective(params: SendDirectiveParams): Promise<void> {
    if (this.spectating) return;
    await this.applyDirective(params.directive);
  }

  async sendHostDirective(_directive: DirectiveInput): Promise<void> {}

  async endGame(): Promise<void> {
    if (this.joinedTableId && !this.gameId) {
      this.cancelStart?.(new XmageError("CANCELLED", "Left the table"));
      await this.leaveJoinedTable();
      this.reset();
      return;
    }
    const tableId = this.tableId ?? this.joinedTableId;
    const gameId = this.gameId;
    const wasSpectating = this.spectating;
    this.reset();
    if (wasSpectating && gameId) {
      await this.connection.request("stopWatching", { gameId }).catch(() => undefined);
    } else if (tableId) {
      await this.connection.request("quitMatch", { tableId }).catch(() => undefined);
    }
  }

  async getPrompt(): Promise<Prompt | null> {
    return this.spectating ? null : (this.translator?.current() ?? null);
  }

  currentGameId(): string | null {
    return this.gameId;
  }

  isSpectating(): boolean {
    return this.spectating;
  }

  async getGameChatId(): Promise<string | null> {
    if (!this.gameId) return null;
    const id = await this.connection.request<string | null>("getGameChatId", {
      gameId: this.gameId,
    });
    return typeof id === "string" && id ? id : null;
  }

  async requestHandPermission(playerId: string): Promise<void> {
    if (!this.gameId) return;
    await this.connection.request("sendPlayerAction", {
      gameId: this.gameId,
      action: "REQUEST_PERMISSION_TO_SEE_HAND_CARDS",
      data: playerId,
    });
  }

  async setHandPermissionAllowed(allowed: boolean): Promise<void> {
    if (!this.gameId || this.spectating) return;
    await this.connection.request("sendPlayerAction", {
      gameId: this.gameId,
      action: allowed ? "PERMISSION_REQUESTS_ALLOWED_ON" : "PERMISSION_REQUESTS_ALLOWED_OFF",
      data: null,
    });
  }

  async revokeHandPermissions(): Promise<void> {
    if (!this.gameId || this.spectating) return;
    await this.connection.request("sendPlayerAction", {
      gameId: this.gameId,
      action: "REVOKE_PERMISSIONS_TO_SEE_HAND_CARDS",
      data: null,
    });
  }

  async requestRollback(turnsBack: number): Promise<void> {
    if (!this.gameId || this.spectating) return;
    await this.connection.request("sendPlayerAction", {
      gameId: this.gameId,
      action: "ROLLBACK_TURNS",
      data: Math.max(0, Math.floor(turnsBack)),
    });
  }

  private bus(): IEventBus {
    return this.eventBus;
  }

  private async applyDirective(directive: DirectiveInput): Promise<void> {
    if (!this.gameId) return;
    if (directive.type === "concede") {
      await this.connection.request("sendPlayerAction", { gameId: this.gameId, action: "CONCEDE" });
      return;
    }
    if (directive.type === "requestRestore") {
      const currentTurn = this.lastState?.turn ?? directive.checkpointId;
      const turnsBack = Math.max(0, currentTurn - directive.checkpointId);
      await this.requestRollback(turnsBack);
      return;
    }
    if (directive.type === "restoreVote" && this.restoreVote?.voteId === directive.voteId) {
      const requester = this.pendingRollbackUserId;
      this.restoreVote = null;
      this.pendingRollbackUserId = null;
      this.emitDecoratedState();
      await this.connection.request("sendPlayerAction", {
        gameId: this.gameId,
        action: directive.accept
          ? "ADD_PERMISSION_TO_ROLLBACK_TURN"
          : "DENY_PERMISSION_TO_ROLLBACK_TURN",
        data: requester,
      });
    }
  }

  private waitForStart(timeoutMs: number = this.startTimeoutMs): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const clear = () => {
        clearTimeout(timer);
        this.started = null;
        this.cancelStart = null;
      };
      const timer = setTimeout(() => {
        clear();
        reject(new XmageError("START_TIMEOUT", "The XMage match did not start"));
      }, timeoutMs);
      this.started = (gameId) => {
        clear();
        resolve(gameId);
      };
      this.cancelStart = (error) => {
        clear();
        reject(error);
      };
    });
  }

  private handleEvent(event: XmageEvent): void {
    const data = (event.data ?? {}) as Record<string, unknown>;
    if (event.method === "START_GAME") {
      const nextGameId = String(data.gameId ?? event.objectId ?? "");
      if (this.started) {
        this.started(nextGameId);
        return;
      }
      if (nextGameId && this.gameId !== nextGameId) {
        this.gameId = nextGameId;
        this.lastState = null;
        this.onSideboard?.(null);
        this.onMatchInfo?.(null);
        this.translator = new PromptTranslator(this.connection, nextGameId, (prompt) =>
          this.bus().emit("game:prompt", prompt),
        );
        void this.connection.request("joinGame", { gameId: nextGameId }).catch(() => undefined);
      }
      return;
    }
    if (event.method === "SIDEBOARD") {
      this.emitSideboard(data);
      return;
    }
    if (event.method === "END_GAME_INFO") {
      this.emitMatchInfo(data);
      return;
    }
    if (!this.translator) return;
    if (event.method === "GAME_OVER") {
      this.finish(String(data.winnerName ?? ""));
      return;
    }
    if (event.method === "GAME_ERROR") {
      const message =
        typeof data.message === "string" && data.message ? data.message : "XMage server game error";
      this.bus().emit("game:fatal", { message });
      return;
    }
    if (event.method === "CHATMESSAGE") {
      const message = String(data.message ?? "");
      if (
        this.restoreVote &&
        /rolling back to start of turn|rollback request denied|not possible to rollback|only request a rollback|not available for rollback/i.test(
          message,
        )
      ) {
        this.restoreVote = null;
        this.pendingRollbackUserId = null;
        this.emitDecoratedState();
      }
      return;
    }
    if (event.method === "USER_REQUEST_DIALOG" && isRollbackDialog(data)) {
      this.openRollbackVote(data);
      return;
    }
    const result = this.translator.handleEvent({ method: event.method, data });
    if (result.state) {
      this.recordCheckpoint(result.state);
      this.lastState = this.decorateState(result.state);
      this.bus().emit("game:state", { gameView: this.lastState });
    }
    if (result.prompt && !this.spectating) this.bus().emit("game:prompt", result.prompt);
  }

  private recordCheckpoint(state: GameViewDto): void {
    if (state.turn <= 0) return;
    if (this.checkpoints.some((cp) => cp.turn > state.turn)) {
      this.checkpoints = this.checkpoints.filter((cp) => cp.turn <= state.turn);
      this.restoreVote = null;
      this.pendingRollbackUserId = null;
    }
    if (this.checkpoints.some((cp) => cp.turn === state.turn)) return;
    this.checkpoints = [
      ...this.checkpoints,
      {
        checkpointId: state.turn,
        turn: state.turn,
        step: "untap",
        activePlayerId: state.activePlayerId,
        decision: `Start of turn ${state.turn}`,
        log: [],
      },
    ];
  }

  private decorateState(state: GameViewDto): GameViewDto {
    return {
      ...state,
      checkpoints: this.checkpoints,
      restoreVote: this.restoreVote,
    };
  }

  private emitDecoratedState(): void {
    if (!this.lastState) return;
    this.lastState = this.decorateState(this.lastState);
    this.bus().emit("game:state", { gameView: this.lastState });
  }

  private openRollbackVote(data: Record<string, unknown>): void {
    if (!this.lastState) return;
    const message = String(data.message ?? "");
    const turnsBack = parseRollbackTurns(message);
    const targetTurn = Math.max(1, this.lastState.turn - turnsBack);
    const checkpoint = this.checkpoints.find((cp) => cp.turn === targetTurn) ?? {
      checkpointId: targetTurn,
      turn: targetTurn,
      step: "untap" as const,
      activePlayerId: this.lastState.activePlayerId,
      decision: `Start of turn ${targetTurn}`,
      log: [],
    };
    const requesterName = String(data.relatedUserName ?? "")
      .trim()
      .toLowerCase();
    const requesterPlayer = this.lastState.players.find(
      (player) => player.name.trim().toLowerCase() === requesterName,
    );
    const me = this.lastState.players.find((player) => player.isHuman);
    this.nextVoteId += 1;
    this.pendingRollbackUserId =
      typeof data.relatedUserId === "string" && data.relatedUserId ? data.relatedUserId : null;
    this.restoreVote = {
      voteId: this.nextVoteId,
      checkpoint,
      requestedByPlayerId: requesterPlayer?.id ?? this.pendingRollbackUserId ?? "",
      awaitingPlayerIds: me ? [me.id] : [],
      status: { type: "pending" },
    };
    this.emitDecoratedState();
  }

  private emitSideboard(data: Record<string, unknown>): void {
    const deck = (data.deck ?? {}) as {
      name?: string;
      cards?: Record<string, { name?: string; expansionSetCode?: string; cardNumber?: string }>;
      sideboard?: Record<string, { name?: string; expansionSetCode?: string; cardNumber?: string }>;
    };
    const tableId = String(data.currentTableId ?? this.tableId ?? "");
    if (!tableId) return;
    const toList = (map: typeof deck.cards) =>
      Object.entries(map ?? {}).map(([instanceId, card]) => ({
        instanceId,
        name: card.name ?? `${card.expansionSetCode ?? "?"}/${card.cardNumber ?? "?"}`,
        setCode: card.expansionSetCode ?? "",
        cardNumber: card.cardNumber ?? "",
      }));
    this.onSideboard?.({
      tableId,
      parentTableId: typeof data.parentTableId === "string" ? data.parentTableId : null,
      deckName: deck.name ?? "Deck",
      timeLeft: typeof data.time === "number" ? data.time : 180,
      limited: data.flag === true,
      maindeck: toList(deck.cards),
      sideboard: toList(deck.sideboard),
    });
  }

  private emitMatchInfo(data: Record<string, unknown>): void {
    const wins = typeof data.wins === "number" ? data.wins : 0;
    const losses = typeof data.loses === "number" ? data.loses : 0;
    const matchView = (data.matchView ?? {}) as { endTime?: unknown; games?: unknown[] };
    const matchOver = Boolean(matchView.endTime);
    const summary: MatchEndSummary = {
      won: data.won === true,
      wins,
      losses,
      matchInfo: typeof data.matchInfo === "string" ? data.matchInfo : "",
      gameInfo: typeof data.gameInfo === "string" ? data.gameInfo : "",
      matchOver,
    };
    this.onMatchInfo?.(summary);
    if (matchOver) {
      this.onSideboard?.(null);
      this.finish("");
    }
  }

  private handleLink(state: XmageLinkState, reason?: string): void {
    this.onLinkChange?.(state, reason);
    if (state !== "failed" || !this.translator) return;
    this.translator = null;
    this.bus().emit("game:fatal", {
      message:
        reason === "superseded"
          ? "Another login took over this XMage account."
          : "Lost the connection to the XMage server and could not restore it.",
    });
  }

  private finish(winnerName: string): void {
    if (this.lastState) {
      const winner = this.lastState.players.find((player) => player.name === winnerName);
      const gameView: GameViewDto = {
        ...this.lastState,
        gameOver: true,
        winnerId: winner?.id ?? null,
      };
      this.lastState = gameView;
      this.bus().emit("game:state", { gameView });
    }
    this.overPromptId += 1;
    this.bus().emit("game:prompt", {
      promptId: `over-${this.overPromptId}`,
      input: { type: "gameOver" },
    } as Prompt);
    this.translator = null;
  }

  private pickBotType(offered: string[] | undefined): string | null {
    const list = Array.isArray(offered) ? offered : [];
    if (list.includes(this.botType)) return this.botType;
    return (
      list.find((type) => type.startsWith("COMPUTER_") && type !== "COMPUTER_DRAFT_BOT") ?? null
    );
  }

  private async discardTable(): Promise<void> {
    if (this.tableId)
      await this.connection
        .request("removeTable", { tableId: this.tableId })
        .catch(() => undefined);
  }

  private reset(): void {
    this.stopListening?.();
    this.stopListening = null;
    this.stopLink?.();
    this.stopLink = null;
    this.stopLobby?.();
    this.stopLobby = null;
    this.cancelStart?.(new XmageError("CANCELLED", "Game session reset"));
    this.started = null;
    this.cancelStart = null;
    this.translator = null;
    this.lastState = null;
    this.checkpoints = [];
    this.restoreVote = null;
    this.pendingRollbackUserId = null;
    this.gameId = null;
    this.tableId = null;
    this.joinedTableId = null;
    this.spectating = false;
  }
}
