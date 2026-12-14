// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import type { GameViewDto } from "@/protocol/game";
import { applyState } from "./gameStore.constants";
import type { GameState } from "./gameStore.types";

vi.mock("@/lib/engineTelemetry", () => ({ notePromptArrived: vi.fn() }));
vi.mock("@/lib/soundRuntime", () => ({ playSound: vi.fn() }));

function playTurns(isAiLabSpectator: boolean) {
  let state = {
    gameView: null,
    deferredQueue: [],
    isFlashing: false,
    myPlayerSlot: "player-0",
    isAiLabSpectator,
  } as unknown as GameState;
  const set = (updates: Partial<GameState>) => {
    state = { ...state, ...updates };
  };
  const get = () => state;

  for (const turn of [1, 2, 3]) {
    const activePlayerId = turn === 2 ? "player-1" : "player-0";
    applyState({ gameId: "game", turn, activePlayerId } as GameViewDto, "test", set, get);
  }

  return state;
}

describe("AI Lab board playback", () => {
  it("shows the latest bot turn without accumulating flash delays", () => {
    const state = playTurns(true);
    expect(state.gameView?.turn).toBe(3);
    expect(state.deferredQueue).toHaveLength(0);
  });

  it("keeps the normal game's ordered animation queue", () => {
    const state = playTurns(false);
    expect(state.gameView?.turn).toBe(1);
    expect(state.deferredQueue.map((snapshot) => snapshot.gameView?.turn)).toEqual([2, 3]);
  });
});
