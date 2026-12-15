import { Container, Graphics, Point as PixiPoint, type FederatedPointerEvent } from "pixi.js";
import type { CardDto, CombatAssignmentDto, PlaymatSettings } from "@/protocol/game";
import { CardSprite } from "../CardSprite";
import { BoardZoneTiles, type ZoneTileSpec } from "./BoardZoneTiles";
import type { BoardRegionPresentation } from "./BoardRegionPresentation";
import type { BattlefieldState, CombatRowTarget, PlayZoneRect, ScreenPos } from "../types";
import {
  cellAt,
  cellFromPoint,
  cellKey,
  cellsByDistance,
  computeGridLayout,
  dropCellFromPoint,
  type GridCell,
  type GridLayoutInfo,
} from "../GridLayout";
import { CARD_W, CARD_H } from "@/components/game/game.constants";
import { hexToNum } from "../colorUtils";
import { getFrameRatio, lerp, safeDestroy } from "./pixiHelpers";
import { playStomp } from "../effects/stomp";
import type { CombatParticipantHandle } from "../effects/combatStrike";
import { animationsEnabled } from "../effects/enabled";
import { playSound } from "@/lib/soundRuntime";
import { DRAG_LIFT_SCALE, dragPositionBlend, dragTransformBlend } from "../dragMotion";
import {
  applyCardOverrides,
  useGameDevStore,
  DEBUG_KEYWORD_CARD_ID,
} from "@/stores/useGameDevStore";
import { gsap } from "../effects/gsap";
import {
  ATTACH_FAN_STEP_Y,
  ATTACH_OFFSET_Y,
  ATTACH_PEEK_MAX,
  ATTACH_PEEK_Y,
  BATTLEFIELD_LERP,
  BG_ALPHA_DROP,
  BG_ALPHA_IDLE,
  FELT_HIT_ALPHA,
  CARD_RADIUS,
  COMBAT_DIM_ALPHA,
  COMBAT_DIM_TINT_LEVEL,
  EXIT_FADE_LERP,
  EXIT_SHRINK,
  GAP,
  COMBAT_BLOCKER_OVERLAP_FRAC,
  COMBAT_ROW_PAD_Y,
  COMBAT_ROW_STEP_FRAC,
  COMBAT_STAGE_FAN_FRAC,
  GRID_SKELETON_FILL_ALPHA,
  GRID_SKELETON_HOVER_ALPHA,
  GRID_SKELETON_STACK_ALPHA,
  GRID_SKELETON_STACK_FILL_ALPHA,
  HOVER_SCALE,
  HOVER_SCALE_LERP,
  MAX_GRID_SLOTS,
  MAX_LAND_SLOTS,
  OVERLAY_FADE_LERP,
  ROTATION_LERP,
  SNAP_ALPHA,
  SNAP_PX,
  SNAP_ROT,
  SNAP_SCALE,
  STACK_MAX_SLIDE_CARDS,
  TABLE_RADIUS,
  Z_ATTACH_FAN,
  Z_COMBAT_STAGED,
  Z_GRID_SKELETON,
} from "../constants";
import type { BlockingRect, RegionHost, SceneCombatStaging, SpriteEntry } from "./types";
import { COLLAPSED_OPPONENT_WIDTH_PX, type RegionOrientation } from "./boardLayout";
import { PlaymatLayer, playmatInset } from "./PlaymatLayer";
import { CombatRowRenderer } from "./CombatRowRenderer";
import { isCoarsePointer } from "@/lib/responsive";

const COARSE_POINTER = isCoarsePointer();

type Point = ScreenPos;
type BattlefieldCardCategory = "creature" | "land" | "other";

function battlefieldCardCategory(card: CardDto): BattlefieldCardCategory {
  if (card.types.includes("Creature")) return "creature";
  if (card.types.includes("Land")) return "land";
  return "other";
}

const OVERFLOW_PRIORITY: Record<BattlefieldCardCategory, number> = {
  creature: 0,
  other: 1,
  land: 2,
};

interface BoardRegionOptions {
  orientation: RegionOrientation;
  presentation: BoardRegionPresentation;
}

const ENTRANCE_LAND_PX = 8;
const GLIDE_LAND_PX = 24;

/** Keyed by the card object. The engine mints fresh `CardDto` objects per state
 *  update, so a real change recomputes; the many re-layout passes that reuse the
 *  same objects (resize, blockers, combat staging) hit the cache. */
const stackKeyCache = new WeakMap<CardDto, string>();

const SCRATCH_POINT = new PixiPoint();

function replaceMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
  target.clear();
  for (const [key, value] of source) target.set(key, value);
}

/** Derived from the whole engine DTO rather than a hand-picked field list, so
 *  every property the engine reports splits the stack automatically. Only `id`
 *  (always unique) is excluded. */
function stackIdentityKey(c: CardDto): string {
  const cached = stackKeyCache.get(c);
  if (cached !== undefined) return cached;
  const key = JSON.stringify(c, (k, value) => (k === "id" ? undefined : value));
  stackKeyCache.set(c, key);
  return key;
}

function clipColumns(zone: PlayZoneRect, x: number, width: number): PlayZoneRect {
  const left = Math.max(zone.x, x);
  const right = Math.min(zone.x + zone.width, x + width);
  return { ...zone, x: left, width: Math.max(1, right - left) };
}

export class BoardRegion {
  readonly container: Container;
  private host: RegionHost;
  private mirrored: boolean;
  private zone!: PlayZoneRect;
  private clipX: number | null = null;
  private clipWidth: number | null = null;
  private gridBandX: number | null = null;
  private gridBandWidth = 0;
  private unbandedLayout: {
    userSlots: Map<string, { col: number; row: number }>;
    zoneSlots: Map<string, { col: number; row: number }>;
    uiParent: Map<string, string>;
  } | null = null;
  private cardScale: number;
  private overview = false;
  private seatColor: string;
  private seatName = "";

  private backgroundGfx: Graphics;
  private clipGfx: Graphics;
  private playmat = new PlaymatLayer();
  private gridSkeletonGfx: Graphics;
  private zoneTiles: BoardZoneTiles;
  private zoneTileKeys: string[] = [];
  private readonly presentation: BoardRegionPresentation;
  private zoneTilesLocked = false;
  private zoneSlots = new Map<string, { col: number; row: number }>();

  private entries = new Map<string, SpriteEntry>();
  private gridInfo: GridLayoutInfo | null = null;
  private gridTargets = new Map<string, Point>();
  private userSlots = new Map<string, { col: number; row: number }>();
  private userPlacedCards = new Set<string>();
  private uiParent = new Map<string, string>();
  private stackPeekAnchorId: string | null = null;
  private stackCounts = new Map<string, number>();
  private nameGroupChildren = new Set<string>();
  private overflowChildren = new Set<string>();
  private combatStaging: SceneCombatStaging | null = null;
  private attackTargetRingId: string | null = null;
  private attackTargetRingPulsing = false;
  private promptReferenceCardId: string | null = null;
  private promptReferenceColor: number | null = null;
  private deferredCombatDamageIds = new Set<string>();
  private deferredCombatDamageCards = new Map<string, CardDto>();
  private combatRowAttackerIds = new Set<string>();
  private combatForwardIds = new Set<string>();
  private combatRowBlocks: CombatAssignmentDto[] = [];
  private combatRowTargets = new Map<string, CombatRowTarget>();
  private combatRowTargetCardIds = new Set<string>();
  private combatRowBlockerIds = new Set<string>();
  private skeletonDebug = false;
  private attackRowDebug = false;
  private attackRowDebugGfx = new Graphics();
  private combatRow: CombatRowRenderer;
  private effectiveParentMap = new Map<string, string>();
  private effectiveChildrenMap = new Map<string, string[]>();
  private cardById = new Map<string, CardDto>();
  private selectableIdSet = new Set<string>();
  private lastDropDrawKey = "";
  private lastState: BattlefieldState | null = null;
  private pendingDrop: { cardId: string; slot: { col: number; row: number } } | null = null;
  private lastDropCell: { col: number; row: number } | null = null;
  private hoveredCardId: string | null = null;
  private hoveredStackRoot: string | null = null;
  private dropActive = false;
  private autoSort = false;
  private combatDim = false;

  constructor(
    host: RegionHost,
    parent: Container,
    zone: PlayZoneRect,
    cardScale: number,
    options: BoardRegionOptions,
  ) {
    this.host = host;
    this.seatColor = host.getTheme().gameTheme.canvas.neutral;
    this.cardScale = cardScale;
    this.presentation = options.presentation;
    this.mirrored = options.orientation !== "bottom";

    this.container = new Container();
    this.container.label = "boardRegion";
    this.container.sortableChildren = true;
    parent.addChild(this.container);
    this.applyOrientation(zone);

    this.clipGfx = new Graphics();
    this.clipGfx.label = "regionClip";
    this.container.addChild(this.clipGfx);
    this.updateClip();

    this.backgroundGfx = new Graphics();
    this.backgroundGfx.zIndex = -10;
    this.container.addChild(this.backgroundGfx);

    this.playmat.container.zIndex = -9;
    this.playmat.setMirrored(this.mirrored);

    this.container.addChild(this.playmat.container);

    this.combatRow = new CombatRowRenderer(this.container);
    this.attackRowDebugGfx.eventMode = "none";
    this.attackRowDebugGfx.visible = false;
    this.attackRowDebugGfx.zIndex = Z_COMBAT_STAGED - 6;
    this.container.addChild(this.attackRowDebugGfx);

    this.gridSkeletonGfx = new Graphics();
    this.gridSkeletonGfx.eventMode = "none";
    this.gridSkeletonGfx.visible = false;
    this.gridSkeletonGfx.zIndex = Z_GRID_SKELETON;
    this.container.addChild(this.gridSkeletonGfx);

    this.zoneTiles = new BoardZoneTiles(this.host.getTheme(), {
      onDragMove: (cx, cy) => this.drawDropGrid(cx, cy),
      onDrop: (key, cx, cy) => this.onZoneTileMoved(key, cx, cy),
      onDragEnd: () => this.hideGridSkeleton(),
      onPreview: (card, bounds) => this.host.previewCard(card, bounds),
      onPreviewCards: (cards, bounds) => this.host.previewCards(cards, bounds),
      isPointerTapSuppressed: (pointerId) => this.host.isPointerTapSuppressed(pointerId),
    });
    // The zone tile stays above the combat-row band but below staged cards and
    // the row's avatar/label header.
    this.zoneTiles.container.zIndex = Z_COMBAT_STAGED - 4;
    this.applyZoneTileDraggable();
    this.container.addChild(this.zoneTiles.container);

    this.drawBackground();
  }

  /** The deck/graveyard/exile/command tiles for this player. `BoardScene` feeds
   *  the per-player specs; they occupy grid cells (bottom-left by default). */
  setZoneTiles(specs: ZoneTileSpec[]): void {
    this.zoneTileKeys = specs.map((s) => s.key);
    this.zoneTiles.setSpecs(specs);
    if (this.lastState) this.updateBattlefield(this.lastState);
    else this.placeZoneTiles(this.freshGrid(), new Set());
  }

  setZoneTilesLocked(locked: boolean): void {
    if (this.zoneTilesLocked === locked) return;
    this.zoneTilesLocked = locked;
    this.applyZoneTileDraggable();
  }

  private applyZoneTileDraggable(): void {
    this.zoneTiles.setDraggable(
      this.presentation.zoneTilesDraggable(this.mirrored, this.zoneTilesLocked),
    );
  }

  cancelZoneTileDrag(): void {
    this.zoneTiles.cancelDrag();
  }

  cancelZoneTileDragForPointer(pointerId: number): void {
    this.zoneTiles.cancelDragForPointer(pointerId);
  }

  private cardHeight(): number {
    return this.presentation.cardHeight;
  }

  private freshGrid(): GridLayoutInfo {
    return computeGridLayout(
      this.playArea(),
      0,
      this.collectLocalBlockers(),
      this.cardScale,
      this.zoneTileKeys.length > 0,
      this.cardHeight(),
      this.presentation.gridAnchor(this.mirrored),
      this.presentation.reservedTrailingColumns(this.mirrored),
    );
  }

  /** Assign each zone tile a grid cell (persisted slot, else the next free cell
   *  scanning column-major from the player's near edge — a vertical stack up
   *  from bottom-left for the local player, down from top-left for mirrored
   *  opponents), reserve those cells in `occupied` so cards avoid them, and push
   *  the pixel placements to the tile layer. */
  private placeZoneTiles(grid: GridLayoutInfo, occupied: Set<string>): void {
    const placements = new Map<string, { x: number; y: number }>();
    const taken = new Set<string>();
    const ignoreBlockers = this.presentation.ignoreZoneTileBlockers(this.mirrored);
    const isFree = (cell: GridCell | null, ignoreBlocked = ignoreBlockers): cell is GridCell =>
      !!cell &&
      !taken.has(cellKey(cell.col, cell.row)) &&
      !occupied.has(cellKey(cell.col, cell.row)) &&
      (ignoreBlocked || !cell.blocked);

    const resolveCell = (col: number, row: number): GridCell | null => cellAt(grid, col, row);

    const rowOrder = this.presentation.gridRows(grid.rows, this.mirrored);
    const nextDefaultCell = (ignoreBlocked = ignoreBlockers): GridCell | null => {
      for (let col = 0; col < grid.cols; col++) {
        for (const row of rowOrder) {
          const cell = resolveCell(col, row);
          if (isFree(cell, ignoreBlocked)) return cell;
        }
      }
      return null;
    };

    for (const key of this.zoneTileKeys) {
      const slot = this.presentation.storedZoneSlot(key, this.zoneSlots);
      let cell = slot ? resolveCell(slot.col, slot.row) : null;
      if (!isFree(cell)) cell = nextDefaultCell();
      // A giant-card grid (few cells, partly covered by the hand fan and
      // action cluster keep-outs) can run out of unblocked cells — overlap a
      // blocker rather than stranding the tile at its stale geometry.
      if (!cell) cell = nextDefaultCell(true);
      if (!cell) continue;
      this.presentation.rememberZoneSlot(key, { col: cell.col, row: cell.row }, this.zoneSlots);
      taken.add(cellKey(cell.col, cell.row));
      occupied.add(cellKey(cell.col, cell.row));
      placements.set(key, { x: cell.x, y: cell.y });
    }
    this.zoneTiles.setGeometry(
      CARD_W * this.cardScale,
      CARD_H * this.cardScale,
      placements,
      this.touchHitPadScreen(),
    );
  }

  private onZoneTileMoved(key: string, centerX: number, centerY: number): void {
    const grid = this.gridInfo;
    if (!grid) return;
    const cell = cellFromPoint(grid, centerX, centerY);
    if (cell && !cell.blocked) this.zoneSlots.set(key, { col: cell.col, row: cell.row });
    // Re-place tiles (snapping the drop, or reverting an invalid one) and relayout
    // cards to avoid the new cells.
    if (this.lastState) this.updateBattlefield(this.lastState);
    else this.placeZoneTiles(this.freshGrid(), new Set());
  }

  /** Card sprites sit above and stop propagation, so this fires only on empty
   *  felt. */
  enableFeltMarquee(onDown: (e: FederatedPointerEvent) => void): void {
    this.backgroundGfx.eventMode = "static";
    this.backgroundGfx.on("pointerdown", onDown);
  }

  setZone(zone: PlayZoneRect, orientation: RegionOrientation): void {
    const prev = this.zone;
    const zoneChanged =
      !prev ||
      prev.x !== zone.x ||
      prev.y !== zone.y ||
      prev.width !== zone.width ||
      prev.height !== zone.height;
    this.mirrored = orientation !== "bottom";
    this.playmat.setMirrored(this.mirrored);
    this.applyZoneTileDraggable();
    this.applyOrientation(zone);
    this.updateClip();
    this.drawBackground();
    // Card positions depend only on the FIXED zone + scale + blockers — never on
    // the clip. A zone-only change relayouts (which re-places the tiles); the
    // clip is set separately.
    if (zoneChanged && this.lastState) this.updateBattlefield(this.lastState);
  }

  setOverviewMode(overview: boolean): void {
    if (this.overview === overview) return;
    this.overview = overview;
    this.updateClip();
  }
  setSeatState(color: string, name: string): void {
    const changed = this.seatColor !== color || this.seatName !== name;
    this.seatColor = color;
    this.seatName = name;
    if (changed) this.applyCombatRow();
  }

  /** Set the visible clip band (mask only — never relayouts cards). `BoardScene`
   *  owns and eases the delimiters, calling this each frame. Null = no clip. */
  setClip(clipX: number | null, clipWidth: number | null): void {
    if (this.clipX === clipX && this.clipWidth === clipWidth) return;
    this.clipX = clipX;
    this.clipWidth = clipWidth;
    this.updateClip();
    // The playmat fits the visible band, so re-fit it as the band eases.
    this.playmat.layout(this.bandZone(), { dropActive: this.dropActive });
    if (this.combatRowAttackerIds.size > 0) this.applyCombatRow();
    if (this.attackRowDebug || this.skeletonDebug) this.drawAttackRowDebug();
  }

  setGridBand(x: number | null, width: number): void {
    if (this.gridBandX === x && this.gridBandWidth === width) return;
    if (x !== null && this.unbandedLayout === null) {
      this.unbandedLayout = {
        userSlots: new Map(this.userSlots),
        zoneSlots: new Map(this.zoneSlots),
        uiParent: new Map(
          [...this.uiParent].filter(([childId]) => !this.nameGroupChildren.has(childId)),
        ),
      };
    } else if (x === null && this.unbandedLayout !== null) {
      replaceMap(this.userSlots, this.unbandedLayout.userSlots);
      replaceMap(this.zoneSlots, this.unbandedLayout.zoneSlots);
      replaceMap(this.uiParent, this.unbandedLayout.uiParent);
      this.nameGroupChildren.clear();
      this.unbandedLayout = null;
    }
    this.gridBandX = x;
    this.gridBandWidth = width;
    if (this.lastState) this.updateBattlefield(this.lastState);
  }

  private updateClip(): void {
    if (this.clipWidth === null) {
      this.container.mask = null;
      this.clipGfx.clear();
      return;
    }
    const OVERSCAN = 100000;
    this.clipGfx.clear();
    if (this.overview) {
      this.clipGfx.rect(this.zone.x, this.zone.y, this.zone.width, this.zone.height);
    } else {
      this.clipGfx.rect(this.clipX ?? this.zone.x, -OVERSCAN, this.clipWidth, OVERSCAN * 2);
    }
    this.clipGfx.fill({ color: hexToNum(this.host.getTheme().gameTheme.canvas.neutral) });
    this.container.mask = this.clipGfx;
  }

  private applyOrientation(screenRect: PlayZoneRect): void {
    this.zone = screenRect;
    this.container.rotation = 0;
    this.container.position.set(0, 0);
  }

  private localToCanvas(x: number, y: number): ScreenPos {
    SCRATCH_POINT.set(x, y);
    const p = this.container.toGlobal(SCRATCH_POINT, SCRATCH_POINT);
    return { x: p.x, y: p.y };
  }

  private canvasToLocal(x: number, y: number): ScreenPos {
    SCRATCH_POINT.set(x, y);
    const p = this.container.toLocal(SCRATCH_POINT, undefined, SCRATCH_POINT);
    return { x: p.x, y: p.y };
  }

  private collectLocalBlockers(): BlockingRect[] {
    const blockers = this.host.collectBlockers().map((r) => {
      const p1 = this.canvasToLocal(r.x, r.y);
      const p2 = this.canvasToLocal(r.x + r.width, r.y + r.height);
      return { x: p1.x, y: p1.y, width: p2.x - p1.x, height: p2.y - p1.y };
    });
    return this.presentation.localBlockers(this.mirrored, blockers);
  }

  setCardScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0 || scale === this.cardScale) return;
    this.cardScale = scale;
    if (this.lastState) this.updateBattlefield(this.lastState);
    else this.placeZoneTiles(this.freshGrid(), new Set());
  }

  getCardScale(): number {
    return this.cardScale;
  }

  setDropActive(active: boolean): void {
    if (this.dropActive === active) return;
    this.dropActive = active;
    this.lastDropCell = null;
    if (!active) this.hideGridSkeleton();
    this.drawBackground();
  }

  commitPendingDrop(cardId: string): boolean {
    if (!this.lastDropCell) return false;
    this.pendingDrop = { cardId, slot: this.lastDropCell };
    return true;
  }

  clearPendingDrop(cardId: string): void {
    if (this.pendingDrop?.cardId !== cardId) return;
    this.pendingDrop = null;
    if (this.lastState) this.updateBattlefield(this.lastState);
  }

  setAutoSort(value: boolean): void {
    if (this.autoSort === value) return;
    this.autoSort = value;
    if (this.lastState) this.updateBattlefield(this.lastState);
  }

  setHoveredCard(cardId: string | null): void {
    if (this.hoveredCardId === cardId) return;
    this.hoveredCardId = cardId;
    const root = this.attachmentStackRoot(cardId);
    const needsRelayout = root !== this.hoveredStackRoot || root !== null;
    this.hoveredStackRoot = root;
    if (needsRelayout && this.lastState) this.updateBattlefield(this.lastState);
  }

  setCombatDim(active: boolean): void {
    this.combatDim = active;
  }

  private isCombatant(card: CardDto): boolean {
    const id = card.attachedTo ?? card.id;
    if (
      card.isAttacking ||
      this.entries.get(id)?.sprite.card.isAttacking ||
      this.combatRowAttackerIds.has(id) ||
      this.combatForwardIds.has(id) ||
      this.combatRowBlockerIds.has(id) ||
      this.combatRowTargetCardIds.has(id)
    )
      return true;
    const s = this.combatStaging;
    return !!s && (s.attackerIds.has(id) || s.blockerIds.has(id));
  }

  private isCombatGuestId(cardId: string): boolean {
    return (
      this.combatRowAttackerIds.has(cardId) ||
      this.combatForwardIds.has(cardId) ||
      this.combatRowBlockerIds.has(cardId) ||
      this.combatStaging?.blockerIds.has(cardId) === true
    );
  }

  private isDeclaredBlocker(cardId: string): boolean {
    if (this.combatStaging?.blockerIds.has(cardId)) return true;
    return this.combatRowBlocks.some((b) => b.blockerId === cardId);
  }

  getPlaymatRect(): PlayZoneRect {
    return this.playmatRect();
  }

  getGridInfo(): GridLayoutInfo | null {
    return this.gridInfo;
  }

  getGridTargets(): ReadonlyMap<string, Point> {
    return this.gridTargets;
  }

  getEntries(): ReadonlyMap<string, SpriteEntry> {
    return this.entries;
  }

  getUserSlots(): Map<string, { col: number; row: number }> {
    return this.userSlots;
  }

  getCardPosition(cardId: string): ScreenPos | null {
    const entry = this.entries.get(cardId);
    return entry ? this.localToCanvas(entry.targetX, entry.targetY) : null;
  }

  getCombatTarget(cardId: string): CombatRowTarget | null {
    return this.combatRowTargets.get(cardId) ?? null;
  }

  /** Draw the hostile "under attack" ring on `cardId` (a planeswalker/battle the
   *  local player is dragging an attacker onto), or clear it. A card not in this
   *  region is treated as null so the scene can broadcast to every region. */
  setAttackTargetRing(cardId: string | null, pulsing = false): void {
    const mine = cardId && this.entries.has(cardId) ? cardId : null;
    if (this.attackTargetRingId === mine && this.attackTargetRingPulsing === pulsing) return;
    const prev = this.attackTargetRingId;
    this.attackTargetRingId = mine;
    this.attackTargetRingPulsing = pulsing;
    if (prev && this.lastState) {
      const e = this.entries.get(prev);
      if (e) this.applyBattlefieldRing(e.sprite, this.lastState);
    }
    if (mine) {
      const e = this.entries.get(mine);
      if (e) {
        const color = hexToNum(this.host.getTheme().gameTheme.targeting.hostile);
        if (pulsing) e.sprite.setPlayableRing(color);
        else e.sprite.setRing(color);
      }
    }
  }

  setPromptReference(cardId: string | null, color: number | null): void {
    const mine = cardId && this.entries.has(cardId) ? cardId : null;
    if (this.promptReferenceCardId === mine && this.promptReferenceColor === color) return;
    if (this.promptReferenceCardId) {
      this.entries.get(this.promptReferenceCardId)?.sprite.setPromptReference(null);
    }
    this.promptReferenceCardId = mine;
    this.promptReferenceColor = mine ? color : null;
    if (mine) this.entries.get(mine)?.sprite.setPromptReference(color);
  }

  containsPointInCard(cardId: string, canvasX: number, canvasY: number, pad = 0): boolean {
    const entry = this.entries.get(cardId);
    if (!entry) return false;
    const center = this.localToCanvas(entry.targetX, entry.targetY);
    const horizontal = entry.sprite.horizontalFrame;
    const cardWidth = horizontal ? CARD_H : CARD_W;
    const cardHeight = horizontal ? CARD_W : this.cardHeight();
    const halfW = (cardWidth * this.cardScale) / 2 + pad;
    const halfH = (cardHeight * this.cardScale) / 2 + pad;
    return Math.abs(canvasX - center.x) <= halfW && Math.abs(canvasY - center.y) <= halfH;
  }

  getZoneTileCenter(key: string): ScreenPos | null {
    const center = this.zoneTiles.getTileCenter(key);
    return center ? this.localToCanvas(center.x, center.y) : null;
  }

  getZoneTileRootTransform(key: string): { x: number; y: number; scale: number } | null {
    const center = this.zoneTiles.getTileCenter(key);
    if (!center) return null;
    return { x: center.x, y: center.y, scale: this.zoneTiles.getTileScale() };
  }

  isCollapsed(): boolean {
    return this.clipWidth !== null && this.clipWidth <= COLLAPSED_OPPONENT_WIDTH_PX + 4;
  }

  getBandCenter(): ScreenPos {
    const x =
      this.clipX !== null && this.clipWidth !== null
        ? this.clipX + this.clipWidth / 2
        : this.zone.x + this.zone.width / 2;
    return this.localToCanvas(x, this.zone.y + this.zone.height / 2);
  }

  getLastState(): BattlefieldState | null {
    return this.lastState;
  }

  hasCard(cardId: string): boolean {
    const entry = this.entries.get(cardId);
    return !!entry && !entry.exiting;
  }

  acquireCombatParticipant(cardId: string): CombatParticipantHandle | null {
    const entry = this.entries.get(cardId);
    if (!entry) return null;
    const s = entry.sprite;
    if (s.destroyed) return null;
    entry.combatHold = true;
    entry.stackFlight = undefined;
    gsap.killTweensOf(entry.pose);
    entry.pose.y = 0;
    entry.pose.rotation = 0;
    entry.pose.scale = 1;
    s.alpha = 1;
    const restScale = this.cardScale;
    const startX = s.x;
    const startY = s.y;
    const restRotation = entry.targetRotation;
    return {
      cardId,
      sprite: s,
      startX,
      startY,
      restScale,
      restRotation,
      getRestPos: () => ({
        x: entry.targetX,
        y: entry.targetY,
        scale: this.cardScale,
        rotation: entry.targetRotation,
      }),
      release: (died: boolean) => {
        const live = this.entries.get(cardId);
        if (!live) return;
        live.combatHold = false;
        if (died) {
          live.exiting = true;
        } else if (!live.exiting && !live.sprite.destroyed) {
          if (live.sprite.parent !== this.container) this.container.addChild(live.sprite);
          live.sprite.zIndex = live.targetZIndex;
          live.scaleBase = this.cardScale;
        }
      },
    };
  }

  flashCardDamage(cardId: string): void {
    const entry = this.entries.get(cardId);
    if (!entry || entry.sprite.destroyed) return;
    entry.sprite.playDamageHit(performance.now());
  }

  deferCombatDamage(cardIds: Set<string>): void {
    for (const id of cardIds) this.deferredCombatDamageIds.add(id);
  }

  revealCombatDamage(cardId: string): void {
    this.deferredCombatDamageIds.delete(cardId);
    const pending = this.deferredCombatDamageCards.get(cardId);
    if (!pending) return;
    this.deferredCombatDamageCards.delete(cardId);
    const entry = this.entries.get(cardId);
    if (entry && !entry.sprite.destroyed) {
      entry.sprite.updateCardContent(pending);
    }
  }

  flushDeferredCombatDamage(): void {
    for (const [cardId, pending] of this.deferredCombatDamageCards) {
      const entry = this.entries.get(cardId);
      if (entry && !entry.sprite.destroyed) {
        entry.sprite.updateCardContent(pending);
      }
    }
    this.deferredCombatDamageCards.clear();
    this.deferredCombatDamageIds.clear();
  }

  getDevCombatCardIds(): string[] {
    const creatures: string[] = [];
    const fallback: string[] = [];
    for (const [id, entry] of this.entries) {
      if (entry.exiting) continue;
      if (entry.sprite.card.types?.some((t) => t.toLowerCase() === "creature")) {
        creatures.push(id);
      } else {
        fallback.push(id);
      }
    }
    return creatures.length > 0 ? creatures : fallback;
  }

  hasLastState(): boolean {
    return this.lastState !== null;
  }

  applyBaseRing(sprite: CardSprite): void {
    if (this.lastState) this.applyBattlefieldRing(sprite, this.lastState);
  }

  setCombatStaging(staging: SceneCombatStaging | null): void {
    if (staging === null && this.combatStaging === null) return;
    this.combatStaging = staging;
    if (this.lastState) this.updateBattlefield(this.lastState);
  }

  animate(deltaMs: number): void {
    let exited: string[] | null = null;
    let entered = false;
    const now = performance.now();
    const frameRatio = getFrameRatio();
    const motionEnabled = animationsEnabled();
    this.zoneTiles.animate(now, motionEnabled);
    this.combatRow.tick(now, motionEnabled);
    for (const [id, entry] of this.entries) {
      const s = entry.sprite;
      if (entry.combatHold) {
        s.tickEffects(now);
        continue;
      }
      if (entry.exiting) {
        if (!motionEnabled) {
          (exited ??= []).push(id);
          continue;
        }
        s.alpha = lerp(s.alpha, 0, EXIT_FADE_LERP, 0.02);
        s.scale.set(s.scale.x * Math.pow(EXIT_SHRINK, frameRatio));
        s.y += (this.mirrored ? -1 : 1) * 0.7 * frameRatio;
        s.rotation += entry.exitDirection * 0.006 * frameRatio;
        if (s.alpha <= 0.05) (exited ??= []).push(id);
        continue;
      }
      if (
        !motionEnabled &&
        (entry.pose.y !== 0 || entry.pose.rotation !== 0 || entry.pose.scale !== 1)
      ) {
        gsap.killTweensOf(entry.pose);
        entry.pose.y = 0;
        entry.pose.rotation = 0;
        entry.pose.scale = 1;
      }
      s.tickEffects(now);
      const dragTilt = this.host.getDragTilt(id);
      const dragging = dragTilt !== null;
      const stackFlight = entry.stackFlight;
      if (stackFlight) {
        if (!motionEnabled || dragging) {
          entry.stackFlight = undefined;
          entry.gliding = false;
          s.setElevation(0);
          if (this.lastState) this.applyBattlefieldRing(s, this.lastState);
        } else {
          const gl = this.host.getCombatGuestLayer();
          if (s.parent !== gl) gl.addChild(s);
          if (stackFlight.elapsedMs === 0) {
            const dist = Math.hypot(
              entry.targetX - stackFlight.startX,
              entry.targetY - stackFlight.startY,
            );
            stackFlight.arcLift = Math.max(24, Math.min(54, dist * 0.14));
            stackFlight.bankDir = entry.targetX >= stackFlight.startX ? 1 : -1;
          }
          stackFlight.elapsedMs += deltaMs;
          const u = Math.min(1, stackFlight.elapsedMs / stackFlight.durationMs);
          const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
          const hump = 4 * e * (1 - e);
          const arc = hump * stackFlight.arcLift;
          const baseScale = stackFlight.startScale + (this.cardScale - stackFlight.startScale) * e;
          const curScale = baseScale * (1 + hump * 0.08);
          s.position.set(
            stackFlight.startX + (entry.targetX - stackFlight.startX) * e,
            stackFlight.startY + (entry.targetY - stackFlight.startY) * e - arc,
          );
          s.rotation = entry.targetRotation * e + stackFlight.bankDir * hump * 0.075;
          entry.scaleBase = curScale;
          s.scale.set(curScale, curScale);
          s.setElevation(Math.min(1, (1 - u) * 0.35 + hump * 0.65));
          s.alpha = 1;
          s.tint = (255 << 16) | (255 << 8) | 255;
          s.zIndex = 1200;
          if (u >= 1) {
            entry.stackFlight = undefined;
            entry.gliding = false;
            s.position.set(entry.targetX, entry.targetY);
            s.rotation = entry.targetRotation;
            entry.scaleBase = this.cardScale;
            s.scale.set(this.cardScale, this.cardScale);
            s.setElevation(0);
            const hostId = this.effectiveParentMap.get(id);
            const keepGuest =
              this.isCombatGuestId(id) || (hostId !== undefined && this.isCombatGuestId(hostId));
            const landParent = keepGuest ? gl : this.container;
            if (s.parent !== landParent) landParent.addChild(s);
            s.zIndex = entry.targetZIndex;
            if (this.lastState) this.applyBattlefieldRing(s, this.lastState);
            this.playEntranceFx(entry, s.card);
            entered = true;
          }
          continue;
        }
      }
      const poseY = dragging ? 0 : entry.pose.y;
      const targetY = entry.targetY + poseY;
      const prevX = s.x;
      const prevY = s.y;
      const prevScaleX = s.scale.x;
      const prevScaleY = s.scale.y;
      if (dragging && motionEnabled) {
        const positionBlend = dragPositionBlend(deltaMs);
        s.x += (entry.targetX - s.x) * positionBlend;
        s.y += (targetY - s.y) * positionBlend;
      } else if (dragging) {
        s.position.set(entry.targetX, targetY);
      } else {
        s.x = lerp(s.x, entry.targetX, BATTLEFIELD_LERP, SNAP_PX);
        s.y = lerp(s.y, targetY, BATTLEFIELD_LERP, SNAP_PX);
      }
      if (entry.gliding) {
        const dx = s.x - entry.targetX;
        const dy = s.y - entry.targetY;
        if (dx * dx + dy * dy <= GLIDE_LAND_PX * GLIDE_LAND_PX) entry.gliding = false;
      }
      const hostId = this.effectiveParentMap.get(id);
      const wantGuest =
        this.isCombatGuestId(id) ||
        (hostId !== undefined && this.isCombatGuestId(hostId)) ||
        (entry.gliding === true && hostId === undefined);
      const parent = wantGuest ? this.host.getCombatGuestLayer() : this.container;
      if (s.parent !== parent) parent.addChild(s);
      if (entry.pendingEntrance) {
        const dx = s.x - entry.targetX;
        const dy = s.y - entry.targetY;
        if (dx * dx + dy * dy < ENTRANCE_LAND_PX * ENTRANCE_LAND_PX) {
          entry.pendingEntrance = false;
          entered = true;
          this.playEntranceFx(entry, s.card);
        }
      }
      const targetRotation = entry.targetRotation + (dragTilt ?? 0) + entry.pose.rotation;
      if (dragging && motionEnabled) {
        s.rotation += (targetRotation - s.rotation) * dragTransformBlend(deltaMs);
      } else {
        s.rotation = motionEnabled
          ? lerp(s.rotation, targetRotation, ROTATION_LERP, SNAP_ROT)
          : targetRotation;
      }
      const hostDragging = hostId !== undefined && this.host.getDragTilt(hostId) !== null;
      s.zIndex = dragging
        ? 1000
        : hostDragging
          ? 990 + (entry.targetZIndex % 20) * 0.4
          : entry.targetZIndex;

      // Alpha is owned here (not in updateCard), so a state update mid-combat
      // doesn't snap a dimmed/phased card back to 1 and re-fade it (flicker).
      // Combat dim darkens via tint rather than alpha so overlapping stacked
      // cards don't show through one another; phased-out keeps a real fade.
      const dimmed =
        this.combatDim &&
        this.hoveredCardId !== s.card.id &&
        !this.isCombatant(s.card) &&
        !this.selectableIdSet.has(s.card.id);
      const curBright = (s.tint & 0xff) / 255;
      const nextBright = lerp(
        curBright,
        dimmed ? COMBAT_DIM_TINT_LEVEL : 1,
        OVERLAY_FADE_LERP,
        0.01,
      );
      const ch = Math.round(nextBright * 255);
      s.tint = (ch << 16) | (ch << 8) | ch;
      s.alpha = lerp(
        s.alpha,
        s.card.phasedOut ? COMBAT_DIM_ALPHA : 1,
        OVERLAY_FADE_LERP,
        SNAP_ALPHA,
      );

      const isHovered = this.hoveredCardId === s.card.id;
      const targetScale =
        this.cardScale *
        (dragging ? HOVER_SCALE * DRAG_LIFT_SCALE : isHovered ? HOVER_SCALE : 1) *
        entry.pose.scale;
      if (dragging && motionEnabled) {
        entry.scaleBase += (targetScale - entry.scaleBase) * dragTransformBlend(deltaMs);
      } else {
        entry.scaleBase = lerp(entry.scaleBase, targetScale, HOVER_SCALE_LERP, SNAP_SCALE);
      }
      const fx = s.fxScale;
      s.scale.set(entry.scaleBase * fx.x, entry.scaleBase * fx.y);
      if (s.x !== prevX || s.y !== prevY || s.scale.x !== prevScaleX || s.scale.y !== prevScaleY) {
        const cp = this.localToCanvas(s.x, s.y);
        this.host.recordCardExit(id, {
          x: cp.x,
          y: cp.y,
          scaleX: s.scale.x * this.container.worldTransform.a,
          scaleY: s.scale.y * this.container.worldTransform.d,
        });
      }
      s.setElevation(
        dragging
          ? 1
          : isHovered
            ? Math.min(1, Math.max(0, (entry.scaleBase / this.cardScale - 1) / (HOVER_SCALE - 1)))
            : 0,
      );

      if (entry.overlay) {
        const overlayActive = entry.overlayActive ?? false;
        if (overlayActive && !entry.overlay.visible) entry.overlay.visible = true;
        if (entry.overlay.visible) {
          entry.overlay.x = s.x;
          entry.overlay.y = s.y;
          entry.overlay.scale.set(entry.scaleBase);
          entry.overlay.zIndex = s.zIndex + 0.0001;
          entry.overlay.alpha = lerp(
            entry.overlay.alpha,
            overlayActive ? 1 : 0,
            OVERLAY_FADE_LERP,
            SNAP_ALPHA,
          );
          if (!overlayActive && entry.overlay.alpha <= SNAP_ALPHA) {
            entry.overlay.visible = false;
          }
        }
      }
    }
    if (exited) for (const id of exited) this.destroyEntry(id);
    if (entered) playSound("cardEnter");
  }

  updateBattlefield(state: BattlefieldState): void {
    if (this.host.isDestroyed() || !state || !Array.isArray(state.cards)) return;
    if (
      this.stackPeekAnchorId !== null &&
      !state.cards.some((c) => this.uiParent.get(c.id) === this.stackPeekAnchorId)
    ) {
      this.collapseStackPeek();
    }
    const prevCards = new Map<string, CardDto>();
    for (const c of this.lastState?.cards ?? []) prevCards.set(c.id, c);
    const isFirstState = this.lastState === null;
    this.lastState = state;
    this.selectableIdSet = new Set(state.selectableCardIds ?? []);
    this.combatRowAttackerIds = new Set(state.combatRowAttackerIds ?? []);
    this.combatForwardIds = new Set(state.combatForwardIds ?? []);
    this.combatRowBlocks = state.combatRowBlocks ?? [];
    this.combatRowBlockerIds = new Set(this.combatRowBlocks.map((b) => b.blockerId));
    this.combatRowTargets = new Map(
      (state.combatRowTargets ?? []).map((target) => [target.attackerId, target]),
    );
    this.combatRowTargetCardIds = new Set(
      (state.combatRowTargets ?? [])
        .filter((target) => target.targetKind === "card")
        .map((target) => target.targetId),
    );
    const cardMap = new Map<string, CardDto>(state.cards.map((c) => [c.id, c]));
    this.cardById = cardMap;
    const currentIds = new Set(state.cards.map((c) => c.id));

    for (const childId of this.nameGroupChildren) {
      this.uiParent.delete(childId);
    }
    this.nameGroupChildren.clear();
    for (const childId of this.overflowChildren) this.uiParent.delete(childId);
    this.overflowChildren.clear();

    const effectiveParent = new Map<string, string>();
    for (const c of state.cards) {
      if (c.attachedTo && cardMap.has(c.attachedTo)) {
        effectiveParent.set(c.id, c.attachedTo);
      }
    }
    for (const [childId, parentId] of [...this.uiParent]) {
      if (!currentIds.has(childId) || !currentIds.has(parentId)) {
        this.uiParent.delete(childId);
        continue;
      }
      if (childId === parentId) {
        this.uiParent.delete(childId);
        continue;
      }
      if (!effectiveParent.has(childId)) {
        effectiveParent.set(childId, parentId);
      }
    }
    const tentativeTopLevelForGrouping = state.cards.filter((c) => !effectiveParent.has(c.id));
    this.applyNameGrouping(tentativeTopLevelForGrouping);
    for (const [childId, parentId] of [...this.uiParent]) {
      if (!currentIds.has(childId) || !currentIds.has(parentId)) continue;
      if (childId === parentId) continue;
      if (!effectiveParent.has(childId)) {
        effectiveParent.set(childId, parentId);
      }
    }
    const tentativeTopLevel = state.cards.filter((c) => !effectiveParent.has(c.id));
    this.applyOverflowStacking(tentativeTopLevel);
    for (const [childId, parentId] of [...this.uiParent]) {
      if (!currentIds.has(childId) || !currentIds.has(parentId)) continue;
      if (childId === parentId) continue;
      if (!effectiveParent.has(childId)) {
        effectiveParent.set(childId, parentId);
      }
    }
    if (this.pendingDrop && effectiveParent.has(this.pendingDrop.cardId)) {
      this.pendingDrop = null;
    }

    const effectiveChildren = new Map<string, string[]>();
    for (const [childId, parentId] of effectiveParent) {
      const list = effectiveChildren.get(parentId) ?? [];
      list.push(childId);
      effectiveChildren.set(parentId, list);
    }
    this.effectiveParentMap = effectiveParent;
    this.effectiveChildrenMap = effectiveChildren;
    const topLevelCards = state.cards.filter((c) => !effectiveParent.has(c.id));

    this.pruneRemovedBattlefieldEntries(currentIds);
    for (const id of [...this.userSlots.keys()]) {
      if (!currentIds.has(id) || effectiveParent.has(id)) {
        this.userSlots.delete(id);
      }
    }
    const positions = this.computeBattlefieldGrid(topLevelCards);
    this.gridTargets = positions;
    for (const entry of this.entries.values()) this.applyTouchChrome(entry.sprite);

    for (const card of topLevelCards) {
      const center = positions.get(card.id) ?? { x: this.zoneCenterX(), y: this.zoneCenterY() };
      const guest = this.combatRowAttackerIds.has(card.id);
      const childIds = effectiveChildren.get(card.id) ?? [];
      const children = childIds
        .map((id) => cardMap.get(id))
        .filter((c): c is CardDto => c !== undefined);
      const expanded = this.hoveredStackRoot === card.id;
      const groupSteps = Math.min(children.length, STACK_MAX_SLIDE_CARDS - 1);
      let attachIdx = 0;
      const steps = new Map<string, number>();
      for (const child of children) {
        const isAttach = child.attachedTo === card.id;
        let step: number;
        if (isAttach) {
          step = expanded
            ? (attachIdx + 1) * ATTACH_FAN_STEP_Y
            : this.attachCollapsedStep(attachIdx);
          attachIdx += 1;
        } else {
          step = ATTACH_OFFSET_Y * Math.min(children.length - attachIdx, groupSteps);
        }
        steps.set(child.id, step);
      }
      const hostCenterY = center.y;
      const cell = this.gridInfo ? cellFromPoint(this.gridInfo, center.x, center.y) : null;
      const rowBand = Math.max(
        0,
        Math.min(
          12,
          cell
            ? cell.row
            : Math.floor((hostCenterY - this.zone.y) / Math.max(1, this.gridInfo?.cellH ?? 100)),
        ),
      );
      const baseZ = 1 + rowBand * 20;
      const attachCount = attachIdx;
      const nonAttachCount = children.length - attachCount;
      let nonAttachOrder = 0;
      let attachOrder = 0;

      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        const isAttach = child.attachedTo === card.id;
        let zIndex: number;
        if (!isAttach) {
          const rank = nonAttachOrder++;
          zIndex = expanded
            ? Z_ATTACH_FAN + ((rank + 1) / (children.length + 2)) * 40
            : baseZ + ((rank + 1) / (children.length + 2)) * 18;
        } else {
          const pos = attachOrder++;
          if (this.hoveredCardId === child.id) {
            zIndex = Z_ATTACH_FAN + 82;
          } else if (expanded) {
            zIndex = Z_ATTACH_FAN + 40 + ((attachCount - pos) / (attachCount + 1)) * 38;
          } else {
            const rank = nonAttachCount + (attachCount - 1 - pos);
            zIndex = baseZ + ((rank + 1) / (children.length + 2)) * 18;
          }
        }
        this.placeBattlefieldCard(
          child,
          center.x,
          hostCenterY - steps.get(child.id)! * this.cardScale,
          zIndex,
          state,
          guest,
        );
      }

      this.placeBattlefieldCard(
        card,
        center.x,
        hostCenterY,
        expanded ? Z_ATTACH_FAN + 80 : baseZ + 19,
        state,
        guest,
      );
    }

    this.applyCombatStaging();
    this.applyCombatRow();
    this.applyAttackLunge(state);
    if (!isFirstState) {
      const lethal = hexToNum(this.host.getTheme().gameTheme.pt.lethal);
      const cardHalfH = (this.cardHeight() * this.cardScale) / 2;
      const now = performance.now();
      for (const card of state.cards) {
        const entry = this.entries.get(card.id);
        if (!entry) continue;
        const prev = prevCards.get(card.id);
        if (!prev) {
          const guest =
            this.combatRowAttackerIds.has(card.id) ||
            this.combatRowAttackerIds.has(effectiveParent.get(card.id) ?? "");
          if (!guest && !entry.gliding && !entry.stackFlight) {
            entry.pendingEntrance = true;
          }
          continue;
        }
        const fx = animationsEnabled();
        if (fx && (card.power !== prev.power || card.toughness !== prev.toughness)) {
          entry.sprite.playStatPop(now);
        }
        if (fx && !!card.tapped !== !!prev.tapped) {
          this.playTapFx(entry, !!card.tapped);
        }
        const delta = (card.damage ?? 0) - (prev.damage ?? 0);
        if (delta > 0 && !this.deferredCombatDamageIds.has(card.id)) {
          if (fx) entry.sprite.playDamageHit(now);
          const c = this.localToCanvas(entry.targetX, entry.targetY);
          this.host.spawnFloatingText(c.x, c.y - cardHalfH, `-${delta}`, lethal);
        }
      }
    }
    if (this.skeletonDebug) this.refreshSkeletonDebug();
    if (this.attackRowDebug) this.drawAttackRowDebug();
  }

  private applyAttackLunge(state: BattlefieldState): void {
    const staged = this.combatStaging?.attackerIds;
    const frontY = this.frontEdgeY();
    for (const card of state.cards) {
      if (!card.isAttacking || staged?.has(card.id) || this.combatForwardIds.has(card.id)) continue;
      const entry = this.entries.get(card.id);
      if (!entry) continue;
      entry.targetY = frontY;
      entry.targetZIndex = Math.max(entry.targetZIndex, Z_COMBAT_STAGED - 1);
      this.stackAttachments(card.id, entry.targetX, frontY, Z_COMBAT_STAGED - 1);
    }
  }

  private applyCombatStaging(): void {
    const staging = this.combatStaging;
    if (!staging) return;
    const frontY = this.frontEdgeY();
    const fanStep = CARD_W * this.cardScale * COMBAT_STAGE_FAN_FRAC;

    for (const id of staging.attackerIds) {
      const entry = this.entries.get(id);
      if (!entry || this.combatForwardIds.has(id)) continue;
      entry.targetY = frontY;
      entry.targetZIndex = Z_COMBAT_STAGED;
      this.stackAttachments(id, entry.targetX, frontY, Z_COMBAT_STAGED);
    }

    const onAttacker = this.cardHeight() * this.cardScale * COMBAT_BLOCKER_OVERLAP_FRAC;
    for (const b of staging.blockers) {
      const entry = this.entries.get(b.id);
      if (!entry) continue;
      const offset = (b.indexInLane - (b.laneCount - 1) / 2) * fanStep;
      entry.targetX = this.host.screenXToLocalX(b.laneScreenX) + offset;
      entry.targetY = b.attackerY + (this.mirrored ? -onAttacker : onAttacker);
      entry.targetZIndex = Z_COMBAT_STAGED + 1;
      this.stackAttachments(b.id, entry.targetX, entry.targetY, Z_COMBAT_STAGED + 1);
    }
  }

  private stackAttachments(hostId: string, x: number, y: number, baseZ: number): void {
    const attachs = this.effectiveChildrenMap.get(hostId);
    if (!attachs) return;
    attachs.forEach((attId, k) => {
      const att = this.entries.get(attId);
      if (!att) return;
      att.targetX = x;
      att.targetY = y + (this.mirrored ? -1 : 1) * (k + 1) * ATTACH_OFFSET_Y * this.cardScale;
      att.targetZIndex = baseZ - (k + 1);
    });
  }

  private applyCombatForward(): void {
    const grid = this.gridInfo;
    if (this.combatForwardIds.size === 0 || !grid) return;
    const step = this.mirrored ? 1 : -1;
    const cellByCenter = new Map(grid.cells.map((cell) => [`${cell.cx},${cell.cy}`, cell]));
    const cellOf = (id: string): GridCell | undefined => {
      const point = this.gridTargets.get(id);
      return point && cellByCenter.get(`${point.x},${point.y}`);
    };
    const taken = new Set<string>();
    for (const key of this.zoneTileKeys) {
      const slot = this.presentation.storedZoneSlot(key, this.zoneSlots);
      if (slot) taken.add(cellKey(slot.col, slot.row));
    }
    for (const id of this.gridTargets.keys()) {
      const cell = this.combatForwardIds.has(id) ? undefined : cellOf(id);
      if (cell) taken.add(cellKey(cell.col, cell.row));
    }
    const nextFreeCell = (cell: GridCell): GridCell | null => {
      for (let row = cell.row + step; ; row += step) {
        const next = cellAt(grid, cell.col, row);
        if (!next) return null;
        if (!next.blocked && !taken.has(cellKey(next.col, next.row))) return next;
      }
    };
    const frontRank = (cell: GridCell | undefined) => (cell ? -step * cell.row : -Infinity);
    const attackers = [...this.combatForwardIds].sort(
      (a, b) => frontRank(cellOf(a)) - frontRank(cellOf(b)),
    );
    const frontY = this.frontEdgeY();
    const laneCols = new Set<number>();
    for (const id of attackers) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      const cell = cellOf(id);
      const forward = cell ? nextFreeCell(cell) : null;
      if (forward) taken.add(cellKey(forward.col, forward.row));
      const laneTaken = !!cell && laneCols.has(cell.col);
      if (cell && !forward) laneCols.add(cell.col);
      entry.targetY = forward?.cy ?? (laneTaken ? cell.cy : frontY);
      entry.targetZIndex = Z_COMBAT_STAGED;
      this.stackAttachments(id, entry.targetX, entry.targetY, Z_COMBAT_STAGED);
    }
  }

  private applyCombatRow(): void {
    this.applyCombatForward();
    if (this.combatRowAttackerIds.size === 0) {
      this.combatRow.hide();
      return;
    }
    const ids = [...this.combatRowAttackerIds];
    const y = this.frontEdgeY();
    const cardW = CARD_W * this.cardScale;
    const mat = this.playmatRect();
    const grid = this.gridInfo;
    const bandRight = mat.x + mat.width;
    const bandLeft =
      this.mirrored && this.zoneTileKeys.length > 0 && grid
        ? Math.min(Math.max(grid.originX + grid.cellW, mat.x), bandRight)
        : mat.x;
    const bandW = Math.max(0, bandRight - bandLeft);
    const fullStep = cardW * COMBAT_ROW_STEP_FRAC;
    const fitStep = ids.length > 1 ? (bandW - cardW) / (ids.length - 1) : fullStep;
    const step = Math.max(0, Math.min(fullStep, fitStep));
    const centerX = bandLeft + bandW / 2;
    const startX = centerX - ((ids.length - 1) * step) / 2;

    const attackerX = new Map<string, number>();
    ids.forEach((id, index) => {
      const x = startX + index * step;
      attackerX.set(id, x);
      const entry = this.entries.get(id);
      if (!entry) return;
      entry.targetX = x;
      entry.targetY = y;
      entry.targetZIndex = Z_COMBAT_STAGED;
      this.stackAttachments(id, x, y, Z_COMBAT_STAGED);
    });

    const byAttacker = new Map<string, string[]>();
    for (const block of this.combatRowBlocks) {
      const list = byAttacker.get(block.attackerId);
      if (list) list.push(block.blockerId);
      else byAttacker.set(block.attackerId, [block.blockerId]);
    }
    const onAttacker = this.cardHeight() * this.cardScale * COMBAT_BLOCKER_OVERLAP_FRAC;
    const fanStep = cardW * COMBAT_STAGE_FAN_FRAC;
    const connectors: { ax: number; bx: number; by: number }[] = [];
    for (const [attackerId, blockerIds] of byAttacker) {
      const ax = attackerX.get(attackerId);
      if (ax === undefined) continue;
      blockerIds.forEach((blockerId, index) => {
        const entry = this.entries.get(blockerId);
        if (!entry) return;
        const offset = (index - (blockerIds.length - 1) / 2) * fanStep;
        const bx = ax + offset;
        const by = y + (this.mirrored ? -onAttacker : onAttacker);
        entry.targetX = bx;
        entry.targetY = by;
        entry.targetZIndex = Z_COMBAT_STAGED + 1;
        connectors.push({ ax, bx, by });
      });
    }

    const halfH = (this.cardHeight() * this.cardScale) / 2;
    const stripTop = y - halfH - COMBAT_ROW_PAD_Y;
    this.combatRow.render(
      {
        y,
        stripLeft: bandLeft,
        stripTop,
        stripWidth: bandW,
        stripHeight: halfH * 2 + COMBAT_ROW_PAD_Y * 2,
        cardWidth: cardW,
        connectors,
      },
      this.host.getTheme(),
    );
  }

  private frontEdgeY(): number {
    return this.presentation.frontEdgeY(this.usableZone(), this.mirrored);
  }
  private applyNameGrouping(topLevel: CardDto[]): void {
    this.stackCounts.clear();
    if (topLevel.length < 2) return;

    const isStackable = (c: CardDto): boolean =>
      !c.isAttacking &&
      !this.combatRowAttackerIds.has(c.id) &&
      !this.combatForwardIds.has(c.id) &&
      !this.combatRowBlockerIds.has(c.id) &&
      !this.combatStaging?.blockerIds.has(c.id) &&
      !c.attachedTo &&
      !c.isBestowed &&
      !c.isFaceDown &&
      !c.isTransformed &&
      (!c.attachmentIds || c.attachmentIds.length === 0) &&
      !this.userPlacedCards.has(c.id) &&
      c.id !== this.pendingDrop?.cardId;

    const byIdentity = new Map<string, CardDto[]>();
    for (const c of topLevel) {
      if (!isStackable(c)) continue;
      const key = stackIdentityKey(c);
      const list = byIdentity.get(key);
      if (list) list.push(c);
      else byIdentity.set(key, [c]);
    }

    for (const group of byIdentity.values()) {
      if (group.length < 2) continue;
      const parent = group.find((c) => this.userSlots.has(c.id)) ?? group[0]!;
      for (const child of group) {
        if (child.id === parent.id) continue;
        this.uiParent.set(child.id, parent.id);
        this.nameGroupChildren.add(child.id);
      }
      this.stackCounts.set(parent.id, group.length);
    }
  }

  private applyOverflowStacking(topLevelCandidates: CardDto[]): void {
    if (topLevelCandidates.length === 0) return;
    const grid = this.freshGrid();
    const zone = grid.zone;
    let freeCellCount = 0;
    for (const cell of grid.cells) {
      if (!cell.blocked) freeCellCount++;
    }
    freeCellCount = Math.max(1, freeCellCount);
    if (topLevelCandidates.length <= freeCellCount) return;

    const priority = (card: CardDto): number =>
      card.id === this.pendingDrop?.cardId ? 0 : this.userPlacedCards.has(card.id) ? 1 : 2;
    const prioritized = topLevelCandidates.map((card, index) => ({ card, index }));
    prioritized.sort((a, b) => priority(a.card) - priority(b.card) || a.index - b.index);
    const anchorIds = new Set<string>();
    const anchoredCategories = new Set<BattlefieldCardCategory>();
    for (const { card } of prioritized) {
      const category = battlefieldCardCategory(card);
      if (anchoredCategories.has(category)) continue;
      anchoredCategories.add(category);
      anchorIds.add(card.id);
    }
    prioritized.sort((a, b) => {
      const rankA = priority(a.card);
      const rankB = priority(b.card);
      if (rankA !== rankB) return rankA - rankB;
      if (rankA === 2 && anchorIds.has(a.card.id) !== anchorIds.has(b.card.id)) {
        return anchorIds.has(a.card.id) ? -1 : 1;
      }
      const category =
        OVERFLOW_PRIORITY[battlefieldCardCategory(a.card)] -
        OVERFLOW_PRIORITY[battlefieldCardCategory(b.card)];
      return category || a.index - b.index;
    });
    const overflowCount = topLevelCandidates.length - freeCellCount;
    const overflow = prioritized.slice(-overflowCount).map(({ card }) => card);
    const overflowIds = new Set(overflow.map((card) => card.id));
    const keepers = topLevelCandidates.filter((card) => !overflowIds.has(card.id));
    if (keepers.length === 0) return;

    const centerX = zone.x + zone.width / 2;
    const topAnchorY = zone.y + grid.cellH / 2;
    const bottomAnchorY = zone.y + zone.height - grid.cellH / 2;
    const nonLandAnchorY = this.mirrored ? bottomAnchorY : topAnchorY;
    const landAnchorY = this.mirrored ? topAnchorY : bottomAnchorY;

    const keeperPos = (id: string, fallbackY: number): Point => {
      const slot = this.userSlots.get(id);
      if (slot) {
        const cell = cellAt(grid, slot.col, slot.row);
        if (cell) return { x: cell.cx, y: cell.cy };
      }
      return { x: centerX, y: fallbackY };
    };

    for (const overflowCard of overflow) {
      const category = battlefieldCardCategory(overflowCard);
      const anchorY = category === "land" ? landAnchorY : nonLandAnchorY;
      let bestId: string | null = null;
      let bestDist = Infinity;
      let fallbackId: string | null = null;
      let fallbackDist = Infinity;
      for (const keeper of keepers) {
        const position = keeperPos(keeper.id, anchorY);
        const distance = (position.x - centerX) ** 2 + (position.y - anchorY) ** 2;
        if (distance < fallbackDist) {
          fallbackDist = distance;
          fallbackId = keeper.id;
        }
        if (battlefieldCardCategory(keeper) === category && distance < bestDist) {
          bestDist = distance;
          bestId = keeper.id;
        }
      }
      const keeperId = bestId ?? fallbackId;
      if (keeperId) {
        this.uiParent.set(overflowCard.id, keeperId);
        this.overflowChildren.add(overflowCard.id);
        this.userSlots.delete(overflowCard.id);
        for (const childId of this.nameGroupChildren) {
          if (this.uiParent.get(childId) === overflowCard.id) this.uiParent.set(childId, keeperId);
        }
        this.stackCounts.set(
          keeperId,
          (this.stackCounts.get(keeperId) ?? 1) + (this.stackCounts.get(overflowCard.id) ?? 1),
        );
        this.stackCounts.delete(overflowCard.id);
      }
    }
  }
  private compressLands(cards: CardDto[], positions: Map<string, Point>, cardWidth: number) {
    this.presentation.compressLands(
      cards,
      positions,
      cardWidth,
      this.zoneCenterX(),
      this.userPlacedCards,
    );
  }

  private computeBattlefieldGrid(cards: CardDto[]): Map<string, Point> {
    const positions = new Map<string, Point>();
    const zone = this.playArea();
    const grid = this.freshGrid();
    this.gridInfo = grid;

    const occupied = new Set<string>();
    // Reserve the zone tiles' cells first so cards lay out around them.
    this.placeZoneTiles(grid, occupied);
    const unplaced: CardDto[] = [];

    for (const c of cards) {
      const slot = this.autoSort ? undefined : this.userSlots.get(c.id);
      if (!slot) {
        unplaced.push(c);
        continue;
      }
      const cell = cellAt(grid, slot.col, slot.row);
      if (!cell) {
        this.userSlots.delete(c.id);
        unplaced.push(c);
        continue;
      }
      if (cell.blocked || occupied.has(cellKey(cell.col, cell.row))) {
        unplaced.push(c);
        continue;
      }
      positions.set(c.id, { x: cell.cx, y: cell.cy });
      occupied.add(cellKey(cell.col, cell.row));
    }

    if (this.pendingDrop) {
      const { cardId, slot } = this.pendingDrop;
      const dropCell = cellAt(grid, slot.col, slot.row);
      const dropCandidateIndex = unplaced.findIndex((card) => card.id === cardId);
      if (dropCell && !dropCell.blocked) {
        const dropCellKey = cellKey(dropCell.col, dropCell.row);
        if (!occupied.has(dropCellKey)) {
          if (dropCandidateIndex >= 0) {
            const dropCandidate = unplaced[dropCandidateIndex]!;
            this.userSlots.set(dropCandidate.id, slot);
            this.userPlacedCards.add(dropCandidate.id);
            positions.set(dropCandidate.id, { x: dropCell.cx, y: dropCell.cy });
            unplaced.splice(dropCandidateIndex, 1);
          }
          occupied.add(dropCellKey);
        }
      }
      if (dropCandidateIndex >= 0) {
        this.pendingDrop = null;
      }
    }

    const centerX = zone.x + zone.width / 2;

    let lastUsableRow = grid.rows - 1;
    while (lastUsableRow > 0) {
      const midCell = cellAt(grid, Math.floor(grid.cols / 2), lastUsableRow);
      if (midCell && !midCell.blocked) break;
      lastUsableRow--;
    }

    const usableRows = lastUsableRow + 1;
    let creatureRows: number[];
    let otherRows: number[];
    let landRows: number[];
    if (usableRows >= 3) {
      creatureRows = [0];
      otherRows = [];
      for (let r = 1; r < lastUsableRow; r++) otherRows.push(r);
      if (otherRows.length === 0) otherRows.push(1);
      landRows = [lastUsableRow];
    } else if (usableRows === 2) {
      creatureRows = [0];
      otherRows = [0, 1];
      landRows = [lastUsableRow];
    } else {
      creatureRows = [0];
      otherRows = [0];
      landRows = [0];
    }

    if (this.mirrored) {
      const flip = (rows: number[]) => rows.map((r) => lastUsableRow - r);
      creatureRows = flip(creatureRows);
      otherRows = flip(otherRows);
      landRows = flip(landRows);
    }

    const classify = battlefieldCardCategory;

    const categoryConfig: Record<BattlefieldCardCategory, { rows: number[]; anchorTop: boolean }> =
      {
        creature: { rows: creatureRows, anchorTop: !this.mirrored },
        other: { rows: otherRows, anchorTop: !this.mirrored },
        land: { rows: landRows, anchorTop: this.mirrored },
      };

    const catOrder: BattlefieldCardCategory[] = ["creature", "other", "land"];
    const sortedUnplaced = [...unplaced].sort(
      (a, b) => catOrder.indexOf(classify(a)) - catOrder.indexOf(classify(b)),
    );
    const placedCells = new Map<string, GridCell>();

    for (const c of sortedUnplaced) {
      const cat = classify(c);
      const cfg = categoryConfig[cat];
      const rowSet = new Set(cfg.rows);
      const anchorY = cfg.anchorTop
        ? zone.y + grid.cellH / 2
        : zone.y + zone.height - grid.cellH / 2;
      const sorted = cellsByDistance(grid, centerX, anchorY);
      const max = cat === "land" ? MAX_LAND_SLOTS : MAX_GRID_SLOTS;

      let picked: GridCell | null = null;
      for (let i = 0; i < sorted.length && i < max; i++) {
        const cell = sorted[i]!;
        if (cell.blocked) continue;
        if (occupied.has(cellKey(cell.col, cell.row))) continue;
        if (!rowSet.has(cell.row)) continue;
        picked = cell;
        break;
      }

      if (!picked) {
        for (let i = 0; i < sorted.length && i < max; i++) {
          const cell = sorted[i]!;
          if (cell.blocked) continue;
          if (occupied.has(cellKey(cell.col, cell.row))) continue;
          picked = cell;
          break;
        }
      }

      if (picked) {
        placedCells.set(c.id, picked);
        positions.set(c.id, { x: picked.cx, y: picked.cy });
        occupied.add(cellKey(picked.col, picked.row));
        this.userSlots.set(c.id, { col: picked.col, row: picked.row });
      } else {
        positions.set(c.id, { x: centerX, y: anchorY });
      }
    }
    if (this.autoSort) {
      for (const category of catOrder) {
        const groups = new Map<string, CardDto[]>();
        const cells: GridCell[] = [];
        for (const card of sortedUnplaced) {
          const cell = placedCells.get(card.id);
          if (!cell || classify(card) !== category || card.isFaceDown) continue;
          const group = groups.get(card.identity.name);
          if (group) group.push(card);
          else groups.set(card.identity.name, [card]);
          cells.push(cell);
        }
        if (![...groups.values()].some((group) => group.length > 1)) continue;
        const { anchorTop } = categoryConfig[category];
        cells.sort((a, b) => (anchorTop ? a.row - b.row : b.row - a.row) || a.col - b.col);
        const groupedCards = [...groups.values()].flat();
        for (let index = 0; index < groupedCards.length; index++) {
          const card = groupedCards[index]!;
          const cell = cells[index]!;
          positions.set(card.id, { x: cell.cx, y: cell.cy });
          this.userSlots.set(card.id, { col: cell.col, row: cell.row });
        }
      }
    }
    this.compressLands(cards, positions, grid.cardW);

    return positions;
  }

  getPlacementGhostRect(): { x: number; y: number; width: number; height: number } {
    const slot = this.findFirstFreeBattlefieldSlot();
    return {
      x: slot.x,
      y: slot.y,
      width: CARD_W * this.cardScale,
      height: this.cardHeight() * this.cardScale,
    };
  }

  getPlacementGhostCenter(): ScreenPos {
    const r = this.getPlacementGhostRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }

  private findFirstFreeBattlefieldSlot(): Point {
    const zone = this.playArea();
    const grid = this.gridInfo ?? this.freshGrid();
    const occupied = new Set<string>();
    for (const pos of this.gridTargets.values()) {
      const cell = cellFromPoint(grid, pos.x, pos.y);
      if (cell) occupied.add(cellKey(cell.col, cell.row));
    }

    if (this.pendingDrop) {
      const dropCell = cellAt(grid, this.pendingDrop.slot.col, this.pendingDrop.slot.row);
      if (dropCell && !dropCell.blocked && !occupied.has(cellKey(dropCell.col, dropCell.row))) {
        return { x: dropCell.x, y: dropCell.y };
      }
    }

    const anchorX = zone.x + zone.width / 2;
    const anchorY = this.mirrored ? zone.y + zone.height - grid.cellH / 2 : zone.y + grid.cellH / 2;
    const sorted = cellsByDistance(grid, anchorX, anchorY);
    for (const cell of sorted) {
      if (cell.blocked) continue;
      if (occupied.has(cellKey(cell.col, cell.row))) continue;
      return { x: cell.x, y: cell.y };
    }
    return { x: anchorX - grid.cardW / 2, y: anchorY - grid.cardH / 2 };
  }

  private pruneRemovedBattlefieldEntries(currentIds: Set<string>): void {
    for (const [id, entry] of this.entries) {
      if (currentIds.has(id) || entry.exiting) continue;
      entry.exiting = true;
      entry.stackFlight = undefined;
      gsap.killTweensOf(entry.pose);
      entry.exitDirection = id.charCodeAt(id.length - 1) % 2 === 0 ? 1 : -1;
      const c = this.localToCanvas(entry.sprite.x, entry.sprite.y);
      this.host.recordCardExit(id, {
        x: c.x,
        y: c.y,
        scaleX: entry.sprite.scale.x * this.container.worldTransform.a,
        scaleY: entry.sprite.scale.y * this.container.worldTransform.d,
      });
      entry.overlayActive = false;
      if (entry.overlay) entry.overlay.visible = false;
      this.userPlacedCards.delete(id);
    }
  }

  private destroyEntry(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.sprite.parent?.removeChild(entry.sprite);
    if (entry.overlay) this.container.removeChild(entry.overlay);
    safeDestroy(entry.sprite);
    if (entry.overlay) safeDestroy(entry.overlay);
    this.entries.delete(id);
  }

  private placeBattlefieldCard(
    card: CardDto,
    centerX: number,
    centerY: number,
    zIndex: number,
    state: BattlefieldState,
    guest = false,
  ): void {
    this.ensureBattlefieldEntry(card);
    const entry = this.entries.get(card.id)!;
    if (entry.exiting) {
      entry.exiting = false;
      entry.sprite.alpha = 1;
      entry.pose.y = 0;
      entry.pose.rotation = 0;
      entry.pose.scale = 1;
    }
    if (guest) {
      const gl = this.host.getCombatGuestLayer();
      if (entry.sprite.parent !== gl) gl.addChild(entry.sprite);
    }
    entry.targetX = centerX;
    entry.targetY = centerY;
    entry.targetZIndex = zIndex;
    if (!entry.combatHold && !entry.stackFlight && this.host.getDragTilt(card.id) === null) {
      entry.sprite.zIndex = zIndex;
    }
    const overriddenCard =
      card.id === DEBUG_KEYWORD_CARD_ID
        ? applyCardOverrides(card, useGameDevStore.getState().cardOverrides)
        : card;
    if (this.deferredCombatDamageIds.has(card.id)) {
      const prevDamage = entry.sprite.card.damage ?? 0;
      const nextDamage = overriddenCard.damage ?? 0;
      if (nextDamage > prevDamage) {
        this.deferredCombatDamageCards.set(card.id, overriddenCard);
        entry.sprite.updateCardContent({ ...overriddenCard, damage: prevDamage });
      } else if (entry.sprite.card !== overriddenCard) {
        entry.sprite.updateCardContent(overriddenCard);
      }
    } else if (entry.sprite.card !== overriddenCard) {
      entry.sprite.updateCardContent(overriddenCard);
    }
    const stackCount = this.stackCounts.get(card.id) ?? 1;
    entry.sprite.setStackCount(stackCount);
    entry.sprite.setStackBadgeInteractive(
      stackCount > 1 ? () => this.toggleStackPeek(card.id) : null,
    );
    const orderIdx = state.orderedCardIds?.indexOf(card.id) ?? -1;
    entry.sprite.setOrderBadge(orderIdx >= 0 ? orderIdx + 1 : null);
    entry.targetRotation = overriddenCard.tapped ? (this.mirrored ? -Math.PI / 2 : Math.PI / 2) : 0;
    const ownerColor = state.ownerRingByCard?.[card.id];
    entry.sprite.setOwnerRing(ownerColor ? hexToNum(ownerColor) : null);
    entry.sprite.setMustAttack(state.mustAttackCardIds?.includes(card.id) ?? false);
    this.applyBattlefieldRing(entry.sprite, state);
    entry.sprite.setPromptReference(
      this.promptReferenceCardId === card.id ? this.promptReferenceColor : null,
    );
    this.host.rebuildOverlay(entry, state);
  }

  private touchHitPadScreen(): number {
    const grid = this.gridInfo;
    if (!COARSE_POINTER || !grid) return 0;
    return Math.max(0, Math.min((grid.cellW - grid.cardW) / 2, (grid.cellH - grid.cardH) / 2));
  }

  private applyTouchChrome(sprite: CardSprite): void {
    if (!COARSE_POINTER) {
      sprite.setHitPad(0);
      sprite.setChromeScale(1);
      return;
    }
    sprite.setHitPad(this.touchHitPadScreen() / this.cardScale);
    sprite.setChromeScale(Math.max(1, 1 / this.cardScale));
  }

  private ensureBattlefieldEntry(card: CardDto): void {
    if (this.entries.has(card.id)) return;
    const sprite = new CardSprite(card);
    this.presentation.configureSprite(sprite);
    this.host.wireSprite(sprite);
    this.applyTouchChrome(sprite);
    this.container.addChild(sprite);

    const seed = this.host.getEntrySeed(card.id);
    const local = this.canvasToLocal(seed.x, seed.y);
    sprite.x = local.x;
    sprite.y = local.y;
    sprite.scale.set(
      seed.scaleX / this.container.worldTransform.a,
      seed.scaleY / this.container.worldTransform.d,
    );
    const cp = this.localToCanvas(sprite.x, sprite.y);
    this.host.recordCardExit(card.id, {
      x: cp.x,
      y: cp.y,
      scaleX: sprite.scale.x * this.container.worldTransform.a,
      scaleY: sprite.scale.y * this.container.worldTransform.d,
    });

    const isCreature = card.types?.some((t) => t.toLowerCase() === "creature") ?? false;
    const useStackFlight = !!seed.fromStack && this.lastState !== null && animationsEnabled();
    this.entries.set(card.id, {
      sprite,
      targetX: sprite.x,
      targetY: sprite.y,
      targetZIndex: 1,
      targetRotation: sprite.rotation,
      scaleBase: sprite.scale.x,
      pose: { y: 0, rotation: 0, scale: 1 },
      exitDirection: 1,
      pendingEntrance: false,
      gliding: useStackFlight || (seed.glide ?? false),
      stackFlight: useStackFlight
        ? {
            startX: sprite.x,
            startY: sprite.y,
            startScale: sprite.scale.x,
            arcLift: 0,
            bankDir: 1,
            elapsedMs: 0,
            durationMs: isCreature ? 480 : 420,
          }
        : undefined,
      overlay: null,
    });
  }

  private applyBattlefieldRing(sprite: CardSprite, state: BattlefieldState): void {
    const theme = this.host.getTheme();
    const card = sprite.card;
    sprite.setDoomed(card.wouldDieInCombat ?? false);
    sprite.setIgnored(state.ignoredCardIds?.has(card.id) ?? false);
    if (this.entries.get(card.id)?.stackFlight) {
      sprite.setRing(null);
      return;
    }
    if (this.attackTargetRingId === card.id) {
      const color = hexToNum(theme.gameTheme.targeting.hostile);
      if (this.attackTargetRingPulsing) sprite.setPlayableRing(color);
      else sprite.setRing(color);
      return;
    }
    if (this.combatRowTargetCardIds.has(card.id)) {
      sprite.setPlayableRing(hexToNum(theme.gameTheme.targeting.hostile));
      return;
    }
    if (this.isDeclaredBlocker(card.id)) {
      sprite.setRing(hexToNum(theme.gameTheme.promptAction.defenseAction));
      return;
    }
    if (this.host.isSelected(card.id)) {
      sprite.setRing(hexToNum(theme.gameTheme.cardSelection));
      return;
    }
    // Attacking and summoning-sickness are shown by the card's own edge glow
    // (CardSprite.updateEdgeGlow), not by a ring.
    if (card.wouldDieInCombat) {
      sprite.setRing(hexToNum(theme.gameTheme.pt.lethal));
    } else if (state.pendingCardIds?.includes(card.id)) {
      sprite.setRing(hexToNum(theme.gameTheme.cardSelection));
    } else if (state.tappableLandIds?.includes(card.id)) {
      sprite.setRing(null);
      sprite.setPlayableRing(hexToNum(theme.gameTheme.cardRing));
    } else if (state.untappableLandIds?.includes(card.id)) {
      sprite.setRing(hexToNum(theme.gameTheme.interaction.untap));
    } else if (state.hostileTargetCardIds?.includes(card.id)) {
      sprite.setRing(hexToNum(theme.gameTheme.targeting.hostile));
    } else if (state.selectableCardIds?.includes(card.id)) {
      if (state.hostileTargeting) {
        sprite.setRing(hexToNum(theme.gameTheme.targeting.hostile));
      } else {
        sprite.setRing(null);
        sprite.setPlayableRing(hexToNum(theme.gameTheme.cardRing));
      }
    } else {
      sprite.setRing(null);
    }
  }

  private usableZone(): PlayZoneRect {
    const zone = this.zone;
    const bottom = this.host.getHandReserveBottom();
    if (bottom <= 0) return zone;
    return { ...zone, height: Math.max(0, zone.height - bottom) };
  }

  /** The felt fills the FIXED `zone` — it is drawn once over the full play
   *  area, under the hand reserve too, and the delimiter mask (`updateClip`)
   *  clips it, so the felt and cards never move when a delimiter is dragged. */
  private feltZone(): PlayZoneRect {
    return this.zone;
  }

  /** The playmat's rect: the visible band horizontally (usable width ∩ clip),
   *  but the FULL field height so it extends under the player panel / bar and
   *  hand reserve rather than stopping at the reserve-trimmed usable zone. */
  private bandZone(): PlayZoneRect {
    const z = this.zone;
    const y = this.zone.y;
    const height = this.zone.height;
    if (this.clipX === null || this.clipWidth === null) {
      return { x: z.x, y, width: z.width, height };
    }
    const left = Math.max(z.x, this.clipX);
    const right = Math.min(z.x + z.width, this.clipX + this.clipWidth);
    return { x: left, y, width: Math.max(1, right - left), height };
  }

  private playmatRect(): PlayZoneRect {
    return playmatInset(this.bandZone());
  }

  getGridColumns(): { x: number; width: number } {
    const zone = this.presentation.playAreaZone(
      this.zone,
      this.usableZone(),
      this.mirrored,
      this.cardScale,
    );
    return { x: zone.x, width: zone.width };
  }

  private playArea(): PlayZoneRect {
    const own = this.presentation.playAreaZone(
      this.zone,
      this.usableZone(),
      this.mirrored,
      this.cardScale,
    );
    const shared = this.host.getGridColumns();
    const zone = shared ? clipColumns(own, shared.x, shared.width) : own;
    return this.gridBandX === null ? zone : clipColumns(zone, this.gridBandX, this.gridBandWidth);
  }

  redrawBackground(): void {
    this.drawBackground();
  }

  private drawBackground(): void {
    const felt = this.feltZone();
    this.backgroundGfx.clear();
    const alpha = this.dropActive ? BG_ALPHA_DROP : BG_ALPHA_IDLE;
    this.backgroundGfx.roundRect(felt.x, felt.y, felt.width, felt.height, TABLE_RADIUS);
    this.backgroundGfx.fill({
      color: hexToNum(this.host.getTheme().gameTheme.canvas.background),
      alpha: Math.max(alpha, FELT_HIT_ALPHA),
    });
    this.playmat.layout(this.bandZone(), { dropActive: this.dropActive });
  }

  setPlaymat(url: string | undefined): void {
    this.playmat.setImage(url);
    this.playmat.layout(this.bandZone(), { dropActive: this.dropActive });
  }

  setPlaymatSettings(settings: PlaymatSettings | undefined): void {
    this.playmat.setSettings(settings);
  }

  private zoneCenterX(): number {
    return this.zone.x + this.zone.width / 2;
  }

  private zoneCenterY(): number {
    return this.zone.y + this.zone.height / 2;
  }

  redrawTheme(): void {
    this.drawBackground();
    this.zoneTiles.setTheme(this.host.getTheme());
    this.applyCombatRow();
  }

  restyleCards(): void {
    for (const entry of this.entries.values()) entry.sprite.restyle();
  }

  previewEtb(): void {
    for (const entry of this.entries.values()) {
      this.playEntranceFx(entry, entry.sprite.card);
    }
  }

  replayLastCardStackEntry(seed: { x: number; y: number; scale: number }): boolean {
    let last: SpriteEntry | null = null;
    for (const entry of this.entries.values()) {
      if (!entry.exiting) last = entry;
    }
    if (!last) return false;
    const local = this.canvasToLocal(seed.x, seed.y);
    const startScale = seed.scale / Math.max(0.01, this.container.worldTransform.a);
    const isCreature = last.sprite.card.types?.some((t) => t.toLowerCase() === "creature") ?? false;
    gsap.killTweensOf(last.pose);
    last.pose.y = 0;
    last.pose.rotation = 0;
    last.pose.scale = 1;
    last.pendingEntrance = false;
    last.gliding = true;
    last.sprite.setRing(null);
    last.sprite.position.set(local.x, local.y);
    last.sprite.scale.set(startScale, startScale);
    last.scaleBase = startScale;
    last.stackFlight = {
      startX: local.x,
      startY: local.y,
      startScale,
      arcLift: 0,
      bankDir: 1,
      elapsedMs: 0,
      durationMs: isCreature ? 480 : 420,
    };
    return true;
  }

  private playEntranceFx(entry: SpriteEntry, card: CardDto): void {
    gsap.killTweensOf(entry.pose);
    if (!animationsEnabled()) {
      entry.pose.y = 0;
      entry.pose.rotation = 0;
      entry.pose.scale = 1;
      return;
    }
    const creature = card.types?.some((type) => type.toLowerCase() === "creature") ?? false;
    const direction = this.mirrored ? -1 : 1;
    entry.pose.y = direction * (creature ? 8 : 5);
    entry.pose.rotation = direction * (creature ? 0.025 : 0.045);
    entry.pose.scale = creature ? 0.98 : 0.965;
    gsap.to(entry.pose, {
      y: 0,
      rotation: 0,
      scale: 1,
      duration: creature ? 0.28 : 0.24,
      ease: "back.out(1.7)",
    });
    playStomp({ fxScale: entry.sprite.fxScale });
  }

  private playTapFx(entry: SpriteEntry, tapped: boolean): void {
    gsap.killTweensOf(entry.pose);
    const direction = this.mirrored ? -1 : 1;
    entry.pose.y = (tapped ? 3 : -2) * direction;
    entry.pose.rotation = (tapped ? 0.16 : -0.12) * direction;
    entry.pose.scale = 0.985;
    gsap.to(entry.pose, {
      y: 0,
      rotation: 0,
      scale: 1,
      duration: tapped ? 0.34 : 0.3,
      ease: "back.out(2.1)",
    });
  }

  redrawHoverDebug(): void {
    for (const entry of this.entries.values()) entry.sprite.redrawHoverDebug();
  }

  private attachCollapsedStep(attachIdx: number): number {
    return ATTACH_OFFSET_Y + Math.min(attachIdx, ATTACH_PEEK_MAX) * ATTACH_PEEK_Y;
  }

  private attachmentStackRoot(cardId: string | null): string | null {
    if (!cardId) return null;
    let cur = cardId;
    const seen = new Set<string>();
    while (!seen.has(cur)) {
      seen.add(cur);
      const parent = this.uiParent.get(cur) ?? this.effectiveParentOf(cur);
      if (!parent) break;
      cur = parent;
    }
    const children = this.effectiveChildrenMap.get(cur) ?? [];
    const hasAttachments = children.some((id) => this.cardById.get(id)?.attachedTo === cur);
    return hasAttachments ? cur : null;
  }

  private effectiveParentOf(cardId: string): string | undefined {
    const card = this.cardById.get(cardId);
    if (!card?.attachedTo) return undefined;
    return this.cardById.has(card.attachedTo) ? card.attachedTo : undefined;
  }

  getEffectiveChildren(parentId: string): string[] {
    const parent = this.lastState?.cards.find((c) => c.id === parentId);
    const result: string[] = [];
    const seen = new Set<string>();
    if (parent?.attachmentIds) {
      for (const id of parent.attachmentIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        result.push(id);
      }
    }
    for (const [childId, pId] of this.uiParent) {
      if (pId !== parentId) continue;
      if (seen.has(childId)) continue;
      seen.add(childId);
      result.push(childId);
    }

    return result;
  }

  toggleStackPeek(anchorId: string): void {
    if (this.stackPeekAnchorId === anchorId) {
      this.collapseStackPeek();
      return;
    }
    const state = this.lastState;
    const anchor = state?.cards.find((c) => c.id === anchorId);
    const entry = this.entries.get(anchorId);
    if (!state || !anchor || !entry) return;
    const pile = [anchor, ...state.cards.filter((c) => this.uiParent.get(c.id) === anchorId)];
    const b = entry.sprite.getBounds();
    this.stackPeekAnchorId = anchorId;
    this.host.previewCards(pile, { x: b.x, y: b.y, width: b.width, height: b.height });
  }

  collapseStackPeek(): void {
    if (this.stackPeekAnchorId === null) return;
    this.stackPeekAnchorId = null;
    this.host.previewCards(null);
  }

  followAttachmentsDuringDrag(parentId: string, parentCenter: Point): void {
    const children = this.getEffectiveChildren(parentId);
    if (children.length === 0) return;
    const groupSteps = Math.min(children.length, STACK_MAX_SLIDE_CARDS - 1);
    const parentEntry = this.entries.get(parentId);
    if (parentEntry) {
      parentEntry.targetY = parentCenter.y;
    }
    let attachIdx = 0;
    for (let i = 0; i < children.length; i++) {
      const childId = children[i]!;
      const child = this.entries.get(childId);
      if (!child) continue;
      const isAttach = this.cardById.get(childId)?.attachedTo === parentId;
      const step = isAttach
        ? this.attachCollapsedStep(attachIdx++)
        : ATTACH_OFFSET_Y * Math.min(children.length - i, groupSteps);
      const cy = parentCenter.y - step * this.cardScale;
      child.targetX = parentCenter.x;
      child.targetY = cy;
    }
  }

  findStackTargetAt(cell: GridCell, exclude: Set<string>): string | null {
    if (!this.gridInfo) return null;
    for (const [id, pos] of this.gridTargets) {
      if (exclude.has(id)) continue;
      const c = cellFromPoint(this.gridInfo, pos.x, pos.y);
      if (c && c.col === cell.col && c.row === cell.row) return id;
    }
    return null;
  }

  commitCellDrop(draggedIds: string[], target: GridCell, primaryId: string | null): void {
    if (!this.gridInfo || draggedIds.length === 0) return;
    const grid = this.gridInfo;

    const sourceCell = new Map<string, GridCell>();
    for (const id of draggedIds) {
      const pos = this.gridTargets.get(id);
      if (!pos) continue;
      const cell = cellFromPoint(grid, pos.x, pos.y);
      if (cell) sourceCell.set(id, cell);
    }

    const primary = primaryId && sourceCell.has(primaryId) ? primaryId : draggedIds[0]!;
    const primarySrc = sourceCell.get(primary);
    const dCol = primarySrc ? target.col - primarySrc.col : 0;
    const dRow = primarySrc ? target.row - primarySrc.row : 0;

    const draggedSet = new Set(draggedIds);
    const reserved = new Set<string>();
    for (const [id, pos] of this.gridTargets) {
      if (draggedSet.has(id)) continue;
      const c = cellFromPoint(grid, pos.x, pos.y);
      if (c) reserved.add(cellKey(c.col, c.row));
    }

    for (const id of draggedIds) {
      this.uiParent.delete(id);
      this.overflowChildren.delete(id);
      const src = sourceCell.get(id);
      const wantCol = (src?.col ?? target.col) + dCol;
      const wantRow = (src?.row ?? target.row) + dRow;

      let placed: GridCell | null = null;
      const wantCell = cellAt(grid, wantCol, wantRow);
      if (wantCell && !wantCell.blocked && !reserved.has(cellKey(wantCell.col, wantCell.row))) {
        placed = wantCell;
      } else {
        const anchorX = wantCell?.cx ?? target.cx + dCol * grid.cellW;
        const anchorY = wantCell?.cy ?? target.cy + dRow * grid.cellH;
        for (const cell of cellsByDistance(grid, anchorX, anchorY)) {
          if (cell.blocked) continue;
          if (reserved.has(cellKey(cell.col, cell.row))) continue;
          placed = cell;
          break;
        }
      }

      if (placed) {
        reserved.add(cellKey(placed.col, placed.row));
        this.userSlots.set(id, { col: placed.col, row: placed.row });
        this.userPlacedCards.add(id);
      }
    }
  }

  commitStackDrop(draggedIds: string[], targetId: string): void {
    for (const id of draggedIds) {
      if (id === targetId) continue;
      if (this.uiParent.get(targetId) === id) {
        this.uiParent.delete(targetId);
        this.overflowChildren.delete(targetId);
      }
      this.uiParent.set(id, targetId);
      this.overflowChildren.delete(id);
      this.userSlots.delete(id);
      this.userPlacedCards.delete(id);
    }
  }

  snapshotCurrentPositions(): Map<string, Point> {
    const positions = new Map<string, Point>();
    for (const [id, entry] of this.entries) {
      positions.set(id, { x: entry.sprite.x, y: entry.sprite.y });
    }
    return positions;
  }

  hideGridSkeleton(): void {
    this.lastDropDrawKey = "";
    if (this.skeletonDebug) {
      this.refreshSkeletonDebug();
      return;
    }
    this.gridSkeletonGfx.visible = false;
    this.gridSkeletonGfx.clear();
  }

  /** Dev toggle: keep every grid cell's card skeleton drawn for this region,
   *  not just during a drag, so the locked rows are visible for all players. */
  setSkeletonDebug(on: boolean): void {
    if (this.skeletonDebug === on) return;
    this.skeletonDebug = on;
    this.refreshSkeletonDebug();
  }

  private refreshSkeletonDebug(): void {
    if (this.skeletonDebug) this.drawGridSkeleton(new Set(), null, null);
    else {
      this.gridSkeletonGfx.visible = false;
      this.gridSkeletonGfx.clear();
    }
    this.drawAttackRowDebug();
  }

  /** Dev toggle: outline this region's reserved combat-row band (the attack
   *  area) even when no attack is happening, for every player. */
  setAttackRowDebug(on: boolean): void {
    if (this.attackRowDebug === on) return;
    this.attackRowDebug = on;
    this.drawAttackRowDebug();
  }

  private drawAttackRowDebug(): void {
    const gfx = this.attackRowDebugGfx;
    gfx.clear();
    if (!this.attackRowDebug && !this.skeletonDebug) {
      gfx.visible = false;
      return;
    }
    const halfH = (this.cardHeight() * this.cardScale) / 2;
    const mat = this.playmatRect();
    const stripLeft = mat.x;
    const stripW = mat.width;
    const stripTop = this.frontEdgeY() - halfH - COMBAT_ROW_PAD_Y;
    const stripH = halfH * 2 + COMBAT_ROW_PAD_Y * 2;
    const red = hexToNum(this.host.getTheme().gameTheme.pt.lethal);
    gfx.roundRect(stripLeft, stripTop, stripW, stripH, 10);
    gfx.fill({ color: red, alpha: 0.12 });
    gfx.roundRect(stripLeft, stripTop, stripW, stripH, 10);
    gfx.stroke({ color: red, width: 1.5, alpha: 0.7 });
    gfx.visible = true;
  }

  private drawInvalidDropMarker(
    gfx: Graphics,
    centerX: number,
    centerY: number,
    cardW: number,
    cardH: number,
  ): void {
    const color = hexToNum(this.host.getTheme().gameTheme.pt.lethal);
    const x = centerX - cardW / 2;
    const y = centerY - cardH / 2;
    const inset = Math.min(GAP * 2, cardW / 4, cardH / 4);
    gfx.roundRect(x, y, cardW, cardH, CARD_RADIUS);
    gfx.fill({ color, alpha: GRID_SKELETON_FILL_ALPHA * 4 });
    gfx.roundRect(x, y, cardW, cardH, CARD_RADIUS);
    gfx.stroke({ color, width: 3, alpha: GRID_SKELETON_HOVER_ALPHA });
    gfx.moveTo(x + inset, y + inset);
    gfx.lineTo(x + cardW - inset, y + cardH - inset);
    gfx.moveTo(x + cardW - inset, y + inset);
    gfx.lineTo(x + inset, y + cardH - inset);
    gfx.stroke({ color, width: 3, alpha: GRID_SKELETON_HOVER_ALPHA });
  }

  drawGridSkeleton(
    draggingIds: Set<string>,
    hoveredCell: GridCell | null,
    stackTargetId: string | null,
    invalidDropPoint: ScreenPos | null = null,
  ): void {
    const gfx = this.gridSkeletonGfx;
    gfx.clear();
    if (!this.gridInfo || (draggingIds.size === 0 && !this.skeletonDebug)) {
      gfx.visible = false;
      return;
    }
    const grid = this.gridInfo;
    const theme = this.host.getTheme();
    const color = hexToNum(theme.gameTheme.activeAction.active);
    const blockedColor = hexToNum(theme.gameTheme.pt.lethal);
    const stackColor = hexToNum(theme.gameTheme.targeting.friendly);
    const occupied = new Map<string, string>();
    for (const [id, pos] of this.gridTargets) {
      if (draggingIds.has(id)) continue;
      const c = cellFromPoint(grid, pos.x, pos.y);
      if (c) occupied.set(cellKey(c.col, c.row), id);
    }
    const hoveredKey = hoveredCell ? cellKey(hoveredCell.col, hoveredCell.row) : null;
    let stackKey: string | null = null;
    if (stackTargetId !== null) {
      const pos = this.gridTargets.get(stackTargetId);
      const c = pos ? cellFromPoint(grid, pos.x, pos.y) : null;
      stackKey = c ? cellKey(c.col, c.row) : null;
    }

    for (const cell of grid.cells) {
      if (cell.blocked) continue;
      const key = cellKey(cell.col, cell.row);
      const isStack = key === stackKey;
      const isHover = key === hoveredKey && !isStack;
      const isOccupied = occupied.has(key) && !isStack;
      const { stroke: baseStroke, fill: baseFill } = this.presentation.gridSkeletonAlpha();
      const strokeAlpha = isStack
        ? GRID_SKELETON_STACK_ALPHA
        : isHover
          ? GRID_SKELETON_HOVER_ALPHA
          : baseStroke;
      const fillAlpha = isStack
        ? GRID_SKELETON_STACK_FILL_ALPHA
        : isHover
          ? GRID_SKELETON_FILL_ALPHA * 4
          : isOccupied
            ? 0
            : baseFill;
      const cellColor = isStack ? stackColor : color;
      gfx.roundRect(cell.x, cell.y, grid.cardW, grid.cardH, CARD_RADIUS);
      if (fillAlpha > 0) gfx.fill({ color: cellColor, alpha: fillAlpha });
      gfx.stroke({ color: cellColor, width: isStack || isHover ? 2 : 1, alpha: strokeAlpha });
      if (isStack) {
        const offset = GAP / 2;
        gfx.roundRect(cell.x + offset, cell.y - offset, grid.cardW, grid.cardH, CARD_RADIUS);
        gfx.stroke({ color: stackColor, width: 2, alpha: GRID_SKELETON_STACK_ALPHA });
      }
    }
    if (invalidDropPoint) {
      this.drawInvalidDropMarker(
        gfx,
        invalidDropPoint.x,
        invalidDropPoint.y,
        grid.cardW,
        grid.cardH,
      );
    }
    if (this.skeletonDebug) {
      for (const b of this.collectLocalBlockers()) {
        gfx.rect(b.x, b.y, b.width, b.height);
        gfx.fill({ color: blockedColor, alpha: GRID_SKELETON_FILL_ALPHA });
        gfx.rect(b.x, b.y, b.width, b.height);
        gfx.stroke({ color: blockedColor, width: 2, alpha: GRID_SKELETON_STACK_ALPHA });
      }
    }
    gfx.visible = true;
  }

  drawDropGrid(localX: number, localY: number): void {
    const grid = this.freshGrid();
    const hoveredCell = dropCellFromPoint(grid, localX, localY);
    this.lastDropCell = hoveredCell ? { col: hoveredCell.col, row: hoveredCell.row } : null;
    const hoveredKey = hoveredCell ? cellKey(hoveredCell.col, hoveredCell.row) : null;
    const dropKey = hoveredKey
      ? `grid:${grid.cols}x${grid.rows}:${grid.originX}:${grid.originY}:${hoveredKey}`
      : `invalid:${Math.round(localX)},${Math.round(localY)}:${grid.cols}x${grid.rows}`;
    if (dropKey === this.lastDropDrawKey && this.gridSkeletonGfx.visible) return;
    this.lastDropDrawKey = dropKey;
    const color = hexToNum(this.host.getTheme().gameTheme.activeAction.active);
    const gfx = this.gridSkeletonGfx;
    gfx.clear();

    for (const cell of grid.cells) {
      if (cell.blocked) continue;
      const key = cellKey(cell.col, cell.row);
      const isHover = key === hoveredKey;
      const { stroke: baseStroke, fill: baseFill } = this.presentation.gridSkeletonAlpha();
      gfx.roundRect(cell.x, cell.y, grid.cardW, grid.cardH, CARD_RADIUS);
      gfx.fill({
        color,
        alpha: isHover ? GRID_SKELETON_FILL_ALPHA * 5 : baseFill,
      });
      gfx.stroke({
        color,
        width: isHover ? 2 : 1,
        alpha: isHover ? GRID_SKELETON_HOVER_ALPHA : baseStroke,
      });
    }
    if (!hoveredCell) {
      this.drawInvalidDropMarker(gfx, localX, localY, grid.cardW, grid.cardH);
    }
    gfx.visible = true;
  }

  drawDropField(): void {
    // Instants/sorceries go to the stack, not a cell — no drop slot to capture.
    this.lastDropCell = null;
    const zone = this.playArea();
    const color = hexToNum(this.host.getTheme().gameTheme.targeting.friendly);
    const dropKey = `field:${zone.x}:${zone.y}:${zone.width}:${zone.height}:${color}`;
    if (dropKey === this.lastDropDrawKey && this.gridSkeletonGfx.visible) return;
    this.lastDropDrawKey = dropKey;
    const pad = GAP * 2;
    const gfx = this.gridSkeletonGfx;
    gfx.clear();
    gfx.roundRect(
      zone.x + pad,
      zone.y + pad,
      zone.width - pad * 2,
      zone.height - pad * 2,
      TABLE_RADIUS,
    );
    gfx.fill({ color, alpha: GRID_SKELETON_FILL_ALPHA * 4 });
    gfx.stroke({ color, width: 3, alpha: GRID_SKELETON_HOVER_ALPHA });
    gfx.visible = true;
  }

  destroy(): void {
    for (const entry of this.entries.values()) {
      gsap.killTweensOf(entry.pose);
      entry.sprite.parent?.removeChild(entry.sprite);
      safeDestroy(entry.sprite);
    }
    this.playmat.destroy();
    this.zoneTiles.destroy();
    this.container.destroy({ children: true });
    this.entries.clear();
  }
}
