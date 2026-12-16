import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import type { Deck, DeckCard } from "@/protocol/deck";
import { parseCollectionCardKey } from "./collection";

export const paperZoneLabels: Record<PaperZone, string> = {
  main: "Main deck",
  sideboard: "Sideboard",
  commander: "Commander",
  companion: "Companion",
};

export function printingCaption(cardKey: string): string {
  const { setCode, collectorNumber, foil, condition } = parseCollectionCardKey(cardKey);
  if (!setCode || !collectorNumber) return "Unspecified printing";
  return [
    `${setCode.toUpperCase()} #${collectorNumber}`,
    foil === undefined ? "Finish unset" : foil ? "Foil" : "Non-foil",
    condition?.toUpperCase(),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function indexAssignments(assignments: PaperAssignment[]) {
  const index = new Map<string, PaperAssignment[]>();
  for (const row of assignments) {
    const group = index.get(row.cardKey);
    if (group) group.push(row);
    else index.set(row.cardKey, [row]);
  }
  return index;
}

type PaperList = Pick<Deck, "cards" | "sideboard" | "commanders" | "companion">;
export interface PaperRequirement {
  zone: PaperZone;
  name: string;
  cards: DeckCard[];
}

export function paperRequirements(deck: PaperList): PaperRequirement[] {
  const groups = new Map<string, PaperRequirement>();
  function add(zone: PaperZone, card: DeckCard) {
    const name = card.identity.name.trim();
    const key = `${zone}:${name.toLowerCase()}`;
    const group = groups.get(key);
    if (group) group.cards.push(card);
    else groups.set(key, { zone, name, cards: [card] });
  }
  for (const card of deck.commanders ?? []) add("commander", card);
  for (const card of deck.cards) add("main", card);
  for (const card of deck.sideboard) add("sideboard", card);
  if (deck.companion) add("companion", deck.companion);
  return [...groups.values()];
}

export function paperReviewKeys(deck: PaperList, assignments: PaperAssignment[]): Set<string> {
  const needed = new Map(
    paperRequirements(deck).map(({ zone, name, cards }) => [
      `${zone}:${name.toLowerCase()}`,
      cards.length,
    ]),
  );
  const groupKey = (row: PaperAssignment) =>
    `${row.zone}:${parseCollectionCardKey(row.cardKey).name.toLowerCase()}`;
  for (const row of assignments) {
    const key = groupKey(row);
    needed.set(key, (needed.get(key) ?? 0) - row.quantity);
  }
  return new Set(
    assignments.filter((row) => needed.get(groupKey(row))! < 0).map((row) => row.cardKey),
  );
}
