import type { EngineGameStats } from "@/lib/engineTelemetry";
import type {
  AiController,
  ChatScope,
  DraftConfig,
  EngineKind,
  GameFormat,
  GameOutcomeReport,
  RoomRelayEnvelope,
  SealedConfig,
  LocalGameKind,
  QueuedDeck,
  RematchIntent,
} from "@/types/server";
import type { Deck } from "@/protocol/deck";
import type { DirectiveInput, Prompt, PromptOutput, ResumeRoomRequest } from "@/protocol";

export type AiLabPlaybackSpeed = 0.5 | 1 | 2;

export interface StartGameParams {
  deck: Deck;
  startingLife: number;
  commanderName: string | null;
  opponentDecks: Deck[] | null;
  engine?: EngineKind;
  aiController?: AiController;
  /** Run every seat as an AI while keeping the game board visible. */
  watchOnly?: boolean;
}

export interface StartMultiplayerGameParams {
  playerNames: string[];
  decks: Deck[];
  commanderNames: Array<string | null>;
  enginePlayerIndex: number;
  localIsHost: boolean;
  startingLife: number;
  engine?: EngineKind;
  format?: GameFormat | null;
  hostPlayerSlot?: string | null;
  botPlayerSlots?: string[];
}

export interface RespondParams {
  action: PromptOutput;
  playerSlot: string | null;
  promptId: number;
}

export interface SendDirectiveParams {
  playerSlot: string;
  directive: DirectiveInput;
}

export interface ServerConnectParams {
  host: string;
  port: number;
  username: string;
  password: string;
  /** A relay found on the local network. No direct plane there for now. */
  lan?: boolean;
}

export interface CreateRoomParams {
  roomName: string;
  maxPlayers: number;
  format: GameFormat;
  hosted?: boolean;
  engine?: EngineKind;
  draftConfig?: DraftConfig;
  sealedConfig?: SealedConfig;
  reconnectTimeoutS?: number;
  password?: string;
  tableStyle?: string;
}

export interface JoinRoomParams {
  roomId: string;
  observe?: boolean;
  password?: string;
}

/** The wire request minus the token, which the transport holds from `RoomCreated`. */
export type ResumeRoomParams = Omit<ResumeRoomRequest, "resume_token">;

export interface SetReadyParams {
  ready: boolean;
}

export interface SetDeckSelectionParams {
  deckName: string;
  deck: Deck;
  publishedDeckId?: string;
  commanderName: string | null;
  avatarUrl?: string;
}

export interface SendChatParams {
  scope: ChatScope;
  text: string;
}

export interface InviteToRoomParams {
  username: string;
}

export interface EnterQueueParams {
  format: GameFormat;
  podSizes: number[];
  decks: QueuedDeck[];
  canHost: boolean;
}

export interface StartServerGameParams {
  format?: GameFormat;
}

export interface SetFormatParams {
  format: GameFormat;
}

export interface SetMaxPlayersParams {
  maxPlayers: number;
}

export type BotAgentKind = "simple";

export interface SpawnAiBotParams extends Partial<SetDeckSelectionParams> {
  roomId: string;
  username: string;
  roomPassword?: string | null;
  seatIndex?: number;
  /** Defaults to `"simple"` when omitted. */
  agent?: BotAgentKind;
}

export interface IGameApi {
  startGame(params: StartGameParams): Promise<string>;

  startMultiplayerGame(params: StartMultiplayerGameParams): Promise<void>;

  respond(params: RespondParams): Promise<void>;

  /** Fire-and-forget out-of-band player instruction (concede, …). */
  sendDirective(params: SendDirectiveParams): Promise<void>;

  /** An instruction from the tab that runs the engine, such as snapshot recording. */
  sendHostDirective(directive: DirectiveInput): Promise<void>;

  endGame(): Promise<void>;

  /** Pause or resume an AI Lab spectator game when the runtime supports it. */
  setSpectatorPaused?(paused: boolean): Promise<void>;

  /** Set the AI Lab decision playback speed. */
  setSpectatorSpeed?(speed: AiLabPlaybackSpeed): Promise<void>;

  getPrompt(): Promise<Prompt | null>;
}

export interface IServerApi {
  connect(params: ServerConnectParams): Promise<void>;
  disconnect(): Promise<void>;
  listRooms(): Promise<void>;
  listPlayers(): Promise<void>;
  setLocalGame(kind: LocalGameKind | null): Promise<void>;
  sendChat(params: SendChatParams): Promise<void>;
  inviteToRoom(params: InviteToRoomParams): Promise<void>;
  enterQueue(params: EnterQueueParams): Promise<void>;
  acceptQueueStep(bracket: number): Promise<void>;
  setQueueSteps(steps: number[]): Promise<void>;
  acceptBotFill(): Promise<void>;
  acceptMatch(deckIndex?: number): Promise<void>;
  declineMatch(): Promise<void>;
  announceTable(bracket: number | null): Promise<void>;
  answerTableCall(roomId: string, join: boolean, deckIndex?: number): Promise<void>;
  leaveQueue(): Promise<void>;
  createRoom(params: CreateRoomParams): Promise<string | null>;
  stopRoom(): Promise<void>;
  joinRoom(params: JoinRoomParams): Promise<void>;
  /** Re-register a room after the relay lost it (relay restart). Web-host only. */
  resumeRoom?(params: ResumeRoomParams): Promise<void>;
  leaveRoom(): Promise<void>;
  setReady(params: SetReadyParams): Promise<void>;
  setDeckSelection(params: SetDeckSelectionParams): Promise<void>;
  setFormat(params: SetFormatParams): Promise<void>;
  setMaxPlayers(params: SetMaxPlayersParams): Promise<void>;
  setAllowSpectators(allow: boolean): Promise<void>;
  startGame(params?: StartServerGameParams): Promise<void>;
  endGame(gameId: string): Promise<void>;
  finishGame(gameId: string): Promise<void>;
  setRematchIntent(gameId: string, intent: RematchIntent): Promise<void>;
  returnToLobby(gameId: string): Promise<void>;
  reportEngineStats(stats: EngineGameStats, gameId?: string | null): Promise<void>;
  reportGameOutcome(gameId: string, outcome: GameOutcomeReport): Promise<void>;
  requestResync(): Promise<void>;
  broadcastState(state: Record<string, unknown>, targetPlayer?: string): Promise<void>;
  /**
   * `direct` offers the message to the room's peer-to-peer plane first, when the
   * caller knows the recipient reads it from there. It still reaches the recipient
   * over the relay when the plane cannot carry it.
   */
  sendRoomMessage(message: RoomRelayEnvelope, options?: { direct?: boolean }): Promise<void>;
  spawnAiBot(params: SpawnAiBotParams): Promise<void>;
  restoreAiBots(roomId: string): Promise<string[]>;
  setAiBotDeck(username: string, params: SetDeckSelectionParams): Promise<void>;
  removeAiBot(username: string): Promise<void>;
}

export interface IStorageApi {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface IEventBus {
  on<T>(event: string, handler: (payload: T) => void): () => void;

  emit<T>(event: string, payload: T): void;
}

export interface IPlatformApi {
  readonly type: "tauri" | "web";

  init(): Promise<void>;

  readonly game: IGameApi;

  readonly storage: IStorageApi;

  readonly events: IEventBus;

  /**
   * Server API (multiplayer).
   * Only available on Tauri platform.
   */
  readonly server?: IServerApi;

  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;

  isSupported(feature: PlatformFeature): boolean;
}

export type PlatformFeature =
  | "multiplayer" // WebSocket-based multiplayer
  | "native-dialogs" // File open/save dialogs
  | "system-tray" // System tray integration
  | "auto-update" // In-app updates
  | "offline-play"; // Works without internet
