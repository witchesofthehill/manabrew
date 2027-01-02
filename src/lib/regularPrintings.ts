import type { Deck, DeckCard } from "@/protocol/deck";
import { useScryfallStore } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";

const LOOKUP_TIMEOUT_MS = 10_000;
const NAMES_PER_SEARCH = 20;
const REGULAR =
  "(st:core or st:expansion or st:masters or st:commander or st:draft_innovation) -is:promo -is:digital";
// The List starts with a P too, but XMage's proxy knows it.
const MAYBE_PROMO = /^p(?!lst$)/i;

/** XMage refuses a whole deck over one promo printing it lacks, so promos become regular printings. */
export async function withRegularPrintings(deck: Deck): Promise<Deck> {
  const sections = [deck.cards, deck.sideboard, deck.commanders ?? []];
  const candidates = sections.flat().filter((card) => MAYBE_PROMO.test(card.identity.setCode));
  if (candidates.length === 0) return deck;
  const prints = await regularPrints([...new Set(candidates.map((card) => card.identity.name))]);
  const swap = (card: DeckCard): DeckCard => {
    const regular = MAYBE_PROMO.test(card.identity.setCode) && regularPrinting(card, prints);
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

/** One English search for many cards: the store's own lookups ask once per card in other languages. */
async function regularPrints(names: string[]): Promise<ScryfallCard[]> {
  const { searchCards } = useScryfallStore.getState();
  const timeout = new Promise<ScryfallCard[]>((resolve) =>
    setTimeout(() => resolve([]), LOOKUP_TIMEOUT_MS),
  );
  const searches = Array.from(
    { length: Math.ceil(names.length / NAMES_PER_SEARCH) },
    (_, index) => {
      const batch = names.slice(index * NAMES_PER_SEARCH, (index + 1) * NAMES_PER_SEARCH);
      const anyName = batch.map((name) => `!"${name.replaceAll('"', "")}"`).join(" or ");
      const search = searchCards(
        `(${anyName}) ${REGULAR} unique:prints lang:en`,
        1,
        "released",
        "asc",
      ).then(
        ({ data }) => data,
        () => [],
      );
      return Promise.race([search, timeout]);
    },
  );
  return (await Promise.all(searches)).flat();
}

function regularPrinting({ identity }: DeckCard, prints: ScryfallCard[]): ScryfallCard | undefined {
  const set = identity.setCode.toLowerCase();
  const number = identity.cardNumber.replace(/\D+$/, "");
  const own = prints.filter(
    ({ name, collector_number }) =>
      (name === identity.name || name.split(" // ")[0] === identity.name) &&
      /^\d+$/.test(collector_number),
  );
  if (own.some((print) => print.set === set)) return undefined;
  return (
    own.find((print) => print.set === set.slice(1) && print.collector_number === number) ?? own[0]
  );
}
