import type { LucideIcon } from "lucide-react";
import { Plus, Minus, Tag } from "lucide-react";
import type React from "react";
import type { GameIconName } from "@/components/game/GameIcon";
import type { DeckCard } from "@/protocol/deck";
import { canBeSignatureSpell } from "@/lib/formats";
export interface CommanderSlot {
  noun: string;
  icon: GameIconName;
}
export const DEFAULT_COMMANDER_SLOT: CommanderSlot = { noun: "commander", icon: "overlord-helm" };
/** What a card's command-zone action is called in this format — Oathbreaker
 *  splits it into the oathbreaker and the signature spell. */
export function commanderSlotFor(card: DeckCard | undefined, deckFormat?: string): CommanderSlot {
  if (deckFormat !== "oathbreaker") return DEFAULT_COMMANDER_SLOT;
  return canBeSignatureSpell(card)
    ? { noun: "signature spell", icon: "scroll-quill" }
    : { noun: "oathbreaker", icon: "overlord-helm" };
}
export function replacementSearchQuery(card: DeckCard, format: string | undefined): string {
  const colors = card.colorIdentity.join("").toLowerCase();
  const type = card.types[0];
  const name = card.identity.name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const scryfallFormat =
    format === "duelcommander"
      ? "duel"
      : format === "brawl"
        ? "standardbrawl"
        : format === "centurion"
          ? "vintage"
          : format;
  const parts = [
    "game:paper",
    colors ? `id<=${colors}` : "id:c",
    `mv=${card.cmc}`,
    `-name:/^${name}$/`,
    "-t:attraction",
    "-t:contraption",
  ];
  if (type) parts.push(`t:${type.toLowerCase()}`);
  if (scryfallFormat && scryfallFormat !== "draft" && scryfallFormat !== "sealed") {
    parts.push(`f:${scryfallFormat}`);
  }
  return parts.join(" ");
}
export interface OverlayAction {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  variant?: "primary" | "ghost";
}
export function buildCardActions(
  onAddOne: () => void,
  onRemoveOne: () => void,
  onUntag?: () => void,
): OverlayAction[] {
  const actions: OverlayAction[] = [
    {
      label: `Add`,
      icon: Plus,
      onClick: onAddOne,
      variant: "primary",
    },
  ];
  if (onUntag) {
    actions.push({
      label: `Untag`,
      icon: Tag,
      onClick: onUntag,
    });
  } else {
    actions.push({
      label: `Remove`,
      icon: Minus,
      onClick: onRemoveOne,
    });
  }
  return actions;
}
export function handleCardClick(
  e: React.MouseEvent,
  cardName: string,
  onSelect?: (cardName: string, addToSelection: boolean) => void,
  onShowInfo?: () => void,
) {
  e.stopPropagation();
  if (e.shiftKey && onSelect) {
    onSelect(cardName, true);
  } else if ((e.ctrlKey || e.metaKey) && onSelect) {
    onSelect(cardName, false);
  } else if (onShowInfo) {
    onShowInfo();
  }
}
export function handleCardContextClick(
  e: React.MouseEvent,
  cardName: string,
  onSelect?: (cardName: string, addToSelection: boolean) => void,
) {
  if (!e.ctrlKey || !onSelect) return;
  e.preventDefault();
  e.stopPropagation();
  onSelect(cardName, false);
}
