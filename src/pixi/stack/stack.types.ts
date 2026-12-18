import type { CardDto } from "@/protocol/game";
import type { ScreenBounds, ScreenPos } from "../types";

export interface StackCardSpec {
  id: string;
  sourceId: string;
  card: CardDto;
  sourceAbilityText?: string;
  controllerId: string;
  isCasting: boolean;
  isTopOfStack: boolean;
  seatColor?: string;
  isValidTarget: boolean;
  isDimmed: boolean;
}

export interface StackFlashSpec {
  token: string;
  card: CardDto;
}

export interface StackSpec {
  cards: StackCardSpec[];
  flash: StackFlashSpec | null;
  showPreStackFlash: boolean;
  collapsed: boolean;
}

export interface StackCallbacks {
  onTargetSpell: (spellId: string) => void;
  onHover: (stackObjectId: string | null) => void;
  onToggleCollapsed: () => void;
  onRenderRequested?: () => void;
  onLongPressCard?: (card: CardDto, bounds: ScreenBounds) => void;
  isCardOnBattlefield?: (cardId: string) => boolean;
  getEntranceDelayMs?: () => number;
}

export interface StackAnchorProvider {
  getAnchor(stackObjectId: string, toward?: ScreenPos): ScreenPos | null;
  getCastingAnchor(sourceCardId: string, toward?: ScreenPos): ScreenPos | null;
  getSeeds(): Array<{ cardId: string; x: number; y: number; scale: number }>;
  getDefaultSeed(): { x: number; y: number; scale: number } | null;
  hitTest(x: number, y: number): boolean;
}
