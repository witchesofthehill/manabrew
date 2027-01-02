import { type XmageConnection, XmageError } from "./xmageConnection.ts";
import type { ProxyDeck, ProxyDeckCard } from "./xmageDeck.ts";

const MAX_NAMES = 5;

interface DeckReport {
  ready?: boolean;
  missing?: Array<{ cardName: string }>;
  mismatches?: Array<{ cardName: string }>;
}

/**
 * XMage finds a card only by its exact set and number, and lacks many promo printings. Those cards are sent
 * by name alone, and the proxy picks a printing XMage has.
 */
export async function withKnownPrintings(
  connection: Pick<XmageConnection, "request">,
  deck: ProxyDeck,
): Promise<ProxyDeck> {
  const check = async (checked: ProxyDeck): Promise<DeckReport | null> => {
    const report = await connection
      .request<DeckReport>("validateDeck", { deck: checked })
      .catch(() => null);
    return report?.ready ? report : null;
  };
  const report = await check(deck);
  const unknown = new Set(
    [...(report?.missing ?? []), ...(report?.mismatches ?? [])].map(({ cardName }) => cardName),
  );
  if (unknown.size === 0) return deck;

  const byName = (cards: ProxyDeckCard[]) =>
    cards.map((card) =>
      unknown.has(card.cardName) ? { ...card, setCode: "", cardNumber: "" } : card,
    );
  const fixed: ProxyDeck = {
    ...deck,
    cards: byName(deck.cards),
    sideboard: byName(deck.sideboard),
    ...(deck.commanders ? { commanders: byName(deck.commanders) } : {}),
  };
  const missing = [
    ...new Set((await check(fixed))?.missing?.map(({ cardName }) => cardName) ?? []),
  ];
  if (missing.length > 0) throw new XmageError("CARD_NOT_FOUND", describeMissing(missing));
  return fixed;
}

function describeMissing(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES).join("; ");
  const rest = names.length - MAX_NAMES;
  return `XMage does not have these cards from your deck: ${shown}${rest > 0 ? ` and ${rest} more` : ""}`;
}
