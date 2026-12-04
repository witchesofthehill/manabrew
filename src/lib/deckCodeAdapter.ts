import type { Deck, DeckCard, DeckFormat } from "@/protocol/deck";
import { DECK_CODE_ZONES } from "@/lib/deckCode";
import type { DecodedDeckCode, DeckCodeEntry } from "@/lib/deckCode";

export const MANABREW_DECK_CODE_ZONES = DECK_CODE_ZONES satisfies readonly (keyof Deck)[];
const SUPPORTED_FORMATS = [
  "standard",
  "pioneer",
  "modern",
  "legacy",
  "vintage",
  "pauper",
  "premodern",
  "commander",
  "paupercommander",
  "brawl",
  "oathbreaker",
  "draft",
  "sealed",
] as const satisfies readonly DeckFormat[];

type ManabrewDeckCode = Omit<DecodedDeckCode, "format" | "entries"> & {
  format: DeckFormat;
  entries: (Omit<DeckCodeEntry, "zone"> & { zone: (typeof MANABREW_DECK_CODE_ZONES)[number] })[];
};

export function assertManabrewDeckCode(deck: DecodedDeckCode): asserts deck is ManabrewDeckCode {
  if (!SUPPORTED_FORMATS.some((format) => format === deck.format))
    throw new Error(`This deck uses format ${deck.format}, which Manabrew cannot import yet.`);
  const unsupported = deck.entries.find(
    (entry) => !MANABREW_DECK_CODE_ZONES.some((zone) => zone === entry.zone),
  );
  if (unsupported)
    throw new Error(
      `This deck includes zone ${unsupported.zone}, which Manabrew cannot import yet.`,
    );
}

export function deckToDeckCode(deck: Deck): DecodedDeckCode {
  if (!deck.format) throw new Error("Choose a deck format before sharing.");
  const entries: DeckCodeEntry[] = [];
  for (const zone of MANABREW_DECK_CODE_ZONES) {
    const cards: DeckCard[] =
      zone === "companion" ? (deck.companion ? [deck.companion] : []) : (deck[zone] ?? []);
    for (const card of cards) {
      const { name, setCode, cardNumber } = card.identity;
      if (!/^[a-z0-9]{2,12}$/i.test(setCode) || !cardNumber || /\p{Cc}/u.test(cardNumber))
        throw new Error(`Choose an exact printing for ${name} before sharing.`);
      entries.push({ zone, setCode, collectorNumber: cardNumber, count: 1 });
    }
  }
  return { name: deck.name, format: deck.format, entries };
}
