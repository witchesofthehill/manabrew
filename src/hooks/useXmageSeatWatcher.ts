import { useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { rejoinAfterRelayRestart } from "@/hooks/useGameEventListeners";
import { clearActiveGameSession } from "@/lib/activeGameSession";
import { ROUTES } from "@/lib/constants";
import { notifyMatch } from "@/lib/matchNotification";
import { getPlatform } from "@/platform";
import { useGameStore } from "@/stores/useGameStore";
import { useServerStore } from "@/stores/useServerStore";
import { useXmageSeatStore } from "@/stores/useXmageSeatStore";
import type { AuthResultPayload, GameAbortedPayload } from "@/types/server";

const NOTICE_MS = 10_000;

export function useOpenXmageMatch(): () => Promise<void> {
  const navigate = useNavigate();
  return useCallback(async () => {
    if (useGameStore.getState().isGameActive) await useGameStore.getState().endGame();
    const { launch, matchReady, clear } = useXmageSeatStore.getState();
    if (!launch || !matchReady) return;
    clear();
    navigate(ROUTES.PLAY, { state: launch });
  }, [navigate]);
}

/** Follows the table the player sits at, and opens the match when it begins unless they are busy. */
export function useXmageSeatWatcher(busy: boolean): void {
  const roomId = useXmageSeatStore((s) => s.roomId);
  const matchReady = useXmageSeatStore((s) => s.matchReady);
  const openMatch = useOpenXmageMatch();

  useEffect(() => {
    if (!roomId) return;
    const { events, server } = getPlatform();
    const seated = () => useXmageSeatStore.getState().roomId === roomId;
    const begin = ({ forPlayer }: { forPlayer?: string }) => {
      const { launch, matchReady } = useXmageSeatStore.getState();
      if (!seated() || matchReady || forPlayer !== launch?.myPlayerSlot) return;
      useXmageSeatStore.setState({ matchReady: true });
      notifyMatch("Your match is starting", "Your XMage table is ready.", 30);
    };
    const giveUp = (message: string) => {
      if (!seated()) return;
      toast.info(message, { duration: NOTICE_MS });
      void useXmageSeatStore.getState().leave();
    };
    const unsubscribers = [
      events.on("game:remote_state", begin),
      events.on("game:remote_prompt", begin),
      events.on<{ message?: string; remote?: boolean }>("game:fatal", ({ message, remote }) => {
        if (remote) giveUp(message || "Your XMage table failed to start.");
      }),
      events.on<GameAbortedPayload>("server:game_aborted", (payload) => {
        if (payload.room_id === roomId) giveUp("Your XMage table was closed.");
      }),
      events.on<AuthResultPayload>("server:auth_result", (payload) => {
        if (!payload.success) return;
        if (payload.reconnected) void server?.requestResync();
        else
          void rejoinAfterRelayRestart(seated, () =>
            giveUp("You lost your seat at the XMage table while you were disconnected."),
          );
      }),
      useServerStore.subscribe(({ currentRoom }, previous) => {
        if (currentRoom === previous.currentRoom || currentRoom?.room_id === roomId) return;
        if (!seated()) return;
        useXmageSeatStore.getState().clear();
        clearActiveGameSession();
        toast.info("You are no longer at the XMage table.", { duration: NOTICE_MS });
      }),
    ];
    void server?.requestResync();
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [roomId]);

  useEffect(() => {
    if (matchReady && !busy) void openMatch();
  }, [matchReady, busy, openMatch]);
}
