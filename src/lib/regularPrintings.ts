import type { Deck, DeckCard } from "@/protocol/deck";
import { cardKey, useScryfallStore } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";

const LOOKUP_TIMEOUT_MS = 5_000;
const REGULAR_SET_TYPES = new Set([
  "core",
  "expansion",
  "masters",
  "commander",
  "draft_innovation",
]);

/** XMage refuses a whole deck over one promo printing it lacks, so promos become regular printings. */
export async function withRegularPrintings(deck: Deck): Promise<Deck> {
  const sections = [deck.cards, deck.sideboard, deck.commanders ?? []];
  const candidates = sections.flat().filter((card) => /^p/i.test(card.identity.setCode));
  if (candidates.length === 0) return deck;
  const printings = await useScryfallStore
    .getState()
    .getPrintings(candidates.map(lookupOf), undefined, AbortSignal.timeout(LOOKUP_TIMEOUT_MS))
    .catch(() => null);
  if (!printings) return deck;
  const swap = (card: DeckCard): DeckCard => {
    const regular = regularPrinting(card, printings.get(cardKey(lookupOf(card))) ?? []);
    return regular
      ? {
          ...card,
          identity: {
            ...card.identity,
            setCode: regular.set,
            cardNumber: regular.collector_number,
          },
        }
      : card;
  };
  return {
    ...deck,
    cards: deck.cards.map(swap),
    sideboard: deck.sideboard.map(swap),
    ...(deck.commanders ? { commanders: deck.commanders.map(swap) } : {}),
  };
}

function lookupOf({ identity }: DeckCard) {
  return {
    name: identity.name,
    setCode: identity.setCode,
    collectorNumber: identity.cardNumber,
  };
}

function regularPrinting({ identity }: DeckCard, prints: ScryfallCard[]): ScryfallCard | undefined {
  const set = identity.setCode.toLowerCase();
  if (!prints.some((print) => print.set === set && print.set_type === "promo")) return undefined;
  const regular = prints.filter(
    (print) =>
      REGULAR_SET_TYPES.has(print.set_type) &&
      !print.digital &&
      !print.promo &&
      /^\d+$/.test(print.collector_number),
  );
  const number = identity.cardNumber.replace(/\D+$/, "");
  return (
    regular.find((print) => print.set === set.slice(1) && print.collector_number === number) ??
    regular.at(-1)
  );
}
