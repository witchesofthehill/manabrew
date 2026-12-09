import { describe, expect, it } from "vitest";
import type { AiSimulationGameResult } from "./aiSimulation.types";
import { classifyCardPlayLabel, summarizeCardPerformance } from "./aiSimulationStats";

function game(
  winnerDeckIndex: number | null,
  spellUses: Record<string, number>,
  gameNumber: number,
  cardUses: Record<string, number> = spellUses,
): AiSimulationGameResult {
  return {
    game: gameNumber,
    seed: gameNumber,
    outcome: winnerDeckIndex === null ? "timeout" : "game:over",
    winnerSeat: winnerDeckIndex,
    winnerDeckIndex,
    turns: 5,
    durationMs: 100,
    responseLatencyP50: 1,
    responseLatencyP90: 1,
    responseLatencyP99: 1,
    responseLatencies: [],
    seats: [
      {
        deckIndex: 0,
        stats: {
          prompts: 0,
          casts: Object.values(spellUses).reduce((sum, casts) => sum + casts, 0),
          landPlays: 0,
          abilities: 0,
          passes: 0,
          attackers: 0,
          blocks: 0,
          mulligans: 0,
          promptTypes: {},
          actionLabels: {},
          cardUses,
          spellUses,
        },
      },
      {
        deckIndex: 1,
        stats: {
          prompts: 0,
          casts: 0,
          landPlays: 0,
          abilities: 0,
          passes: 0,
          attackers: 0,
          blocks: 0,
          mulligans: 0,
          promptTypes: {},
          actionLabels: {},
          cardUses: {},
          spellUses: {},
        },
      },
    ],
  };
}

const deck = {
  cards: [
    { identity: { id: "spell-a", name: "Spell A" } },
    { identity: { id: "spell-b", name: "Spell B" } },
    { identity: { id: "land-a", name: "Land A" } },
  ],
};

describe("AI simulation card performance", () => {
  it("counts land plays separately from nonland spell casts", () => {
    expect(classifyCardPlayLabel("Play Forest")).toBe("land");
    expect(classifyCardPlayLabel("Cast Lightning Bolt")).toBe("spell");
    expect(classifyCardPlayLabel(undefined)).toBe("unknown");
    expect(classifyCardPlayLabel("Choose a card")).toBe("unknown");
  });

  it("counts a cast card once per decided game and reports win rate, lift, and sample size", () => {
    const results = [
      game(0, { "spell-a": 3 }, 1, { "spell-a": 3, "land-a": 2 }),
      game(1, { "spell-a": 1, "spell-b": 1 }, 2),
      game(1, {}, 3),
      game(null, {}, 4, { "spell-b": 2, "land-a": 1 }),
    ];

    expect(summarizeCardPerformance(0, deck, results)).toEqual([
      {
        cardId: "spell-a",
        name: "Spell A",
        gamesPlayed: 2,
        wins: 1,
        winRate: 50,
        lift: 16.7,
      },
      {
        cardId: "spell-b",
        name: "Spell B",
        gamesPlayed: 1,
        wins: 0,
        winRate: 0,
        lift: -33.3,
      },
    ]);
  });

  it("uses the deck index, not seat position, to find the tested deck", () => {
    const result = game(1, {}, 1);
    result.seats[1]!.stats.spellUses = { "spell-a": 1 };

    expect(summarizeCardPerformance(1, deck, [result])).toEqual([
      {
        cardId: "spell-a",
        name: "Spell A",
        gamesPlayed: 1,
        wins: 1,
        winRate: 100,
        lift: 0,
      },
    ]);
  });

  it("returns no card rates when there are no decided games", () => {
    expect(summarizeCardPerformance(0, deck, [game(null, { "spell-a": 1 }, 1)])).toEqual([]);
  });

  it("does not count a card that was not cast in a decided game", () => {
    expect(summarizeCardPerformance(0, deck, [game(1, {}, 1)])).toEqual([]);
  });
});
