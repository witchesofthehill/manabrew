import type { ScryfallCard } from "@/types/scryfall";

export function paperPrinting(card: ScryfallCard): boolean {
  return !card.digital && card.games.includes("paper") && (card.foil || card.nonfoil);
}

export const COLLECTION_CONDITIONS = {
  nm: "Near Mint",
  lp: "Lightly Played",
  mp: "Moderately Played",
  hp: "Heavily Played",
  dmg: "Damaged",
} as const;

export type CollectionCondition = keyof typeof COLLECTION_CONDITIONS;

export function parseCollectionCondition(value: string): CollectionCondition | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (Object.hasOwn(COLLECTION_CONDITIONS, normalized)) return normalized as CollectionCondition;
  return (Object.keys(COLLECTION_CONDITIONS) as CollectionCondition[]).find(
    (code) => COLLECTION_CONDITIONS[code].toLowerCase() === normalized,
  );
}

export interface CollectionCardIdentity {
  name: string;
  setCode?: string;
  collectorNumber?: string;
  foil?: boolean;
  condition?: CollectionCondition;
}

export type CollectionOwnership = "exact" | "other" | "none";
export type DeckOwnershipStatus = "exact" | "other" | "partial" | "missing";

export interface DeckOwnershipSummary {
  required: number;
  owned: number;
  exactOwned: number;
  shortage: number;
  status: DeckOwnershipStatus;
}

export interface CollectionOwnedPrinting extends CollectionCardIdentity {
  quantity: number;
}

const collectionCounts = new WeakMap<
  Record<string, number>,
  { byName: Map<string, number>; byPrinting: Map<string, number> }
>();

export function collectionPrintingsByName(
  quantities: Record<string, number>,
): Map<string, CollectionOwnedPrinting[]> {
  const printings = new Map<string, CollectionOwnedPrinting[]>();
  for (const [cardKey, quantity] of Object.entries(quantities)) {
    if (quantity <= 0) continue;
    const identity = parseCollectionCardKey(cardKey);
    const name = identity.name.toLowerCase();
    const owned = printings.get(name);
    if (owned) owned.push({ ...identity, quantity });
    else printings.set(name, [{ ...identity, quantity }]);
  }
  return printings;
}

function countsFor(quantities: Record<string, number>) {
  const cached = collectionCounts.get(quantities);
  if (cached) return cached;
  const byName = new Map<string, number>();
  const byPrinting = new Map<string, number>();
  for (const [cardKey, quantity] of Object.entries(quantities)) {
    const { name, condition } = parseCollectionCardKey(cardKey);
    const printingKey = condition ? cardKey.slice(0, cardKey.lastIndexOf("::")) : cardKey;
    const normalizedName = name.toLowerCase();
    byName.set(normalizedName, (byName.get(normalizedName) ?? 0) + quantity);
    byPrinting.set(printingKey, (byPrinting.get(printingKey) ?? 0) + quantity);
  }
  const counts = { byName, byPrinting };
  collectionCounts.set(quantities, counts);
  return counts;
}

export function collectionCardKey(
  name: string,
  setCode?: string,
  collectorNumber?: string,
  foil?: boolean,
  condition?: CollectionCondition,
): string {
  const normalizedName = name.trim().toLowerCase();
  if (!setCode?.trim() || !collectorNumber?.trim()) return normalizedName;
  const printingKey = `${normalizedName}::${setCode.trim().toLowerCase()}::${collectorNumber.trim().toLowerCase()}`;
  const finishKey =
    foil === undefined ? printingKey : `${printingKey}::${foil ? "foil" : "nonfoil"}`;
  return condition ? `${finishKey}::condition=${condition}` : finishKey;
}

export function parseCollectionCardKey(cardKey: string): CollectionCardIdentity {
  const parts = cardKey.split("::");
  if (parts.length < 3) return { name: cardKey };
  const suffix = parts.at(-1);
  const condition =
    parts.length > 3 && suffix?.startsWith("condition=")
      ? parseCollectionCondition(suffix.slice("condition=".length))
      : undefined;
  if (condition) parts.pop();
  const finish = parts.length > 3 ? parts.at(-1) : undefined;
  const foil = finish === "foil" ? true : finish === "nonfoil" ? false : undefined;
  if (foil !== undefined) parts.pop();
  const collectorNumber = parts.pop();
  const setCode = parts.pop();
  return { name: parts.join("::"), setCode, collectorNumber, foil, condition };
}

export function moveCollectionCopies(
  quantities: Record<string, number>,
  source: string,
  destination: string,
  count: number,
): Record<string, number> {
  const available = quantities[source] ?? 0;
  if (!Number.isInteger(count) || count < 1 || count > available) {
    throw new RangeError("There aren’t enough copies in this collection entry.");
  }
  if (source === destination) return quantities;
  const next = { ...quantities, [destination]: (quantities[destination] ?? 0) + count };
  if (available === count) delete next[source];
  else next[source] = available - count;
  return next;
}

export function collectionQuantityForName(
  quantities: Record<string, number>,
  name: string,
): number {
  return countsFor(quantities).byName.get(name.trim().toLowerCase()) ?? 0;
}

export function collectionOwnership(
  quantities: Record<string, number>,
  name: string,
  setCode?: string,
  collectorNumber?: string,
  foil?: boolean,
): CollectionOwnership {
  const { byName, byPrinting } = countsFor(quantities);
  if (setCode && collectorNumber) {
    const exactKeys = foil
      ? [collectionCardKey(name, setCode, collectorNumber, true)]
      : [
          collectionCardKey(name, setCode, collectorNumber, false),
          collectionCardKey(name, setCode, collectorNumber),
        ];
    if (exactKeys.some((key) => (byPrinting.get(key) ?? 0) > 0)) return "exact";
  }
  return (byName.get(name.trim().toLowerCase()) ?? 0) > 0 ? "other" : "none";
}

export function deckOwnershipByName(
  quantities: Record<string, number>,
  cards: Array<{
    identity: { name: string; setCode: string; cardNumber: string; foil?: boolean };
  }>,
): Map<string, DeckOwnershipSummary> {
  const { byName, byPrinting } = countsFor(quantities);
  const required = new Map<string, typeof cards>();
  for (const card of cards) {
    const key = card.identity.name.toLowerCase();
    required.set(key, [...(required.get(key) ?? []), card]);
  }
  const summaries = new Map<string, DeckOwnershipSummary>();
  for (const [name, copies] of required) {
    const exactKeys = new Set(
      copies.flatMap((card) => {
        const { setCode, cardNumber, foil } = card.identity;
        if (!setCode || !cardNumber) return [];
        return foil
          ? [collectionCardKey(name, setCode, cardNumber, true)]
          : [
              collectionCardKey(name, setCode, cardNumber, false),
              collectionCardKey(name, setCode, cardNumber),
            ];
      }),
    );
    const owned = byName.get(name) ?? 0;
    const exactOwned = [...exactKeys].reduce((sum, key) => sum + (byPrinting.get(key) ?? 0), 0);
    const allocated = Math.min(owned, copies.length);
    const shortage = copies.length - allocated;
    const status: DeckOwnershipStatus =
      shortage > 0
        ? owned > 0
          ? "partial"
          : "missing"
        : exactOwned >= copies.length
          ? "exact"
          : "other";
    summaries.set(name, { required: copies.length, owned, exactOwned, shortage, status });
  }
  return summaries;
}
