// SPDX-License-Identifier: MIT
import sets from "./deckCodeSets.json";
import type { DeckCodeReader, DeckCodeWriter } from "./deckCodeBinary";

const ids = new Map(sets.map((set, index) => [set, index + 1]));

export function hasDeckCodeSet(set: string): boolean {
  return ids.has(set);
}

export function writeDeckCodeSet(writer: DeckCodeWriter, set: string, literal = false) {
  const id = literal ? 0 : (ids.get(set) ?? 0);
  writer.uint(id);
  if (!id) writer.text(set, 12);
}

export function readDeckCodeSet(reader: DeckCodeReader): string {
  const id = reader.uint();
  const set = id === 0 ? reader.text(12) : sets[id - 1];
  if (set === undefined)
    throw new Error(
      "This deck uses a newer set registry. Update the registry or ask for a link with literal set codes.",
    );
  if (!/^[a-z0-9]{2,12}$/.test(set)) throw new Error("This deck code has an invalid set code.");
  return set;
}
