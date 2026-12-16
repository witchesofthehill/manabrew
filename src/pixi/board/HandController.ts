import { Container, Graphics, type FederatedPointerEvent } from "pixi.js";
import type { CardDto } from "@/protocol/game";
import type { HandActionOption } from "@/stores/useGameUIStore";
import type { PreviewPointerInput } from "@/lib/cardPreview";
import type { HandCardControlsSpec } from "../HandCardControls";
import { CardSprite, isRealisticOnlyCard } from "../CardSprite";
import { animationsEnabled } from "../effects/enabled";
import { noteUserInteraction } from "@/lib/interactionQuiet";
import { playCardDrawSound, preloadCardDrawSound } from "@/lib/soundRuntime";
import { getTheme } from "@/hooks/useTheme";
import type { HandState, ScreenBounds, ScreenPos } from "../types";
import { hexToNum } from "../colorUtils";
import {
  COMPACT_HAND_FAN_PARAMS,
  computeBaseLayout,
  computeHandLayout,
  HAND_FAN_PARAMS,
} from "../HandLayout";
import { HAND_CARD_BASE } from "@/components/game/game.styles";
import { HandReorderIndicator } from "../HandReorderIndicator";
import { CARD_W, CARD_H } from "@/components/game/game.constants";
import {
  CAST_DRAG_SCALE,
  GAP,
  HAND_BOTTOM_SINK_FRAC,
  HAND_BOTTOM_SINK_FRAC_COMPACT,
  HAND_BOTTOM_SINK_FRAC_SHEET,
  HAND_BOTTOM_SINK_FRAC_PEEK,
  HAND_HOVER_HOLD_MS,
  HAND_LERP,
  HAND_REORDER_LERP,
  PLAYABLE_RING_ALPHA,
  SNAP_HAND_SCALE,
  SNAP_PX,
  SNAP_ROT,
  HAND_MAX_ZONE_HEIGHT_FRACTION,
  Z_HAND_CONTAINER,
  Z_HAND_HOVERED,
} from "../constants";
import { lerp, safeDestroy } from "./pixiHelpers";
import type { BlockingRect, HandHitZone, HandHost, HandTarget, LibraryOrigin } from "./types";

const HAND_SELECTION_DROP_PX = 30;
const HAND_IGNORED_DROP_PX = 24;
const SINGLE_DRAW_RISE_MS = 320;
const SINGLE_DRAW_HOLD_MS = 280;
const SINGLE_DRAW_TUCK_MS = 320;
const MULTI_DRAW_DURATION_MS = 400;
const MULTI_DRAW_MAX_STAGGER_MS = 68;
const MULTI_DRAW_MAX_BATCH_STAGGER_MS = 420;
const DEAL_DURATION_MS = 460;
const DEAL_STAGGER_MS = 200;
const DEAL_MAX_BATCH_STAGGER_MS = 1600;
const DRAW_BATCH_MAX_WAIT_MS = 1500;
const SINGLE_DRAW_MAX_WAIT_MS = 900;

interface DrawSweepBatch {
  waitMs: number;
  elapsedMs: number;
  ready: boolean;
}

type DrawFlight =
  | {
      kind: "showcase";
      startX: number;
      startY: number;
      startScale: number;
      startRot: number;
      midX: number;
      midY: number;
      midScale: number;
      riseArcLift: number;
      waitMs: number;
      elapsedMs: number;
      soundPlayed: boolean;
    }
  | {
      kind: "sweep";
      batch: DrawSweepBatch;
      startX: number;
      startY: number;
      startScale: number;
      startRot: number;
      arcLift: number;
      delayMs: number;
      durationMs: number;
      dealIndex: number;
      soundPlayed: boolean;
    };

export class HandController {
  private host: HandHost;
  readonly container: Container;
  private sprites = new Map<string, CardSprite>();
  private targets = new Map<string, HandTarget>();
  private drawFlights = new Map<string, DrawFlight>();
  private suppressedDrawIds = new Set<string>();
  private recentCastIds = new Set<string>();
  private hitZones: HandHitZone[] = [];
  private hoveredIndex: number | null = null;
  private hoveredCardId: string | null = null;
  private lastHoverX = Number.NaN;
  private lastHoverY = Number.NaN;
  private hoverHoldTimer: number | null = null;
  private hoverHeld = false;
  private pendingLeaveIndex: number | null = null;
  private lastState: HandState | null = null;
  private vScale = 1;
  private compact = false;
  private sheetOpen = false;
  private peek = false;
  private rulesViewDefault = false;
  private reorderIndex: number | null = null;
  private hoverDebugGfx: Graphics;
  private reorderIndicator: HandReorderIndicator;
  private hoverDebug = false;

  constructor(host: HandHost, parent: Container) {
    this.host = host;
    this.container = new Container();
    this.container.label = "hand";
    this.container.sortableChildren = true;
    this.container.zIndex = Z_HAND_CONTAINER;
    parent.addChild(this.container);
    this.reorderIndicator = new HandReorderIndicator();
    this.reorderIndicator.view.zIndex = 0;
    this.container.addChild(this.reorderIndicator.view);

    this.hoverDebugGfx = new Graphics();
    this.hoverDebugGfx.eventMode = "none";
    this.hoverDebugGfx.zIndex = Z_HAND_HOVERED + 1;
    this.container.addChild(this.hoverDebugGfx);
    preloadCardDrawSound();
  }

  setHoverDebug(on: boolean): void {
    this.hoverDebug = on;
    this.drawHoverDebug();
  }
  restyle(): void {
    for (const sprite of this.sprites.values()) sprite.restyle();
  }

  private drawHoverDebug(): void {
    this.hoverDebugGfx.clear();
    if (!this.hoverDebug) return;
    const color = hexToNum(getTheme().gameTheme.success);
    for (const zone of this.hitZones) {
      this.hoverDebugGfx.rect(
        zone.x - zone.width / 2,
        zone.y - zone.height / 2,
        zone.width,
        zone.height,
      );
      this.hoverDebugGfx.fill({ color, alpha: 0.28 });
    }
  }

  setScale(scale: number): void {
    // Growth-only cap: an enlarged fan can't take more than a fraction of the
    // region's height, but the cap never pushes the fan below the authored
    // base size (scale 1) — short fields keep the same fan they always had.
    const zoneH = this.host.getPlayZone().height;
    const maxScale =
      zoneH > 0
        ? Math.max(1, (zoneH * HAND_MAX_ZONE_HEIGHT_FRACTION) / HAND_CARD_BASE.cardH)
        : scale;
    this.vScale = Math.min(scale, maxScale);
  }

  setCompact(compact: boolean): void {
    if (this.compact === compact) return;
    this.compact = compact;
    if (this.lastState) this.updateHand(this.lastState);
  }
  setSheetOpen(open: boolean): void {
    if (this.sheetOpen === open) return;
    this.sheetOpen = open;
    this.relayout();
  }

  setPeek(active: boolean): void {
    if (this.peek === active) return;
    this.peek = active;
    this.relayout();
  }

  private bottomSinkFrac(): number {
    if (this.peek) return HAND_BOTTOM_SINK_FRAC_PEEK;
    if (this.sheetOpen) return HAND_BOTTOM_SINK_FRAC_SHEET;
    return this.compact ? HAND_BOTTOM_SINK_FRAC_COMPACT : HAND_BOTTOM_SINK_FRAC;
  }

  setRulesViewDefault(active: boolean): void {
    if (this.rulesViewDefault === active) return;
    this.rulesViewDefault = active;
    for (const sprite of this.sprites.values())
      sprite.setHandRulesView(active && !isRealisticOnlyCard(sprite.card));
  }

  isDraggingPermanent(): boolean {
    return this.lastState?.draggingCardId != null && this.lastState?.draggingIsPermanent === true;
  }

  getDraggingCardId(): string | null {
    return this.lastState?.draggingCardId ?? null;
  }

  relayout(): void {
    if (this.lastState) this.updateHand(this.lastState);
  }

  suppressNextDraws(cardIds: Iterable<string>): void {
    for (const id of cardIds) this.suppressedDrawIds.add(id);
  }

  updateHand(state: HandState): void {
    if (this.host.isDestroyed() || !state || !Array.isArray(state.cards)) return;
    if (!this.host.showsHand()) {
      this.hitZones = [];
      return;
    }
    this.lastState = state;
    if (state.castingCardId) this.recentCastIds.add(state.castingCardId);
    if (state.draggingCardId && state.draggingCardId !== state.reorderingCardId) {
      this.recentCastIds.add(state.draggingCardId);
    }
    if (
      this.reorderIndex !== null &&
      (state.draggingCardId == null ||
        !state.cards.some((card) => card.id === state.draggingCardId))
    ) {
      this.reorderIndex = null;
    }
    const cards = this.cardsForLayout(state);
    if (this.hoveredIndex !== null && this.hoveredIndex >= cards.length) {
      this.hoveredIndex = null;
    }
    const previousSpriteCount = this.sprites.size;
    const removedCount = this.pruneRemovedSprites(new Set(state.cards.map((card) => card.id)));
    this.host.setHandExclusion(this.getBlockerRect());

    const dims = this.getDimensions();
    const baseLayout = computeBaseLayout(
      cards.length,
      dims.cardW,
      dims.maxSpread,
      dims.minSpread,
      dims.spreadWidth,
    );
    const layout = computeHandLayout(
      cards.length,
      dims.cardW,
      dims.cardH,
      dims.maxSpread,
      dims.minSpread,
      dims.spreadWidth,
      this.hoveredIndex,
      dims.hoverLift,
      dims.neighborPush,
    );

    const zone = this.host.getPlayZone();
    const centerX = zone.x + zone.width / 2;
    const bottomY = this.getBottomY();
    const hitZones: HandHitZone[] = [];
    let reorderIndicatorShown = false;
    let newCardCount = 0;
    let animatedNewCardCount = 0;
    for (let i = 0; i < cards.length; i++) {
      const id = cards[i]!.id;
      if (!this.sprites.has(id)) {
        newCardCount++;
        if (!this.suppressedDrawIds.has(id) && !this.recentCastIds.has(id)) {
          animatedNewCardCount++;
        }
      }
    }
    const isFullHandReplacement =
      previousSpriteCount >= 4 &&
      cards.length >= 4 &&
      removedCount >= Math.ceil(previousSpriteCount * 0.5) &&
      newCardCount >= Math.ceil(cards.length * 0.5);
    const dealCount = isFullHandReplacement ? cards.length : animatedNewCardCount;
    const isOpeningOrMulligan =
      isFullHandReplacement || (previousSpriteCount === 0 && dealCount >= 4);
    const animateDraws = animationsEnabled();
    const drawStaggerMs =
      dealCount > 1
        ? isOpeningOrMulligan
          ? Math.min(DEAL_STAGGER_MS, DEAL_MAX_BATCH_STAGGER_MS / dealCount)
          : Math.min(MULTI_DRAW_MAX_STAGGER_MS, MULTI_DRAW_MAX_BATCH_STAGGER_MS / dealCount)
        : 0;
    const sweepDurationMs = isOpeningOrMulligan ? DEAL_DURATION_MS : MULTI_DRAW_DURATION_MS;
    const libraryOrigin = animateDraws && dealCount > 0 ? this.host.getLibraryOrigin() : null;
    if (dealCount > 0) {
      if (libraryOrigin) preloadCardDrawSound();
      else playCardDrawSound();
    }
    const sweepBatch: DrawSweepBatch | null =
      libraryOrigin && dealCount > 1 ? { waitMs: 0, elapsedMs: 0, ready: false } : null;
    let dealIndex = 0;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i]!;
      const l = layout[i]!;
      const base = baseLayout[i]!;
      const isHovered = this.hoveredIndex === i;
      const selectionMode = state.selectionMode === true;
      const isSelected = selectionMode && (state.selectedIds?.has(card.id) ?? false);
      const selectedDrop = isSelected ? Math.round(HAND_SELECTION_DROP_PX * this.vScale) : 0;
      const ignoredDrop =
        !isHovered && state.ignoredIds?.has(card.id)
          ? Math.round(HAND_IGNORED_DROP_PX * this.vScale)
          : 0;
      const drop = selectedDrop + ignoredDrop;

      const destX = centerX + l.x;
      const destY = bottomY + l.y - l.scaleH / 2 + drop;
      const targetScaleX = l.scaleW / CARD_W;
      const targetScaleY = l.scaleH / CARD_H;
      let sprite = this.sprites.get(card.id);
      const isNewSprite = !sprite;
      if (!sprite) {
        sprite = this.createSprite(card, Math.max(targetScaleX, targetScaleY));
      } else {
        sprite.updateCardContent(card);
      }
      const suppressDraw =
        isNewSprite &&
        !isFullHandReplacement &&
        (this.suppressedDrawIds.has(card.id) || this.recentCastIds.has(card.id));
      if (suppressDraw) {
        sprite.x = destX;
        sprite.y = destY;
        sprite.scale.set(targetScaleX, targetScaleY);
      } else if (isNewSprite || isFullHandReplacement) {
        if (libraryOrigin) {
          if (sweepBatch) {
            this.startSweepDraw(
              card.id,
              sprite,
              destX,
              destY,
              libraryOrigin,
              dealIndex * drawStaggerMs,
              sweepBatch,
              sweepDurationMs,
              dealIndex,
            );
          } else {
            this.startShowcaseDraw(
              card.id,
              sprite,
              destY,
              targetScaleX,
              targetScaleY,
              libraryOrigin,
            );
          }
        } else if (isNewSprite) {
          sprite.x = destX;
          sprite.y = destY;
          sprite.scale.set(targetScaleX, targetScaleY);
        }
        dealIndex++;
      }

      const isCastDrag = !selectionMode && card.id === state.draggingCardId;
      const isReordering = !selectionMode && card.id === state.reorderingCardId;
      const isCastingPermanent = isCastDrag && !isReordering && state.draggingIsPermanent === true;
      const isCastingSpell = isCastDrag && !isReordering && state.draggingIsPermanent !== true;
      const castScale = isCastingPermanent ? CAST_DRAG_SCALE : 1;

      const isHidden =
        !selectionMode && (card.id === state.castingCardId || isCastingSpell || isReordering);
      if (!this.drawFlights.has(card.id)) {
        sprite.alpha = isHidden ? 0 : 1;
      } else if (isHidden) {
        sprite.alpha = 0;
      }
      sprite.cursor = selectionMode ? "pointer" : "grab";

      const verticalInHand = sprite.horizontalFrame && !isHovered;
      let rot = isSelected || isCastingPermanent ? 0 : (l.rotation * Math.PI) / 180;
      if (verticalInHand) rot -= Math.PI / 2;
      if (isReordering) {
        this.reorderIndicator.show(
          centerX + l.x,
          bottomY + l.y - l.scaleH / 2,
          l.scaleW,
          l.scaleH,
          rot,
          this.host.getTheme(),
        );
        reorderIndicatorShown = true;
      }
      const scaleX = (l.scaleW / CARD_W) * castScale;
      const scaleY = (l.scaleH / CARD_H) * castScale;
      this.targets.set(card.id, {
        x: centerX + l.x,
        y: bottomY + l.y - l.scaleH / 2 + drop,
        rot,
        scaleX,
        scaleY,
        zIndex: isHovered || isCastingPermanent ? Z_HAND_HOVERED : i + 1,
      });
      sprite.setHandRulesScale(Math.max(scaleX, scaleY));
      hitZones.push(
        isHovered
          ? {
              index: i,
              card,
              x: centerX + l.x,
              y: bottomY + l.y - l.scaleH / 2 + drop,
              width: l.scaleW,
              height: l.scaleH,
            }
          : {
              index: i,
              card,
              x: centerX + base.x,
              y: bottomY + base.drop - dims.cardH / 2 + drop,
              width: dims.cardW,
              height: dims.cardH,
            },
      );

      sprite.setChromeScale(1 / Math.max(sprite.scale.x, sprite.scale.y));
      this.applyHighlight(sprite, card, selectionMode, isSelected);
    }
    if (!reorderIndicatorShown) this.reorderIndicator.hide();
    for (const card of cards) {
      this.suppressedDrawIds.delete(card.id);
      if (card.id !== state.castingCardId && card.id !== state.draggingCardId) {
        this.recentCastIds.delete(card.id);
      }
    }
    this.hitZones = hitZones;
    this.drawHoverDebug();
  }

  animate(deltaMs = 16.67): void {
    const positionLerp = this.reorderIndex === null ? HAND_LERP : HAND_REORDER_LERP;
    const motion = animationsEnabled();
    if (motion && this.drawFlights.size > 0) {
      const batches = new Set<DrawSweepBatch>();
      const batchAllReady = new Map<DrawSweepBatch, boolean>();
      for (const [id, flight] of this.drawFlights) {
        if (flight.kind !== "sweep") continue;
        batches.add(flight.batch);
        const sprite = this.sprites.get(id);
        if (sprite && !sprite.previewPresentationReady) batchAllReady.set(flight.batch, false);
      }
      for (const batch of batches) {
        if (!batch.ready) {
          const allReady = batchAllReady.get(batch) !== false;
          if (allReady || batch.waitMs >= DRAW_BATCH_MAX_WAIT_MS) {
            batch.ready = true;
          } else {
            batch.waitMs += deltaMs;
            continue;
          }
        }
        batch.elapsedMs += deltaMs;
      }
    }
    for (const [id, target] of this.targets) {
      const sprite = this.sprites.get(id);
      if (!sprite) continue;
      const flight = this.drawFlights.get(id);
      if (flight) {
        if (
          !motion ||
          id === this.hoveredCardId ||
          this.lastState?.draggingCardId === id ||
          this.lastState?.castingCardId === id
        ) {
          this.finishDrawFlight(id, sprite, target);
        } else if (flight.kind === "showcase") {
          if (!sprite.previewPresentationReady && flight.waitMs < SINGLE_DRAW_MAX_WAIT_MS) {
            flight.waitMs += deltaMs;
            continue;
          }
          if (!flight.soundPlayed) {
            flight.soundPlayed = true;
            playCardDrawSound();
          }
          flight.elapsedMs += deltaMs;
          const riseEnd = SINGLE_DRAW_RISE_MS;
          const holdEnd = riseEnd + SINGLE_DRAW_HOLD_MS;
          const totalMs = holdEnd + SINGLE_DRAW_TUCK_MS;
          sprite.visible = true;
          if (flight.elapsedMs < riseEnd) {
            const t = flight.elapsedMs / SINGLE_DRAW_RISE_MS;
            const e = 1 - Math.pow(1 - t, 3);
            const arc = 4 * e * (1 - e) * flight.riseArcLift;
            const s = flight.startScale + (flight.midScale - flight.startScale) * e;
            sprite.alpha = Math.min(1, t / 0.18);
            sprite.position.set(
              flight.startX + (flight.midX - flight.startX) * e,
              flight.startY + (flight.midY - flight.startY) * e - arc,
            );
            sprite.rotation = flight.startRot * (1 - e);
            sprite.scale.set(s, s);
            sprite.setChromeScale(1 / Math.max(0.01, s));
            sprite.zIndex = Z_HAND_HOVERED + 5;
          } else if (flight.elapsedMs < holdEnd) {
            const t = (flight.elapsedMs - riseEnd) / SINGLE_DRAW_HOLD_MS;
            const driftY = -Math.sin(t * Math.PI) * 4;
            sprite.alpha = 1;
            sprite.position.set(flight.midX, flight.midY + driftY);
            sprite.rotation = 0;
            sprite.scale.set(flight.midScale, flight.midScale);
            sprite.setChromeScale(1 / Math.max(0.01, flight.midScale));
            sprite.zIndex = Z_HAND_HOVERED + 5;
          } else {
            const t = Math.min(1, (flight.elapsedMs - holdEnd) / SINGLE_DRAW_TUCK_MS);
            const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            const sx = flight.midScale + (target.scaleX - flight.midScale) * e;
            const sy = flight.midScale + (target.scaleY - flight.midScale) * e;
            sprite.alpha = 1;
            sprite.position.set(
              flight.midX + (target.x - flight.midX) * e,
              flight.midY + (target.y - flight.midY) * e,
            );
            sprite.rotation = target.rot * e;
            sprite.scale.set(sx, sy);
            sprite.setChromeScale(1 / Math.max(0.01, sx, sy));
            sprite.zIndex = t < 0.85 ? Z_HAND_HOVERED + 5 : target.zIndex;
          }
          if (flight.elapsedMs >= totalMs) this.finishDrawFlight(id, sprite, target);
          continue;
        } else {
          if (!flight.batch.ready || flight.batch.elapsedMs < flight.delayMs) {
            sprite.visible = false;
            continue;
          }
          if (!flight.soundPlayed) {
            flight.soundPlayed = true;
            playCardDrawSound();
          }
          const u = Math.min(1, (flight.batch.elapsedMs - flight.delayMs) / flight.durationMs);
          const e = 1 - Math.pow(1 - u, 3);
          const arc = 4 * e * (1 - e) * flight.arcLift;
          const x = flight.startX + (target.x - flight.startX) * e;
          const y = flight.startY + (target.y - flight.startY) * e - arc;
          const sx = flight.startScale + (target.scaleX - flight.startScale) * e;
          const sy = flight.startScale + (target.scaleY - flight.startScale) * e;
          sprite.visible = true;
          sprite.alpha = Math.min(1, u / 0.16);
          sprite.position.set(x, y);
          sprite.rotation = flight.startRot + (target.rot - flight.startRot) * e;
          sprite.scale.set(sx, sy);
          sprite.setChromeScale(1 / Math.max(0.01, sx, sy));
          sprite.zIndex = target.zIndex;
          if (u >= 1) this.finishDrawFlight(id, sprite, target);
          continue;
        }
      }
      sprite.x = lerp(sprite.x, target.x, positionLerp, SNAP_PX);
      sprite.y = lerp(sprite.y, target.y, positionLerp, SNAP_PX);
      sprite.rotation = lerp(sprite.rotation, target.rot, positionLerp, SNAP_ROT);
      sprite.scale.set(
        lerp(sprite.scale.x, target.scaleX, positionLerp, SNAP_HAND_SCALE),
        lerp(sprite.scale.y, target.scaleY, positionLerp, SNAP_HAND_SCALE),
      );
      sprite.setChromeScale(1 / Math.max(sprite.scale.x, sprite.scale.y));
      if (id === this.hoveredCardId) sprite.syncHandControlsScale();
      sprite.zIndex = target.zIndex;
    }
    this.reorderIndicator.animate();
  }

  private startShowcaseDraw(
    cardId: string,
    sprite: CardSprite,
    destY: number,
    targetScaleX: number,
    targetScaleY: number,
    origin: LibraryOrigin,
  ): void {
    const zone = this.host.getPlayZone();
    const midX = zone.x + zone.width * 0.5;
    const midScale = Math.max(targetScaleX * 1.25, Math.min(2.05, (zone.height * 0.34) / CARD_H));
    const minY = zone.y + (CARD_H * midScale) / 2 + 12;
    const midY = Math.max(minY, destY - CARD_H * Math.max(targetScaleY, midScale) * 0.95);
    const dist = Math.hypot(midX - origin.x, midY - origin.y);
    const dir = midX >= origin.x ? 1 : -1;
    const startRot = -dir * 0.12;
    sprite.x = origin.x;
    sprite.y = origin.y;
    sprite.rotation = startRot;
    sprite.scale.set(origin.scale, origin.scale);
    sprite.alpha = 0;
    sprite.visible = true;
    this.drawFlights.set(cardId, {
      kind: "showcase",
      startX: origin.x,
      startY: origin.y,
      startScale: origin.scale,
      startRot,
      midX,
      midY,
      midScale,
      riseArcLift: Math.max(14, Math.min(34, dist * 0.08)),
      waitMs: 0,
      elapsedMs: 0,
      soundPlayed: false,
    });
  }

  private startSweepDraw(
    cardId: string,
    sprite: CardSprite,
    destX: number,
    destY: number,
    origin: LibraryOrigin,
    delayMs: number,
    batch: DrawSweepBatch,
    durationMs = MULTI_DRAW_DURATION_MS,
    dealIndex = 0,
  ): void {
    const dist = Math.hypot(destX - origin.x, destY - origin.y);
    const dir = destX >= origin.x ? 1 : -1;
    const startRot = -dir * 0.14;
    sprite.x = origin.x;
    sprite.y = origin.y;
    sprite.rotation = startRot;
    sprite.scale.set(origin.scale, origin.scale);
    sprite.alpha = 0;
    sprite.visible = false;
    this.drawFlights.set(cardId, {
      kind: "sweep",
      batch,
      startX: origin.x,
      startY: origin.y,
      startScale: origin.scale,
      startRot,
      arcLift: Math.max(18, Math.min(42, dist * 0.1)),
      delayMs,
      durationMs,
      dealIndex,
      soundPlayed: false,
    });
  }

  hasActiveDrawFlights(): boolean {
    return this.drawFlights.size > 0;
  }

  drawShowcaseRemainingMs(): number {
    if (!animationsEnabled() || this.drawFlights.size === 0) return 0;
    let remaining = 0;
    for (const flight of this.drawFlights.values()) {
      const stageEnd =
        flight.kind === "showcase"
          ? SINGLE_DRAW_RISE_MS + SINGLE_DRAW_HOLD_MS + 60
          : flight.delayMs + flight.durationMs * 0.7;
      const elapsed = flight.kind === "showcase" ? flight.elapsedMs : flight.batch.elapsedMs;
      remaining = Math.max(remaining, stageEnd - elapsed);
    }
    return Math.min(1150, Math.max(0, remaining));
  }

  replayDraw(origin: LibraryOrigin, count = 1): void {
    const cards = this.lastState?.cards;
    if (!cards || cards.length === 0) return;
    const slice = cards.slice(-Math.max(1, count));
    const isDeal = slice.length >= 4;
    const staggerMs =
      slice.length > 1
        ? isDeal
          ? Math.min(DEAL_STAGGER_MS, DEAL_MAX_BATCH_STAGGER_MS / slice.length)
          : Math.min(MULTI_DRAW_MAX_STAGGER_MS, MULTI_DRAW_MAX_BATCH_STAGGER_MS / slice.length)
        : 0;
    const durationMs = isDeal ? DEAL_DURATION_MS : MULTI_DRAW_DURATION_MS;
    const sweepBatch: DrawSweepBatch | null =
      slice.length > 1 ? { waitMs: 0, elapsedMs: 0, ready: false } : null;
    for (let i = 0; i < slice.length; i++) {
      const card = slice[i]!;
      const sprite = this.sprites.get(card.id);
      const target = this.targets.get(card.id);
      if (!sprite || !target) continue;
      if (card.id === this.hoveredCardId) this.clearHover();
      if (sweepBatch) {
        this.startSweepDraw(
          card.id,
          sprite,
          target.x,
          target.y,
          origin,
          i * staggerMs,
          sweepBatch,
          durationMs,
          i,
        );
      } else {
        this.startShowcaseDraw(card.id, sprite, target.y, target.scaleX, target.scaleY, origin);
      }
    }
  }

  private finishDrawFlight(id: string, sprite: CardSprite, target?: HandTarget): void {
    if (!this.drawFlights.delete(id)) return;
    sprite.visible = true;
    sprite.alpha = 1;
    if (target) {
      sprite.zIndex = target.zIndex;
    }
  }

  getCardPosition(cardId: string): ScreenPos | null {
    const sprite = this.sprites.get(cardId);
    if (!sprite) return null;
    const target = this.targets.get(cardId);
    return target ? { x: target.x, y: target.y } : { x: sprite.x, y: sprite.y };
  }

  getLiveSpriteTransform(
    cardId: string,
  ): { x: number; y: number; scaleX: number; scaleY: number } | null {
    const sprite = this.sprites.get(cardId);
    if (!sprite) return null;
    return { x: sprite.x, y: sprite.y, scaleX: sprite.scale.x, scaleY: sprite.scale.y };
  }

  hasActiveHover(): boolean {
    return this.hoveredIndex !== null || this.pendingLeaveIndex !== null;
  }

  isDraggingFromHand(): boolean {
    const state = this.lastState;
    return (
      state?.draggingCardId != null && state.cards.some((card) => card.id === state.draggingCardId)
    );
  }

  updateReorderAt(x: number, y: number): void {
    const state = this.lastState;
    const draggedId = state?.draggingCardId;
    const bounds = this.getBlockerRect();
    if (
      !state ||
      state.selectionMode ||
      draggedId == null ||
      !bounds ||
      y < bounds.y ||
      y > bounds.y + bounds.height
    ) {
      this.setReorderIndex(null);
      return;
    }

    const remaining = state.cards.filter((card) => card.id !== draggedId);
    const dims = this.getDimensions();
    const layout = computeBaseLayout(
      remaining.length,
      dims.cardW,
      dims.maxSpread,
      dims.minSpread,
      dims.spreadWidth,
    );
    const zone = this.host.getPlayZone();
    const centerX = zone.x + zone.width / 2;
    let nextIndex = remaining.length;
    for (let i = 0; i < layout.length; i++) {
      if (x < centerX + layout[i]!.x) {
        nextIndex = i;
        break;
      }
    }
    this.setReorderIndex(nextIndex);
  }

  finishReorder(): { cardId: string; toIndex: number } | null {
    const state = this.lastState;
    const draggedId = state?.draggingCardId;
    const targetIndex = this.reorderIndex;
    this.reorderIndex = null;
    this.reorderIndicator.hide();
    if (!state || draggedId == null || targetIndex == null) return null;

    const currentIndex = state.cards.findIndex((card) => card.id === draggedId);
    if (currentIndex < 0) return null;
    const next = state.cards.filter((card) => card.id !== draggedId);
    const toIndex = Math.max(0, Math.min(targetIndex, next.length));
    next.splice(toIndex, 0, state.cards[currentIndex]!);
    if (next.every((card, index) => card.id === state.cards[index]?.id)) {
      this.relayout();
      return null;
    }
    return { cardId: draggedId, toIndex };
  }

  updateHoverAt(x: number, y: number, trigger?: PreviewPointerInput): void {
    const hit = this.hitAt(x, y);
    if (!hit) {
      this.lastHoverX = Number.NaN;
      this.lastHoverY = Number.NaN;
      this.clearHover();
      return;
    }
    if (this.hoveredIndex === hit.index && x === this.lastHoverX && y === this.lastHoverY) {
      return;
    }
    this.lastHoverX = x;
    this.lastHoverY = y;
    noteUserInteraction(360);
    this.setHovered(hit, trigger);
  }

  clearHoverOutside(x: number, y: number): void {
    if (this.hitAt(x, y) === null) this.clearHover();
  }

  resetHover(): void {
    this.cancelHoverHoldTimer();
    this.hoverHeld = false;
    this.host.getCallbacks().onHoverCard?.(null);
    this.host.getCallbacks().onHoverHandCard?.(null);
    this.resetHoveredFace();
    if (this.hoveredIndex !== null) {
      this.hoveredIndex = null;
      this.recalcTargets();
    }
  }

  private resetHoveredFace(): void {
    if (this.hoveredCardId === null) return;
    const sprite = this.sprites.get(this.hoveredCardId);
    sprite?.setPreviewFace(null);
    sprite?.setHandRulesActions([], null);
    sprite?.setHandControls(null);
    this.hoveredCardId = null;
  }

  setHoveredPreviewFace(face: 0 | 1): void {
    if (this.hoveredCardId === null) return;
    this.sprites.get(this.hoveredCardId)?.setPreviewFace(face);
  }

  usesRulesView(cardId: string): boolean {
    return this.sprites.get(cardId)?.usesHandRulesView === true;
  }

  get handRulesKeyboardTarget() {
    if (
      this.host.isDestroyed() ||
      !this.container.visible ||
      this.lastState?.selectionMode ||
      this.isDraggingFromHand() ||
      this.hoveredCardId === null
    )
      return null;
    const sprite = this.sprites.get(this.hoveredCardId);
    return sprite?.visible && sprite.alpha > 0 ? sprite.handRulesKeyboardTarget : null;
  }
  hitTestRules(x: number, y: number): boolean {
    return this.rulesSpriteAt(x, y) !== null;
  }

  scrollRulesAt(x: number, y: number, delta: number, mode: number): boolean {
    return this.rulesSpriteAt(x, y)?.scrollHandRules(delta, mode, x, y) ?? false;
  }

  private rulesSpriteAt(x: number, y: number): CardSprite | null {
    let result: CardSprite | null = null;
    let topZIndex = -Infinity;
    for (const sprite of this.sprites.values()) {
      if (!sprite.usesHandRulesView || !sprite.visible || sprite.alpha === 0) continue;
      const bounds = sprite.getBounds();
      const contains =
        x >= bounds.x &&
        x <= bounds.x + bounds.width &&
        y >= bounds.y &&
        y <= bounds.y + bounds.height;
      if (!contains || sprite.zIndex < topZIndex) continue;
      result = sprite;
      topZIndex = sprite.zIndex;
    }
    return result;
  }

  toggleHoveredRulesView(): boolean | null {
    if (this.hoveredCardId === null) return null;
    const sprite = this.sprites.get(this.hoveredCardId);
    if (!sprite) return null;
    return sprite.toggleHandRulesView();
  }
  setHoveredRulesActions(
    actions: HandActionOption[],
    onSelectAction: ((action: HandActionOption) => void) | null,
  ): void {
    if (this.hoveredCardId === null) return;
    this.sprites.get(this.hoveredCardId)?.setHandRulesActions(actions, onSelectAction);
  }
  setHoveredControls(spec: HandCardControlsSpec | null): void {
    if (this.hoveredCardId === null) return;
    this.sprites.get(this.hoveredCardId)?.setHandControls(spec);
  }

  clearHover(): void {
    const idx = this.hoveredIndex;
    if (idx === null) return;
    if (this.hoverHeld) return;
    if (this.pendingLeaveIndex === idx && this.hoverHoldTimer !== null) return;
    this.scheduleHoverCommit(idx);
  }

  holdHover(): void {
    this.hoverHeld = true;
    this.cancelHoverHoldTimer();
  }

  releaseHover(): void {
    this.hoverHeld = false;
    if (this.hoveredIndex === null) return;
    this.scheduleHoverCommit(this.hoveredIndex);
  }

  getBottomY(): number {
    const zone = this.host.getPlayZone();
    const dims = this.getDimensions();
    const sink = this.bottomSinkFrac();
    return zone.y + zone.height + dims.cardH * sink;
  }

  getOriginSeed(): { x: number; y: number; scale: number } {
    const zone = this.host.getPlayZone();
    const dims = this.getDimensions();
    const y =
      this.host.isMirrored() || !this.host.showsHand()
        ? zone.y + dims.cardH / 2
        : this.getBottomY() - dims.cardH / 2;
    return {
      x: zone.x + zone.width / 2,
      y,
      scale: dims.cardW / CARD_W,
    };
  }

  getDimensions() {
    const base = HAND_CARD_BASE;
    const params = this.sheetOpen ? COMPACT_HAND_FAN_PARAMS : HAND_FAN_PARAMS;
    const scale = this.vScale;
    const cardW = Math.round(base.cardW * scale);
    const cardH = Math.round(base.cardH * scale);
    const sink = this.bottomSinkFrac();
    const available = Math.max(cardW, this.host.getPlayZone().width - cardW);
    const count = this.lastState?.cards.length ?? 0;
    const fitSpread = count > 1 ? Math.floor((available - cardW) / (count - 1)) : 0;
    return {
      cardW,
      cardH,
      hoverLift: Math.max(Math.round(params.hoverLift * scale), Math.ceil(cardH * sink) + GAP),
      neighborPush: Math.round(params.neighborPush * scale),
      maxSpread: Math.round(params.maxSpread * scale),
      minSpread: Math.min(Math.round(params.minSpread * scale), fitSpread),
      spreadWidth: Math.min(Math.round(params.spreadWidth * scale), available),
    };
  }

  getBlockerRect(): BlockingRect | null {
    const count = this.lastState?.cards.length ?? 0;
    if (count === 0) return null;

    const dims = this.getDimensions();
    const spread =
      count <= 1
        ? 0
        : Math.max(
            dims.minSpread,
            Math.min(dims.maxSpread, Math.floor((dims.spreadWidth - dims.cardW) / (count - 1))),
          );
    const totalSpread = count <= 1 ? 0 : (count - 1) * spread;
    const handW = totalSpread + dims.cardW;
    const handH = dims.cardH;
    const zone = this.host.getPlayZone();

    const bottomY = this.getBottomY();
    const handTopY = bottomY - handH;
    const zoneBottom = zone.y + zone.height;
    const blockerTop = Math.max(zone.y, handTopY) - GAP;
    const blockerH = zoneBottom - blockerTop;
    if (blockerH <= 0) return null;
    return {
      x: zone.x + zone.width / 2 - handW / 2 - GAP,
      y: blockerTop,
      width: handW + GAP * 2,
      height: blockerH,
    };
  }

  destroy(): void {
    this.cancelHoverHoldTimer();
    this.drawFlights.clear();
    for (const sprite of this.sprites.values()) safeDestroy(sprite);
    this.sprites.clear();
    this.targets.clear();
    this.hitZones = [];
    this.container.destroy({ children: true });
  }
  private cardsForLayout(state: HandState): CardDto[] {
    const draggedId = state.draggingCardId;
    if (draggedId == null || this.reorderIndex == null) return state.cards;
    const dragged = state.cards.find((card) => card.id === draggedId);
    if (!dragged) return state.cards;
    const cards = state.cards.filter((card) => card.id !== draggedId);
    cards.splice(Math.max(0, Math.min(this.reorderIndex, cards.length)), 0, dragged);
    return cards;
  }

  private setReorderIndex(index: number | null): void {
    if (this.reorderIndex === index) return;
    this.reorderIndex = index;
    if (index === null) this.reorderIndicator.hide();
    this.relayout();
  }

  private pruneRemovedSprites(currentIds: Set<string>): number {
    let removed = 0;
    for (const [id, sprite] of this.sprites) {
      if (currentIds.has(id)) continue;
      removed++;
      this.finishDrawFlight(id, sprite);
      this.container.removeChild(sprite);
      safeDestroy(sprite);
      this.sprites.delete(id);
      this.targets.delete(id);
    }
    return removed;
  }

  private createSprite(card: CardDto, initialScale: number): CardSprite {
    const sprite = new CardSprite(card, "hand", {
      handRulesView: this.rulesViewDefault && !isRealisticOnlyCard(card),
      handRulesScale: initialScale,
      graceVisual: "cardBack",
    });
    sprite.eventMode = "static";
    sprite.cursor = "grab";
    sprite.onReorient = () => this.relayout();

    sprite.on("pointerdown", (e: FederatedPointerEvent) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      if (this.lastState?.selectionMode) {
        this.host.getCallbacks().onClickCard_Hand?.(sprite.card);
        return;
      }
      this.host.getCallbacks().onStartDrag?.(
        sprite.card,
        { x: e.globalX, y: e.globalY },
        {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          clientX: e.clientX,
          clientY: e.clientY,
        },
      );
    });
    sprite.on("rightclick", (e: FederatedPointerEvent) => {
      e.stopPropagation();
      this.host.getCallbacks().onRightClickCard?.(sprite.card, this.hoveredSpriteBounds(sprite));
    });

    this.container.addChild(sprite);
    this.sprites.set(card.id, sprite);
    return sprite;
  }

  private setHovered(hit: HandHitZone, trigger?: PreviewPointerInput): void {
    this.cancelHoverHoldTimer();
    this.pendingLeaveIndex = null;
    if (this.hoveredIndex === hit.index) {
      this.emitHover(hit, trigger, false);
      return;
    }
    this.resetHoveredFace();
    noteUserInteraction(360);
    this.hoveredIndex = hit.index;
    this.hoveredCardId = hit.card.id;
    this.recalcTargets();
    this.emitHover(hit, trigger, true);
  }

  private emitHover(
    hit: HandHitZone,
    trigger: PreviewPointerInput | undefined,
    notifyHand: boolean,
  ): void {
    const sprite = this.sprites.get(hit.card.id);
    if (!sprite) return;
    const screenBounds = this.hoveredSpriteBounds(sprite);
    this.host.getCallbacks().onHoverCard?.(hit.card, screenBounds, {
      useAnchor: true,
      placement: "top-center",
      trigger,
    });
    if (notifyHand) this.host.getCallbacks().onHoverHandCard?.(hit.card, screenBounds);
  }

  private hitAt(x: number, y: number): HandHitZone | null {
    let best: HandHitZone | null = null;
    let bestDistance = Infinity;
    for (const zone of this.hitZones) {
      const left = zone.x - zone.width / 2;
      const right = zone.x + zone.width / 2;
      const top = zone.y - zone.height / 2;
      const bottom = zone.y + zone.height / 2;
      if (x < left || x > right || y < top || y > bottom) continue;
      const distance = Math.abs(x - zone.x);
      if (
        distance < bestDistance ||
        (distance === bestDistance && best && zone.index > best.index)
      ) {
        best = zone;
        bestDistance = distance;
      }
    }
    return best;
  }

  private hoveredSpriteBounds(sprite: CardSprite): ScreenBounds {
    const target = this.targets.get(sprite.card.id);
    const centerX = target?.x ?? sprite.x;
    const centerY = target?.y ?? sprite.y;
    const width = CARD_W * (target?.scaleX ?? sprite.scale.x);
    const height = CARD_H * (target?.scaleY ?? sprite.scale.y);
    return {
      x: centerX - width / 2,
      y: centerY - height / 2,
      width,
      height,
    };
  }

  private scheduleHoverCommit(idx: number): void {
    this.cancelHoverHoldTimer();
    this.pendingLeaveIndex = idx;
    this.hoverHoldTimer = window.setTimeout(() => {
      this.commitHoverLeave();
    }, HAND_HOVER_HOLD_MS);
  }

  private commitHoverLeave(): void {
    this.hoverHoldTimer = null;
    this.hoverHeld = false;
    const idx = this.pendingLeaveIndex;
    this.pendingLeaveIndex = null;
    if (this.host.isDestroyed()) return;
    if (idx === null || this.hoveredIndex !== idx) return;
    this.resetHoveredFace();
    this.hoveredIndex = null;
    this.recalcTargets();
    this.host.getCallbacks().onHoverCard?.(null);
    this.host.getCallbacks().onHoverHandCard?.(null);
  }

  private cancelHoverHoldTimer(): void {
    if (this.hoverHoldTimer !== null) {
      window.clearTimeout(this.hoverHoldTimer);
      this.hoverHoldTimer = null;
    }
    this.pendingLeaveIndex = null;
  }

  private applyHighlight(
    sprite: CardSprite,
    card: CardDto,
    selectionMode = false,
    isSelected = false,
  ): void {
    sprite.setIgnored(this.lastState?.ignoredIds?.has(card.id) ?? false);
    if (selectionMode) {
      const color = isSelected
        ? hexToNum(this.host.getTheme().gameTheme.cardSelection)
        : hexToNum(this.host.getTheme().gameTheme.cardRing);
      sprite.setRing(color, isSelected ? 1 : PLAYABLE_RING_ALPHA);
      return;
    }
    if (!this.lastState?.playableIds?.has(card.id)) {
      sprite.setRing(null);
      return;
    }
    sprite.setPlayableRing(hexToNum(this.host.getTheme().gameTheme.cardRing));
  }

  private recalcTargets(): void {
    if (this.lastState) this.updateHand(this.lastState);
  }
}
