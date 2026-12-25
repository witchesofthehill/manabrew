import type { Deck, DeckCard } from "../../../../src/protocol/deck/index.ts";

export interface ProxyDeckCard {
  cardName: string;
  setCode: string;
  cardNumber: string;
  amount: number;
}

export interface ProxyDeck {
  name: string;
  cards: ProxyDeckCard[];
  sideboard: ProxyDeckCard[];
  commanders?: ProxyDeckCard[];
}

function group(cards: DeckCard[]): ProxyDeckCard[] {
  const grouped = new Map<string, ProxyDeckCard>();
  for (const card of cards) {
    const { name, setCode, cardNumber } = card.identity;
    const key = `${name}|${setCode}|${cardNumber}`;
    const existing = grouped.get(key);
    if (existing) existing.amount += 1;
    else grouped.set(key, { cardName: name, setCode, cardNumber, amount: 1 });
  }
  return [...grouped.values()];
}

export function toProxyDeck(deck: Deck): ProxyDeck {
  const out: ProxyDeck = {
    name: deck.name,
    cards: group(deck.cards),
    sideboard: group(deck.sideboard),
  };
  if (deck.commanders && deck.commanders.length > 0) out.commanders = group(deck.commanders);
  return out;
}
