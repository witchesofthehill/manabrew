import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import type { Deck, DeckCard } from "@/protocol/deck";
import {
  collectionCardKey,
  parseCollectionCardKey,
  type CollectionCardIdentity,
  type CollectionOwnedPrinting,
} from "./collection";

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

export function paperPrintingChanges(
  deck: PaperList,
  assignments: PaperAssignment[],
  applied?: Map<string, Set<string>>,
) {
  const groups = new Map<
    string,
    { key: string; printing: CollectionCardIdentity; quantity: number }[]
  >();
  for (const { zone, cardKey, quantity } of assignments) {
    const printing = parseCollectionCardKey(cardKey);
    if (!printing.setCode || !printing.collectorNumber) continue;
    const key = `${zone}:${printing.name}`;
    const group = groups.get(key);
    const target = { key: `${zone}:${quantity}:${cardKey}`, printing, quantity };
    if (group) group.push(target);
    else groups.set(key, [target]);
  }
  const occurrences = new Map(
    paperRequirements(deck).map(({ zone, name, cards }) => [
      `${zone}:${name.toLowerCase()}`,
      cards,
    ]),
  );
  const next = new Map<string, Set<string>>();
  const pending = [];
  for (const [group, targets] of groups) {
    const signature = JSON.stringify(targets.map((target) => target.key).sort());
    const seen = applied?.get(signature);
    const cards = occurrences.get(group);
    // Undo restores occurrence IDs. Only new copies or changed assignments need another match.
    if (!cards || cards.every(({ identity }) => seen?.has(identity.id))) {
      if (seen) next.set(signature, seen);
      continue;
    }
    const ids = new Set(seen);
    for (const card of cards) ids.add(card.identity.id);
    next.set(signature, ids);
    for (const { printing, quantity } of targets) pending.push({ cards, quantity, printing, seen });
  }
  const changes: { card: DeckCard; printing: CollectionCardIdentity; samePrint: boolean }[] = [];
  // Reserve exact copies before changing finishes or using a different printing.
  for (const match of ["exact", "samePrint", "other"]) {
    for (const target of pending) {
      const { cards, printing } = target;
      if (match === "exact" && printing.foil === undefined) continue;
      while (target.quantity > 0 && cards.length) {
        const index =
          match === "other"
            ? 0
            : cards.findIndex(
                ({ identity }) =>
                  identity.setCode.toLowerCase() === printing.setCode &&
                  identity.cardNumber.toLowerCase() === printing.collectorNumber &&
                  (match === "samePrint" || !!identity.foil === printing.foil),
              );
        if (index < 0) break;
        const [card] = cards.splice(index, 1);
        target.quantity--;
        if (target.seen?.has(card.identity.id)) continue;
        const samePrint = match !== "other";
        const { foil, cosmetics } = card.identity;
        if (
          !samePrint ||
          (printing.foil !== undefined && !!foil !== printing.foil) ||
          cosmetics?.printing ||
          (printing.foil !== undefined && cosmetics?.finish)
        ) {
          changes.push({ card, printing, samePrint });
        }
      }
    }
  }
  return { changes, applied: next };
}

export function paperCardCoverage(
  deck: PaperList,
  locations: Map<string, PaperAssignment[]>,
  deckId: string,
  zone: PaperZone,
  card: DeckCard,
  printings: CollectionOwnedPrinting[],
) {
  const { name, setCode, cardNumber, foil } = card.identity;
  const requested = collectionCardKey(name, setCode, cardNumber, foil ?? false);
  const normalized = name.trim().toLowerCase();
  const cards = zone === "main" ? deck.cards : zone === "commander" ? deck.commanders : deck[zone];
  const matches = (copy: DeckCard) => copy.identity.name.trim().toLowerCase() === normalized;
  const required = Array.isArray(cards)
    ? cards.reduce((n, copy) => n + Number(matches(copy)), 0)
    : Number(!!cards && matches(cards));
  let assigned = 0;
  const copies = printings.map(({ setCode, collectorNumber, foil, condition, quantity }) => {
    const key = collectionCardKey(name, setCode, collectorNumber, foil);
    const cardKey = condition
      ? collectionCardKey(name, setCode, collectorNumber, foil, condition)
      : key;
    const exact = foil !== undefined && key === requested;
    const held = locations.get(cardKey) ?? [];
    const unassigned = held.reduce((n, row) => n - row.quantity, quantity);
    const current = held.find((row) => row.deckId === deckId && row.zone === zone)?.quantity ?? 0;
    assigned += current;
    return { cardKey, exact, held, owned: quantity, unassigned, current };
  });
  return { required, assigned, requested, copies };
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
