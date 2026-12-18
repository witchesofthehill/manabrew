// SPDX-License-Identifier: MIT
import { hasDeckCodeSet, readDeckCodeSet, writeDeckCodeSet } from "./deckCodeSetRegistry";
import {
  DeckCodeReader,
  DeckCodeWriter,
  decodeDeckCodeBytes,
  encodeDeckCodeBytes,
} from "./deckCodeBinary";

// Zone and format IDs are array indices; append only.
export const DECK_CODE_ZONES = [
  "cards",
  "commanders",
  "sideboard",
  "companion",
  "attractions",
  "contraptions",
  "schemes",
  "planes",
  "maybeboard",
  "tokens",
] as const;
export type DeckCodeZone = (typeof DECK_CODE_ZONES)[number] | number;
const MAX_CARDS = 1_000;
export const DECK_CODE_FORMATS = [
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
  "casual",
  "standardbrawl",
  "predh",
  "tinyleaders",
  "historic",
  "timeless",
  "alchemy",
  "explorer",
  "canadianhighlander",
  "pennydreadful",
  "oldschool",
  "limited",
  "centurion",
] as const;
export type DeckCodeFormat = (typeof DECK_CODE_FORMATS)[number] | number;
export interface DeckCodeEntry {
  zone: DeckCodeZone;
  setCode: string;
  collectorNumber: string;
  count: number;
}
export interface DecodedDeckCode {
  name: string;
  format: DeckCodeFormat;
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

function zoneId(zone: DeckCodeZone): number {
  const id = typeof zone === "number" ? zone : DECK_CODE_ZONES.indexOf(zone);
  if (!Number.isInteger(id) || id < 0 || id > 31)
    throw new Error("This deck code has an invalid zone ID.");
  return id;
}

export function encodeDeckCode(
  deck: DecodedDeckCode,
  options: { literalSets?: boolean } = {},
): string {
  const formatId =
    typeof deck.format === "number" ? deck.format : DECK_CODE_FORMATS.indexOf(deck.format);
  if (!Number.isInteger(formatId) || formatId < 0 || formatId > 0xffffffff)
    throw new Error("This deck code has an invalid format ID.");
  const grouped = new Map<string, DeckCodeEntry>();
  for (const entry of deck.entries) {
    const id = zoneId(entry.zone);
    const zone = DECK_CODE_ZONES[id] ?? id;
    const setCode = entry.setCode.toLowerCase();
    const collectorNumber = entry.collectorNumber;
    if (!/^[a-z0-9]{2,12}$/.test(setCode) || !collectorNumber || /\p{Cc}/u.test(collectorNumber))
      throw new Error("This deck code requires an exact printing for every entry.");
    if (!Number.isInteger(entry.count) || entry.count < 1 || entry.count > MAX_CARDS)
      throw new Error("This deck code has an invalid copy count.");
    const key = `${id}:${setCode}:${collectorNumber}`;
    const existing = grouped.get(key);
    if (existing) existing.count += entry.count;
    else grouped.set(key, { zone, setCode, collectorNumber, count: entry.count });
  }
  const entries = [...grouped.values()];
  const count = entries.reduce((sum, entry) => sum + entry.count, 0);
  if (!count || count > MAX_CARDS)
    throw new Error(`Share links support between 1 and ${MAX_CARDS} cards.`);
  if (
    entries
      .filter((entry) => entry.zone === "companion")
      .reduce((sum, entry) => sum + entry.count, 0) > 1
  )
    throw new Error("This deck code has more than one companion.");
  const sets = [...new Set(entries.map((entry) => entry.setCode))].sort();
  const writer = new DeckCodeWriter();
  writer.uint(4);
  writer.uint(0);
  writer.text(deck.name, 256);
  writer.uint(formatId);
  const zones = [...new Set(entries.map((entry) => entry.zone))].sort(
    (a, b) => zoneId(a) - zoneId(b),
  );
  writer.uint(zones.reduce<number>((mask, zone) => mask + 2 ** zoneId(zone), 0));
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
  if (![1, 2, 3, 4].includes(version) || reader.uint() !== 0)
    throw new Error("This deck code uses an unsupported version or extension.");
  const name = reader.text(256);
  let format: DeckCodeFormat;
  if (version >= 3) {
    const id = reader.uint(version === 3 ? 12 : 0xffffffff);
    format = DECK_CODE_FORMATS[id] ?? id;
  } else {
    const name = reader.text(32);
    const id = DECK_CODE_FORMATS.slice(0, 13).findIndex((format) => format === name);
    if (id < 0) throw new Error("This deck uses an unsupported format.");
    format = DECK_CODE_FORMATS[id];
  }
  const setCount = version === 1 ? reader.uint(MAX_CARDS) : 0;
  const sets = Array.from({ length: setCount }, () => reader.text(12));
  if (sets.some((set) => !/^[a-z0-9]{2,12}$/.test(set)) || new Set(sets).size !== sets.length)
    throw new Error("This deck code has an invalid set dictionary.");
  const entries: DeckCodeEntry[] = [];
  const seen = new Set<string>();
  const seenZones = new Set<number>();
  let total = 0;
  const zoneMask = version === 4 ? reader.uint() : version === 3 ? reader.byte() : 0;
  const zoneIds = Array.from({ length: 32 }, (_, id) => id).filter(
    (id) => Math.floor(zoneMask / 2 ** id) % 2,
  );
  const zoneCount = version >= 3 ? zoneIds.length : reader.uint(8);
  for (let z = 0; z < zoneCount; z++) {
    const zoneId = version >= 3 ? zoneIds[z] : reader.uint(7);
    if (seenZones.has(zoneId)) throw new Error("This deck code repeats a zone.");
    seenZones.add(zoneId);
    const zone = DECK_CODE_ZONES[zoneId] ?? zoneId;
    const groupCount = reader.uint(MAX_CARDS);
    if (version === 4 && !groupCount) throw new Error("This deck code has an empty zone.");
    for (let group = 0; group < groupCount; group++) {
      const runHeader = version >= 3 ? reader.uint(MAX_CARDS * 2 + 1) : 0;
      const count = version >= 3 && runHeader % 2 === 0 ? 1 : reader.uint(MAX_CARDS);
      if (!count) throw new Error("This deck code has a zero card count.");
      const runCount = version >= 3 ? Math.floor(runHeader / 2) : reader.uint(MAX_CARDS);
      if (version === 4 && !runCount) throw new Error("This deck code has an empty group.");
      for (let run = 0; run < runCount; run++) {
        const setCode = version === 1 ? sets[reader.uint(MAX_CARDS)] : readDeckCodeSet(reader);
        if (!setCode) throw new Error("This deck code references an unknown set.");
        const cardCount = reader.uint(MAX_CARDS);
        if (version === 4 && !cardCount) throw new Error("This deck code has an empty set run.");
        let previous = 0;
        for (let card = 0; card < cardCount; card++) {
          const value = reader.uint();
          let collectorNumber: string;
          if (value === (version >= 3 ? 0 : 1))
            collectorNumber = version >= 3 ? readLiteralCollector(reader) : reader.text(64);
          else {
            if (version < 3 && value % 2)
              throw new Error("This deck code has an invalid collector number.");
            previous += version >= 3 ? value - 1 : value / 2;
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
