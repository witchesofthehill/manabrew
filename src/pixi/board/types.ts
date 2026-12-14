import type { Container, FederatedPointerEvent } from "pixi.js";
import type { Theme } from "@/hooks/useTheme";
import type { CardDto } from "@/protocol/game";
import type { CardSprite } from "../CardSprite";
import type { BattlefieldState, GameCanvasCallbacks, PlayZoneRect, ScreenBounds } from "../types";
import type { PreviewPointerInput } from "@/lib/cardPreview";

/** Canvas-coordinate keep-out rectangle (hand fan, panels, etc.) the grid
 *  layout treats as blocked. */
export interface BlockingRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One combatant blocker pulled to its region's front edge, aligned beneath
 *  the attacker it blocks. `laneScreenX` is the attacker's on-screen x
 *  (absolute viewport px), converted to canvas-local. Multiple blockers on
 *  one attacker fan out by index. */
export interface StagedBlocker {
  id: string;
  laneScreenX: number;
  /** The attacker's canvas-local y, so the blocker slides up onto it (crossing
   *  the phase bar) rather than stopping at its own region's front edge. */
  attackerY: number;
  indexInLane: number;
  laneCount: number;
}

/** style combat layout for the cards in one region. Attackers slide
 *  forward keeping their x; blockers slide to their attacker's lane. Set
 *  null to release (cards lerp home). */
export interface SceneCombatStaging {
  attackerIds: Set<string>;
  blockers: StagedBlocker[];
  blockerIds: Set<string>;
}

export interface HandTarget {
  x: number;
  y: number;
  rot: number;
  scaleX: number;
  scaleY: number;
  zIndex: number;
}

export interface HandHitZone {
  index: number;
  card: CardDto;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LibraryOrigin {
  x: number;
  y: number;
  scale: number;
}

export interface SpriteEntry {
  sprite: CardSprite;
  targetX: number;
  targetY: number;
  targetZIndex: number;
  targetRotation: number;
  etbGlowAlpha: number;
  /** Lerp state for the base (card + hover) scale, kept separate from the
   *  sprite's live scale so the entrance squash multiplier can compose with it. */
  scaleBase: number;
  pose: { y: number; rotation: number; scale: number };
  exitDirection: number;
  /** A freshly-entered card awaiting its landing stomp — fired once it lerps
   *  onto its battlefield slot (not at spawn, while it's still sliding in). */
  pendingEntrance: boolean;
  exiting?: boolean;
  combatHold?: boolean;
  /** True while a cross-region arrival is still travelling to its home cell;
   *  the sprite renders in the unclipped guest layer until it lands. */
  gliding?: boolean;
  stackFlight?: {
    startX: number;
    startY: number;
    startScale: number;
    arcLift: number;
    bankDir: number;
    elapsedMs: number;
    durationMs: number;
  };
  overlay: Container | null;
  /** False fades the overlay out instead of hiding it instantly — a state
   *  update that transiently drops the card's actions (prompt round-trips)
   *  must not blink the overlay. */
  overlayActive?: boolean;
  overlaySig?: string;
}

/** Narrow seam the `BattlefieldOverlay` uses to read scene state and drive
 *  hover/drag without owning it. The scene supplies this (its getters reach
 *  the scene's private fields by closure). */
export interface OverlayHost {
  getTheme(): Theme;
  getCallbacks(): GameCanvasCallbacks;
  getContainer(): Container;
  getSelectedCardIds(): ReadonlySet<string>;
  getLastState(): BattlefieldState | null;
  getEntries(): ReadonlyMap<string, SpriteEntry>;
  consumeCardTap(cardId: string): boolean;
  startCardPress(sprite: CardSprite, e: FederatedPointerEvent): void;
  cancelHoverClear(): void;
  setCardHovered(sprite: CardSprite, force?: boolean, trigger?: PreviewPointerInput): void;
  rightClickCard(sprite: CardSprite): void;
  scheduleHoverClear(cardId: string): void;
  getCardScale(): number;
  getCardHeight(): number;
  usesManaGrid(): boolean;
}

/** Narrow seam a `BoardRegion` uses to reach orchestrator-level services
 *  (theme, keep-out blockers, card-entry seeds, selection, overlay, sprite
 *  event wiring) without owning them. */
export interface RegionHost {
  getTheme(): Theme;
  collectBlockers(): BlockingRect[];
  /** Seed transform for a newly-entering battlefield sprite (mirror of a
   *  hand sprite / stack card / hand-fan origin). `glide` is set when the seed
   *  is a remembered cross-region position (combat move / control change), so
   *  the sprite should travel unclipped until it reaches its home cell. */
  getEntrySeed(cardId: string): {
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    glide?: boolean;
    fromStack?: boolean;
  };
  /** Unclipped scene layer for combat-row attackers that travelled in from
   *  another field, so they glide across the board (past accordion masks)
   *  instead of being clipped to a collapsed defender's band. */
  getCombatGuestLayer(): Container;
  /** Remember a card's last on-screen transform as it leaves a region, so a
   *  respawn in another region (combat-row move) seeds there and glides in. */
  recordCardExit(
    cardId: string,
    seed: { x: number; y: number; scaleX: number; scaleY: number },
  ): void;
  isSelected(cardId: string): boolean;
  getDragTilt(cardId: string): number | null;
  rebuildOverlay(entry: SpriteEntry, state: BattlefieldState): void;
  wireSprite(sprite: CardSprite): void;
  screenXToLocalX(screenX: number): number;
  /** Px to trim off the bottom of this region's felt so it clears the hand
   *  fan (local player only; 0 for opponents). */
  getHandReserveBottom(): number;
  getGridColumns(): { x: number; width: number } | null;
  spawnFloatingText(canvasX: number, canvasY: number, content: string, color: number): void;
  previewCard(card: CardDto | null, bounds?: ScreenBounds): void;
  previewCards(cards: CardDto[] | null, bounds?: ScreenBounds): void;
  isPointerTapSuppressed(pointerId: number): boolean;
  isDestroyed(): boolean;
}

/** Narrow seam the `SelectionController` uses to read battlefield sprites
 *  and re-apply the base (non-selected) ring colour. */
export interface SelectionHost {
  getPlayZone(): PlayZoneRect;
  getTheme(): Theme;
  getEntries(): ReadonlyMap<string, SpriteEntry>;
  applyRing(sprite: CardSprite): void;
  canRefreshRings(): boolean;
  getBadgeX(badgeWidth: number): number;
}

/** Narrow seam the `HandController` uses to read scene geometry/state and
 *  feed the drag-exclusion band, without owning the scene. */
export interface HandHost {
  getPlayZone(): PlayZoneRect;
  getCallbacks(): GameCanvasCallbacks;
  getTheme(): Theme;
  isMirrored(): boolean;
  showsHand(): boolean;
  isDestroyed(): boolean;
  setHandExclusion(rect: BlockingRect | null): void;
  getLibraryOrigin(): LibraryOrigin | null;
}
