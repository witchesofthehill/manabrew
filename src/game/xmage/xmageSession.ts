import type {
  IEventBus,
  IGameApi,
  RespondParams,
  SendDirectiveParams,
  StartGameParams,
  StartMultiplayerGameParams,
} from "@/platform/types";
import type { Deck } from "@/protocol/deck";
import type { DirectiveInput, Prompt } from "@/protocol";
import {
  XmageConnection,
  XmageError,
  type XmageEvent,
  type XmageLinkState,
  type XmageLobbyFrame,
  type XmageSession,
} from "./xmageConnection";
import {
  parseDeckValidation,
  type ChatEntry,
  type CreateTableOptions,
  type DeckValidationReport,
  type MatchEndSummary,
  type SideboardOffer,
  type XmageConnectConfig,
} from "./xmageConnectModel";
import { toProxyDeck } from "./xmageDeck";
import { XmageGameApi, type XmageSeating } from "./XmageGameApi";

interface SessionConnection {
  connect(login: {
    host: string;
    port: number;
    username: string;
    password?: string;
  }): Promise<XmageSession>;
  close(): void;
  request<T = unknown>(action: string, args?: object): Promise<T>;
  onEvent(handler: (event: XmageEvent) => void): () => void;
  onLobby?(handler: (frame: XmageLobbyFrame) => void): () => void;
  onLink?(handler: (state: XmageLinkState, reason?: string) => void): () => void;
  onNotice?(handler: (kind: "info" | "error", message: string) => void): () => void;
  onDisconnect?(handler: () => void): () => void;
  notifyLeaving?(): void;
}

export interface XmageSessionCallbacks {
  onSideboard?: (offer: SideboardOffer | null) => void;
  onMatchInfo?: (summary: MatchEndSummary | null) => void;
  onLinkChange?: (state: XmageLinkState, reason?: string) => void;
}

export interface XmageServerCatalog {
  gameTypes: string[];
  deckTypes: string[];
  playerTypes: string[];
  roomUsers: string[];
  roomChatId: string | null;
}

export interface XmageGameHandle extends IGameApi {
  setSeating?(seating: XmageSeating): void;
  currentGameId?(): string | null;
  isSpectating?(): boolean;
  getGameChatId?(): Promise<string | null>;
  requestHandPermission?(playerId: string): Promise<void>;
  setHandPermissionAllowed?(allowed: boolean): Promise<void>;
  revokeHandPermissions?(): Promise<void>;
  requestRollback?(turnsBack: number): Promise<void>;
}

export interface XmageSessionDeps {
  createConnection: (proxyUrl: string) => SessionConnection;
  createGame: (
    connection: SessionConnection,
    username: string,
    events: IEventBus,
    callbacks?: XmageSessionCallbacks,
  ) => XmageGameHandle;
  events: IEventBus;
}

export function defaultSessionDeps(events: IEventBus): XmageSessionDeps {
  return {
    createConnection: (proxyUrl) => new XmageConnection(proxyUrl),
    createGame: (connection, username, bus, callbacks) =>
      new XmageGameApi({
        connection,
        username,
        events: bus,
        onSideboard: callbacks?.onSideboard,
        onMatchInfo: callbacks?.onMatchInfo,
        onLinkChange: callbacks?.onLinkChange,
      }),
    events,
  };
}

export class XmageSessionApi implements IGameApi {
  private readonly deps: XmageSessionDeps;
  private connection: SessionConnection | null = null;
  private game: XmageGameHandle | null = null;
  private username = "";
  private serverRelease: string | null = null;
  private lastSideboard: SideboardOffer | null = null;
  private lastMatchInfo: MatchEndSummary | null = null;
  private readonly lobbyListeners = new Set<(frame: XmageLobbyFrame) => void>();
  private readonly chatListeners = new Set<(entry: ChatEntry) => void>();
  private readonly startListeners = new Set<
    (payload: { gameId: string; tableName: string }) => void
  >();
  private readonly sideboardListeners = new Set<(offer: SideboardOffer | null) => void>();
  private readonly matchInfoListeners = new Set<(summary: MatchEndSummary | null) => void>();
  private readonly linkListeners = new Set<(state: XmageLinkState, reason?: string) => void>();
  private readonly noticeListeners = new Set<(kind: "info" | "error", message: string) => void>();
  private readonly disconnectListeners = new Set<() => void>();
  private stopSubs: Array<() => void> = [];

  constructor(deps: XmageSessionDeps) {
    this.deps = deps;
  }

  isConnected(): boolean {
    return this.game !== null;
  }

  currentUsername(): string {
    return this.username;
  }

  currentRelease(): string | null {
    return this.serverRelease;
  }

  currentSideboard(): SideboardOffer | null {
    return this.lastSideboard;
  }

  currentMatchInfo(): MatchEndSummary | null {
    return this.lastMatchInfo;
  }

  onLobby(handler: (frame: XmageLobbyFrame) => void): () => void {
    this.lobbyListeners.add(handler);
    return () => this.lobbyListeners.delete(handler);
  }

  onChat(handler: (entry: ChatEntry) => void): () => void {
    this.chatListeners.add(handler);
    return () => this.chatListeners.delete(handler);
  }

  onGameStarted(handler: (payload: { gameId: string; tableName: string }) => void): () => void {
    this.startListeners.add(handler);
    return () => this.startListeners.delete(handler);
  }

  onSideboard(handler: (offer: SideboardOffer | null) => void): () => void {
    this.sideboardListeners.add(handler);
    return () => this.sideboardListeners.delete(handler);
  }

  onMatchInfo(handler: (summary: MatchEndSummary | null) => void): () => void {
    this.matchInfoListeners.add(handler);
    return () => this.matchInfoListeners.delete(handler);
  }

  onLink(handler: (state: XmageLinkState, reason?: string) => void): () => void {
    this.linkListeners.add(handler);
    return () => this.linkListeners.delete(handler);
  }

  onNotice(handler: (kind: "info" | "error", message: string) => void): () => void {
    this.noticeListeners.add(handler);
    return () => this.noticeListeners.delete(handler);
  }

  onDisconnect(handler: () => void): () => void {
    this.disconnectListeners.add(handler);
    return () => this.disconnectListeners.delete(handler);
  }

  async connect(config: XmageConnectConfig): Promise<XmageSession> {
    await this.disconnect();
    const connection = this.deps.createConnection(config.proxyUrl);
    try {
      const username = config.username.trim();
      const session = await connection.connect({
        host: config.host.trim(),
        port: config.port,
        username,
        password: config.password ?? "",
      });
      this.connection = connection;
      this.username = username;
      this.serverRelease = session.xmageRelease;
      this.wireConnection(connection);
      this.game = this.deps.createGame(connection, username, this.deps.events, {
        onSideboard: (offer) => {
          this.lastSideboard = offer;
          for (const listener of this.sideboardListeners) listener(offer);
        },
        onMatchInfo: (summary) => {
          this.lastMatchInfo = summary;
          for (const listener of this.matchInfoListeners) listener(summary);
        },
        onLinkChange: (state, reason) => {
          for (const listener of this.linkListeners) listener(state, reason);
        },
      });
      return session;
    } catch (error) {
      connection.close();
      throw error;
    }
  }

  private wireConnection(connection: SessionConnection): void {
    this.clearSubs();
    const unsubEvent = connection.onEvent((event) => {
      const data = (event.data ?? {}) as Record<string, unknown>;
      if (event.method === "CHATMESSAGE") {
        const entry: ChatEntry = {
          chatId: String(data.chatId ?? event.objectId ?? ""),
          username: String(data.username ?? ""),
          message: String(data.message ?? ""),
          messageType: String(data.messageType ?? ""),
          timestamp: Date.now(),
        };
        for (const listener of this.chatListeners) listener(entry);
      } else if (event.method === "START_GAME") {
        const gameId = String(data.gameId ?? event.objectId ?? "");
        const tableName = String(data.tableName ?? "");
        if (gameId) {
          for (const listener of this.startListeners) listener({ gameId, tableName });
        }
      }
    });
    this.stopSubs.push(unsubEvent);
    if (connection.onLobby) {
      this.stopSubs.push(
        connection.onLobby((frame) => {
          for (const listener of this.lobbyListeners) listener(frame);
        }),
      );
    }
    if (connection.onNotice) {
      this.stopSubs.push(
        connection.onNotice((kind, message) => {
          for (const listener of this.noticeListeners) listener(kind, message);
        }),
      );
    }
    if (connection.onDisconnect) {
      this.stopSubs.push(
        connection.onDisconnect(() => {
          for (const listener of this.disconnectListeners) listener();
        }),
      );
    }
  }

  private clearSubs(): void {
    for (const unsub of this.stopSubs) unsub();
    this.stopSubs = [];
  }

  async loadCatalog(): Promise<XmageServerCatalog> {
    const conn = this.requireConnection();
    const [gameTypes, deckTypes, playerTypes, roomUsers, roomChatId] = await Promise.all([
      conn.request<string[]>("getGameTypes", {}).catch(() => [] as string[]),
      conn.request<string[]>("getDeckTypes", {}).catch(() => [] as string[]),
      conn.request<string[]>("getPlayerTypes", {}).catch(() => [] as string[]),
      conn.request<unknown[]>("getRoomUsers", {}).catch(() => [] as unknown[]),
      conn.request<string | null>("getRoomChatId", {}).catch(() => null),
    ]);
    const users = (Array.isArray(roomUsers) ? roomUsers : [])
      .map((entry) =>
        typeof entry === "string"
          ? entry
          : String(
              (entry as { name?: string; userName?: string })?.name ??
                (entry as { userName?: string })?.userName ??
                "",
            ),
      )
      .filter(Boolean);
    return {
      gameTypes: Array.isArray(gameTypes) ? gameTypes : [],
      deckTypes: Array.isArray(deckTypes) ? deckTypes : [],
      playerTypes: Array.isArray(playerTypes) ? playerTypes : [],
      roomUsers: users,
      roomChatId: typeof roomChatId === "string" && roomChatId ? roomChatId : null,
    };
  }

  async listTables(): Promise<unknown> {
    return this.requireConnection().request("getTables", {});
  }

  async createTable(options: CreateTableOptions): Promise<{ tableId: string }> {
    const payload: Record<string, unknown> = {
      name: options.name.trim(),
      gameType: options.gameType,
      deckType: options.deckType,
      winsNeeded: options.winsNeeded,
      playerTypes: options.playerTypes,
      password: options.password,
      spectatorsAllowed: options.spectatorsAllowed,
      rollbackTurnsAllowed: options.rollbackTurnsAllowed,
      rated: options.rated,
      skillLevel: options.skillLevel,
      timeLimit: options.timeLimit,
      bufferTime: options.bufferTime,
      multiPlayer: options.playerTypes.length > 2,
    };
    if (options.mulliganType) payload.mulliganType = options.mulliganType;
    if (typeof options.freeMulligans === "number") payload.freeMulligans = options.freeMulligans;
    if (options.attackOption) payload.attackOption = options.attackOption;
    if (options.range) payload.range = options.range;
    if (options.customStartLifeEnabled) {
      payload.customStartLifeEnabled = true;
      payload.customStartLife = options.customStartLife ?? 20;
    }
    if (options.customStartHandSizeEnabled) {
      payload.customStartHandSizeEnabled = true;
      payload.customStartHandSize = options.customStartHandSize ?? 7;
    }
    return this.requireConnection().request<{ tableId: string }>("createTable", payload);
  }

  async joinTable(args: {
    tableId: string;
    gameType: string;
    deckType: string;
    deck: Deck;
    playerType?: string;
    playerName?: string;
    skill?: number;
    password?: string;
  }): Promise<void> {
    await this.requireConnection().request("joinTable", {
      tableId: args.tableId,
      playerName: args.playerName ?? this.username,
      playerType: args.playerType ?? "HUMAN",
      skill: args.skill ?? 1,
      deck: toProxyDeck(args.deck),
      deckType: args.deckType,
      gameType: args.gameType,
      password: args.password ?? "",
    });
  }

  async leaveTable(tableId: string): Promise<void> {
    await this.requireConnection().request("leaveTable", { tableId });
  }

  async removeTable(tableId: string): Promise<void> {
    await this.requireConnection().request("removeTable", { tableId });
  }

  async swapSeats(tableId: string, seatNum1: number, seatNum2: number): Promise<void> {
    await this.requireConnection().request("swapSeats", { tableId, seatNum1, seatNum2 });
  }

  async startMatch(tableId: string): Promise<void> {
    await this.requireConnection().request("startMatch", { tableId });
  }

  async watchTable(tableId: string): Promise<void> {
    await this.requireConnection().request("watchTable", { tableId });
  }

  async stopWatching(gameId: string): Promise<void> {
    await this.requireConnection().request("stopWatching", { gameId });
  }

  async getTableChatId(tableId: string): Promise<string | null> {
    const id = await this.requireConnection().request<string | null>("getTableChatId", { tableId });
    return typeof id === "string" && id ? id : null;
  }

  async joinChat(chatId: string): Promise<void> {
    await this.requireConnection().request("joinChat", { chatId });
  }

  async leaveChat(chatId: string): Promise<void> {
    await this.requireConnection().request("leaveChat", { chatId });
  }

  async sendChatMessage(chatId: string, text: string): Promise<void> {
    await this.requireConnection().request("sendChatMessage", { chatId, text });
  }

  async validateDeckForTable(
    deck: Deck,
    deckType?: string,
    gameType?: string,
  ): Promise<DeckValidationReport> {
    const conn = this.requireConnection();
    const proxyDeck = toProxyDeck(deck);
    const [cardsCheck, formatCheck] = await Promise.all([
      conn.request("validateDeck", { deck: proxyDeck }).catch(() => ({ ready: false })),
      conn
        .request("validateDeckFormat", { deck: proxyDeck, deckType, gameType })
        .catch(() => ({ ready: false })),
    ]);
    return parseDeckValidation(cardsCheck, formatCheck);
  }

  async submitSideboardDeck(
    tableId: string,
    deckName: string,
    maindeck: Array<{ name: string; setCode: string; cardNumber: string }>,
    sideboard: Array<{ name: string; setCode: string; cardNumber: string }>,
  ): Promise<void> {
    const group = (cards: Array<{ name: string; setCode: string; cardNumber: string }>) => {
      const map = new Map<
        string,
        { cardName: string; setCode: string; cardNumber: string; amount: number }
      >();
      for (const card of cards) {
        const key = `${card.name}|${card.setCode}|${card.cardNumber}`;
        const existing = map.get(key);
        if (existing) existing.amount += 1;
        else
          map.set(key, {
            cardName: card.name,
            setCode: card.setCode,
            cardNumber: card.cardNumber,
            amount: 1,
          });
      }
      return [...map.values()];
    };
    await this.requireConnection().request("submitDeck", {
      tableId,
      deck: { name: deckName, cards: group(maindeck), sideboard: group(sideboard) },
    });
  }

  notifyLeaving(): void {
    this.connection?.notifyLeaving?.();
  }

  setSeating(seating: XmageSeating): void {
    this.game?.setSeating?.(seating);
  }

  currentGameId(): string | null {
    return this.game?.currentGameId?.() ?? null;
  }

  isSpectating(): boolean {
    return this.game?.isSpectating?.() ?? false;
  }

  async getGameChatId(): Promise<string | null> {
    return (await this.game?.getGameChatId?.()) ?? null;
  }

  async requestHandPermission(playerId: string): Promise<void> {
    await this.game?.requestHandPermission?.(playerId);
  }

  async setHandPermissionAllowed(allowed: boolean): Promise<void> {
    await this.game?.setHandPermissionAllowed?.(allowed);
  }

  async revokeHandPermissions(): Promise<void> {
    await this.game?.revokeHandPermissions?.();
  }

  async requestRollback(turnsBack: number): Promise<void> {
    await this.game?.requestRollback?.(turnsBack);
  }

  clearSideboard(): void {
    this.lastSideboard = null;
    for (const listener of this.sideboardListeners) listener(null);
  }

  clearMatchInfo(): void {
    this.lastMatchInfo = null;
    for (const listener of this.matchInfoListeners) listener(null);
  }

  async disconnect(): Promise<void> {
    const game = this.game;
    const connection = this.connection;
    this.clearSubs();
    this.game = null;
    this.connection = null;
    this.username = "";
    this.serverRelease = null;
    this.lastSideboard = null;
    this.lastMatchInfo = null;
    if (game) await game.endGame().catch(() => undefined);
    if (connection) {
      await Promise.resolve(connection.request("disconnect", {})).catch(() => undefined);
      connection.close();
    }
  }

  async startGame(params: StartGameParams): Promise<string> {
    return this.active().startGame(params);
  }

  async startMultiplayerGame(params: StartMultiplayerGameParams): Promise<void> {
    return this.active().startMultiplayerGame(params);
  }

  respond(params: RespondParams): Promise<void> {
    return this.game ? this.game.respond(params) : Promise.resolve();
  }

  sendDirective(params: SendDirectiveParams): Promise<void> {
    return this.game ? this.game.sendDirective(params) : Promise.resolve();
  }

  sendHostDirective(directive: DirectiveInput): Promise<void> {
    return this.game ? this.game.sendHostDirective(directive) : Promise.resolve();
  }

  endGame(): Promise<void> {
    return this.game ? this.game.endGame() : Promise.resolve();
  }

  getPrompt(): Promise<Prompt | null> {
    return this.game ? this.game.getPrompt() : Promise.resolve(null);
  }

  private requireConnection(): SessionConnection {
    if (!this.connection) throw new XmageError("NOT_CONNECTED", "Connect to an XMage server first");
    return this.connection;
  }

  private active(): IGameApi {
    if (!this.game) throw new XmageError("NOT_CONNECTED", "Connect to an XMage server first");
    return this.game;
  }
}
