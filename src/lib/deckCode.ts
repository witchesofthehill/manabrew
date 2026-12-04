import type { Deck, DeckCard, DeckFormat } from "@/protocol/deck";
import { readDeckCodeSet, writeDeckCodeSet } from "@/lib/deckCodeSetRegistry";
import {
  DeckCodeReader,
  DeckCodeWriter,
  decodeDeckCodeBytes,
  encodeDeckCodeBytes,
} from "@/lib/deckCodeBinary";

export const DECK_CODE_ZONES = [
  "cards",
  "commanders",
  "sideboard",
  "companion",
  "attractions",
  "contraptions",
  "schemes",
  "planes",
] as const;
export type DeckCodeZone = (typeof DECK_CODE_ZONES)[number];
const MAX_CARDS = 1_000;
const FORMATS: readonly DeckFormat[] = [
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
];
export interface DeckCodeEntry {
  zone: DeckCodeZone;
  setCode: string;
  collectorNumber: string;
  count: number;
}
export interface DecodedDeckCode {
  name: string;
  format: DeckFormat;
  entries: DeckCodeEntry[];
}

function numericCollector(value: string): number | undefined {
  const number = Number(value);
  return /^(0|[1-9][0-9]*)$/.test(value) && number <= 0x7fffffff ? number : undefined;
}

function compareCollectors(a: string, b: string): number {
  const left = numericCollector(a);
  const right = numericCollector(b);
  if (left !== undefined && right !== undefined) return left - right;
  if (left !== undefined) return -1;
  if (right !== undefined) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function encodeDeckCode(deck: Deck, options: { literalSets?: boolean } = {}): string {
  if (!deck.format || !FORMATS.includes(deck.format))
    throw new Error("Choose a deck format before sharing.");
  const entries: DeckCodeEntry[] = [];
  for (const zone of DECK_CODE_ZONES) {
    const cards: DeckCard[] =
      zone === "companion" ? (deck.companion ? [deck.companion] : []) : (deck[zone] ?? []);
    const grouped = new Map<string, DeckCodeEntry>();
    for (const card of cards) {
      const setCode = card.identity.setCode.toLowerCase();
      const collectorNumber = card.identity.cardNumber;
      if (!/^[a-z0-9]{2,12}$/.test(setCode) || !collectorNumber || /\p{Cc}/u.test(collectorNumber))
        throw new Error(`Choose an exact printing for ${card.identity.name} before sharing.`);
      const key = `${setCode}:${collectorNumber}`;
      const entry = grouped.get(key);
      if (entry) entry.count++;
      else grouped.set(key, { zone, setCode, collectorNumber, count: 1 });
    }
    entries.push(...grouped.values());
  }
  const count = entries.reduce((sum, entry) => sum + entry.count, 0);
  if (!count || count > MAX_CARDS)
    throw new Error(`Share links support between 1 and ${MAX_CARDS} cards.`);
  const sets = [...new Set(entries.map((entry) => entry.setCode))].sort();
  const writer = new DeckCodeWriter();
  writer.uint(2);
  writer.uint(0);
  writer.text(deck.name, 256);
  writer.text(deck.format, 32);
  const zones = DECK_CODE_ZONES.filter((zone) => entries.some((entry) => entry.zone === zone));
  writer.uint(zones.length);
  for (const zone of zones) {
    const cards = entries.filter((entry) => entry.zone === zone);
    writer.uint(DECK_CODE_ZONES.indexOf(zone));
    const counts = [...new Set(cards.map((entry) => entry.count))].sort((a, b) => a - b);
    writer.uint(counts.length);
    for (const copies of counts) {
      writer.uint(copies);
      const runs = sets.filter((set) =>
        cards.some((entry) => entry.count === copies && entry.setCode === set),
      );
      writer.uint(runs.length);
      for (const set of runs) {
        writeDeckCodeSet(writer, set, options.literalSets);
        const run = cards
          .filter((entry) => entry.count === copies && entry.setCode === set)
          .sort((a, b) => compareCollectors(a.collectorNumber, b.collectorNumber));
        writer.uint(run.length);
        let previous = 0;
        for (const entry of run) {
          const number = numericCollector(entry.collectorNumber);
          if (number === undefined) {
            writer.uint(1);
            writer.text(entry.collectorNumber, 64);
          } else {
            writer.uint((number - previous) * 2);
            previous = number;
          }
        }
      }
    }
  }
  return encodeDeckCodeBytes(writer.bytes);
}

export function decodeDeckCode(code: string): DecodedDeckCode {
  const reader = new DeckCodeReader(decodeDeckCodeBytes(code));
  const version = reader.uint();
  if ((version !== 1 && version !== 2) || reader.uint() !== 0)
    throw new Error("This deck code uses an unsupported version or extension.");
  const name = reader.text(256);
  const format = reader.text(32) as DeckFormat;
  if (!FORMATS.includes(format)) throw new Error("This deck uses an unsupported format.");
  const setCount = version === 1 ? reader.uint(MAX_CARDS) : 0;
  const sets = Array.from({ length: setCount }, () => reader.text(12));
  if (sets.some((set) => !/^[a-z0-9]{2,12}$/.test(set)) || new Set(sets).size !== sets.length)
    throw new Error("This deck code has an invalid set dictionary.");
  const entries: DeckCodeEntry[] = [];
  const seen = new Set<string>();
  const seenZones = new Set<number>();
  let total = 0;
  const zoneCount = reader.uint(DECK_CODE_ZONES.length);
  for (let z = 0; z < zoneCount; z++) {
    const zoneId = reader.uint(DECK_CODE_ZONES.length - 1);
    if (seenZones.has(zoneId)) throw new Error("This deck code repeats a zone.");
    seenZones.add(zoneId);
    const zone = DECK_CODE_ZONES[zoneId];
    const groupCount = reader.uint(MAX_CARDS);
    for (let group = 0; group < groupCount; group++) {
      const count = reader.uint(MAX_CARDS);
      if (!count) throw new Error("This deck code has a zero card count.");
      const runCount = reader.uint(MAX_CARDS);
      for (let run = 0; run < runCount; run++) {
        const setCode = version === 1 ? sets[reader.uint(MAX_CARDS)] : readDeckCodeSet(reader);
        if (!setCode) throw new Error("This deck code references an unknown set.");
        const cardCount = reader.uint(MAX_CARDS);
        let previous = 0;
        for (let card = 0; card < cardCount; card++) {
          const value = reader.uint();
          let collectorNumber: string;
          if (value === 1) collectorNumber = reader.text(64);
          else {
            if (value % 2) throw new Error("This deck code has an invalid collector number.");
            previous += value / 2;
            if (previous > 0x7fffffff)
              throw new Error("This deck code has an invalid collector number.");
            collectorNumber = String(previous);
          }
          if (!collectorNumber || /\p{Cc}/u.test(collectorNumber))
            throw new Error("This deck code has an invalid collector number.");
          total += count;
          if (total > MAX_CARDS) throw new Error("This deck code contains too many cards.");
          const key = `${zone}:${setCode}:${collectorNumber}`;
          if (seen.has(key)) throw new Error("This deck code repeats a printing in the same zone.");
          seen.add(key);
          entries.push({ zone, setCode, collectorNumber, count });
        }
      }
    }
  }
  if (
    !total ||
    reader.offset !== reader.bytes.length ||
    entries
      .filter((entry) => entry.zone === "companion")
      .reduce((sum, entry) => sum + entry.count, 0) > 1
  )
    throw new Error("This deck code has invalid or unexpected contents.");
  return { name, format, entries };
}
