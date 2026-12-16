import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import { collectionCardKey, parseCollectionCardKey } from "@/lib/collection";
import type { PaperRequirement } from "@/lib/paperDecks";
import type { DeckCard } from "@/protocol/deck";

export interface PaperProposalRow {
  name: string;
  zone: PaperZone;
  card: DeckCard;
  cardKey: string;
  selected: boolean;
}

function exactPrinting(card: DeckCard, cardKey: string): boolean {
  const printing = parseCollectionCardKey(cardKey);
  return (
    collectionCardKey(printing.name, printing.setCode, printing.collectorNumber, printing.foil) ===
    collectionCardKey(
      card.identity.name,
      card.identity.setCode,
      card.identity.cardNumber,
      card.identity.foil ?? false,
    )
  );
}

export function buildPaperProposal(
  requirements: PaperRequirement[],
  deckId: string,
  quantities: Record<string, number>,
  assignments: PaperAssignment[],
) {
  const available = new Map(Object.entries(quantities));
  const held = new Map<string, PaperAssignment[]>();
  for (const assignment of assignments) {
    available.set(
      assignment.cardKey,
      (available.get(assignment.cardKey) ?? 0) - assignment.quantity,
    );
    if (assignment.deckId !== deckId) continue;
    const key = `${assignment.zone}:${parseCollectionCardKey(assignment.cardKey).name.trim().toLowerCase()}`;
    const group = held.get(key);
    if (group) group.push(assignment);
    else held.set(key, [assignment]);
  }
  const alternatives = new Map<string, string[]>();
  for (const [cardKey, quantity] of available) {
    if (quantity <= 0) continue;
    const name = parseCollectionCardKey(cardKey).name.trim().toLowerCase();
    const entries = alternatives.get(name) ?? [];
    entries.push(cardKey);
    alternatives.set(name, entries);
  }
  const rows: PaperProposalRow[] = [];
  const free = new Map(available);
  for (const requirement of requirements) {
    const remaining = [...requirement.cards];
    const name = requirement.name.toLowerCase();
    const assigned = held.get(`${requirement.zone}:${name}`) ?? [];
    let unmatched = 0;
    for (const assignment of assigned) {
      let matched = 0;
      while (matched < assignment.quantity) {
        const index = remaining.findIndex((card) => exactPrinting(card, assignment.cardKey));
        if (index < 0) break;
        remaining.splice(index, 1);
        matched += 1;
      }
      unmatched += assignment.quantity - matched;
    }
    let missing = remaining.length - unmatched;
    if (missing <= 0) continue;
    const choices = alternatives.get(name);
    const others: DeckCard[] = [];
    for (const card of remaining) {
      const cardKey = choices?.find((key) => free.get(key)! > 0 && exactPrinting(card, key));
      if (!cardKey) {
        others.push(card);
        continue;
      }
      rows.push({ name: requirement.name, zone: requirement.zone, card, cardKey, selected: true });
      free.set(cardKey, free.get(cardKey)! - 1);
      if (--missing === 0) break;
    }
    for (let i = 0; i < missing; i++) {
      rows.push({
        name: requirement.name,
        zone: requirement.zone,
        card: others[i],
        cardKey: "",
        selected: false,
      });
    }
  }
  // Reserve exact printings in every zone before spending copies on alternatives.
  for (const row of rows) {
    if (row.cardKey) continue;
    const cardKey = alternatives.get(row.name.toLowerCase())?.find((key) => free.get(key)! > 0);
    if (!cardKey) continue;
    row.cardKey = cardKey;
    row.selected = true;
    free.set(cardKey, free.get(cardKey)! - 1);
  }
  return { rows, available, alternatives };
}

export function paperProposalChanges(
  rows: PaperProposalRow[],
  deckId: string,
  assignments: PaperAssignment[],
): PaperAssignment[] {
  const changes = new Map<string, PaperAssignment>();
  for (const row of rows) {
    if (!row.selected || !row.cardKey) continue;
    const key = JSON.stringify([row.zone, row.cardKey]);
    let change = changes.get(key);
    if (!change) {
      const quantity =
        assignments.find(
          (assignment) =>
            assignment.deckId === deckId &&
            assignment.zone === row.zone &&
            assignment.cardKey === row.cardKey,
        )?.quantity ?? 0;
      change = { deckId, zone: row.zone, cardKey: row.cardKey, quantity };
      changes.set(key, change);
    }
    change.quantity += 1;
  }
  return [...changes.values()];
}
