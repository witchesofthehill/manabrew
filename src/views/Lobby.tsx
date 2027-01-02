import { TablesList } from "@/components/lobby/TablesList";
import { SharedDeckLobby } from "@/components/lobby/SharedDeckLobby";
import { LobbySidePanel } from "@/components/lobby/LobbySidePanel";
import type { ConnectionState } from "@/components/lobby/UserList";
import { TableSetup } from "@/components/lobby/TableSetup";
import { TableCreatingSplash } from "@/components/lobby/TableCreatingSplash";
import { CreateGameDialog } from "@/components/lobby/CreateGameDialog";
import { useLobbyDeckSelection } from "@/components/lobby/useLobbyDeckSelection";
import { LeaveGameModal } from "@/components/game/modals";
import { Button } from "@/components/ui/button";
import { useEffect, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useIsDesktop, useIsTouch } from "@/hooks/useBreakpoints";
import { leaveRoomWithClientAnalytics } from "@/lib/clientAnalyticsLobby";
import { useServerStore } from "@/stores/useServerStore";
import { useXmageSeatStore } from "@/stores/useXmageSeatStore";
import { useInviteStore } from "@/stores/useInviteStore";
import { useMultiplayerDraftStore } from "@/stores/useMultiplayerDraftStore";
import { useMultiplayerSealedStore } from "@/stores/useMultiplayerSealedStore";
import { useMultiplayerLimitedStore } from "@/stores/useMultiplayerLimitedStore";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { useAuthStore } from "@/stores/useAuthStore";
import { relayUsername } from "@/lib/relayUsername";
import { useOwnedDecks } from "@/hooks/useOwnedDecks";
import { startDraftAsHost, type DraftHostParticipant } from "@/game/draftHost";
import { buildEngineGameRouteState } from "@/game/engineGameLaunch";
import { localAiTableLaunch } from "@/game/localAiTable";
import { useGameStore } from "@/stores/useGameStore";
import { startMpSealed } from "@/game/sealedStart";
import { limitedGameLaunch, peekLimitedMatchReturn } from "@/game/limitedSession";
import { getDeckFingerprint } from "@/lib/decks";
import { getFormat } from "@/lib/formats";
import { ROUTES } from "@/lib/constants";
import { peekActiveGameSession } from "@/lib/activeGameSession";
import { requestMatchNotifications } from "@/lib/matchNotification";
import { cn } from "@/lib/utils";
import { getPlatform } from "@/platform";
import { RELAY_FEATURE, START_GAME_FAILURE_CODES } from "@/types/server";
import type {
  DraftConfig,
  GameFormat,
  GameStartedPayload,
  ServerErrorCode,
  ServerErrorPayload,
} from "@/types/server";
import type { Deck } from "@/protocol/deck";
import { toast } from "sonner";
import { Settings, Users } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { findOrHostLanRelay, isUnreachable } from "@/lib/lanRelay";
import { useTableAutoStart } from "@/components/lobby/useTableAutoStart";
import { tableController } from "@/components/lobby/tables.utils";
import { commanderQueueDecks } from "@/lib/queueDecks";
import { trackClientUiAction } from "@/lib/clientAnalyticsFunnel";

const START_GAME_ACK_TIMEOUT_MS = 5000;
function awaitGameStartedAck(roomId: string): Promise<void> {
  const events = getPlatform().events;
  return new Promise((resolve, reject) => {
    const unsubs: Array<() => void> = [];
    const cleanup = () => unsubs.forEach((fn) => fn());
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("server did not acknowledge StartGame in time"));
    }, START_GAME_ACK_TIMEOUT_MS);
    unsubs.push(
      events.on<GameStartedPayload>("server:game_started", (payload) => {
        if (payload.room_id !== roomId) return;
        clearTimeout(timeout);
        cleanup();
        resolve();
      }),
    );
    unsubs.push(
      events.on<ServerErrorPayload>("server:error", (payload) => {
        if (!START_GAME_FAILURE_CODES.has(payload.code as ServerErrorCode)) return;
        clearTimeout(timeout);
        cleanup();
        reject(new Error(payload.message || payload.code));
      }),
    );
  });
}
export default function Lobby() {
  const location = useLocation();
  const shareParams = new URLSearchParams(location.search);
  const sharedCode = shareParams.get("d");
  const navigate = useNavigate();
  const xmageRoomId = useXmageSeatStore((s) => s.roomId);
  const isDesktop = useIsDesktop();
  const isTouch = useIsTouch();
  const showDesktopPanel = isDesktop && !isTouch;
  const initialRouteState = location.state as {
    preferredSavedDeckId?: unknown;
    preferredHubDeckId?: unknown;
  } | null;
  const initialPreferredSavedDeckId =
    typeof initialRouteState?.preferredSavedDeckId === "string"
      ? initialRouteState.preferredSavedDeckId
      : undefined;
  const initialPreferredHubDeckId =
    typeof initialRouteState?.preferredHubDeckId === "string"
      ? initialRouteState.preferredHubDeckId
      : undefined;
  const {
    connected,
    connecting,
    error,
    username,
    playerId,
    rooms: relayRooms,
    currentRoom,
    roomPassword,
    hostingForgeRoom,
    players,
    gameStarted,
    gameRoomId,
    playerOrder,
    playerDecks,
    startingLife,
    connect,
    connectPreferred,
    switchingRelay,
    lanTarget,
    listRooms,
    listPlayers,
    joinRoom,
    leaveRoom,
    setDeckSelection,
    setReady,
    setFormat,
    setMaxPlayers,
    startGame,
    relayFeatures,
  } = useServerStore();
  const rooms = relayRooms.filter((room) => room.engine !== "Manabrew");
  const chatEnabled = relayFeatures.includes(RELAY_FEATURE.Chat);
  const pendingInviteCount = useInviteStore((s) => s.invites.length);
  const invitesEnabled = relayFeatures.includes(RELAY_FEATURE.RoomInvites);
  const prefs = usePreferencesStore();
  const accountHandle = useAuthStore((s) =>
    s.status === "signedIn" ? (s.account?.handle ?? null) : null,
  );
  const myUsername = username ?? relayUsername();
  const connectionState: ConnectionState = connected
    ? "connected"
    : connecting
      ? "connecting"
      : "disconnected";
  const savedDecks = useOwnedDecks();
  const lanTried = useRef(false);
  const lanDetail = lanTarget
    ? lanTarget.hosting
      ? "Hosting on your network"
      : `On your network · ${lanTarget.name ?? "nearby host"}`
    : undefined;
  const [settingUp, setSettingUp] = useState(false);
  const [creatingLabel, setCreatingLabel] = useState<string | null>(null);
  const [preferredSavedDeckId] = useState(initialPreferredSavedDeckId);
  const [preferredHubDeckId] = useState(initialPreferredHubDeckId);
  const lastPlayedSavedDeck = savedDecks.find((saved) => saved.id === prefs.lastPlayedDeckId);
  const roomFormatId = currentRoom?.format ? currentRoom.format.toLowerCase() : "standard";
  const roomDeckFormat = getFormat(roomFormatId)?.deckFormat ?? roomFormatId;
  const deckDialogPreSelectedId =
    preferredSavedDeckId ??
    (lastPlayedSavedDeck && (lastPlayedSavedDeck.deck.format ?? "standard") === roomDeckFormat
      ? lastPlayedSavedDeck.id
      : undefined);
  const [refreshingLobby, setRefreshingLobby] = useState(false);
  const [playersDrawerOpen, setPlayersDrawerOpen] = useState(false);
  const [startingLimited, setStartingLimited] = useState(false);
  const [startingGame, setStartingGame] = useState(false);
  const tableAnnouncement = useRef(0);
  const askedForDeck = useRef<string | null>(null);
  const mySelection = useRef<{ deck: Deck; commanderName?: string } | null>(null);
  const [confirmLeaveHostedGame, setConfirmLeaveHostedGame] = useState(false);
  const deckSelection = useLobbyDeckSelection({
    room: currentRoom,
    username,
    onSelectPlayerDeck: (deck, commanderName, publishedDeckId) =>
      handleDeckSelection(deck.name, deck, commanderName, publishedDeckId),
  });
  // XMage gives out a seat only with a deck, and its own players take the free
  // ones meanwhile, so ask for the deck right away.
  const xmageTableId =
    currentRoom?.engine === "Xmage" && currentRoom.status === "Lobby" ? currentRoom.room_id : null;
  useEffect(() => {
    if (!xmageTableId || !username || askedForDeck.current === xmageTableId) return;
    askedForDeck.current = xmageTableId;
    deckSelection.selectSeat(username);
  }, [deckSelection, username, xmageTableId]);
  useEffect(() => {
    if (currentRoom) {
      setPlayersDrawerOpen(false);
      setSettingUp(false);
    }
  }, [currentRoom]);
  useEffect(() => {
    if (!initialPreferredSavedDeckId && !initialPreferredHubDeckId) return;
    navigate(location.pathname, { replace: true, state: null });
  }, [initialPreferredHubDeckId, initialPreferredSavedDeckId, location.pathname, navigate]);
  // Leaving tears down the embedded Forge node (stopRoom), which kills the
  // game for everyone still playing — by design. Make the host confirm it.
  const handleLeaveRoom = () => {
    trackClientUiAction("lobby_leave");
    if (hostingForgeRoom && currentRoom?.status === "InGame") {
      setConfirmLeaveHostedGame(true);
      return;
    }
    void leaveRoomWithClientAnalytics();
  };
  const draftMode = useMultiplayerDraftStore((s) => s.mode);
  const draftSessionId = useMultiplayerDraftStore((s) => s.sessionId);
  const retainedKind = useMultiplayerLimitedStore((s) => s.kind);
  const retainedPhase = useMultiplayerLimitedStore((s) => s.phase);
  useEffect(() => {
    if (
      (draftMode === "drafting" && draftSessionId) ||
      (retainedKind === "draft" && retainedPhase !== "idle")
    ) {
      navigate(`${ROUTES.DRAFT}/multiplayer`);
    }
  }, [draftMode, draftSessionId, retainedKind, retainedPhase, navigate]);
  const sealedMode = useMultiplayerSealedStore((s) => s.mode);
  useEffect(() => {
    if (sealedMode === "building" || (retainedKind === "sealed" && retainedPhase !== "idle")) {
      navigate(`${ROUTES.SEALED}/multiplayer`);
    }
  }, [sealedMode, retainedKind, retainedPhase, navigate]);
  // Nobody answered where we were told to look. Somebody on this network may be
  // hosting, and if not, we can. Either way what comes back is an ordinary
  // relay and the rest of the lobby never learns which one it got.
  useEffect(() => {
    if (connected || connecting || !isUnreachable(error) || lanTried.current) return;
    const name = relayUsername();
    if (!name) return;
    lanTried.current = true;
    void findOrHostLanRelay().then(async (target) => {
      if (!target) return;
      await connect(target.host, target.port, name, target.password, true);
      if (!useServerStore.getState().error) useServerStore.getState().adoptLanTarget(target);
    });
  }, [connected, connecting, error, connect]);

  // Usually already connected by the home screen. When not, the store makes
  // the same choice it made there: a relay on this network, else the
  // configured one.
  useEffect(() => {
    // A new guest's name is not saved yet, so after a reload only the session knows who holds the seat.
    const name = peekActiveGameSession()?.username || relayUsername();
    if (connected || connecting || error || switchingRelay || !name) return;
    void connectPreferred(name);
  }, [
    connectPreferred,
    connected,
    connecting,
    error,
    switchingRelay,
    prefs.serverUsername,
    accountHandle,
  ]);

  // Poll lobby data every 5s while connected
  useEffect(() => {
    if (!connected) return;
    const id = setInterval(() => {
      listRooms();
      listPlayers();
    }, 5000);
    return () => clearInterval(id);
  }, [connected, listRooms, listPlayers]);
  useEffect(() => {
    if (!gameStarted || playerOrder.length === 0) return;
    if (!currentRoom || currentRoom.status !== "InGame") return;
    if (gameRoomId !== currentRoom.room_id) return;
    if (currentRoom.engine === "Manabrew" && peekLimitedMatchReturn()?.roomId === gameRoomId)
      return;
    const limitedLaunch = limitedGameLaunch({
      room_id: gameRoomId,
      game_id: useServerStore.getState().gameId,
      player_order: playerOrder,
      player_decks: playerDecks,
      starting_life: startingLife,
    });
    if (limitedLaunch) {
      navigate(ROUTES.PLAY, { replace: true, state: limitedLaunch });
      return;
    }
    if (currentRoom?.draft_config) {
      useServerStore.setState({ gameStarted: false });
      return;
    }
    if (currentRoom?.sealed_config) {
      useServerStore.setState({ gameStarted: false });
      if (currentRoom.status === "InGame" && username) {
        const room = currentRoom;
        const amHost = room.host === username;
        void startMpSealed({ room, username }).catch((err) => {
          toast.error(`Failed to open sealed pool: ${String(err)}`);
          if (amHost) {
            void useServerStore
              .getState()
              .endGame()
              .catch(() => {});
          }
        });
      }
      return;
    }
    const launch = buildEngineGameRouteState(
      username,
      currentRoom,
      playerOrder,
      playerDecks,
      startingLife,
    );
    if (launch.error) {
      useServerStore.setState({ gameStarted: false });
      toast.error(launch.error);
      if (currentRoom.host === username) {
        void useServerStore.getState().endGame();
      } else {
        void useServerStore.getState().leaveRoom();
      }
      return;
    }
    useServerStore.setState({ gameStarted: false });
    const { isGameActive, isMultiplayer } = useGameStore.getState();
    if (
      launch.state?.engine === "Xmage" &&
      !launch.state.spectator &&
      !(isGameActive && isMultiplayer)
    ) {
      useXmageSeatStore.getState().take(launch.state);
      return;
    }
    navigate(ROUTES.PLAY, { replace: true, state: launch.state });
  }, [
    gameStarted,
    gameRoomId,
    currentRoom,
    navigate,
    playerDecks,
    playerOrder,
    startingLife,
    username,
  ]);
  async function refreshLobbyData() {
    if (!connected || refreshingLobby) return;
    setRefreshingLobby(true);
    try {
      await Promise.all([listRooms(), listPlayers()]);
    } finally {
      setRefreshingLobby(false);
    }
  }
  async function handleJoinRoom(roomId: string, password?: string, format?: GameFormat) {
    trackClientUiAction("lobby_join");
    await joinRoom(roomId, password);
    if (format) await setFormat(format);
  }
  async function announceTable(deck: Deck) {
    const request = ++tableAnnouncement.current;
    const { currentRoom: room, username: currentUsername } = useServerStore.getState();
    const server = getPlatform().server;
    if (!room || !server || tableController(room) !== currentUsername) return;
    if (room.matchmade_bracket || room.status !== "Lobby") return;
    if (room.format !== "Commander" && room.format !== "Any") return;
    if (room.password_protected || room.draft_config || room.sealed_config) return;
    if (!useServerStore.getState().hasRelayFeature(RELAY_FEATURE.Matchmaking)) return;
    try {
      await server.announceTable(null);
      const [queued] = await commanderQueueDecks([deck]);
      const current = useServerStore.getState().currentRoom;
      if (
        request !== tableAnnouncement.current ||
        current?.room_id !== room.room_id ||
        current.status !== "Lobby" ||
        tableController(current) !== useServerStore.getState().username
      )
        return;
      if (queued) await server.announceTable(queued.bracket);
    } catch {
      if (request === tableAnnouncement.current)
        toast.error("Could not find queued players for your table. You can still invite friends.");
    }
  }
  async function handleDeckSelection(
    deckName: string,
    deck: Deck,
    commanderName?: string,
    publishedDeckId?: string,
  ) {
    if (currentRoom?.engine === "Xmage") requestMatchNotifications();
    await setDeckSelection(deckName, deck, commanderName, publishedDeckId);
    mySelection.current = { deck, commanderName };
    const fingerprint = getDeckFingerprint(deck);
    const savedId = savedDecks.find((saved) => getDeckFingerprint(saved.deck) === fingerprint)?.id;
    if (savedId) prefs.setLastPlayedDeckId(savedId);
    if (
      currentRoom &&
      (currentRoom.engine === "Xmage" || username === tableController(currentRoom))
    ) {
      await setReady(true);
    }
    void announceTable(deck);
  }
  async function handleStartGame() {
    const room = currentRoom;
    if (!room || startingGame) return;
    trackClientUiAction("lobby_start");
    setStartingGame(true);
    const local = localAiTableLaunch(room, username, hostingForgeRoom, mySelection.current);
    if (local) {
      try {
        const started = await useGameStore
          .getState()
          .startGame(
            "match",
            local.playerDeck,
            local.formatId,
            local.commanderName,
            local.opponentDecks,
            "Forge",
          );
        if (started) navigate(ROUTES.PLAY);
      } finally {
        setStartingGame(false);
      }
      return;
    }
    const ackPromise = awaitGameStartedAck(room.room_id);
    ackPromise.catch(() => {});
    try {
      await startGame();
      await ackPromise;
    } catch (e) {
      toast.error(`Failed to start game: ${String(e)}`);
    } finally {
      setStartingGame(false);
    }
  }
  async function handleStartDraft() {
    const room = currentRoom;
    if (!room || !username) return;
    const config: DraftConfig | undefined = room.draft_config;
    if (!config) {
      toast.error(`This room has no draft config \u2014 recreate it as a Draft room.`);
      return;
    }
    if (!relayFeatures.includes(RELAY_FEATURE.LimitedSessionRecovery)) {
      toast.error("Update the relay before starting a recoverable Limited session.");
      return;
    }
    if (config.pick_seconds && !relayFeatures.includes(RELAY_FEATURE.LimitedDraftClocks)) {
      toast.error("Update the relay before starting a timed draft.");
      return;
    }
    setStartingLimited(true);
    try {
      const participants: DraftHostParticipant[] = room.players
        .filter((p) => p.username !== username)
        .map((p) => ({ playerSlot: p.username, displayName: p.username, isBot: p.is_bot }));
      const ackPromise = awaitGameStartedAck(room.room_id);
      ackPromise.catch(() => {});
      try {
        await startGame("Draft");
        await ackPromise;
      } catch (e) {
        toast.error(`Failed to start draft: ${String(e)}`);
        return;
      }
      const result = await startDraftAsHost({
        roomId: room.room_id,
        hostSlot: username,
        hostName: username,
        participants,
        config: {
          setCode: config.set_code,
          cubeId: config.cube_id,
          cubeName: config.cube_name,
          podSize: room.max_players,
          rounds: config.rounds,
          picksPerPass: config.picks_per_pass,
          seed: config.seed,
          pickSeconds: config.pick_seconds,
          fillWithBots: config.fill_with_bots,
        },
      });
      if (!result.ok) {
        toast.error(`Failed to start draft: ${result.error}`);
        await useServerStore
          .getState()
          .endGame()
          .catch(() => {});
      }
    } finally {
      setStartingLimited(false);
    }
  }
  async function handleStartSealed() {
    const room = currentRoom;
    if (!room || !username) return;
    if (!room.sealed_config) {
      toast.error(`This room has no sealed config \u2014 recreate it as a Sealed room.`);
      return;
    }
    if (!relayFeatures.includes(RELAY_FEATURE.LimitedSessionRecovery)) {
      toast.error("Update the relay before starting a recoverable Limited session.");
      return;
    }
    setStartingLimited(true);
    try {
      const ackPromise = awaitGameStartedAck(room.room_id);
      ackPromise.catch(() => {});
      try {
        await startGame("Sealed");
        await ackPromise;
      } catch (e) {
        toast.error(`Failed to start sealed: ${String(e)}`);
      }
    } finally {
      setStartingLimited(false);
    }
  }
  async function handleSetMaxPlayers(maxPlayers: number) {
    trackClientUiAction("lobby_max_players");
    try {
      await setMaxPlayers(maxPlayers);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Failed to change player count.`);
    }
  }
  useTableAutoStart({
    room: currentRoom,
    username,
    spawnBot: async (botName, deck) => {
      if (!currentRoom) return;
      try {
        await deckSelection.spawnBot({
          roomId: currentRoom.room_id,
          roomPassword,
          username: botName,
          deckName: deck.name,
          deck: deck.deck,
          commanderName: deck.commanderName ?? null,
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to spawn bot.");
      }
    },
    start: handleStartGame,
  });
  const waitingAtXmage = currentRoom !== null && currentRoom.room_id === xmageRoomId;
  return (
    <div className="flex h-full w-full min-h-0 pb-[max(0px,calc(100dvh-var(--visual-viewport-height)-var(--visual-viewport-top)))]">
      <div className="flex min-w-0 flex-1 flex-col">
        {sharedCode !== null && (
          <SharedDeckLobby
            key={sharedCode}
            code={sharedCode}
            roomId={shareParams.get("room")}
            canSelect={
              !deckSelection.busy &&
              !deckSelection.open &&
              deckSelection.selectedUsername === username
            }
            onSelect={deckSelection.selectDeck}
          />
        )}
        {(!connected || (!showDesktopPanel && !!myUsername)) && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-4 py-2 sm:px-6 lg:px-8">
            {!connected && error && (
              <Button size="sm" variant="outline" onClick={() => connectPreferred(relayUsername())}>
                Retry connection
              </Button>
            )}
            {!connected && !connecting && (
              <Button size="sm" variant="ghost" onClick={() => navigate(ROUTES.SETTINGS)}>
                <Settings /> Multiplayer settings
              </Button>
            )}
            {myUsername && (
              <Button
                size="sm"
                variant="ghost"
                className="md:pointer-fine:hidden"
                onClick={() => setPlayersDrawerOpen(true)}
                title={`Show players and chat`}
              >
                <Users /> {chatEnabled ? `Players & chat` : `Players`}
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-ui-meta",
                    pendingInviteCount > 0
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {pendingInviteCount > 0 ? pendingInviteCount : players.length}
                </span>
              </Button>
            )}
          </div>
        )}

        <div className="flex-1 min-h-0">
          {settingUp && !currentRoom ? (
            <TableSetup
              username={myUsername}
              onClose={() => setSettingUp(false)}
              onCreatingChange={setCreatingLabel}
            />
          ) : creatingLabel ? (
            <TableCreatingSplash label={creatingLabel} />
          ) : currentRoom?.matchmade_bracket && !currentRoom.table_bracket ? (
            <TableCreatingSplash label="Starting your game" />
          ) : (
            <TablesList
              onWatchRoom={(roomId, password) =>
                useServerStore.getState().joinRoom(roomId, password, true)
              }
              rooms={rooms}
              currentRoom={waitingAtXmage ? null : currentRoom}
              waitingRoom={waitingAtXmage ? currentRoom : null}
              roomPassword={roomPassword}
              username={username}
              onNewGame={() => {
                trackClientUiAction("lobby_new_table");
                setSettingUp(true);
              }}
              onRefresh={() => {
                trackClientUiAction("lobby_refresh");
                return refreshLobbyData();
              }}
              refreshing={refreshingLobby}
              refreshDisabled={!connected || connecting}
              disabled={!connected || connecting}
              onJoinRoom={handleJoinRoom}
              onLeaveRoom={handleLeaveRoom}
              onSetReady={(ready) => {
                trackClientUiAction("lobby_ready");
                return setReady(ready);
              }}
              onSetFormat={(format) => {
                trackClientUiAction("lobby_format");
                return setFormat(format);
              }}
              onSetMaxPlayers={handleSetMaxPlayers}
              deckSelection={{
                selectedUsername: deckSelection.selectedUsername,
                onSelectSeat: (...args: Parameters<typeof deckSelection.selectSeat>) => {
                  trackClientUiAction("lobby_seat");
                  return deckSelection.selectSeat(...args);
                },
                busy: deckSelection.busy,
              }}
              onStartGame={handleStartGame}
              onStartDraft={() => {
                trackClientUiAction("lobby_start_limited");
                return handleStartDraft();
              }}
              onStartSealed={() => {
                trackClientUiAction("lobby_start_limited");
                return handleStartSealed();
              }}
              startingLimited={startingLimited}
              startingGame={startingGame}
              onAddBot={(seatIndex) => {
                trackClientUiAction("lobby_add_bot");
                return deckSelection.addBot(seatIndex);
              }}
              onRemoveBot={(botUsername) => {
                trackClientUiAction("lobby_remove_bot");
                return deckSelection.removeBot(botUsername);
              }}
              mySpawnedBots={deckSelection.ownedBots}
            />
          )}
        </div>
      </div>

      {myUsername && (
        <aside className="hidden w-80 shrink-0 flex-col md:pointer-fine:flex lg:w-96">
          <div className="m-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card/70 shadow-sm backdrop-blur-md">
            <LobbySidePanel
              players={players}
              rooms={rooms}
              currentRoom={currentRoom}
              currentPlayerId={playerId}
              currentUsername={myUsername}
              connectionState={connectionState}
              chatEnabled={chatEnabled}
              invitesEnabled={invitesEnabled}
              connectionDetail={lanDetail}
              onJoinRoom={handleJoinRoom}
            />
          </div>
        </aside>
      )}

      {myUsername && (
        <Sheet open={playersDrawerOpen} onOpenChange={setPlayersDrawerOpen}>
          <SheetContent side="right" className="w-80 max-w-[88vw] p-0 sm:w-96">
            <SheetTitle className="sr-only">Players and chat</SheetTitle>
            <LobbySidePanel
              players={players}
              rooms={rooms}
              currentRoom={currentRoom}
              currentPlayerId={playerId}
              currentUsername={myUsername}
              connectionState={connectionState}
              chatEnabled={chatEnabled}
              invitesEnabled={invitesEnabled}
              layout="tabs"
              connectionDetail={lanDetail}
              onJoinRoom={handleJoinRoom}
            />
          </SheetContent>
        </Sheet>
      )}

      {currentRoom && deckSelection.open && (
        <CreateGameDialog
          open
          onOpenChange={deckSelection.setOpen}
          mode="lobby"
          engineKind={currentRoom.engine}
          forcedFormatId={roomFormatId}
          preSelectedDeck={deckSelection.selectedDeck}
          preSelectedDeckId={
            deckSelection.selectedUsername === username ? deckDialogPreSelectedId : undefined
          }
          preSelectedHubDeckId={
            deckSelection.selectedUsername === username ? preferredHubDeckId : undefined
          }
          target={deckSelection.selectedUsername === username ? "player" : "bot"}
          onStart={(deck, _formatId, commanderName, _playerCount, publishedDeckId) => {
            trackClientUiAction(
              deckSelection.selectedUsername === username ? "lobby_deck" : "lobby_bot_deck",
            );
            return deckSelection.selectDeck(deck, commanderName, publishedDeckId);
          }}
        />
      )}

      {confirmLeaveHostedGame && (
        <LeaveGameModal
          onStay={() => setConfirmLeaveHostedGame(false)}
          onLeave={async () => {
            await leaveRoom();
            setConfirmLeaveHostedGame(false);
          }}
        />
      )}
    </div>
  );
}
