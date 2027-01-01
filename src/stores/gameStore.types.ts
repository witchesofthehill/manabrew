import type {
  Prompt,
  PromptOutput,
  ProtocolError,
  RecordingStatus,
  RepeatVoteDto,
} from "@/protocol";
import type { CardDto, GameViewDto, PlayerDto } from "@/protocol/game";
import type { Deck } from "@/protocol/deck";
import type { EngineKind, GameFormat } from "@/types/server";
import type { IronsmithDeckIssue } from "@/game";
import type { GameViewTransition } from "@/lib/gameViewTransitions";
import type { SinglePlayerSetup } from "@/game/singlePlayerSetup";
import type { LoadedReplay, ReplayView } from "@/game/replayStorage";

/** The engine sends `zones: ZoneDto[]` with per-recipient `CardView` visibility.
 *  The board reads the classic flat shape (a battlefield array, per-player zone
 *  lists, scalar counters), so `normalizeGameView` denormalizes each state into
 *  this client view-model. `zoneId` is re-stamped from the owning zone. Hidden
 *  entries survive only where an anonymous card must render (face-down exile),
 *  as faceless stubs; elsewhere the zone count carries the hidden bulk. */
export type ClientCardDto = CardDto & { zoneId: string };

export type ClientPlayerDto = PlayerDto & {
  hand: ClientCardDto[];
  graveyard: ClientCardDto[];
  exile: ClientCardDto[];
  commandZone: ClientCardDto[];
  /** Visible library cards only (e.g. a revealed top card); the bulk is libraryCount. */
  library: ClientCardDto[];
  libraryCount: number;
  attractionsCount: number;
  junkyard: ClientCardDto[];
  handCount: number;
  poison: number;
  energyCounters: number;
  radiationCounters: number;
  experienceCounters: number;
  ticketCounters: number;
};

export type ClientGameView = Omit<GameViewDto, "players"> & {
  players: ClientPlayerDto[];
  battlefield: ClientCardDto[];
};

export interface GameConfig {
  formatId: string;
  startingLife: number;
}

/** One ordered effect queued for flash-then-apply processing: flash the
 *  `transitions` that have a flash, then apply `gameView` and/or `prompt`.
 *  Each incoming message (state / prompt) becomes one of these. */
export interface DeferredSnapshot {
  transitions: GameViewTransition[];
  gameView: ClientGameView | null;
  prompt: Prompt | null;
}

export type GamePurpose = "match" | "playtest" | "manual";

export interface GameState {
  gameView: ClientGameView | null;
  currentPrompt: Prompt | null;
  protocolError: ProtocolError | null;
  isGameActive: boolean;
  gamePurpose: GamePurpose | null;
  gameLaunchReady: boolean;
  gameLaunchHandle: string | null;
  activeEngine: EngineKind | null;
  debugInfo: string;
  /** Set when the host engine fails fatally (crash / invalid deck / can't
   *  start). The game view shows this instead of hanging on the loading
   *  screen. Cleared when a new game starts. */
  fatalError: string | null;
  fatalExpected: boolean;
  engineCrash: string | null;
  /** Set when an Ironsmith match can't start because the deck contains cards the
   *  runtime doesn't implement yet. Drives the unsupported-deck modal, shown
   *  instead of a raw error toast. Cleared on dismiss and on the next start. */
  ironsmithDeckError: IronsmithDeckIssue[] | null;
  dismissIronsmithDeckError: () => void;
  /** Card-image prefetch progress shown on the loading screen. Reset to
   *  null between games. Populated while the start-game flow is fetching
   *  Scryfall textures, before the engine is allowed to emit prompts. */
  cardPrefetchProgress: { loaded: number; total: number } | null;
  isRenderingCards: boolean;
  isPrefetchingCards: boolean;
  deferredQueue: DeferredSnapshot[];
  isFlashing: boolean;
  /** True after respond() is called and before the next prompt arrives — prevents double-submit. */
  isWaitingForResponse: boolean;
  seatAddressedStates: boolean;
  /** Optimistic: true from when the local player passes/declines a decision until the next prompt
   *  for them arrives. Lets the UI reflect "waiting for others" instantly, without the state lag. */
  relinquishedPriority: boolean;
  recording: RecordingStatus;
  repeatVote: RepeatVoteDto | null;
  gameConfig: GameConfig | null;
  gauntletId: string | null;
  singlePlayerSetup: SinglePlayerSetup | null;
  isRestartingGame: boolean;
  gameInstanceId: string | null;
  /** Set while the board shows a saved replay: nothing on it is live. */
  replayId: string | null;
  /** Set at concede click, before the engine confirms via `status: "conceded"`. */
  selfConceded: boolean;
  isMultiplayer: boolean;
  isSpectator: boolean;
  isHost: boolean;
  myPlayerSlot: string | null;
  /** Active game's decks keyed by player slot id ("player-0", "player-1", ...).
   *  Card renderers resolve the owner deck first, then recover source stubs
   *  from the other active decks when the producer omitted the owner slot. */
  gameDecks: Record<string, Deck>;
  /** Local view-only set of player slots whose playmat the viewer has hidden.
   *  Never synced — it only affects this client's board. Cleared on game end. */
  hiddenPlaymats: Set<string>;
  togglePlaymatHidden: (playerId: string) => void;
  ignoredCardIds: Set<string>;
  toggleCardIgnored: (cardId: string) => void;
  updateGameView: (view: ClientGameView) => void;
  openReplay: (replay: LoadedReplay) => void;
  showReplayFrame: (frame: ReplayView) => void;
  closeReplay: () => void;
  setGameConfig: (config: GameConfig) => void;
  startGame: (
    purpose: GamePurpose,
    deck: Deck,
    formatId?: string,
    commanderName?: string,
    opponentDecks?: Deck[],
    engine?: EngineKind,
    gauntletId?: string,
    setup?: SinglePlayerSetup,
  ) => Promise<boolean>;
  restartGame: () => Promise<boolean>;
  startManualTabletopGame: (deck: Deck, formatId?: string, commanderName?: string) => Promise<void>;
  startManualRoomHost: (localPlayerSlot: string) => Promise<void>;
  startManualRoomClient: (
    localPlayerSlot: string,
    initialGameView?: ClientGameView,
  ) => Promise<void>;
  stopManualRoomSync: () => void;
  startMultiplayerGame: (
    playerNames: string[],
    decks: Deck[],
    commanderNames: Array<string | null>,
    enginePlayerIndex: number,
    localIsHost: boolean,
    startingLife: number,
    engine?: EngineKind,
    format?: GameFormat,
    hostPlayerSlot?: string | null,
    botPlayerSlots?: string[],
  ) => Promise<boolean>;
  respond: (output: PromptOutput["output"]) => Promise<void>;
  concede: () => Promise<void>;
  endGame: (options?: { preserveRoom?: boolean }) => Promise<void>;
  setMultiplayerState: (
    isMultiplayer: boolean,
    isHost: boolean,
    myPlayerSlot: string | null,
  ) => void;
  requestRestore: (checkpointId: number) => Promise<void>;
  voteRestore: (voteId: number, accept: boolean) => Promise<void>;
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<void>;
  requestRepeat: (iterations: number) => Promise<void>;
  voteRepeat: (voteId: number, accept: boolean) => Promise<void>;
}
