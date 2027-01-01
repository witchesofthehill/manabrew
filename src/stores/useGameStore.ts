import { beginGame, noteAnswerSent } from "@/lib/engineTelemetry";
import { setErrorReportingEngine } from "@/lib/errorReporting";
import { relayUsername } from "@/lib/relayUsername";
import { clientMultiplayerSource, trackClientMatchRequested } from "@/lib/clientAnalyticsFunnel";
import {
  engineReportGameId,
  forgeHostLabel,
  localEngineLabel,
  reportEngineStats,
  roomEngineLabel,
} from "@/lib/engineStatsReport";
import {
  abandonOfflineGame,
  beginOfflineGame,
  chainNextOfflineGame,
  currentOfflineGameId,
} from "@/lib/offlinePlayRecord";
import { announceLocalGame, clearLocalGame } from "@/lib/localGamePresence";
import { closeOfflineGame } from "@/lib/closeOfflineGame";
import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { toast } from "sonner";
import {
  BroadcastRoomHost,
  getSelectedGameRuntime,
  getSelectedGameRuntimeKind,
  resetSelectedGameRuntime,
  selectGameRuntime,
  startManualRoomSync,
  stopManualRoomSync as stopActiveManualRoomSync,
  IronsmithUnsupportedDeckError,
} from "@/game";
import { getFormat } from "@/lib/formats";
import {
  armActiveGameSession,
  clearActiveGameSession,
  peekActiveGameSession,
} from "@/lib/activeGameSession";
import {
  startHostedAiGame,
  startTauriForgeAiGame,
  stopLocalHostedAiRelay,
} from "@/game/hostedAiPlay";
import { isHostedEngineAvailable } from "@/config/webRuntimeConfig";
import {
  beginForgeWasmTrial,
  hasForgeWasmVerdict,
  isForgeWasmSupported,
  recordForgeWasmVerdict,
} from "@/lib/forgeWasm";
import {
  FORGE_START_TIMEOUT_MESSAGE,
  firstGameSignal,
  withForgeStartTimeout,
} from "@/game/forgeWasmValidation";
import { getPlatform } from "@/platform";
import { peek as peekGauntletMatch, clear as clearGauntletMatch } from "@/lib/gauntletReturn";
import { applyPrompt, normalizeGameView } from "./gameStore.constants";
import { finishReplayRecording } from "@/game/replayRecorder";
import { DEFAULT_STARTING_LIFE, useServerStore } from "./useServerStore";
import { useMultiplayerLimitedStore } from "./useMultiplayerLimitedStore";
import { isTauriForgeRoomAvailable } from "./useForgeRoomAvailabilityStore";
import { usePreferencesStore } from "./usePreferencesStore";
import type { ClientCardDto, ClientGameView, GameState } from "./gameStore.types";
import type { DirectiveInput, Prompt, PromptOutput } from "@/protocol";
import type { Deck, DeckCard } from "@/protocol/deck";
import { MANABREW_ENGINE_UNAVAILABLE } from "@/types/server";
import type { AiController, EngineKind } from "@/types/server";
import { GAME_CARD_DEFAULTS } from "@/lib/gameCard";
import { normalizeCardCosmetics } from "@/lib/cardCosmetics";
import type { GameRuntime, ManualTabletopApi } from "@/game";
import { withResolvedDeckName } from "@/lib/deckName";
import { createSinglePlayerSetup } from "@/game/singlePlayerSetup";
export type { GameConfig, GameState, DeferredSnapshot } from "./gameStore.types";
let gameLaunchGeneration = 0;
let gameLaunchInFlight: number | null = null;
let gameTeardownInFlight: Promise<void> | null = null;
const pendingGameCleanup = new Set<Promise<unknown>>();
export function cancelPendingGameLaunch(): void {
  if (gameLaunchInFlight !== null) void useGameStore.getState().endGame();
}
class GameLaunchCancelledError extends Error {}
function isManualTabletopApi(runtime: GameRuntime): runtime is GameRuntime & {
  api: ManualTabletopApi;
} {
  return runtime.capabilities.manualTabletop && "applyManualAction" in runtime.api;
}
function manualZoneCard(card: DeckCard, playerId: string, zoneId: string): ClientCardDto {
  const { identity, ...rest } = card;
  return {
    ...GAME_CARD_DEFAULTS,
    ...rest,
    id: `manual-card-${crypto.randomUUID()}`,
    identity: {
      name: identity.name,
      setCode: identity.setCode,
      cardNumber: identity.cardNumber,
      isToken: false,
    },
    foil: identity.foil ?? false,
    cosmetics: normalizeCardCosmetics(identity.cosmetics),
    controllerId: playerId,
    ownerId: playerId,
    zoneId,
    tapped: false,
    power: card.power ?? null,
    toughness: card.toughness ?? null,
    keywords: card.keywords ?? [],
    isDoubleFaced: card.isDoubleFaced ?? false,
  };
}
function seedManualDeck(
  gameView: ClientGameView,
  deck: Deck,
): {
  gameView: ClientGameView;
  libraries: Record<string, ClientCardDto[]>;
} {
  const playerId = gameView.players[0]?.id ?? "player-0";
  const openingHandSize = Math.min(7, deck.cards.length);
  const hand = deck.cards
    .slice(0, openingHandSize)
    .map((card) => manualZoneCard(card, playerId, "hand"));
  const library = deck.cards
    .slice(openingHandSize)
    .map((card) => manualZoneCard(card, playerId, "library"));
  const commandZone = (deck.commanders ?? []).map((card) =>
    manualZoneCard(card, playerId, "command"),
  );
  return {
    gameView: {
      ...gameView,
      players: gameView.players.map((player) =>
        player.id === playerId
          ? {
              ...player,
              hand,
              commandZone,
              libraryCount: library.length,
            }
          : player,
      ),
    },
    libraries: {
      [playerId]: library,
    },
  };
}
async function initializeGame({
  deck,
  opponentDecks,
  formatId,
  set,
  get,
  commanderName,
  engine,
  aiController,
  isLaunchCurrent,
}: {
  deck: Deck;
  opponentDecks?: Deck[];
  formatId?: string;
  commanderName?: string;
  engine?: EngineKind;
  set: (partial: Partial<GameState>) => void;
  aiController: AiController;
  get: () => GameState;
  isLaunchCurrent: () => boolean;
}): Promise<void> {
  deck = withResolvedDeckName(deck);
  const selectedFormatId = formatId ?? deck.format ?? "standard";
  const format = getFormat(selectedFormatId);
  const startingLife = format?.deckRules.startingLife ?? DEFAULT_STARTING_LIFE;
  const platformType = getPlatform().type;
  const tauriForgeRoomAvailable = platformType === "tauri" && isTauriForgeRoomAvailable();
  const useHostedForge =
    (platformType === "tauri" && !tauriForgeRoomAvailable) ||
    (platformType === "web" && !isForgeWasmSupported() && isHostedEngineAvailable());
  setErrorReportingEngine(null);
  if (engine === "Forge" && opponentDecks?.length && (tauriForgeRoomAvailable || useHostedForge)) {
    const launchForge = tauriForgeRoomAvailable ? startTauriForgeAiGame : startHostedAiGame;
    set({
      isGameActive: true,
      activeEngine: "Forge",
      fatalError: null,
      fatalExpected: false,
      engineCrash: null,
      gameView: null,
      currentPrompt: null,
      protocolError: null,
      deferredQueue: [],
      isFlashing: false,
      isWaitingForResponse: false,
      seatAddressedStates: false,
      relinquishedPriority: false,
      recording: { type: "off" },
      repeatVote: null,
      gameConfig: { formatId: selectedFormatId, startingLife },
      isPrefetchingCards: true,
      cardPrefetchProgress: null,
      isRenderingCards: false,
      debugInfo: "Starting Forge engine...",
    });
    let hosted: Awaited<ReturnType<typeof launchForge>> | null = null;
    try {
      const hostedLaunch = await launchForge({
        playerDeck: deck,
        opponentDecks,
        formatId: selectedFormatId,
        commanderName: commanderName ?? null,
        aiController,
      });
      hosted = hostedLaunch;
      if (!isLaunchCurrent()) {
        await useServerStore.getState().leaveRoom();
        throw new GameLaunchCancelledError();
      }
      armActiveGameSession({
        roomId: hostedLaunch.roomId,
        gameId: hostedLaunch.gameId,
        isHost: false,
        username: hostedLaunch.username,
        gauntletId: get().gauntletId ?? undefined,
        ownsForgeHost: hostedLaunch.ownsForgeHost,
        relayHost: hostedLaunch.relay?.host,
        relayPort: hostedLaunch.relay?.port,
        relayPassword: hostedLaunch.relay?.password,
      });
      resetSelectedGameRuntime();
      const hostedRuntime = getSelectedGameRuntime();
      const hostedDecks: Record<string, Deck> = {};
      hostedLaunch.playerOrder.forEach((_, index) => {
        hostedDecks[`player-${index}`] = hostedLaunch.decks[index];
      });
      if (tauriForgeRoomAvailable) {
        void beginOfflineGame({
          engine: forgeHostLabel(true),
          format: selectedFormatId,
          startingLife: hostedLaunch.startingLife,
          decks: hostedDecks,
        });
      }
      set({
        isMultiplayer: true,
        isHost: false,
        myPlayerSlot: `player-${hostedLaunch.enginePlayerIndex}`,
        gameDecks: hostedDecks,
        debugInfo: "Joining Forge engine...",
      });
      // Forge runs on the node, or in the desktop app's own host — never in
      // this tab, and never under a "forge" runtime, so the launch is the only
      // place that can name it.
      beginGame(forgeHostLabel(tauriForgeRoomAvailable));
      setErrorReportingEngine(forgeHostLabel(tauriForgeRoomAvailable));
      await hostedRuntime.api.startMultiplayerGame({
        playerNames: hostedLaunch.playerOrder,
        decks: hostedLaunch.decks,
        commanderNames: hostedLaunch.commanderNames,
        enginePlayerIndex: hostedLaunch.enginePlayerIndex,
        localIsHost: false,
        startingLife: hostedLaunch.startingLife,
      });
      if (!isLaunchCurrent()) {
        await hostedRuntime.api.endGame();
        throw new GameLaunchCancelledError();
      }
      set({ debugInfo: "Forge game started." });
      return;
    } catch (error) {
      if (hosted) {
        abandonOfflineGame();
        clearActiveGameSession();
        await useServerStore.getState().leaveRoom();
        if (hosted.relay) await stopLocalHostedAiRelay();
      }
      if (error instanceof GameLaunchCancelledError) throw error;
      if (!isLaunchCurrent()) throw new GameLaunchCancelledError();
      set({ isMultiplayer: false, isHost: false });
      throw error;
    }
  }
  const gameDecks: Record<string, Deck> = { "player-0": deck };
  (opponentDecks ?? []).forEach((opponentDeck, index) => {
    gameDecks[`player-${index + 1}`] = opponentDeck;
  });
  const runtime = getSelectedGameRuntime();
  set({
    isGameActive: true,
    activeEngine: engine ?? null,
    fatalError: null,
    fatalExpected: false,
    engineCrash: null,
    ironsmithDeckError: null,
    gameView: null,
    currentPrompt: null,
    protocolError: null,
    deferredQueue: [],
    isFlashing: false,
    isWaitingForResponse: false,
    seatAddressedStates: false,
    relinquishedPriority: false,
    recording: { type: "off" },
    repeatVote: null,
    myPlayerSlot: "player-0",
    selfConceded: false,
    gameConfig: { formatId: selectedFormatId, startingLife },
    gameDecks,
    isPrefetchingCards: true,
    cardPrefetchProgress: null,
    isRenderingCards: false,
    debugInfo: "Starting engine...",
  });
  const engineLabel = engine === "Forge" ? "forge-wasm" : localEngineLabel();
  beginGame(engineLabel);
  announceLocalGame("Singleplayer");
  void beginOfflineGame({
    engine: engineLabel,
    format: selectedFormatId ?? null,
    startingLife,
    decks: gameDecks,
  });
  setErrorReportingEngine(engineLabel);
  const firstForgeStart = engine === "Forge" && platformType === "web" && !hasForgeWasmVerdict();
  const firstPrompt = firstForgeStart ? firstGameSignal(true) : null;
  if (firstForgeStart) beginForgeWasmTrial();
  try {
    const start = runtime.api.startGame({
      deck,
      startingLife,
      commanderName: commanderName ?? null,
      opponentDecks: opponentDecks ?? null,
      engine,
      aiController,
    });
    const result = await (firstPrompt
      ? withForgeStartTimeout(start.then((started) => firstPrompt.signal.then(() => started)))
      : start);
    if (!isLaunchCurrent()) {
      await runtime.api.endGame();
      throw new GameLaunchCancelledError();
    }
    set({ debugInfo: `Game started: ${result}.` });
    if (firstForgeStart) recordForgeWasmVerdict(true);
  } catch (error) {
    if (!isLaunchCurrent() && !(error instanceof GameLaunchCancelledError)) {
      throw new GameLaunchCancelledError();
    }
    if (firstPrompt && !(error instanceof GameLaunchCancelledError)) await runtime.api.endGame();
    // A launch that never became a game must not be reported as the next one.
    abandonOfflineGame();
    clearLocalGame();
    if (
      firstForgeStart &&
      isHostedEngineAvailable() &&
      !(error instanceof GameLaunchCancelledError)
    ) {
      const message = error instanceof Error ? error.message : String(error);
      recordForgeWasmVerdict(
        false,
        message === FORGE_START_TIMEOUT_MESSAGE ? "timeout" : "engine",
        message,
      );
      return initializeGame({
        deck,
        opponentDecks,
        formatId,
        set,
        get,
        commanderName,
        engine,
        aiController,
        isLaunchCurrent,
      });
    }
    throw error;
  } finally {
    firstPrompt?.stop();
  }
}
async function sendRepeatDirective(directive: DirectiveInput): Promise<void> {
  const { myPlayerSlot } = useGameStore.getState();
  if (!myPlayerSlot) throw new Error("No local player is available to record actions.");
  await getSelectedGameRuntime().api.sendDirective({ playerSlot: myPlayerSlot, directive });
}
export const useGameStore = create<GameState>()(
  devtools(
    (set, get) => ({
      gameView: null,
      currentPrompt: null,
      protocolError: null,
      isGameActive: false,
      gamePurpose: null,
      gameLaunchReady: false,
      gameLaunchHandle: null,
      activeEngine: null,
      debugInfo: "",
      fatalError: null,
      fatalExpected: false,
      engineCrash: null,
      ironsmithDeckError: null,
      isPrefetchingCards: false,
      cardPrefetchProgress: null,
      isRenderingCards: false,
      deferredQueue: [],
      isFlashing: false,
      isWaitingForResponse: false,
      seatAddressedStates: false,
      relinquishedPriority: false,
      recording: { type: "off" },
      repeatVote: null,
      gameConfig: null,
      gauntletId: null,
      singlePlayerSetup: null,
      isRestartingGame: false,
      gameInstanceId: null,
      replayId: null,
      selfConceded: false,
      isMultiplayer: false,
      isSpectator: false,
      isHost: false,
      myPlayerSlot: null,
      gameDecks: {},
      hiddenPlaymats: new Set<string>(),
      togglePlaymatHidden: (playerId) =>
        set((state) => {
          const next = new Set(state.hiddenPlaymats);
          if (next.has(playerId)) next.delete(playerId);
          else next.add(playerId);
          return { hiddenPlaymats: next };
        }),
      ignoredCardIds: new Set<string>(),
      toggleCardIgnored: (cardId) =>
        set((state) => {
          const next = new Set(state.ignoredCardIds);
          if (next.has(cardId)) next.delete(cardId);
          else next.add(cardId);
          return { ignoredCardIds: next };
        }),
      updateGameView: (view) => set({ gameView: view }),
      openReplay: ({ summary, frames }) => {
        if (get().isGameActive) return;
        set({
          replayId: summary.id,
          isGameActive: true,
          isPrefetchingCards: true,
          cardPrefetchProgress: null,
          fatalError: null,
          myPlayerSlot: summary.playerSlot,
          gameDecks: summary.decks,
          gameView: normalizeGameView(frames[0]!, null),
          debugInfo: "Opening replay...",
        });
      },
      showReplayFrame: (frame) => {
        if (get().replayId) set({ gameView: normalizeGameView(frame, null) });
      },
      closeReplay: () => {
        if (!get().replayId) return;
        set({
          replayId: null,
          isGameActive: false,
          isPrefetchingCards: false,
          myPlayerSlot: null,
          gameDecks: {},
          gameView: null,
          hiddenPlaymats: new Set<string>(),
          ignoredCardIds: new Set<string>(),
        });
      },
      setGameConfig: (config) => set({ gameConfig: config }),
      dismissIronsmithDeckError: () => set({ ironsmithDeckError: null }),
      startGame: async (
        purpose,
        deck,
        formatId,
        commanderName,
        opponentDecks,
        engine,
        gauntletId,
        setup,
      ) => {
        if (gameTeardownInFlight) await gameTeardownInFlight;
        if (get().isGameActive) return false;
        if (gameLaunchInFlight !== null || pendingGameCleanup.size > 0) {
          toast.info(`The previous game is still closing. Try again in a moment.`);
          return false;
        }
        const requestedEngine = setup?.engine ?? engine;
        if (purpose !== "manual" && requestedEngine === "Manabrew") {
          toast.error(MANABREW_ENGINE_UNAVAILABLE);
          return false;
        }
        const launchGeneration = ++gameLaunchGeneration;
        gameLaunchInFlight = launchGeneration;
        if (purpose === "match")
          trackClientMatchRequested(gauntletId ? "gauntlet" : "offline_setup");
        set({
          gamePurpose: purpose,
          gameLaunchReady: false,
          gameLaunchHandle: relayUsername(),
        });
        const runtimeKind =
          setup?.runtimeKind ??
          (requestedEngine === "Ironsmith" ? "ironsmith" : getSelectedGameRuntimeKind());
        const launchEngine =
          requestedEngine ??
          (runtimeKind === "ironsmith" ? "Ironsmith" : purpose === "manual" ? "Manabrew" : "Forge");
        const launchOpponents =
          opponentDecks?.length || runtimeKind === "manual-tabletop"
            ? (opponentDecks ?? [])
            : [deck];
        const singlePlayerSetup = structuredClone(
          setup ??
            createSinglePlayerSetup({
              deck,
              opponentDecks: launchOpponents,
              formatId: formatId ?? deck.format ?? "standard",
              commanderName,
              engine: launchEngine,
              runtimeKind,
              aiController: usePreferencesStore.getState().aiController,
            }),
        );
        singlePlayerSetup.runtimeKind = runtimeKind;
        singlePlayerSetup.aiController ??= usePreferencesStore.getState().aiController;
        set({
          gauntletId: gauntletId ?? null,
          singlePlayerSetup,
          isRestartingGame: false,
          gameInstanceId: crypto.randomUUID(),
        });
        try {
          selectGameRuntime(runtimeKind);
          await initializeGame({
            deck,
            opponentDecks: launchOpponents,
            formatId,
            commanderName,
            engine: launchEngine,
            aiController: singlePlayerSetup.aiController,
            set,
            get,
            isLaunchCurrent: () => launchGeneration === gameLaunchGeneration,
          });
          set({ gameLaunchReady: true });
          return true;
        } catch (e) {
          if (e instanceof GameLaunchCancelledError) return false;
          setErrorReportingEngine(null);
          set({
            isGameActive: false,
            gameLaunchReady: false,
            activeEngine: null,
            gauntletId: null,
            debugInfo: `Start failed: ${e}`,
            isPrefetchingCards: false,
          });
          console.error("[store] Failed to start game:", e);
          if (e instanceof IronsmithUnsupportedDeckError) {
            set({ ironsmithDeckError: e.issues });
          } else {
            toast.error(e instanceof Error ? e.message : `Failed to start game`);
          }
          return false;
        } finally {
          if (gameLaunchInFlight === launchGeneration) gameLaunchInFlight = null;
        }
      },
      restartGame: async () => {
        const { singlePlayerSetup, isRestartingGame } = get();
        const purpose = get().gamePurpose ?? "match";
        if (!singlePlayerSetup || isRestartingGame || gameLaunchInFlight !== null) return false;
        set({ isRestartingGame: true });
        chainNextOfflineGame(true);
        try {
          await get().endGame();
          const player = singlePlayerSetup.seats[0]?.deck;
          if (!player) return false;
          selectGameRuntime(
            singlePlayerSetup.runtimeKind ??
              (singlePlayerSetup.engine === "Ironsmith" ? "ironsmith" : "manabrew"),
          );
          return await get().startGame(
            purpose,
            player.sourceDeck,
            singlePlayerSetup.formatId,
            player.commanderName,
            singlePlayerSetup.seats.slice(1).map((seat) => seat.deck.sourceDeck),
            singlePlayerSetup.engine,
            undefined,
            singlePlayerSetup,
          );
        } finally {
          chainNextOfflineGame(false);
          set({ isRestartingGame: false });
        }
      },
      startManualTabletopGame: async (deck, formatId, commanderName) => {
        selectGameRuntime("manual-tabletop");
        const started = await get().startGame(
          "manual",
          deck,
          formatId ?? deck.format ?? "standard",
          commanderName,
        );
        if (!started) return;
        const runtime = getSelectedGameRuntime();
        if (!isManualTabletopApi(runtime)) return;
        const gameView = runtime.api.getGameView();
        if (!gameView) return;
        await runtime.api.applyManualAction({
          type: "replaceState",
          ...seedManualDeck(gameView, deck),
        });
        const prompt = await runtime.api.getPrompt();
        if (prompt) {
          applyPrompt(prompt as Prompt, "Manual", set, get);
        }
      },
      startManualRoomHost: async (localPlayerSlot: string) => {
        const runtime = getSelectedGameRuntime();
        if (!isManualTabletopApi(runtime)) {
          throw new Error("Manual room host requires the manual tabletop runtime.");
        }
        const roomHost = new BroadcastRoomHost({
          localPlayerSlot,
          mode: "authoritative-host",
          seats: [
            {
              kind: "local-human",
              playerSlot: localPlayerSlot,
              displayName: "You",
            },
          ],
        });
        startManualRoomSync({ roomHost, api: runtime.api });
        const gameView = runtime.api.getGameView();
        if (gameView) {
          await roomHost.broadcastManualState(gameView);
        }
        set({
          isMultiplayer: true,
          singlePlayerSetup: null,
          activeEngine: null,
          isHost: true,
          myPlayerSlot: localPlayerSlot,
          debugInfo: "Manual room host started.",
        });
      },
      startManualRoomClient: async (localPlayerSlot: string, initialGameView?: ClientGameView) => {
        selectGameRuntime("manual-tabletop");
        const runtime = getSelectedGameRuntime();
        if (!isManualTabletopApi(runtime)) {
          throw new Error("Manual room client requires the manual tabletop runtime.");
        }
        const roomHost = new BroadcastRoomHost({
          localPlayerSlot,
          mode: "relay-client",
          seats: [
            {
              kind: "local-human",
              playerSlot: localPlayerSlot,
              displayName: "You",
            },
          ],
        });
        startManualRoomSync({ roomHost, api: runtime.api });
        if (initialGameView) {
          await runtime.api.applyManualAction({
            type: "replaceState",
            gameView: initialGameView,
          });
          const prompt = await runtime.api.getPrompt();
          if (prompt) {
            applyPrompt(prompt as Prompt, "Manual", set, get);
          }
        }
        set({
          isGameActive: true,
          gamePurpose: "manual",
          gameLaunchReady: false,
          gameLaunchHandle: null,
          activeEngine: null,
          isMultiplayer: true,
          singlePlayerSetup: null,
          isHost: false,
          myPlayerSlot: localPlayerSlot,
          debugInfo: "Manual room client connected. Waiting for table state...",
        });
      },
      stopManualRoomSync: () => {
        stopActiveManualRoomSync();
      },
      startMultiplayerGame: async (
        playerNames,
        decks,
        commanderNames,
        enginePlayerIndex,
        localIsHost,
        startingLife,
        engine,
        format,
        hostPlayerSlot,
        botPlayerSlots,
      ) => {
        if (gameTeardownInFlight) await gameTeardownInFlight;
        // Guard against re-entry — a second start while one is already in
        // flight would tear down the first session's response channels in
        // the engine (game_manager.rs sees a takeover and drops the txs),
        // causing every recv_action in game 1 to return Concede and any
        // user clicks made between the two starts to queue in game 2's
        // channel where they'll be misrouted by `await_display_ack`.
        if (get().isGameActive || gameLaunchInFlight !== null || pendingGameCleanup.size > 0) {
          console.warn(
            "[store] startMultiplayerGame called while a game is already active — ignoring duplicate.",
          );
          return false;
        }
        const isSpectator = enginePlayerIndex < 0;
        const launchGeneration = ++gameLaunchGeneration;
        gameLaunchInFlight = launchGeneration;
        const gameDecks: Record<string, Deck> = {};
        decks.forEach((d, i) => {
          gameDecks[`player-${i}`] = d;
        });
        const server = useServerStore.getState();
        const session = peekActiveGameSession();
        if (server.currentRoom?.status === "Finished") localIsHost = false;
        const gauntletId =
          session?.roomId === server.currentRoom?.room_id && session?.gameId === server.gameId
            ? (session?.gauntletId ?? null)
            : null;
        set({ gauntletId });
        trackClientMatchRequested(clientMultiplayerSource(server.currentRoom, server.username));
        set({
          gamePurpose: "match",
          gameLaunchReady: false,
          gameLaunchHandle: relayUsername(),
        });
        if (server.currentRoom) {
          armActiveGameSession({
            roomId: server.currentRoom.room_id,
            gameId: server.gameId,
            gauntletId: gauntletId ?? undefined,
            isHost: localIsHost,
            spectator: isSpectator,
            username: server.username ?? "",
          });
        }
        try {
          set({
            isGameActive: true,
            activeEngine: engine ?? server.currentRoom?.engine ?? null,
            fatalError: null,
            fatalExpected: false,
            isMultiplayer: true,
            singlePlayerSetup: null,
            isRestartingGame: false,
            gameInstanceId: server.gameId || crypto.randomUUID(),
            isSpectator,
            isHost: localIsHost,
            myPlayerSlot: isSpectator ? null : `player-${enginePlayerIndex}`,
            ironsmithDeckError: null,
            engineCrash: null,
            gameView: null,
            currentPrompt: null,
            protocolError: null,
            deferredQueue: [],
            isFlashing: false,
            isWaitingForResponse: false,
            seatAddressedStates: false,
            relinquishedPriority: false,
            recording: { type: "off" },
            repeatVote: null,
            selfConceded: false,
            debugInfo: "Starting multiplayer game...",
            isPrefetchingCards: true,
            cardPrefetchProgress: null,
            isRenderingCards: false,
            gameDecks,
          });
          if (isSpectator) {
            resetSelectedGameRuntime();
            set({ debugInfo: "Watching live game." });
            return true;
          }
          const limited = useMultiplayerLimitedStore.getState();
          if (limited.matchReturn && limited.matchReturn.roomId === server.currentRoom?.room_id) {
            useMultiplayerLimitedStore.setState({
              matchReturn: { ...limited.matchReturn, started: true },
            });
          }
          const runtime =
            engine === "Ironsmith" ? selectGameRuntime("ironsmith") : resetSelectedGameRuntime();
          set({ debugInfo: "Starting engine..." });
          const serverState = useServerStore.getState();
          const engineLabel = roomEngineLabel(
            engine,
            localIsHost || serverState.hostingForgeRoom,
            getPlatform().type,
            !!serverState.currentRoom?.hosted && !!serverState.currentRoom?.official,
          );
          beginGame(engineLabel);
          setErrorReportingEngine(engineLabel);
          await runtime.api.startMultiplayerGame({
            playerNames,
            decks,
            commanderNames,
            enginePlayerIndex,
            localIsHost,
            startingLife,
            engine,
            format,
            hostPlayerSlot,
            botPlayerSlots,
          });
          if (launchGeneration !== gameLaunchGeneration) {
            await runtime.api.endGame();
            return false;
          }
          set({ gameLaunchReady: true, debugInfo: "Multiplayer game started." });
          return true;
        } catch (e) {
          if (launchGeneration !== gameLaunchGeneration) return false;
          setErrorReportingEngine(null);
          set({
            isGameActive: false,
            gameLaunchReady: false,
            activeEngine: null,
            isMultiplayer: false,
            isSpectator: false,
            isHost: false,
            myPlayerSlot: null,
            debugInfo: `Multiplayer start failed: ${e}`,
            isPrefetchingCards: false,
            gameDecks: {},
          });
          clearActiveGameSession();
          console.error("[store] Failed to start multiplayer game:", e);
          if (e instanceof IronsmithUnsupportedDeckError) {
            set({ ironsmithDeckError: e.issues });
          } else {
            toast.error(e instanceof Error ? e.message : `Failed to start multiplayer game`);
          }
          return false;
        } finally {
          if (gameLaunchInFlight === launchGeneration) gameLaunchInFlight = null;
        }
      },
      respond: async (output) => {
        if (get().isSpectator) return;
        if (get().isMultiplayer && useServerStore.getState().reconnect.phase !== "idle") {
          console.warn(`[store] respond(${output.type}) ignored — reconnecting`);
          return;
        }
        const promptType = get().currentPrompt?.input.type;
        if (!promptType) {
          console.warn("[store] respond() called with no active prompt");
          return;
        }
        const action = { type: promptType, output } as PromptOutput;
        // Single-prompt invariant: the engine sends exactly one prompt
        // at a time per agent and expects exactly one response. If a
        // response is already in flight, drop the duplicate — the modal
        // stays mounted briefly between ack send and the next prompt's
        // arrival (especially with multiplayer relay latency), so a
        // rapid second click would otherwise queue a stale action that
        // gets misrouted by the next recv on the engine side.
        if (get().isWaitingForResponse) {
          console.warn(`[store] respond(${output.type}) ignored — already waiting for a response`);
          return;
        }
        // A pass / empty combat declaration relinquishes priority: reflect
        // "waiting for others" optimistically, before the engine state lags in.
        const relinquishedPriority =
          output.type === "pass" ||
          ((output.type === "declareAttackers" || output.type === "declareBlockers") &&
            output.assignments.length === 0);
        try {
          noteAnswerSent();
          set({
            protocolError: null,
            isWaitingForResponse: true,
            relinquishedPriority,
            debugInfo: `Responding: ${output.type}`,
          });
          const { myPlayerSlot } = get();
          const promptId = Number(get().currentPrompt?.promptId ?? 0);
          const runtime = getSelectedGameRuntime();
          await runtime.api.respond({ action, playerSlot: myPlayerSlot, promptId });
        } catch (e) {
          set({
            isWaitingForResponse: false,
            relinquishedPriority: false,
            debugInfo: `Respond error: ${e}`,
          });
          console.error("Failed to respond:", e);
        }
      },
      concede: async () => {
        if (get().isSpectator) return;
        const runtime = getSelectedGameRuntime();
        if (runtime.capabilities.concedeBehavior === "end-session") {
          await get().endGame();
          return;
        }
        const { myPlayerSlot } = get();
        if (!myPlayerSlot) throw new Error("No local player is available to concede.");
        try {
          await runtime.api.sendDirective({
            playerSlot: myPlayerSlot,
            directive: { type: "concede" },
          });
          set({ selfConceded: true, currentPrompt: null, isWaitingForResponse: false });
        } catch (e) {
          console.warn("[store] concede directive failed:", e);
          throw e;
        }
      },
      endGame: (options) => {
        if (gameTeardownInFlight) return gameTeardownInFlight;
        if (get().replayId) {
          get().closeReplay();
          return Promise.resolve();
        }
        void finishReplayRecording();
        const teardown = (async () => {
          gameLaunchGeneration += 1;
          set({ gameLaunchReady: false });
          const activeSession = peekActiveGameSession();
          closeOfflineGame(get(), !!activeSession?.relayHost);
          if (!options?.preserveRoom) clearActiveGameSession();
          const runtime = getSelectedGameRuntime();
          const wasMultiplayer = get().isMultiplayer || (get().isRestartingGame && !!activeSession);
          const wasSpectator = get().isSpectator;
          if (peekGauntletMatch() && !get().gameView?.gameOver) await clearGauntletMatch();
          // Before the state is cleared: how the engine performed. A game the
          // relay knows about is reported to it; anything else goes to the hub.
          // Never throws, never blocks the teardown.
          if (!wasSpectator)
            reportEngineStats({
              multiplayer: wasMultiplayer,
              seats: Object.keys(get().gameDecks).length || 2,
              format: get().gameConfig?.formatId ?? null,
              endReason: get().engineCrash
                ? "error"
                : get().gameView?.gameOver
                  ? "gameOver"
                  : "left",
              gameId: engineReportGameId(
                wasMultiplayer && !activeSession?.relayHost,
                useServerStore.getState().gameId,
                currentOfflineGameId(),
              ),
              send: wasMultiplayer
                ? async (stats, gameId) => {
                    await getPlatform().server?.reportEngineStats(stats, gameId);
                  }
                : undefined,
            });
          setErrorReportingEngine(null);
          set({
            isGameActive: false,
            gamePurpose: null,
            gameLaunchReady: false,
            gameLaunchHandle: null,
            singlePlayerSetup: options?.preserveRoom ? get().singlePlayerSetup : null,
            isRestartingGame:
              options?.preserveRoom || (get().isRestartingGame && get().isGameActive),
            activeEngine: null,
            gauntletId: null,
            gameView: null,
            currentPrompt: null,
            protocolError: null,
            deferredQueue: [],
            isFlashing: false,
            isWaitingForResponse: false,
            seatAddressedStates: false,
            relinquishedPriority: false,
            recording: { type: "off" },
            repeatVote: null,
            selfConceded: false,
            engineCrash: null,
            isMultiplayer: false,
            isSpectator: false,
            isHost: false,
            myPlayerSlot: null,
            gameDecks: {},
            hiddenPlaymats: new Set<string>(),
            ignoredCardIds: new Set<string>(),
          });
          stopActiveManualRoomSync();
          resetSelectedGameRuntime();
          const withTimeout = <T>(promise: Promise<T>, label: string): Promise<T | void> => {
            pendingGameCleanup.add(promise);
            const clearPending = () => {
              pendingGameCleanup.delete(promise);
            };
            void promise.then(clearPending, clearPending);
            if (get().isRestartingGame) return promise;
            let clearTimer: () => void = () => undefined;
            const timeout = new Promise<void>((resolve) => {
              const timer = setTimeout(() => {
                console.warn(`${label} timed out after 2s`);
                resolve();
              }, 2000);
              clearTimer = () => clearTimeout(timer);
            });
            return Promise.race([promise, timeout]).finally(clearTimer);
          };
          if (
            wasMultiplayer &&
            !options?.preserveRoom &&
            !useMultiplayerLimitedStore.getState().matchReturn
          ) {
            try {
              await withTimeout(useServerStore.getState().leaveRoom(), "leaveRoom()");
            } catch (e) {
              console.warn("Failed to leave multiplayer room after game end:", e);
            }
          }
          try {
            if (!wasSpectator) await withTimeout(runtime.api.endGame(), "runtime.endGame()");
          } catch (e) {
            console.warn("runtime.endGame() failed:", e);
          }
          if (activeSession?.relayHost && !options?.preserveRoom) {
            try {
              await stopLocalHostedAiRelay();
            } catch (e) {
              console.warn("stopLocalHostedAiRelay() failed:", e);
            }
          }
        })();
        gameTeardownInFlight = teardown;
        const clearTeardown = () => {
          if (gameTeardownInFlight === teardown) gameTeardownInFlight = null;
        };
        void teardown.then(clearTeardown, clearTeardown);
        return teardown;
      },
      setMultiplayerState: (isMultiplayer, isHost, myPlayerSlot) => {
        set({
          isMultiplayer,
          ...(isMultiplayer && gameLaunchInFlight === null ? { singlePlayerSetup: null } : {}),
          isHost,
          myPlayerSlot,
          activeEngine: isMultiplayer
            ? (useServerStore.getState().currentRoom?.engine ?? null)
            : null,
        });
      },
      requestRestore: async (checkpointId) => {
        const { myPlayerSlot } = get();
        if (!myPlayerSlot) throw new Error("No local player is available to request a restore.");
        await getSelectedGameRuntime().api.sendDirective({
          playerSlot: myPlayerSlot,
          directive: { type: "requestRestore", checkpointId },
        });
      },
      startRecording: () => sendRepeatDirective({ type: "startRecording" }),
      stopRecording: () => sendRepeatDirective({ type: "stopRecording" }),
      requestRepeat: (iterations) => sendRepeatDirective({ type: "requestRepeat", iterations }),
      voteRepeat: (voteId, accept) => sendRepeatDirective({ type: "repeatVote", voteId, accept }),
      voteRestore: async (voteId, accept) => {
        const { myPlayerSlot } = get();
        if (!myPlayerSlot) throw new Error("No local player is available to vote.");
        await getSelectedGameRuntime().api.sendDirective({
          playerSlot: myPlayerSlot,
          directive: { type: "restoreVote", voteId, accept },
        });
      },
    }),
    { name: "game", enabled: import.meta.env.DEV },
  ),
);
// Dev-only seam for the UI e2e suite (tests/e2e-ui): the tests need the LIVE
// store instance, and a dynamic `import("/src/stores/useGameStore.ts")` from
// the page context duplicates the module once vite's HMR stamps the module
// graph with `?t=` query params. Never present in production builds.
if (import.meta.env.DEV && typeof window !== "undefined") {
  (
    window as unknown as {
      __gameStore?: typeof useGameStore;
    }
  ).__gameStore = useGameStore;
}
