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
  "centurion",
  "brawl",
  "oathbreaker",
  "draft",
  "sealed",
] as const satisfies readonly DeckFormat[];

type ManabrewDeckCode = Omit<DecodedDeckCode, "format" | "entries"> & {
  format: DeckFormat;
  entries: (Omit<DeckCodeEntry, "zone"> & { zone: (typeof MANABREW_DECK_CODE_ZONES)[number] })[];
};

export function deckCodeToManabrew(deck: DecodedDeckCode, version = 4): ManabrewDeckCode {
  if (version >= 4 && deck.format === "brawl")
    throw new Error("This deck uses Historic Brawl, which Manabrew cannot import yet.");
  const mappedFormat = deck.format === "standardbrawl" ? "brawl" : deck.format;
  const format = SUPPORTED_FORMATS.find((format) => format === mappedFormat);
  if (!format)
    throw new Error(`This deck uses format ${deck.format}, which Manabrew cannot import yet.`);
  const entries = deck.entries.map((entry) => {
    const zone = MANABREW_DECK_CODE_ZONES.find((zone) => zone === entry.zone);
    if (!zone)
      throw new Error(`This deck includes zone ${entry.zone}, which Manabrew cannot import yet.`);
    return { ...entry, zone };
  });
  return { ...deck, format, entries };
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
  return {
    name: deck.name,
    format: deck.format === "brawl" ? "standardbrawl" : deck.format,
    entries,
  };
}
