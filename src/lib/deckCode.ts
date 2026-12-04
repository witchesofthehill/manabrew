import type { Deck, DeckCard, DeckFormat } from "@/protocol/deck";
import { hasDeckCodeSet, readDeckCodeSet, writeDeckCodeSet } from "@/lib/deckCodeSetRegistry";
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
// Format IDs are array indices; append only.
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

function writeLiteralCollector(writer: DeckCodeWriter, value: string, literalSets: boolean) {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > 64) throw new Error("Deck code text is too long.");
  const compact = new DeckCodeWriter();
  const prefix = /^([A-Z0-9]{2,12})-(0|[1-9][0-9]*)$/.exec(value);
  const suffix = /^(0|[1-9][0-9]*)([^0-9].*)$/.exec(value);
  if (
    prefix &&
    numericCollector(prefix[2]) !== undefined &&
    !literalSets &&
    hasDeckCodeSet(prefix[1].toLowerCase())
  ) {
    compact.uint(0);
    writeDeckCodeSet(compact, prefix[1].toLowerCase());
    compact.uint(Number(prefix[2]));
  } else if (suffix && numericCollector(suffix[1]) !== undefined) {
    compact.uint(1);
    compact.uint(Number(suffix[1]));
    compact.text(suffix[2], 64);
  }
  if (compact.bytes.length && compact.bytes.length < bytes.length + 1) {
    writer.bytes.push(...compact.bytes);
  } else {
    writer.uint(bytes.length + 2);
    writer.bytes.push(...bytes);
  }
}

function readLiteralCollector(reader: DeckCodeReader): string {
  const tag = reader.uint(66);
  if (tag === 0) return `${readDeckCodeSet(reader).toUpperCase()}-${reader.uint(0x7fffffff)}`;
  if (tag === 1) {
    const number = reader.uint(0x7fffffff);
    const suffix = reader.text(64);
    if (!/^[^0-9]/.test(suffix)) throw new Error("This deck code has an invalid collector number.");
    return `${number}${suffix}`;
  }
  return reader.utf8(tag - 2);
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
  writer.uint(3);
  writer.uint(0);
  writer.text(deck.name, 256);
  writer.uint(FORMATS.indexOf(deck.format));
  const zones = DECK_CODE_ZONES.filter((zone) => entries.some((entry) => entry.zone === zone));
  writer.bytes.push(zones.reduce((mask, zone) => mask | (1 << DECK_CODE_ZONES.indexOf(zone)), 0));
  for (const zone of zones) {
    const cards = entries.filter((entry) => entry.zone === zone);
    const counts = [...new Set(cards.map((entry) => entry.count))].sort((a, b) => a - b);
    writer.uint(counts.length);
    for (const copies of counts) {
      const runs = sets.filter((set) =>
        cards.some((entry) => entry.count === copies && entry.setCode === set),
      );
      writer.uint(runs.length * 2 + (copies === 1 ? 0 : 1));
      if (copies !== 1) writer.uint(copies);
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
            writer.uint(0);
            writeLiteralCollector(writer, entry.collectorNumber, options.literalSets ?? false);
          } else {
            writer.uint(number - previous + 1);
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
  if (![1, 2, 3].includes(version) || reader.uint() !== 0)
    throw new Error("This deck code uses an unsupported version or extension.");
  const name = reader.text(256);
  const format =
    version === 3 ? FORMATS[reader.uint(FORMATS.length - 1)] : (reader.text(32) as DeckFormat);
  if (!FORMATS.includes(format)) throw new Error("This deck uses an unsupported format.");
  const setCount = version === 1 ? reader.uint(MAX_CARDS) : 0;
  const sets = Array.from({ length: setCount }, () => reader.text(12));
  if (sets.some((set) => !/^[a-z0-9]{2,12}$/.test(set)) || new Set(sets).size !== sets.length)
    throw new Error("This deck code has an invalid set dictionary.");
  const entries: DeckCodeEntry[] = [];
  const seen = new Set<string>();
  const seenZones = new Set<number>();
  let total = 0;
  const zoneMask = version === 3 ? reader.byte() : 0;
  const zoneIds = DECK_CODE_ZONES.map((_, index) => index).filter(
    (index) => zoneMask & (1 << index),
  );
  const zoneCount = version === 3 ? zoneIds.length : reader.uint(DECK_CODE_ZONES.length);
  for (let z = 0; z < zoneCount; z++) {
    const zoneId = version === 3 ? zoneIds[z] : reader.uint(DECK_CODE_ZONES.length - 1);
    if (seenZones.has(zoneId)) throw new Error("This deck code repeats a zone.");
    seenZones.add(zoneId);
    const zone = DECK_CODE_ZONES[zoneId];
    const groupCount = reader.uint(MAX_CARDS);
    for (let group = 0; group < groupCount; group++) {
      const runHeader = version === 3 ? reader.uint(MAX_CARDS * 2 + 1) : 0;
      const count = version === 3 && runHeader % 2 === 0 ? 1 : reader.uint(MAX_CARDS);
      if (!count) throw new Error("This deck code has a zero card count.");
      const runCount = version === 3 ? Math.floor(runHeader / 2) : reader.uint(MAX_CARDS);
      for (let run = 0; run < runCount; run++) {
        const setCode = version === 1 ? sets[reader.uint(MAX_CARDS)] : readDeckCodeSet(reader);
        if (!setCode) throw new Error("This deck code references an unknown set.");
        const cardCount = reader.uint(MAX_CARDS);
        let previous = 0;
        for (let card = 0; card < cardCount; card++) {
          const value = reader.uint();
          let collectorNumber: string;
          if (value === (version === 3 ? 0 : 1))
            collectorNumber = version === 3 ? readLiteralCollector(reader) : reader.text(64);
          else {
            if (version !== 3 && value % 2)
              throw new Error("This deck code has an invalid collector number.");
            previous += version === 3 ? value - 1 : value / 2;
            if (previous > 0x7fffffff)
              throw new Error("This deck code has an invalid collector number.");
            collectorNumber = String(previous);
          }
          if (
            !collectorNumber ||
            /\p{Cc}/u.test(collectorNumber) ||
            new TextEncoder().encode(collectorNumber).length > 64
          )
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
