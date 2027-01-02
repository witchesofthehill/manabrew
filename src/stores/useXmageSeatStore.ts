import { create } from "zustand";
import type { EngineGameRouteState } from "@/game/engineGameLaunch";
import { armActiveGameSession, clearActiveGameSession } from "@/lib/activeGameSession";
import { useServerStore } from "@/stores/useServerStore";

interface XmageSeatState {
  /** The match to open once it begins. Null without a seat at a waiting table. */
  launch: EngineGameRouteState | null;
  roomId: string | null;
  seatedAt: number | null;
  matchReady: boolean;
  take(launch: EngineGameRouteState): void;
  clear(): void;
  leave(): Promise<void>;
}

const NO_SEAT = { launch: null, roomId: null, seatedAt: null, matchReady: false };

/**
 * A seat at an XMage table whose match has not begun. It is not the active
 * game, so the player can use the lobby or play solo until the match begins.
 */
export const useXmageSeatStore = create<XmageSeatState>((set, get) => ({
  ...NO_SEAT,
  take(launch) {
    const { currentRoom, gameId, username } = useServerStore.getState();
    if (!currentRoom || get().roomId === currentRoom.room_id) return;
    armActiveGameSession({
      roomId: currentRoom.room_id,
      gameId,
      isHost: false,
      username: username ?? "",
    });
    set({ launch, roomId: currentRoom.room_id, seatedAt: Date.now(), matchReady: false });
  },
  clear() {
    set(NO_SEAT);
  },
  async leave() {
    set(NO_SEAT);
    clearActiveGameSession();
    await useServerStore.getState().leaveRoom();
  },
}));
