import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useGameEventListeners } from "@/hooks/useGameEventListeners";
import { ROUTES } from "@/lib/constants";
import { notifyMatch } from "@/lib/matchNotification";
import { isAtXmageTable, isWaitingForXmage } from "@/lib/xmageTable";
import { useGameStore } from "@/stores/useGameStore";

/** Follows an XMage table while the board is not shown, and opens the board when the match begins. */
export function useXmageTableWatcher(boardShown: boolean, playShown: boolean): void {
  const navigate = useNavigate();
  const atTable = useGameStore(isAtXmageTable);
  const waiting = useGameStore(isWaitingForXmage);
  useGameEventListeners(atTable && !boardShown);

  useEffect(() => {
    if (!waiting) return;
    return () => {
      const state = useGameStore.getState();
      if (!isAtXmageTable(state) || isWaitingForXmage(state)) return;
      if (state.gameView) notifyMatch("Your match is starting", "Your XMage table is ready.", 30);
      if (!playShown) navigate(ROUTES.PLAY);
    };
  }, [waiting, playShown, navigate]);
}
