import type { Deck, DeckCard } from "../../../../src/protocol/deck/index.ts";

function section(title: string, cards: DeckCard[] | undefined): string[] {
  if (!cards || cards.length === 0) return [];
  const counts = new Map<string, number>();
  for (const card of cards)
    counts.set(card.identity.name, (counts.get(card.identity.name) ?? 0) + 1);
  return [`[${title}]`, ...[...counts].map(([name, count]) => `${count} ${name}`)];
}

export function toDeckText(deck: Deck): string {
  return [
    "[metadata]",
    `Name=${deck.name.replace(/[\r\n]/g, " ")}`,
    ...section("Commander", deck.commanders),
    ...section("Main", deck.cards),
    ...section("Sideboard", deck.sideboard),
    "",
  ].join("\n");
}
