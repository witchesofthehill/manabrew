import { describe, expect, it } from "vitest";
import type { Deck } from "../../../../src/protocol/deck/index.ts";
import { toProxyDeck } from "./xmageDeck.ts";

function card(name: string, setCode: string, cardNumber: string) {
  return {
    identity: { id: `${setCode}-${cardNumber}`, name, setCode, cardNumber },
  } as unknown as Deck["cards"][number];
}

describe("toProxyDeck", () => {
  it("keeps set code and collector number and groups copies into amounts", () => {
    const bolt = card("Lightning Bolt", "2XM", "162");
    const deck = {
      name: "Burn",
      cards: [bolt, bolt, bolt, card("Mountain", "IKO", "268")],
      sideboard: [card("Path to Exile", "2XM", "30")],
    } as unknown as Deck;

    expect(toProxyDeck(deck)).toEqual({
      name: "Burn",
      cards: [
        { cardName: "Lightning Bolt", setCode: "2XM", cardNumber: "162", amount: 3 },
        { cardName: "Mountain", setCode: "IKO", cardNumber: "268", amount: 1 },
      ],
      sideboard: [{ cardName: "Path to Exile", setCode: "2XM", cardNumber: "30", amount: 1 }],
    });
  });

  it("carries commanders only when the deck has them", () => {
    const commander = card("Sidar Kondo of Jamuraa", "CMR", "535");
    const withCommander = {
      name: "EDH",
      cards: [],
      sideboard: [],
      commanders: [commander],
    } as unknown as Deck;
    expect(toProxyDeck(withCommander).commanders).toEqual([
      { cardName: "Sidar Kondo of Jamuraa", setCode: "CMR", cardNumber: "535", amount: 1 },
    ]);
    const without = { name: "x", cards: [], sideboard: [] } as unknown as Deck;
    expect("commanders" in toProxyDeck(without)).toBe(false);
  });
});
