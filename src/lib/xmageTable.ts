import type { GameState } from "@/stores/gameStore.types";

type XmageTableState = Pick<
  GameState,
  "isGameActive" | "isMultiplayer" | "activeEngine" | "gameView" | "fatalError"
>;

export function isAtXmageTable(state: XmageTableState): boolean {
  return state.isGameActive && state.isMultiplayer && state.activeEngine === "Xmage";
}

/** Seated at an XMage table whose match has not begun. */
export function isWaitingForXmage(state: XmageTableState): boolean {
  return isAtXmageTable(state) && !state.gameView && !state.fatalError;
}
