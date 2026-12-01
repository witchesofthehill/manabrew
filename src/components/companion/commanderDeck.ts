import {
  canBeOathbreaker,
  canBeSignatureSpell,
  commanderPairLabel,
  isLegalCommander,
} from "@/lib/formats";
import type { Deck, DeckCard } from "@/protocol/deck";
import type { CompanionCommanderRef } from "@/stores/useCompanionStore.types";

export type CommanderPicks = [
  CompanionCommanderRef,
  CompanionCommanderRef | null,
  (CompanionCommanderRef | null)?,
  (CompanionCommanderRef | null)?,
];

export function toCommanderRef(card: DeckCard): CompanionCommanderRef {
  return { name: card.identity.name, imageUrl: card.uris.art_crop || card.uris.small || undefined };
}

export function canImportCommander(card: DeckCard, format: Deck["format"]): boolean {
  return format === "oathbreaker" ? canBeOathbreaker(card) : isLegalCommander(card, format);
}

export function commanderSlotsFromDeck(
  deck: Deck,
  oathbreaker: boolean,
  commanderName?: string,
): CommanderPicks | null {
  if (deck.format && (deck.format === "oathbreaker") !== oathbreaker) return null;
  const cards = deck.commanders ?? [];
  const selected = commanderName
    ? (cards.find((card) => card.identity.name === commanderName) ??
      deck.cards.find(
        (card) =>
          card.identity.name === commanderName &&
          canImportCommander(card, oathbreaker ? "oathbreaker" : deck.format),
      ))
    : undefined;
  if (commanderName && !selected) return null;
  if (oathbreaker) {
    const oathbreakers = cards.filter(canBeOathbreaker);
    const signatures = cards.filter(canBeSignatureSpell);
    const primary = oathbreakers[0] ?? (selected && canBeOathbreaker(selected) ? selected : null);
    if (!primary) return null;
    const first: [CompanionCommanderRef, CompanionCommanderRef | null] = [
      toCommanderRef(primary),
      signatures[0] ? toCommanderRef(signatures[0]) : null,
    ];
    return oathbreakers[1]
      ? [
          ...first,
          toCommanderRef(oathbreakers[1]),
          signatures[1] ? toCommanderRef(signatures[1]) : null,
        ]
      : first;
  }
  const primary = selected ?? cards[0];
  const secondary =
    primary === cards[0]
      ? cards[1]
      : primary === cards[1] && commanderPairLabel(cards, deck.format)
        ? cards[0]
        : undefined;
  return primary ? [toCommanderRef(primary), secondary ? toCommanderRef(secondary) : null] : null;
}
