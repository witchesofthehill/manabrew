import type { AiSimulationCardPerformance, AiSimulationGameResult } from "./aiSimulation.types";

interface DeckCardIdentity {
  identity: {
    id?: string;
    name: string;
  };
}

interface DeckCardCollection {
  cards: DeckCardIdentity[];
  commanders?: DeckCardIdentity[];
}

function roundPercent(value: number): number {
  return Number(value.toFixed(1));
}

export function classifyCardPlayLabel(label: string | undefined): "land" | "spell" | "unknown" {
  if (label?.startsWith("Play ")) return "land";
  if (label?.startsWith("Cast ")) return "spell";
  return "unknown";
}

/**
 * Measures a card only in decided games where its deck played it at least once.
 * Lift is the percentage-point difference from that deck's decided-game win rate.
 */
export function summarizeCardPerformance(
  deckIndex: number,
  deck: DeckCardCollection,
  results: AiSimulationGameResult[],
): AiSimulationCardPerformance[] {
  let deckDecidedGames = 0;
  let deckWins = 0;
  const stats = new Map<string, { name: string; gamesPlayed: number; wins: number }>();
  const deckCards = [...deck.cards, ...(deck.commanders ?? [])];

  for (const result of results) {
    if (result.winnerDeckIndex === null) continue;
    const seat = result.seats.find((candidate) => candidate.deckIndex === deckIndex);
    if (!seat) continue;

    deckDecidedGames += 1;
    const won = result.winnerDeckIndex === deckIndex;
    if (won) deckWins += 1;

    for (const [cardId, casts] of Object.entries(seat.stats.spellUses)) {
      if (casts < 1) continue;
      const card = deckCards.find(
        (candidate) => (candidate.identity.id || candidate.identity.name) === cardId,
      );
      const cardStat = stats.get(cardId) ?? {
        name: card?.identity.name ?? cardId,
        gamesPlayed: 0,
        wins: 0,
      };
      cardStat.gamesPlayed += 1;
      if (won) cardStat.wins += 1;
      stats.set(cardId, cardStat);
    }
  }

  const deckWinRate = deckDecidedGames ? deckWins / deckDecidedGames : 0;
  return [...stats.entries()]
    .map(([cardId, card]) => {
      const winRate = card.gamesPlayed ? card.wins / card.gamesPlayed : 0;
      return {
        cardId,
        name: card.name,
        gamesPlayed: card.gamesPlayed,
        wins: card.wins,
        winRate: roundPercent(winRate * 100),
        lift: roundPercent((winRate - deckWinRate) * 100),
      };
    })
    .sort(
      (left, right) => right.gamesPlayed - left.gamesPlayed || left.name.localeCompare(right.name),
    );
}
