import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { getPlatform } from "@/platform";
import { buildEngineGameRouteState } from "@/game/engineGameLaunch";
import { stopLocalHostedAiRelay, teardownForgeAiSession } from "@/game/hostedAiPlay";
import {
  activeGameSessionAtPageLoad,
  clearActiveGameSession,
  isActiveGameSessionAbandonmentPending,
  isActiveGameSessionAtPageLoadCurrent,
} from "@/lib/activeGameSession";
import { peekSpawnedBots } from "@/lib/spawnedBots";
import { isPromptLoggingEnabled } from "@/lib/debugPrompts";
import { useGameStore } from "@/stores/useGameStore";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { useServerStore } from "@/stores/useServerStore";
import { useXmageSeatStore } from "@/stores/useXmageSeatStore";
import { useMultiplayerLimitedStore } from "@/stores/useMultiplayerLimitedStore";
const NO_GAME_FOUND_AFTER_MS = 5000;
const rlog = (...args: unknown[]) => {
  if (isPromptLoggingEnabled()) console.log("[resume]", ...args);
};
export function useGameSessionResume() {
  const navigate = useNavigate();
  const connected = useServerStore((s) => s.connected);
  const currentRoom = useServerStore((s) => s.currentRoom);
  const username = useServerStore((s) => s.username);
  const gameStarted = useServerStore((s) => s.gameStarted);
  const gameRoomId = useServerStore((s) => s.gameRoomId);
  const session = activeGameSessionAtPageLoad();
  const limitedMatchReturn = useMultiplayerLimitedStore((state) => state.matchReturn);
  const limitedRoomEngine = useMultiplayerLimitedStore((state) => state.originalRoom?.engine);
  const hasLimitedReturn = session != null && limitedMatchReturn?.roomId === session.roomId;
  const recoveringLegacyLimited = hasLimitedReturn && limitedRoomEngine === "Manabrew";
  const recoveringLimitedMatch = recoveringLegacyLimited || (hasLimitedReturn && session.isHost);
  const settled = useRef(false);
  const resyncRequested = useRef(false);
  const respawnedBots = useRef(new Set<string>());
  const cancellationHandled = useRef(false);
  useEffect(() => {
    rlog("mount: session marker =", session);
  }, [session]);
  useEffect(() => {
    if (!session || recoveringLimitedMatch || !isActiveGameSessionAtPageLoadCurrent()) return;
    let cancelled = false;
    void (async () => {
      if (getPlatform().type === "tauri" && (session.ownsForgeHost || session.relayHost)) {
        const [forgeRoomRunning, localRelayRunning] = await Promise.all([
          getPlatform()
            .invoke<boolean>("forge_room_running")
            .catch(() => false),
          session.relayHost
            ? getPlatform()
                .invoke<boolean>("local_relay_running")
                .catch(() => false)
            : Promise.resolve(true),
        ]);
        if (cancelled) return;
        if (!forgeRoomRunning || !localRelayRunning) {
          settled.current = true;
          clearActiveGameSession();
          useServerStore.setState({ hostingForgeRoom: false });
          await useServerStore.getState().leaveRoom();
          if (localRelayRunning && session.relayHost) await stopLocalHostedAiRelay();
          toast.info(`Your previous desktop Forge game ended when the app closed.`);
          navigate("/lobby", { replace: true });
          return;
        }
      }
      if (cancelled) return;
      const server = useServerStore.getState();
      if (session.ownsForgeHost) {
        useServerStore.setState({ hostingForgeRoom: true });
      }
      if (server.connected || server.connecting) {
        rlog("connect skipped — already", server.connected ? "connected" : "connecting");
        return;
      }
      const prefs = usePreferencesStore.getState();
      if (!session.username && !prefs.serverUsername) {
        rlog("connect aborted — no persisted serverUsername; clearing marker");
        clearActiveGameSession();
        return;
      }
      const relayHost = session.relayHost ?? prefs.serverHost;
      const relayPort = session.relayPort ?? prefs.serverPort;
      const relayUsername = session.username || prefs.serverUsername;
      rlog(
        `connecting as '${relayUsername}' to ${relayHost}:${relayPort}` +
          ` (marker.username='${session.username}', roomId='${session.roomId}', isHost=${session.isHost})`,
      );
      void server.connect(
        relayHost,
        relayPort,
        relayUsername,
        session.relayPassword ?? prefs.serverPassword,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [session, navigate, recoveringLimitedMatch]);
  useEffect(() => {
    if (!session) return;
    rlog(
      `state: connected=${connected} username='${username}' gameActive=${useGameStore.getState().isGameActive}` +
        ` room=${currentRoom ? `{id:'${currentRoom.room_id}', status:'${currentRoom.status}', host:'${currentRoom.host}', players:[${currentRoom.players.map((p) => `${p.username}${p.is_bot ? "(bot)" : ""}:${p.connected ? "on" : "off"}`).join(", ")}]}` : "null"}`,
    );
  }, [session, connected, currentRoom, username]);
  useEffect(() => {
    if (!session || isActiveGameSessionAtPageLoadCurrent()) return;
    if (!cancellationHandled.current && !settled.current) {
      cancellationHandled.current = true;
      settled.current = true;
      if (currentRoom?.room_id === session.roomId) {
        void useServerStore.getState().leaveRoom();
      }
    }
    if (gameStarted && useServerStore.getState().gameId === session.gameId) {
      useServerStore.setState({ gameStarted: false });
    }
  }, [session, connected, currentRoom, gameStarted]);
  useEffect(() => {
    if (!session || recoveringLimitedMatch || settled.current || !connected || !currentRoom) return;
    if (isActiveGameSessionAbandonmentPending()) return;
    if (!isActiveGameSessionAtPageLoadCurrent()) return;
    if (useGameStore.getState().isGameActive) return;
    if (currentRoom.room_id !== session.roomId) return;
    if (currentRoom.status !== "InGame") {
      rlog(`resync-effect: room status is '${currentRoom.status}', waiting for InGame`);
      return;
    }
    const me = username ?? session.username;
    if (!session.spectator && !currentRoom.players.some((p) => p.username === me)) {
      rlog(
        `resync-effect: '${me}' NOT among room players [${currentRoom.players.map((p) => p.username).join(", ")}] — membership check failed`,
      );
      return;
    }
    // A replicated engine (Ironsmith) outlives its host: the relay has handed
    // the room to another seat, so this seat rejoins it like any guest.
    if (session.isHost && currentRoom.host === me) {
      rlog("resync-effect: session.isHost=true → force-ending game and kicking to lobby");
      settled.current = true;
      clearActiveGameSession();
      useServerStore.setState({ gameId: session.gameId });
      void useServerStore.getState().endGame();
      toast.error(`Your game could not be resumed \u2014 the host left mid-game.`);
      navigate("/lobby", { replace: true });
      return;
    }
    if (resyncRequested.current) return;
    rlog(`resync-effect: reseated as '${me}', requesting resync`);
    resyncRequested.current = true;
    void getPlatform().server?.requestResync();
  }, [session, connected, currentRoom, username, navigate, recoveringLimitedMatch]);
  useEffect(() => {
    if (!session || recoveringLegacyLimited) return;
    if (isActiveGameSessionAbandonmentPending()) return;
    if (!isActiveGameSessionAtPageLoadCurrent()) return;
    if (!connected || !currentRoom || currentRoom.status !== "InGame") return;
    if (session.isHost && currentRoom.host === (username ?? session.username)) return;
    if (currentRoom.room_id !== session.roomId) return;
    const server = getPlatform().server;
    if (!server) return;
    const persisted = peekSpawnedBots(currentRoom.room_id);
    const bots = persisted.filter(
      (bot) =>
        !respawnedBots.current.has(bot.username) &&
        currentRoom.players.some((p) => p.is_bot && p.username === bot.username && !p.connected),
    );
    rlog(
      `bot-respawn-effect: persisted=[${persisted.map((b) => b.username).join(", ")}]` +
        ` → respawning=[${bots.map((b) => b.username).join(", ")}]`,
    );
    for (const bot of bots) {
      respawnedBots.current.add(bot.username);
      rlog(`bot-respawn-effect: spawning '${bot.username}'`);
      void server.spawnAiBot(bot).catch((error) => {
        console.warn(`[resume] failed to respawn bot '${bot.username}':`, error);
      });
    }
  }, [session, connected, currentRoom, username, recoveringLegacyLimited]);
  useEffect(() => {
    if (!session || recoveringLegacyLimited || settled.current || !gameStarted) return;
    if (isActiveGameSessionAbandonmentPending()) return;
    if (!isActiveGameSessionAtPageLoadCurrent()) return;
    if (gameRoomId !== session.roomId) return;
    if (currentRoom?.room_id !== session.roomId) return;
    if (useGameStore.getState().isGameActive) {
      rlog("gameStarted-effect: game already active, clearing gameStarted flag");
      useServerStore.setState({ gameStarted: false });
      return;
    }
    const server = useServerStore.getState();
    if (session.isHost && currentRoom.host === (server.username ?? session.username)) return;
    const launch = buildEngineGameRouteState(
      server.username,
      server.currentRoom,
      server.playerOrder,
      server.playerDecks,
      server.startingLife,
    );
    useServerStore.setState({ gameStarted: false });
    settled.current = true;
    if (launch.error) {
      rlog(`gameStarted-effect: launch build failed — ${launch.error}; kicking to lobby`);
      clearActiveGameSession();
      void teardownForgeAiSession(session);
      toast.error(launch.error);
      navigate("/lobby", { replace: true });
      return;
    }
    if (launch.state?.engine === "Xmage" && !launch.state.spectator) {
      useXmageSeatStore.getState().take(launch.state);
      return;
    }
    rlog("gameStarted-effect: navigating to /play");
    navigate("/play", { state: launch.state });
  }, [session, gameStarted, gameRoomId, currentRoom, navigate, recoveringLegacyLimited]);
  useEffect(() => {
    if (!session || recoveringLimitedMatch || settled.current || !connected) return;
    if (isActiveGameSessionAbandonmentPending()) return;
    if (!isActiveGameSessionAtPageLoadCurrent()) return;
    rlog(`fallback-timer: armed, will check in ${NO_GAME_FOUND_AFTER_MS}ms`);
    const timer = setTimeout(() => {
      if (isActiveGameSessionAbandonmentPending()) return;
      if (settled.current || !isActiveGameSessionAtPageLoadCurrent()) return;
      if (useGameStore.getState().isGameActive) {
        rlog("fallback-timer: fired but game is active — no kick");
        return;
      }
      const server = useServerStore.getState();
      const me = server.username ?? session.username;
      const inGame =
        server.currentRoom?.status === "InGame" &&
        server.currentRoom.players.some((p) => p.username === me);
      if (inGame) {
        rlog("fallback-timer: fired but still in InGame room — no kick");
        return;
      }
      rlog(
        `fallback-timer: KICKING — gameActive=false, inGame=false` +
          ` (me='${me}', room=${server.currentRoom ? `{status:'${server.currentRoom.status}', players:[${server.currentRoom.players.map((p) => p.username).join(", ")}]}` : "null"})`,
      );
      settled.current = true;
      clearActiveGameSession();
      void teardownForgeAiSession(session);
      toast.info(`Your previous game has ended.`);
      navigate("/lobby", { replace: true });
    }, NO_GAME_FOUND_AFTER_MS);
    return () => clearTimeout(timer);
  }, [session, connected, navigate, recoveringLimitedMatch]);
}
