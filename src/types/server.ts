import type {
  DirectiveInput,
  DraftConfig,
  EngineDirective,
  EngineKind,
  GameFormat,
  PlayerDeckInfo,
  Prompt,
  PromptOutput,
  ProtocolError,
  QueueBracketCount,
  SealedConfig,
  StateUpdate,
} from "@/protocol";
export type {
  DraftConfig,
  EngineKind,
  GameFormat,
  PlayerDeckInfo,
  QueueBracketCount,
  QueuedDeck,
  SealedConfig,
} from "@/protocol";

export type AiController = "manabot" | "forge";

/** Which pile a card lives in inside a `Deck`. Used by the deck
 *  builder's section validators (`lib/formats.ts`) — NOT a wire field.
 *  On the wire, each section is its own array on `Deck`. */
export type DeckSection =
  | "main"
  | "sideboard"
  | "commander"
  | "attractions"
  | "contraptions"
  | "schemes"
  | "planes";
export const DEFAULT_RECONNECT_TIMEOUT_S = 60;
export interface RoomInfo {
  room_id: string;
  room_name: string;
  host: string;
  protocol_version: number;
  hosted: boolean;
  official: boolean;
  hosted_by?: string;
  external_seats?: ExternalSeat[];
  password_protected: boolean;
  allow_spectators?: boolean;
  can_spectate?: boolean;
  spectator_count?: number;
  players: RoomPlayerInfo[];
  max_players: number;
  format: GameFormat;
  status: "Lobby" | "InGame" | "Finished";
  engine: EngineKind;
  reconnect_timeout_s: number;
  table_style?: string;
  draft_config?: DraftConfig;
  sealed_config?: SealedConfig;
  matchmade_bracket?: number;
  matchmade_bot_fill?: boolean;
  table_bracket?: number;
  auto_start?: boolean;
  rematch?: RematchInfo;
}
export interface RoomPlayerInfo {
  username: string;
  seat_index?: number;
  ready: boolean;
  connected: boolean;
  is_bot?: boolean;
  external?: boolean;
  selected_deck_name?: string;
}
export interface ExternalSeat {
  seat_index: number;
  name: string;
}
export type RematchIntent = "Deciding" | "ChoosingDeck" | "Ready";
export interface RematchInfo {
  game_id: string;
  players: Array<{ username: string; intent: RematchIntent }>;
  cancelled: boolean;
}
/** A game on the player's own machine, which the relay never sees. */
export type LocalGameKind = "Singleplayer";
export interface PlayerInfo {
  username: string;
  player_id: string;
  connected: boolean;
  verified?: boolean;
  qualification?: string;
  avatar_url?: string;
  room_id?: string;
  local_game?: LocalGameKind;
  searching_brackets?: number[];
  seal?: string;
}
export interface AuthResultPayload {
  success: boolean;
  player_id: string | null;
  reconnected: boolean | null;
  error: string | null;
  username: string | null;
  /** Wire features the relay understands. Absent from relays predating the list. */
  features?: string[];
  /** Where this relay serves card art, when it serves any. */
  art_base_url?: string | null;
}
export interface RoomListPayload {
  rooms: RoomInfo[];
}
export interface PlayerListPayload {
  players: PlayerInfo[];
}
export interface RoomCreatedPayload {
  room_id: string;
  room_name: string;
  room: RoomInfo;
}
export interface RoomUpdatePayload {
  room: RoomInfo;
}
export interface PlayerJoinedPayload {
  room_id: string;
  username: string;
}
export interface PlayerLeftPayload {
  room_id: string;
  username: string;
}
export interface PlayerConnectionPayload {
  username: string;
}
export interface ReadyChangedPayload {
  username: string;
  ready: boolean;
}
export interface GameStartedPayload {
  room_id: string;
  game_id: string;
  player_order: string[];
  player_decks: PlayerDeckInfo[];
  starting_life: number;
}
export interface StateUpdatePayload {
  from_player: string;
  state: StateEnvelope;
}
export interface GameAbortedPayload {
  room_id: string;
}
export const ROOM_RELAY_KIND = "roomRelay" as const;
export interface RoomRelayEnvelope<TPayload = unknown> {
  kind: typeof ROOM_RELAY_KIND;
  protocol: string;
  version: 1;
  messageId: string;
  fromPlayer?: string;
  targetPlayer?: string;
  roomId?: string;
  payload: TPayload;
}
export type StateEnvelope =
  | {
      kind: "state";
      forPlayer?: string;
      state: StateUpdate;
      fingerprint?: string;
    }
  | {
      kind: "stateDelta";
      forPlayer?: string;
      base: string;
      fingerprint: string;
      patch: unknown;
    }
  | {
      kind: "prompt";
      forPlayer: string;
      prompt: Prompt;
    }
  | {
      kind: "engineDirective";
      forPlayer: string;
      directive: EngineDirective;
    }
  | {
      kind: "error";
      forPlayer: string;
      error: ProtocolError;
    }
  | {
      kind: "response";
      fromPlayer: string;
      promptId: number;
      action: PromptOutput;
    }
  | {
      kind: "directive";
      fromPlayer: string;
      directive: DirectiveInput;
    }
  | {
      kind: "log";
      fromPlayer: string;
      entry: unknown;
    }
  | {
      kind: "snapshot";
      fromPlayer: string;
      entry: unknown;
    }
  | {
      kind: "fatal";
      message: string;
      expected?: boolean;
    }
  | RoomRelayEnvelope;
export interface RoomMessagePayload<TPayload = unknown> {
  from_player: string;
  state: RoomRelayEnvelope<TPayload>;
}
export function isRoomRelayEnvelope(value: unknown): value is RoomRelayEnvelope {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RoomRelayEnvelope>;
  return (
    candidate.kind === ROOM_RELAY_KIND &&
    typeof candidate.protocol === "string" &&
    candidate.version === 1 &&
    typeof candidate.messageId === "string" &&
    "payload" in candidate
  );
}
/** Wire features a relay lists in `AuthResult.features`. */
export const RELAY_FEATURE = {
  Spectators: "spectators",
  LocalGame: "local_game",
  Chat: "chat",
  RoomInvites: "room_invites",
  RoomSeats: "room_seats",
  GameOutcome: "game_outcome",
  GameRematch: "game_rematch",
  LimitedSessions: "limited_sessions",
  LimitedDraftClocks: "limited_draft_clocks",
  LimitedSessionRecovery: "limited_session_recovery",
  Matchmaking: "matchmaking",
  QueueSteps: "queue_steps",
} as const;
export type RelayFeature = (typeof RELAY_FEATURE)[keyof typeof RELAY_FEATURE];
/** Engine slots, not names: the relay maps them to seats itself. */
export interface GameOutcomeReport {
  game_over: boolean;
  winner_slot?: string;
  conceded_slots?: string[];
  fatal_message?: string;
  turns?: number;
}
export type ChatScope = "Lobby" | "Room";
export const CHAT_MESSAGE_MAX_CHARS = 500;
export interface ChatMessagePayload {
  scope: ChatScope;
  room_id?: string;
  from: string;
  avatar_url?: string;
  qualification?: string;
  text: string;
  sent_at_ms: number;
  seal?: string;
}
export interface ChatHistoryPayload {
  scope: ChatScope;
  room_id?: string;
  messages: ChatMessagePayload[];
}
export interface RoomInvitePayload {
  from: string;
  room: RoomInfo;
  password?: string;
}
export interface TurnChangedPayload {
  from_player: string;
  new_active_player: string;
  turn_number: number;
}
export const SERVER_ERROR_CODE = {
  AuthFailed: "auth_failed",
  AuthTimeout: "auth_timeout",
  RoomNotFound: "room_not_found",
  RoomFull: "room_full",
  IncorrectPassword: "incorrect_password",
  NotInRoom: "not_in_room",
  NotHost: "not_host",
  PlayersNotReady: "players_not_ready",
  DeckNotSelected: "deck_not_selected",
  GameAlreadyStarted: "game_already_started",
  GameNotInProgress: "game_not_in_progress",
  FormatNotChosen: "format_not_chosen",
  InvalidDraftConfig: "invalid_draft_config",
  AlreadyInRoom: "already_in_room",
  DuplicateUsername: "duplicate_username",
  PlayerNotFound: "player_not_found",
  PlayerInGame: "player_in_game",
  InvalidChatMessage: "invalid_chat_message",
  ChatRateLimited: "chat_rate_limited",
  AccountRequired: "account_required",
  TableClosed: "table_closed",
  WebSocket: "websocket_error",
  Parse: "parse_error",
} as const;
export type ServerErrorCode = (typeof SERVER_ERROR_CODE)[keyof typeof SERVER_ERROR_CODE];
export const DUPLICATE_USERNAME_ERROR_FRAGMENT = "already taken";
export const TOKEN_EXPIRED_ERROR_FRAGMENT = "token expired";
export const START_GAME_FAILURE_CODES: ReadonlySet<ServerErrorCode> = new Set([
  SERVER_ERROR_CODE.FormatNotChosen,
  SERVER_ERROR_CODE.DeckNotSelected,
  SERVER_ERROR_CODE.NotHost,
  SERVER_ERROR_CODE.PlayersNotReady,
  SERVER_ERROR_CODE.GameAlreadyStarted,
  SERVER_ERROR_CODE.RoomNotFound,
  SERVER_ERROR_CODE.NotInRoom,
]);
/** Answered inside the chat pane, never as a toast. */
export const CHAT_ERROR_CODES: ReadonlySet<ServerErrorCode> = new Set([
  SERVER_ERROR_CODE.InvalidChatMessage,
  SERVER_ERROR_CODE.ChatRateLimited,
  SERVER_ERROR_CODE.AccountRequired,
]);
export const USER_FACING_ERROR_MESSAGES: Partial<Record<ServerErrorCode, string>> = {
  get [SERVER_ERROR_CODE.DeckNotSelected]() {
    return `Select a deck before getting ready`;
  },
  get [SERVER_ERROR_CODE.PlayersNotReady]() {
    return `Not all players are ready`;
  },
  get [SERVER_ERROR_CODE.NotHost]() {
    return `Only the host can do that`;
  },
  get [SERVER_ERROR_CODE.RoomFull]() {
    return `Room is full`;
  },
  get [SERVER_ERROR_CODE.IncorrectPassword]() {
    return `Incorrect room password`;
  },
  get [SERVER_ERROR_CODE.AlreadyInRoom]() {
    return `You're already in a room`;
  },
  get [SERVER_ERROR_CODE.FormatNotChosen]() {
    return `Choose a format before starting`;
  },
  get [SERVER_ERROR_CODE.InvalidDraftConfig]() {
    return `Draft config is invalid`;
  },
  get [SERVER_ERROR_CODE.PlayerNotFound]() {
    return `That player is no longer online`;
  },
  get [SERVER_ERROR_CODE.PlayerInGame]() {
    return `That player is in a game`;
  },
  get [SERVER_ERROR_CODE.InvalidChatMessage]() {
    return `That message can't be sent`;
  },
  get [SERVER_ERROR_CODE.ChatRateLimited]() {
    return `You're sending too many messages`;
  },
  get [SERVER_ERROR_CODE.AccountRequired]() {
    return `Sign in to chat in General`;
  },
};
export const MANABREW_ENGINE_UNAVAILABLE = "Manabrew Engine is no longer available for play.";
export interface ServerErrorPayload {
  code: ServerErrorCode | string;
  message: string;
}
export interface BotFailedPayload {
  username: string;
  reason: string;
}
export type ReconnectPhase = "idle" | "reconnecting" | "failed";
export interface ReconnectingPayload {
  phase: ReconnectPhase;
  attempt: number;
  delayMs?: number;
  reason?: "network" | "server-shutdown";
}
export interface DisconnectedPayload {
  terminal?: boolean;
}
export interface QueueStatusPayload {
  queued: boolean;
  brackets: number[];
  waiting: QueueBracketCount[];
}
export interface QueueStepOfferPayload {
  down?: number | null;
  up?: number | null;
  waiting: QueueBracketCount[];
}
export interface QueueBotFillOfferPayload {
  players: number;
}
export interface MatchProposalPayload {
  bracket: number;
  pod_size: number;
  players: number;
  expires_s: number;
  busy: number;
}
export interface MatchProposalAcceptsPayload {
  accepted: number;
}
export interface TableCallPayload {
  room_id: string;
  host: string;
  bracket: number;
  seats: number;
  pod_size: number;
  expires_s: number;
}
export interface MatchFoundPayload {
  room: RoomInfo;
  host: string;
  bracket: number;
  deck_name: string;
}
