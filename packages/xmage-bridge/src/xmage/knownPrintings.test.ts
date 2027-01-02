import { describe, expect, it } from "vitest";
import { withKnownPrintings } from "./knownPrintings.ts";
import { XmageError } from "./xmageConnection.ts";
import type { ProxyDeck } from "./xmageDeck.ts";

const card = (cardName: string, setCode: string, cardNumber: string) => ({
  cardName,
  setCode,
  cardNumber,
  amount: 1,
});
const DECK: ProxyDeck = {
  name: "Jetmir",
  cards: [card("Forest", "m21", "274"), card("Sacred Foundry", "peoe", "256s")],
  sideboard: [card("Shock", "m21", "1")],
  commanders: [card("Jetmir, Nexus of Revels", "psnc", "193p")],
};

function proxy(...reports: unknown[]) {
  const sent: ProxyDeck[] = [];
  const request = async (_action: string, args: { deck: ProxyDeck }) => {
    sent.push(args.deck);
    const report = reports.shift();
    if (report instanceof Error) throw report;
    return report;
  };
  return { connection: { request } as never, sent };
}
const clean = { ready: true, missing: [], mismatches: [] };
const names = (...cardNames: string[]) => cardNames.map((cardName) => ({ cardName }));

describe("withKnownPrintings", () => {
  it("keeps every printing XMage has", async () => {
    const { connection, sent } = proxy(clean);
    expect(await withKnownPrintings(connection, DECK)).toBe(DECK);
    expect(sent).toHaveLength(1);
  });

  it("sends cards with an unknown or wrong printing by name", async () => {
    const { connection, sent } = proxy(
      {
        ready: true,
        missing: names("Sacred Foundry", "Jetmir, Nexus of Revels"),
        mismatches: names("Shock"),
      },
      clean,
    );
    const fixed = await withKnownPrintings(connection, DECK);
    expect(fixed).toEqual({
      name: "Jetmir",
      cards: [card("Forest", "m21", "274"), card("Sacred Foundry", "", "")],
      sideboard: [card("Shock", "", "")],
      commanders: [card("Jetmir, Nexus of Revels", "", "")],
    });
    expect(sent[1]).toEqual(fixed);
  });

  it("names the cards XMage does not have at all", async () => {
    const missing = names("A", "B", "C", "D", "E", "F", "G");
    const { connection } = proxy({ ready: true, missing }, { ready: true, missing });
    await expect(withKnownPrintings(connection, DECK)).rejects.toEqual(
      new XmageError(
        "CARD_NOT_FOUND",
        "XMage does not have these cards from your deck: A; B; C; D; E and 2 more",
      ),
    );
  });

  it.each([
    ["cannot check decks", new XmageError("UNKNOWN_ACTION")],
    ["has no card list yet", { ready: false, missing: [], mismatches: [] }],
  ])("sends the deck as it is when the proxy %s", async (_reason, report) => {
    expect(await withKnownPrintings(proxy(report).connection, DECK)).toBe(DECK);
  });
});
