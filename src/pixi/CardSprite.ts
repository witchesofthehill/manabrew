import { UI_FONT_FAMILY } from "@/themes/typography";
import {
  Container,
  Sprite,
  Texture,
  Graphics,
  GraphicsContext,
  Text,
  TextStyle,
  FillGradient,
  Rectangle,
  ColorMatrixFilter,
  type DestroyOptions,
} from "pixi.js";
import type { CardDto } from "@/protocol/game";
import type { HandActionOption } from "@/stores/useGameUIStore";
import { deriveCardRailState, type CardRailState } from "@/components/game/cardRailState";
import {
  cardTypeLine,
  counterColorKey,
  counterIconName,
  ROOM_DOOR_BOUNDS,
  roomDoorState,
} from "@/components/game/cardPresentation";
import { CARD_W, CARD_H, CARD_RADIUS } from "@/components/game/game.constants";
import { deriveCardChoiceIndicators } from "@/components/game/game.utils";
import { isHorizontalGameCard } from "@/lib/horizontalGameCard";
import { gameCardFaceIndex } from "@/lib/gameCard";
import type { Theme } from "@/hooks/useTheme";
import { cardFrameTintHex, withAlpha } from "@/themes/gameTheme";
import { getTheme } from "@/hooks/useTheme";
import { hexToNum } from "./colorUtils";
import { CardPlaceholder } from "./CardPlaceholder";
import { DOOMED_FILL_ALPHA } from "./constants";
import { PulseRing } from "./effects/PulseRing";
import { CardFoil } from "./effects/CardFoil";
import { CardLiveHighlight } from "./effects/CardLiveHighlight";
import { peekCard, peekCardTexture, useScryfallStore } from "@/stores/useScryfallStore";
import { isEtchedOnlyPrinting } from "@/lib/cardFinish";
import { isRealisticOnlySet } from "@/lib/cardLayout";
import { useGameStore } from "@/stores/useGameStore";
import { usePreferencesStore, type BattlefieldCardStyle } from "@/stores/usePreferencesStore";
import { battlefieldKeywords } from "@/lib/battlefieldKeywords";
import { applyManaSymbol, parseManaCost } from "./manaSymbols";
import { asGameDeckCard } from "@/lib/decks";
import { cardRenderInputKey, peekAnyRenderedCard, renderCard } from "@/lib/cardRenderer";
import {
  releaseCardRaster,
  selectCardRenderTier,
  type CardRenderTier,
} from "@/lib/cardRenderTypes";
import { createGeneratedCardTexture, getGeneratedCardArtWindows } from "./generatedCardTexture";
import { writeCardTextureUvs } from "./cardTextureUvs";
import { loadCardBack, peekCardBack } from "./cardBackTexture";
import { DEBUG_KEYWORD_CARD_ID, useGameDevStore } from "@/stores/useGameDevStore";
import { applyIcon } from "./panelIcons";
import { isCoarsePointer } from "@/lib/responsive";
import { type OneShot, oneShot, oneShotProgress, pulse } from "./effects/animation";

import { gsap } from "./effects/gsap";
import { bump } from "./effects/easing";

const STACK_BADGE_TOUCH_PAD = 14;
import { animationsEnabled } from "./effects/enabled";
import {
  CARD_SHADOW,
  DAMAGE_HIT,
  EDGE_GLOW,
  IGNORED_CARD,
  PULSE_RING,
  STAT_POP,
  SUMMONING_FILTER,
} from "./effects/config";
import { HandRulesCardFace } from "./cardPreview/HandRulesCardFace";
import { rulesCardRadius } from "./cardPreview/rulesPreviewFrame";
import { HandCardControls, type HandCardControlsSpec } from "./HandCardControls";
import { PreviewFlipAnimation } from "@/pixi/cardPreview/PreviewFlipAnimation";
let activeTheme: Theme = getTheme();
const TINTED_TEXT_STYLES: TextStyle[] = [];
const SHADOW_CONTEXTS: { width: number; height: number; context: GraphicsContext }[] = [];
const NO_FOIL_EXCLUSIONS = [] as const;
const PLACEHOLDER_GRACE_MS = 300;

function drawShadowContext(context: GraphicsContext, width: number, height: number): void {
  context.clear();
  const color = hexToNum(activeTheme.gameTheme.canvas.shadow);
  for (let layer = CARD_SHADOW.layers; layer > 0; layer--) {
    const spread = (layer / CARD_SHADOW.layers) * CARD_SHADOW.spreadPx;
    const alpha = (CARD_SHADOW.layerAlpha * (CARD_SHADOW.layers - layer + 1)) / CARD_SHADOW.layers;
    context
      .roundRect(-spread, -spread, width + spread * 2, height + spread * 2, CARD_RADIUS + spread)
      .fill({ color, alpha });
  }
}

function shadowContext(width: number, height: number): GraphicsContext {
  const cached = SHADOW_CONTEXTS.find((entry) => entry.width === width && entry.height === height);
  if (cached) return cached.context;
  const context = new GraphicsContext();
  drawShadowContext(context, width, height);
  SHADOW_CONTEXTS.push({ width, height, context });
  return context;
}

export function setCardSpriteTheme(theme: Theme): void {
  const shadowChanged = activeTheme.gameTheme.canvas.shadow !== theme.gameTheme.canvas.shadow;
  activeTheme = theme;
  for (const style of TINTED_TEXT_STYLES) {
    style.fill = theme.gameTheme.textOnTinted;
  }
  updateFoilTheme(theme);
  if (shadowChanged) {
    for (const { context, width, height } of SHADOW_CONTEXTS) {
      drawShadowContext(context, width, height);
    }
  }
  CardSprite.refreshTheme();
}
export function isRealisticOnlyCard(card: CardDto): boolean {
  return isRealisticOnlySet(card.identity.setCode);
}
let activeStyle: BattlefieldCardStyle = usePreferencesStore.getState().battlefieldCardStyle;
export function setCardSpriteStyle(style: BattlefieldCardStyle): void {
  activeStyle = style;
}
let activeHoverDebug = false;
export function setCardSpriteHoverDebug(on: boolean): void {
  activeHoverDebug = on;
}
function registerTintedTextStyle(style: TextStyle): TextStyle {
  TINTED_TEXT_STYLES.push(style);
  return style;
}
const TEXT_RASTER_RESOLUTION = 3;
function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
const tintedTextFill = (): string => activeTheme.gameTheme.textOnTinted;
const PT_STYLE = registerTintedTextStyle(
  new TextStyle({
    fontFamily: UI_FONT_FAMILY,
    fontSize: 10,
    fontWeight: "bold",
    fill: tintedTextFill(),
  }),
);
const BADGE_STYLE = registerTintedTextStyle(
  new TextStyle({
    fontFamily: UI_FONT_FAMILY,
    fontSize: 6,
    fontWeight: "bold",
    fill: tintedTextFill(),
  }),
);
const COUNTER_STYLE = registerTintedTextStyle(
  new TextStyle({
    fontFamily: UI_FONT_FAMILY,
    fontSize: 8,
    fontWeight: "bold",
    fill: tintedTextFill(),
  }),
);
// Not registered as a tinted style: the frame text color is contrast-aware
// (dark on light tint bars, light on the dark art scrim) and set per-card in
// `renderFrame`, so each frame Text gets its own cloned style instance.
const FRAME_NAME_STYLE = new TextStyle({
  fontFamily: UI_FONT_FAMILY,
  fontSize: 7,
  fontWeight: "600",
  fill: tintedTextFill(),
  wordWrap: true,
  wordWrapWidth: CARD_W - 6,
  lineHeight: 8,
});
const FRAME_TYPE_STYLE = new TextStyle({
  fontFamily: UI_FONT_FAMILY,
  fontSize: 5.5,
  fill: tintedTextFill(),
  wordWrap: true,
  wordWrapWidth: CARD_W - 6,
  lineHeight: 6.5,
});
const FOIL_STAR_STYLE = new TextStyle({
  fontFamily: UI_FONT_FAMILY,
  fontSize: 10,
  fontWeight: "bold",
  fill: activeTheme.gameTheme.rarity.rare,
});

const FOIL_CONTEXTS: { width: number; height: number; context: GraphicsContext }[] = [];

function drawFoilContext(
  context: GraphicsContext,
  width: number,
  height: number,
  theme: Theme,
): void {
  context.clear();
  context.roundRect(1, 1, width - 2, height - 2, CARD_RADIUS - 1);
  context.stroke({ color: hexToNum(theme.gameTheme.rarity.rare), width: 1.5, alpha: 0.85 });
}

function foilContext(width: number, height: number): GraphicsContext {
  const cached = FOIL_CONTEXTS.find((entry) => entry.width === width && entry.height === height);
  if (cached) return cached.context;
  const context = new GraphicsContext();
  drawFoilContext(context, width, height, activeTheme);
  FOIL_CONTEXTS.push({ width, height, context });
  return context;
}

function updateFoilTheme(theme: Theme): void {
  FOIL_STAR_STYLE.fill = theme.gameTheme.rarity.rare;
  for (const { context, width, height } of FOIL_CONTEXTS) {
    drawFoilContext(context, width, height, theme);
  }
}

const RING_INSET = 2;
const CHIP_RADIUS = 3;
const COUNTER_HEIGHT = 16;
const COUNTER_RADIUS = 8;
const KEYWORD_ROW_H = 12;
const MANA_PIP_SIZE = 9;
const MAX_VISIBLE_KEYWORDS = 4;
const RAIL_ANIM_MS = 0.3;
const RAIL_W = 15;
const RAIL_RIGHT = 3;
const RAIL_TOP_FRAC = 0.14;
const RAIL_BOTTOM_FRAC = 0.09;
const RAIL_MARKER_R = 5;
const KEYWORD_LABEL_MAX_LEN = 14;
function truncateChipLabel(text: string): string {
  if (text.length <= KEYWORD_LABEL_MAX_LEN) return text;
  return `${text.slice(0, KEYWORD_LABEL_MAX_LEN - 1)}…`;
}
const KEYWORD_CHIP_STYLE = registerTintedTextStyle(
  new TextStyle({
    fontFamily: UI_FONT_FAMILY,
    fontSize: 7,
    fontWeight: "bold",
    fill: tintedTextFill(),
  }),
);
const RAIL_LABEL_STYLE = registerTintedTextStyle(
  new TextStyle({
    fontFamily: UI_FONT_FAMILY,
    fontSize: 6,
    fontWeight: "700",
    fill: tintedTextFill(),
  }),
);
const BADGE_TITLE_BAND_FRAC = 0.1;
const PRINTED_ART_TOP_FRAC = 0.12;
const MAX_VISIBLE_COUNTERS = 4;

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sameCounters(left: Record<string, number>, right: Record<string, number>): boolean {
  if (left === right) return true;
  let leftCount = 0;
  let rightCount = 0;
  for (const key in left) {
    leftCount++;
    if (left[key] !== right[key]) return false;
  }
  for (const _key in right) rightCount++;
  return leftCount === rightCount;
}

type CardStatusKey = keyof Theme["gameTheme"]["cardStatus"];
interface BadgeRule {
  label: string;
  test: (card: CardDto) => boolean;
  colorKey: CardStatusKey;
}
const BADGE_RULES: BadgeRule[] = [
  {
    label: `MORPH`,
    test: (c) => !!c.isFaceDown,
    colorKey: "morph",
  },
  {
    label: `EXERTED`,
    test: (c) => !!c.exerted,
    colorKey: "exerted",
  },
  {
    label: `BESTOW`,
    test: (c) => !!c.isBestowed,
    colorKey: "bestow",
  },
  {
    label: `TRANSFORMED`,
    test: (c) => !!c.isTransformed,
    colorKey: "transformed",
  },
  {
    label: `PLOTTED`,
    test: (c) => !!c.isPlotted,
    colorKey: "plotted",
  },
  {
    label: `MADNESS`,
    test: (c) => !!c.isMadnessExiled,
    colorKey: "madness",
  },
  {
    label: `WARPED`,
    test: (c) => !!c.isWarpExiled,
    colorKey: "warped",
  },
  {
    label: `COPY`,
    test: (c) => !!c.isCopy,
    colorKey: "copy",
  },
  {
    label: `TOKEN`,
    test: (c) => !!c.identity.isToken,
    colorKey: "token",
  },
];

function badgeRule(card: CardDto): BadgeRule | undefined {
  return BADGE_RULES.find((rule) => rule.test(card));
}

function badgeColor(key: CardStatusKey): number {
  return hexToNum(activeTheme.gameTheme.cardStatus[key]);
}
function getCounterColor(type: string): number {
  return hexToNum(activeTheme.gameTheme.counter[counterColorKey(type)]);
}
const parseStat = (value: string | null | undefined): number => {
  if (!value) return 0;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? 0 : n;
};
const resolvePTBgColor = (card: CardDto): number => {
  const pt = activeTheme.gameTheme.pt;
  const toughness = parseStat(card.toughness);
  if (card.damage != null && card.damage >= toughness) return hexToNum(pt.lethal);
  if (card.basePower == null) return hexToNum(pt.neutral);
  const curP = parseStat(card.power);
  const curT = toughness;
  const buffed = curP > card.basePower || curT > (card.baseToughness ?? 0);
  const debuffed = curP < card.basePower || curT < (card.baseToughness ?? 0);
  if (buffed) return hexToNum(pt.buffed);
  if (debuffed) return hexToNum(pt.debuffed);
  return hexToNum(pt.neutral);
};

export interface CardSpriteInitialOptions {
  handRulesView?: boolean;
  handRulesScale?: number;
  previewFace?: 0 | 1 | null;
  onVisualChange?: () => void;
  graceVisual?: "hide" | "cardBack";
}

export class CardSprite extends Container {
  private static readonly instances = new Set<CardSprite>();
  private static unsubscribeLocale: (() => void) | null = null;

  static refreshTheme(): void {
    for (const sprite of CardSprite.instances) sprite.redrawTheme();
  }

  card: CardDto;

  private shadowGfx: Graphics;
  private elevation = 0;
  private imageSpr: Sprite;
  private imageMask: Graphics;
  private frameContainer: Container;
  private frameMask: Graphics;
  private frameGfx: Graphics;
  private frameNameText: Text;
  private frameTypeText: Text;
  private frameScrimGrad: FillGradient | null = null;
  private frameScrimKey = "";
  private sickFilter: ColorMatrixFilter | null = null;
  private lastFilterKey = "";
  private ignored = false;
  private frameTypeBandH = 0;
  private frameNameBandH = 0;
  private frameCounterReserve = 0;
  private manaContainer: Container;
  private doomedGfx: Graphics;
  private edgeGlowGfx: Graphics;
  private edgeGlowMask: Graphics;
  private glowPulsing = false;
  private hitFlashGfx: Graphics;
  private statPopFx: OneShot | null = null;
  private counterPopFx: OneShot | null = null;
  private hitFlashFx: OneShot | null = null;
  /** Squash multiplier driven by GSAP (entrance stomp); the region multiplies
   *  it into the base/hover scale each frame so the two don't fight. */
  readonly fxScale = { x: 1, y: 1 };
  private ringGfx: Graphics;
  private hitPad = 0;
  private chromeScale = 1;
  private lastRing: {
    color: number;
    alpha: number;
  } | null = null;
  private playableRingColor: number | null = null;
  private lastOwnerRing: number | null = null;
  private pulseRing = new PulseRing();
  private promptReferenceGfx = new Graphics();
  private promptReferenceColor: number | null = null;
  private ownerRingGfx: Graphics;
  private contentContainer: Container;
  private printedFaceContainer: Container;
  private printedChromeContainer: Container;
  private readonly roomDoorsGfx = new Graphics();
  private roomDoorsState = -1;
  private ptContainer: Container;
  private ptBg: Graphics;
  private ptText: Text;
  private damageGfx: Graphics;
  private badgeContainer: Container;
  private badgeBg: Graphics;
  private badgeText: Text;
  private choiceContainer: Container;
  private lastChoiceSignature: string | null = null;
  private railContainer: Container;
  private railBgGfx: Graphics;
  private railTrackGfx: Graphics;
  private railMarkerGfx: Graphics;
  private railLabels: Text[];
  private railState: CardRailState | null = null;
  private railNotchYs: number[] = [];
  private railTrackX = 0;
  private railRendered = false;
  private counterContainer: Container;
  private keywordsContainer: Container;
  private placeholder: CardPlaceholder;
  private foilRing: Graphics;
  private foilStar: Text;
  private readonly foilSheen: CardFoil;
  private readonly liveHighlight: CardLiveHighlight;
  private readonly foilUvs = new Float32Array(8);
  private readonly foilSurface = new Rectangle();
  private ringBearerGfx: Graphics;
  private ringBearerIcon: Sprite;
  private mustAttackGfx: Graphics;
  private mustAttackIcon: Sprite;
  private mustAttackActive = false;
  private stackCountContainer: Container;
  private stackCountBg: Graphics;
  private stackCountText: Text;
  private orderBadgeContainer: Container;
  private orderBadgeBg: Graphics;
  private orderBadgeText: Text;
  private etbGlow: Graphics;
  private hoverDebugGfx: Graphics;
  private _imageLoaded = false;
  private _imageSettled = false;
  private readonly isBattlefield: boolean;
  private compactSquare = false;
  private readonly showsBattlefieldRail: boolean;
  private cw: number;
  private ch: number;
  onReorient?: () => void;
  onVisualChange?: () => void;
  private previewFace: 0 | 1 | null = null;
  private loadGeneration = 0;
  private imageAbort: AbortController | null = null;
  private imageRequestKey: string | null = null;
  private renderTier: CardRenderTier | undefined;
  private lastSyncedRasterScale = -1;
  private lastSyncedFlipping = false;
  private ownedImageTexture: Texture | null = null;
  private imageIsArtwork = false;
  private readonly kind: "battlefield" | "hand" | "zone";
  private handRulesFace: HandRulesCardFace | null = null;
  private handRulesView = false;
  private handRulesScreenScale = 1;
  private readonly graceVisual: "hide" | "cardBack";
  private graceBackSpr: Sprite | null = null;
  private graceBackFallbackGfx: Graphics | null = null;
  private everLoaded = false;
  private placeholderGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private placeholderGraceActive = false;
  private placeholderGraceElapsed = false;
  private handRulesInteractive = true;
  private handRulesActions: HandActionOption[] = [];
  private onSelectHandRulesAction: ((action: HandActionOption) => void) | null = null;
  private handRulesHighlight = "";
  private handControls: HandCardControls | null = null;
  private handControlsSpec: HandCardControlsSpec | null = null;
  private previewFlipGeneration = 0;
  private previewFlipPhase: "idle" | "closing" | "waiting" = "idle";
  private requestedFace: 0 | 1 | null = null;
  private requestedRulesView = false;
  private previewOrientationCommit: (() => void) | null = null;
  private readonly previewFlip = new PreviewFlipAnimation(
    (scale) => {
      this.contentContainer.scale.x = scale;
      this.contentContainer.x = (this.cw * (1 - scale)) / 2;
      this.onVisualChange?.();
    },
    () => this.previewPresentationReady,
  );
  constructor(
    card: CardDto,
    kind: "battlefield" | "hand" | "zone" = "battlefield",
    initial?: CardSpriteInitialOptions,
  ) {
    super();
    this.card = card;
    this.kind = kind;
    this.isBattlefield = kind !== "hand";
    this.showsBattlefieldRail = kind === "battlefield";
    this.graceVisual = initial?.graceVisual ?? "hide";
    if (initial?.previewFace !== undefined) this.previewFace = initial.previewFace;
    if (initial?.handRulesScale != null) this.handRulesScreenScale = initial.handRulesScale;
    if (initial?.onVisualChange) this.onVisualChange = initial.onVisualChange;
    const { width, height } = this.displayDimensions();
    this.cw = width;
    this.ch = height;
    this.eventMode = "static";
    this.syncRasterHook();
    this.cursor = "pointer";

    this.shadowGfx = new Graphics({ context: shadowContext(this.cw, this.ch) });
    this.shadowGfx.eventMode = "none";
    this.shadowGfx.visible = this.isBattlefield;
    this.addChild(this.shadowGfx);
    this.updateShadow();

    this.ownerRingGfx = new Graphics();
    this.addChild(this.ownerRingGfx);
    this.ringGfx = new Graphics();
    this.addChild(this.ringGfx);
    this.addChild(this.pulseRing.gfx);
    this.promptReferenceGfx.eventMode = "none";
    this.addChild(this.promptReferenceGfx);

    this.contentContainer = new Container();
    this.printedFaceContainer = new Container();
    this.printedChromeContainer = new Container();
    this.contentContainer.addChild(this.printedFaceContainer);
    this.addChild(this.contentContainer);
    this.placeholder = new CardPlaceholder(activeTheme);
    this.printedFaceContainer.addChild(this.placeholder);
    this.imageMask = new Graphics();
    this.imageMask.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS);
    this.imageMask.fill(hexToNum(activeTheme.gameTheme.canvas.neutral));
    this.imageMask.visible = false;
    this.printedFaceContainer.addChild(this.imageMask);
    this.imageSpr = new Sprite(Texture.EMPTY);
    this.imageSpr.setSize(this.cw, this.ch);
    this.printedFaceContainer.addChild(this.imageSpr);
    this.liveHighlight = new CardLiveHighlight(() => this.onVisualChange?.());
    this.fitImageToSlot();
    this.frameContainer = new Container();
    this.frameContainer.visible = false;
    this.frameMask = new Graphics();
    this.frameMask.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS);
    this.frameMask.fill(hexToNum(activeTheme.gameTheme.canvas.neutral));
    this.frameContainer.addChild(this.frameMask);
    this.frameContainer.mask = this.frameMask;
    this.frameGfx = new Graphics();
    this.frameContainer.addChild(this.frameGfx);
    this.frameNameText = new Text({ text: "", style: FRAME_NAME_STYLE.clone() });
    this.frameNameText.resolution = TEXT_RASTER_RESOLUTION;
    this.frameTypeText = new Text({ text: "", style: FRAME_TYPE_STYLE.clone() });
    this.frameTypeText.resolution = TEXT_RASTER_RESOLUTION;
    this.frameContainer.addChild(this.frameNameText);
    this.frameContainer.addChild(this.frameTypeText);
    this.addChild(this.frameContainer);
    this.manaContainer = new Container();
    this.addChild(this.manaContainer);
    this.doomedGfx = new Graphics();
    this.doomedGfx.visible = false;
    this.addChild(this.doomedGfx);
    this.damageGfx = new Graphics();
    this.damageGfx.visible = false;
    this.addChild(this.damageGfx);
    this.hitFlashGfx = new Graphics();
    this.hitFlashGfx.visible = false;
    this.addChild(this.hitFlashGfx);
    this.edgeGlowMask = new Graphics();
    this.edgeGlowMask
      .roundRect(0, 0, this.cw, this.ch, CARD_RADIUS)
      .fill(hexToNum(activeTheme.gameTheme.canvas.neutral));
    this.edgeGlowMask.visible = false;
    this.addChild(this.edgeGlowMask);
    this.edgeGlowGfx = new Graphics();
    this.edgeGlowGfx.visible = false;
    this.edgeGlowGfx.mask = this.edgeGlowMask;
    this.addChild(this.edgeGlowGfx);
    this.badgeContainer = new Container();
    this.badgeBg = new Graphics();
    this.badgeText = new Text({ text: "", style: BADGE_STYLE });
    this.badgeText.resolution = TEXT_RASTER_RESOLUTION;
    this.badgeContainer.addChild(this.badgeBg);
    this.badgeContainer.addChild(this.badgeText);
    this.badgeContainer.visible = false;
    this.addChild(this.badgeContainer);
    this.choiceContainer = new Container();
    this.choiceContainer.visible = false;
    this.addChild(this.choiceContainer);
    this.railContainer = new Container();
    this.railContainer.visible = false;
    this.railBgGfx = new Graphics();
    this.railTrackGfx = new Graphics();
    this.railMarkerGfx = new Graphics();
    this.railContainer.addChild(this.railBgGfx);
    this.railContainer.addChild(this.railTrackGfx);
    this.railContainer.addChild(this.railMarkerGfx);
    this.railLabels = [];
    this.addChild(this.railContainer);
    this.counterContainer = new Container();
    this.addChild(this.counterContainer);
    this.keywordsContainer = new Container();
    this.addChild(this.keywordsContainer);
    this.ptContainer = new Container();
    this.ptBg = new Graphics();
    this.ptText = new Text({ text: "", style: PT_STYLE });
    this.ptText.resolution = TEXT_RASTER_RESOLUTION;
    this.ptContainer.addChild(this.ptBg);
    this.ptContainer.addChild(this.ptText);
    this.ptContainer.visible = false;
    this.addChild(this.ptContainer);

    this.foilRing = new Graphics({ context: foilContext(this.cw, this.ch) });
    this.foilRing.visible = false;
    this.addChild(this.foilRing);
    this.foilStar = new Text({ text: "✦", style: FOIL_STAR_STYLE });
    this.foilStar.resolution = TEXT_RASTER_RESOLUTION;
    this.foilStar.anchor.set(1, 0);
    this.foilStar.x = this.cw - 3;
    this.foilStar.y = 2;
    this.foilStar.visible = false;
    this.addChild(this.foilStar);
    this.ringBearerGfx = new Graphics();
    this.ringBearerGfx.visible = false;
    this.addChild(this.ringBearerGfx);
    this.ringBearerIcon = new Sprite(Texture.EMPTY);
    this.ringBearerIcon.anchor.set(0.5, 0.5);
    this.ringBearerIcon.visible = false;
    this.addChild(this.ringBearerIcon);
    this.mustAttackGfx = new Graphics();
    this.mustAttackGfx.visible = false;
    this.addChild(this.mustAttackGfx);
    this.mustAttackIcon = new Sprite(Texture.EMPTY);
    this.mustAttackIcon.anchor.set(0.5, 0.5);
    this.mustAttackIcon.visible = false;
    this.addChild(this.mustAttackIcon);
    this.stackCountContainer = new Container();
    this.stackCountBg = new Graphics();
    this.stackCountText = new Text({ text: "", style: COUNTER_STYLE });
    this.stackCountText.resolution = TEXT_RASTER_RESOLUTION;
    this.stackCountContainer.addChild(this.stackCountBg);
    this.stackCountContainer.addChild(this.stackCountText);
    this.stackCountContainer.visible = false;
    this.stackCountContainer.on("pointerdown", (e) => {
      if (this.stackBadgeTap) e.stopPropagation();
    });
    this.stackCountContainer.on("pointertap", (e) => {
      if (!this.stackBadgeTap) return;
      e.stopPropagation();
      this.stackBadgeTap();
    });
    this.addChild(this.stackCountContainer);
    this.orderBadgeContainer = new Container();
    this.orderBadgeBg = new Graphics();
    this.orderBadgeText = new Text({ text: "", style: COUNTER_STYLE });
    this.orderBadgeText.resolution = TEXT_RASTER_RESOLUTION;
    this.orderBadgeContainer.addChild(this.orderBadgeBg);
    this.orderBadgeContainer.addChild(this.orderBadgeText);
    this.orderBadgeContainer.visible = false;
    this.addChild(this.orderBadgeContainer);
    this.etbGlow = new Graphics();
    this.etbGlow.visible = false;
    this.addChild(this.etbGlow);
    this.hoverDebugGfx = new Graphics();
    this.hoverDebugGfx.eventMode = "none";
    this.addChild(this.hoverDebugGfx);
    this.redrawHoverDebug();
    this.hitArea = {
      contains: (x: number, y: number) =>
        x >= -this.hitPad &&
        x <= this.cw + this.hitPad &&
        y >= -this.hitPad &&
        y <= this.ch + this.hitPad,
    };

    for (const child of [...this.children]) {
      if (
        child !== this.shadowGfx &&
        child !== this.ringGfx &&
        child !== this.pulseRing.gfx &&
        child !== this.promptReferenceGfx &&
        child !== this.contentContainer &&
        child !== this.edgeGlowMask &&
        child !== this.edgeGlowGfx
      ) {
        this.printedChromeContainer.addChild(child);
      }
    }
    this.roomDoorsGfx.eventMode = "none";
    this.roomDoorsGfx.visible = false;
    this.foilSheen = new CardFoil(() => this.onVisualChange?.());
    this.contentContainer.addChild(this.foilSheen);
    this.contentContainer.addChild(this.roomDoorsGfx);
    this.contentContainer.addChild(this.printedChromeContainer);
    this.contentContainer.addChild(this.liveHighlight);
    this.addChild(this.edgeGlowMask);
    this.addChild(this.edgeGlowGfx);
    this.addChild(this.pulseRing.gfx);
    this.pivot.set(this.cw / 2, this.ch / 2);
    CardSprite.instances.add(this);
    if (!CardSprite.unsubscribeLocale) {
      CardSprite.unsubscribeLocale = useScryfallStore.subscribe((state, previous) => {
        if (state.locale === previous.locale) return;
        for (const sprite of CardSprite.instances) void sprite.loadImage();
      });
    }
    this.rebuildDecorations(true);
    if (this.kind === "hand" && initial?.handRulesView && !this.hasHiddenIdentity()) {
      this.setHandRulesView(true);
    } else {
      this.loadImage();
    }
  }
  redrawHoverDebug(): void {
    this.hoverDebugGfx.clear();
    if (!activeHoverDebug || !this.isBattlefield) return;
    this.hoverDebugGfx.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS);
    this.hoverDebugGfx.fill({ color: hexToNum(activeTheme.gameTheme.success), alpha: 0.28 });
  }
  private deckCard(card = this.card) {
    if (card.id === DEBUG_KEYWORD_CARD_ID) {
      const definition = useGameDevStore.getState().debugCardDefinition;
      if (definition) return definition;
    }
    return asGameDeckCard(useGameStore.getState().gameDecks, card);
  }

  private cardStyle(card = this.card): BattlefieldCardStyle {
    return !this.isBattlefield || isRealisticOnlyCard(card) ? "realistic" : activeStyle;
  }

  private hasHiddenIdentity(card = this.card): boolean {
    return (
      card.isFaceDown ||
      !card.identity.name ||
      ("visibility" in card && card.visibility === "hidden")
    );
  }

  private imageKey(card = this.card): string {
    if (this.hasHiddenIdentity(card)) return "hidden";
    const deckCard = this.deckCard(card);
    const faceIndex = this.previewFace ?? gameCardFaceIndex(card, deckCard.layout);
    const style = this.cardStyle(card);
    const tier = this.selectRasterTier();
    return JSON.stringify([
      style,
      tier,
      style !== "realistic" && style !== "art"
        ? cardRenderInputKey({ card, deckCard, faceIndex })
        : [useScryfallStore.getState().locale, deckCard, faceIndex],
    ]);
  }

  private projectedRasterScale(
    scale = Math.max(Math.abs(this.scale.x), Math.abs(this.scale.y)),
  ): number {
    for (let node: Container | null = this.parent; node; node = node.parent) {
      scale *= Math.max(Math.abs(node.scale.x), Math.abs(node.scale.y));
    }
    return scale;
  }

  private selectRasterTier(scale = this.projectedRasterScale()): CardRenderTier {
    return selectCardRenderTier(
      this.cw * scale,
      this.ch * scale,
      Math.min(2, window.devicePixelRatio || 1),
      this.renderTier,
      this.previewFlipPhase !== "idle",
    );
  }

  private syncRasterHook(): void {
    const needed = this.cardStyle() === "frame" || this.handRulesFace != null;
    this.onRender = needed ? () => this.syncRasterTier() : null;
  }

  private syncRasterTier(): void {
    const scale = this.projectedRasterScale();
    const flipping = this.previewFlipPhase !== "idle";
    if (scale === this.lastSyncedRasterScale && flipping === this.lastSyncedFlipping) return;
    this.lastSyncedRasterScale = scale;
    this.lastSyncedFlipping = flipping;
    this.handRulesFace?.setRasterProjection(this.cw * scale, this.ch * scale, flipping);
    const tier = this.selectRasterTier(scale);
    if (tier === this.renderTier) return;
    this.renderTier = tier;
    if (this.cardStyle() === "frame") {
      void this.loadImage();
    }
  }

  private displayDimensions(): { width: number; height: number } {
    if (this.compactSquare && this.kind === "battlefield") {
      return { width: CARD_W, height: CARD_W };
    }
    return this.isHorizontal()
      ? { width: CARD_H, height: CARD_W }
      : { width: CARD_W, height: CARD_H };
  }
  // Scryfall serves horizontal-frame cards as upright 5:7 PNGs — rotate
  // the sprite 90° so the printed art reads in landscape inside the slot.
  private isHorizontal(): boolean {
    const layout = this.deckCard().layout;
    const faceIndex = this.previewFace ?? gameCardFaceIndex(this.card, layout);
    return isHorizontalGameCard(this.card, layout, faceIndex);
  }
  get horizontalFrame(): boolean {
    return this.cw > this.ch;
  }
  setCompactSquare(active: boolean): void {
    const compactSquare = active && this.kind === "battlefield";
    if (compactSquare === this.compactSquare) return;
    this.compactSquare = compactSquare;
    if (!this.reapplyOrientation()) return;
    if (this._imageLoaded) this.fitImageToSlot();
    if (this.mustAttackActive) {
      this.mustAttackActive = false;
      this.setMustAttack(true);
    }
    if (this.doomedGfx.visible) {
      this.doomedGfx.visible = false;
      this.setDoomed(true);
    }
    this.rebuildDecorations(true);
    this.refreshCardRadiusChrome();
    this.redrawHoverDebug();
    if (this.promptReferenceColor != null) this.setPromptReference(this.promptReferenceColor);
    this.onVisualChange?.();
  }

  private reapplyOrientation(): boolean {
    const { width: cw, height: ch } = this.displayDimensions();
    if (cw === this.cw && ch === this.ch) return false;
    this.cw = cw;
    this.ch = ch;
    this.shadowGfx.context = shadowContext(cw, ch);
    this.foilRing.context = foilContext(cw, ch);
    this.updateShadow();
    if (this.placeholder.visible) this.syncPlaceholder();
    const neutral = hexToNum(activeTheme.gameTheme.canvas.neutral);
    for (const mask of [this.imageMask, this.frameMask, this.edgeGlowMask]) {
      mask.clear();
      mask.roundRect(0, 0, cw, ch, CARD_RADIUS).fill(neutral);
    }
    this.foilStar.x = cw - 3;
    this.pivot.set(cw / 2, ch / 2);
    if (this.contentContainer.filterArea) {
      this.contentContainer.filterArea.set(0, 0, cw, ch);
    }
    if (this.promptReferenceColor != null) this.setPromptReference(this.promptReferenceColor);
    this.onReorient?.();
    this.updateHandRulesFace();
    this.updateHandControls();
    return true;
  }
  private fitImageToSlot(): void {
    if (this.imageIsArtwork) {
      this.fitArtCover();
    } else if (this.compactSquare) {
      this.fitPrintedSquare();
    } else if (this.isHorizontal() && this.imageSpr.texture.width < this.imageSpr.texture.height) {
      this.imageSpr.anchor.set(0.5, 0.5);
      this.imageSpr.x = this.cw / 2;
      this.imageSpr.y = this.ch / 2;
      this.imageSpr.rotation = Math.PI / 2;
      this.imageSpr.setSize(this.ch, this.cw);
    } else {
      this.imageSpr.anchor.set(0, 0);
      this.imageSpr.rotation = 0;
      this.imageSpr.x = 0;
      this.imageSpr.y = 0;
      this.imageSpr.setSize(this.cw, this.ch);
    }
    this.liveHighlight.setSource(
      this.hasHiddenIdentity() || this.imageIsArtwork ? null : this.imageSpr,
    );
  }
  private fitPrintedSquare(): void {
    const texture = this.imageSpr.texture;
    if (texture.width === 0 || texture.height === 0) return;
    const horizontal = this.isHorizontal();
    const rotate = horizontal && texture.width < texture.height;
    const sourceW = rotate ? texture.height : texture.width;
    const sourceH = rotate ? texture.width : texture.height;
    const scale = Math.max(this.cw / sourceW, this.ch / sourceH);
    const visualW = sourceW * scale;
    const visualH = sourceH * scale;
    this.imageSpr.anchor.set(0.5, 0.5);
    this.imageSpr.rotation = rotate ? Math.PI / 2 : 0;
    this.imageSpr.x = this.cw / 2;
    this.imageSpr.y = this.ch / 2 + (horizontal ? 0 : Math.max(0, visualH - this.ch) / 2);
    if (rotate) this.imageSpr.setSize(visualH, visualW);
    else this.imageSpr.setSize(visualW, visualH);
  }
  private async loadImage(key = this.imageKey()): Promise<void> {
    const hidden = this.hasHiddenIdentity();
    if (this.handRulesView && !hidden) {
      this.imageAbort?.abort();
      this.imageAbort = null;
      this.imageRequestKey = null;
      this._imageSettled = false;
      this._imageLoaded = false;
      this.imageSpr.texture = Texture.EMPTY;
      this.foilSheen.setTexture(null);
      this.liveHighlight.setSource(null);
      this.ownedImageTexture?.destroy(true);
      this.ownedImageTexture = null;
      this.imageIsArtwork = false;
      this.syncHandFaceVisibility();
      if (this.reapplyOrientation()) this.rebuildDecorations(true);
      return;
    }
    if (key === this.imageRequestKey) return;
    this.imageRequestKey = key;
    const generation = ++this.loadGeneration;
    this.imageAbort?.abort();
    const card = this.card;
    const deckCard = hidden ? undefined : this.deckCard();
    const style = this.cardStyle();
    const custom = style !== "realistic" && !hidden;
    const faceIndex = this.previewFace ?? gameCardFaceIndex(card, deckCard?.layout);
    const tier = this.selectRasterTier();
    this.renderTier = tier;
    if (!hidden && deckCard) {
      if (custom && style === "art") {
        const cached = peekCardTexture(deckCard, "art", faceIndex);
        if (cached) {
          this.imageAbort = null;
          this._imageSettled = true;
          if (this.reapplyOrientation()) this.rebuildDecorations(true);
          this.showImage(cached, false, true);
          return;
        }
      } else if (custom) {
        const cached = peekAnyRenderedCard({ card, deckCard, faceIndex }, { tier });
        if (cached) {
          let cachedTexture: Texture;
          try {
            cachedTexture = createGeneratedCardTexture(cached.raster);
          } finally {
            releaseCardRaster(cached.raster);
          }
          if (cached.exact) {
            this.imageAbort = null;
            this._imageSettled = true;
          }
          if (this.reapplyOrientation()) this.rebuildDecorations(true);
          this.showImage(cachedTexture, true, false);
          if (cached.exact) return;
        }
      } else {
        const cached = peekCardTexture(deckCard, "full", faceIndex);
        if (cached) {
          this.imageAbort = null;
          this._imageSettled = true;
          if (this.reapplyOrientation()) this.rebuildDecorations(true);
          this.showImage(cached, false, false);
          return;
        }
      }
    }
    const controller = new AbortController();
    this.imageAbort = controller;
    this._imageSettled = false;
    if (hidden) {
      this.imageSpr.texture = Texture.EMPTY;
      this.foilSheen.setTexture(null);
      this.liveHighlight.setSource(null);
      this.ownedImageTexture?.destroy(true);
      this.ownedImageTexture = null;
      this.imageIsArtwork = false;
      this._imageLoaded = false;
    }
    this.syncHandFaceVisibility();
    if (this.reapplyOrientation()) this.rebuildDecorations(true);
    let texture: Texture;
    let owned = false;
    let artwork = false;
    try {
      if (hidden) {
        texture = await loadCardBack();
      } else if (custom && style === "art") {
        texture = await useScryfallStore.getState().getCardTexture(deckCard!, "art", faceIndex);
        artwork = true;
      } else if (custom) {
        const raster = await renderCard({ card, deckCard, faceIndex }, controller.signal, { tier });
        try {
          if (this.destroyed || generation !== this.loadGeneration || controller.signal.aborted)
            return;
          texture = createGeneratedCardTexture(raster);
          owned = true;
        } finally {
          releaseCardRaster(raster);
        }
        if (deckCard?.backFace) {
          void renderCard(
            { card, deckCard, faceIndex: faceIndex === 0 ? 1 : 0 },
            controller.signal,
            { tier, priority: "background" },
          ).then(releaseCardRaster, () => undefined);
        }
      } else {
        texture = await useScryfallStore.getState().getCardTexture(deckCard!, "full", faceIndex);
      }
    } catch (error) {
      if (this.destroyed || generation !== this.loadGeneration) return;
      console.warn(
        custom && style !== "art"
          ? "[pixi] generated card render failed"
          : "[pixi] card image load failed",
        card.identity.name,
        error,
      );
      texture = custom
        ? await useScryfallStore
            .getState()
            .getCardTexture(deckCard!, "full", faceIndex)
            .catch(() => Texture.EMPTY)
        : Texture.EMPTY;
    }
    if (this.destroyed || generation !== this.loadGeneration) {
      if (owned) texture.destroy(true);
      return;
    }
    this._imageSettled = true;
    if (texture === Texture.EMPTY) {
      this.imageRequestKey = null;
      this.imageSpr.texture = Texture.EMPTY;
      this.foilSheen.setTexture(null);
      this.liveHighlight.setSource(null);
      this.ownedImageTexture?.destroy(true);
      this.ownedImageTexture = null;
      this.imageIsArtwork = false;
      this._imageLoaded = false;
      const previousCounterReserve = this.frameCounterReserve;
      this.renderFrame();
      if (this.frameCounterReserve !== previousCounterReserve) this.updateCounters();
      this.syncHandFaceVisibility();
      this.onVisualChange?.();
      this.finishPreviewFlip();
      return;
    }
    this.showImage(texture, owned, artwork);
  }
  private showImage(texture: Texture, owned = false, artwork = false): void {
    const previous = this.ownedImageTexture;
    this.ownedImageTexture = owned ? texture : null;
    this.imageIsArtwork = artwork;
    this.imageSpr.texture = texture;
    this.fitImageToSlot();
    this._imageLoaded = true;
    const previousCounterReserve = this.frameCounterReserve;
    this.renderFrame();
    if (this.frameCounterReserve !== previousCounterReserve) this.updateCounters();
    this.updateMana();
    this.updateRoomDoors();
    this.syncHandFaceVisibility();
    previous?.destroy(true);
    this.onVisualChange?.();
    this.finishPreviewFlip();
  }
  setPreviewFace(face: 0 | 1 | null, animate = true): void {
    if (face === null && animate) {
      this.previewFlipGeneration += 1;
      this.previewFlipPhase = "idle";
      this.previewOrientationCommit = null;
      this.previewFlip.cancel();
    }
    if (this.previewFace === face && this.previewFlipPhase === "idle") return;
    if (animate && face !== null && this.kind === "hand") {
      this.requestPreviewChange(
        face,
        this.previewFlipPhase === "idle" ? this.handRulesView : this.requestedRulesView,
      );
      return;
    }
    this.previewFace = face;
    this.loadImage();
    this.updateHandRulesFace();
    this.updateHandControls();
  }
  get previewPresentationReady(): boolean {
    return this.handRulesView ? this.handRulesFace?.presentationReady === true : this._imageSettled;
  }
  private requestPreviewChange(face: 0 | 1 | null, rulesView: boolean): void {
    this.requestedFace = face;
    this.requestedRulesView = rulesView;
    if (this.previewFlipPhase === "closing") return;
    if (this.previewFlipPhase === "waiting") {
      this.commitPreviewChange();
      return;
    }
    const currentFace = this.previewFace ?? gameCardFaceIndex(this.card);
    if (
      !this.previewOrientationCommit &&
      (face ?? gameCardFaceIndex(this.card)) === currentFace &&
      rulesView === this.handRulesView
    )
      return;
    if (!animationsEnabled() || !this.previewPresentationReady) {
      this.commitPreviewChange();
      return;
    }
    this.previewFlipPhase = "closing";
    const generation = ++this.previewFlipGeneration;
    void this.previewFlip.close().then(() => {
      if (this.destroyed || generation !== this.previewFlipGeneration) return;
      this.previewFlipPhase = "waiting";
      this.commitPreviewChange();
    });
  }
  private commitPreviewChange(): void {
    const orientation = this.previewOrientationCommit;
    this.previewOrientationCommit = null;
    orientation?.();
    this.setPreviewFace(this.requestedFace, false);
    this.setHandRulesView(this.requestedRulesView);
    this.finishPreviewFlip();
  }
  private finishPreviewFlip(): void {
    if (this.previewFlipPhase !== "waiting" || !this.previewPresentationReady) return;
    this.previewFlipPhase = "idle";
    this.previewFlip.open();
  }
  get usesHandRulesView(): boolean {
    return this.handRulesView;
  }
  toggleHandRulesView(): boolean {
    const active = !(this.previewFlipPhase === "idle"
      ? this.handRulesView
      : this.requestedRulesView);
    this.setHandRulesView(active, true);
    return active;
  }
  flipPreviewOrientation(commit: () => void): void {
    this.previewOrientationCommit = commit;
    this.requestPreviewChange(
      this.previewFlipPhase === "idle" ? this.previewFace : this.requestedFace,
      this.previewFlipPhase === "idle" ? this.handRulesView : this.requestedRulesView,
    );
  }
  setHandRulesView(active: boolean, animate = false): void {
    if (this.kind !== "hand") return;
    if (animate) {
      this.requestPreviewChange(
        this.previewFlipPhase === "idle" ? this.previewFace : this.requestedFace,
        active,
      );
      return;
    }
    if (this.usesHandRulesView === active) return;
    this.handRulesView = active;
    if (!this.handRulesFace) {
      const faceIndex = this.previewFace ?? gameCardFaceIndex(this.card);
      this.handRulesFace = new HandRulesCardFace(
        this.card,
        faceIndex,
        this.cw,
        this.ch,
        activeTheme,
        this.handRulesScreenScale,
      );
      this.handRulesFace.eventMode = this.handRulesInteractive ? "passive" : "none";
      this.contentContainer.addChild(this.handRulesFace);
      this.handRulesFace.onRenderRequested = () => {
        this.syncHandFaceVisibility();
        this.onVisualChange?.();
        this.finishPreviewFlip();
      };
      this.handRulesFace.setActions(this.handRulesActions, this.onSelectHandRulesAction);
      this.handRulesFace.setHighlightedEffect(this.handRulesHighlight);
      this.syncRasterHook();
    } else {
      this.handRulesFace.visible = active;
      if (active) this.updateHandRulesFace();
    }
    this.syncHandFaceVisibility();
    this.updateHandControls();
    this.refreshCardRadiusChrome();
    if (!active && this.imageRequestKey === null) void this.loadImage();
  }
  private syncPlaceholder(): void {
    const hidden = this.hasHiddenIdentity();
    this.placeholder.sync({
      card: this.card,
      deckCard: hidden ? undefined : this.deckCard(),
      faceIndex: this.previewFace ?? gameCardFaceIndex(this.card),
      width: this.cw,
      height: this.ch,
      hidden,
      theme: activeTheme,
    });
  }

  private clearPlaceholderGrace(): void {
    if (this.placeholderGraceTimer) {
      clearTimeout(this.placeholderGraceTimer);
      this.placeholderGraceTimer = null;
    }
    this.placeholderGraceActive = false;
  }

  private hideGraceBack(): void {
    if (this.graceBackSpr) this.graceBackSpr.visible = false;
    if (this.graceBackFallbackGfx) this.graceBackFallbackGfx.visible = false;
  }

  private showGraceBack(): void {
    const tex = peekCardBack();
    if (tex) {
      if (!this.graceBackSpr) {
        this.graceBackSpr = new Sprite(tex);
        this.graceBackSpr.eventMode = "none";
        this.printedFaceContainer.addChild(this.graceBackSpr);
      } else if (this.graceBackSpr.texture !== tex) {
        this.graceBackSpr.texture = tex;
      }
      this.graceBackSpr.position.set(0, 0);
      this.graceBackSpr.setSize(this.cw, this.ch);
      this.graceBackSpr.visible = true;
      if (this.graceBackFallbackGfx) this.graceBackFallbackGfx.visible = false;
      return;
    }
    if (!this.graceBackFallbackGfx) {
      this.graceBackFallbackGfx = new Graphics();
      this.graceBackFallbackGfx.eventMode = "none";
      this.printedFaceContainer.addChild(this.graceBackFallbackGfx);
    }
    this.graceBackFallbackGfx
      .clear()
      .roundRect(0, 0, this.cw, this.ch, CARD_RADIUS)
      .fill({ color: hexToNum(activeTheme.gameTheme.canvas.shadow) })
      .stroke({ color: hexToNum(activeTheme.gameTheme.canvas.neutral), width: 1.5, alpha: 0.45 });
    this.graceBackFallbackGfx.visible = true;
    void loadCardBack()
      .then(() => {
        if (this.destroyed || !this.placeholderGraceActive) return;
        this.showGraceBack();
        this.onVisualChange?.();
      })
      .catch(() => undefined);
  }

  private syncHandFaceVisibility(): void {
    const hidden = this.hasHiddenIdentity();
    const ready = !hidden && this.handRulesFace?.imageReady === true;
    const pending = !hidden && this.handRulesView && !ready;
    const hasFace = (this.handRulesView && ready) || (!pending && this._imageLoaded);
    if (hasFace) {
      this.everLoaded = true;
      this.clearPlaceholderGrace();
      this.hideGraceBack();
      this.renderable = true;
    } else if (!this.everLoaded && !this.placeholderGraceElapsed && !hidden) {
      if (!this.placeholderGraceActive && !this.placeholderGraceTimer) {
        this.placeholderGraceActive = true;
        this.renderable = this.graceVisual === "cardBack";
        this.placeholderGraceTimer = setTimeout(() => {
          this.placeholderGraceTimer = null;
          this.placeholderGraceActive = false;
          this.placeholderGraceElapsed = true;
          if (this.destroyed) return;
          this.hideGraceBack();
          this.renderable = true;
          this.syncHandFaceVisibility();
          this.onVisualChange?.();
        }, PLACEHOLDER_GRACE_MS);
      }
      if (this.graceVisual === "cardBack") {
        this.renderable = true;
        this.showGraceBack();
      } else {
        this.hideGraceBack();
      }
    } else {
      this.clearPlaceholderGrace();
      this.hideGraceBack();
      this.renderable = true;
    }
    this.printedFaceContainer.visible = hidden || !this.handRulesView || pending;
    this.printedChromeContainer.visible = hidden || !this.handRulesView;
    this.imageSpr.visible = this._imageLoaded && !pending;
    const needsImageMask =
      this.imageSpr.visible &&
      (this.imageIsArtwork || this.compactSquare || this.ownedImageTexture !== null);
    this.imageSpr.mask = needsImageMask ? this.imageMask : null;
    this.imageMask.visible = needsImageMask;
    this.placeholder.visible =
      !this.placeholderGraceActive && this.printedFaceContainer.visible && !this.imageSpr.visible;
    if (this.placeholder.visible) this.syncPlaceholder();
    if (this.handRulesFace) {
      this.handRulesFace.visible = !hidden && ready && (this.handRulesView || !this._imageLoaded);
    }
    this.foilSheen.setExclusions(
      this.handRulesFace?.visible ? this.handRulesFace.foilExclusions : NO_FOIL_EXCLUSIONS,
    );
    this.syncFoilTexture();
    const highlights = this.handRulesFace?.liveHighlights;
    const top = this.handControls ?? highlights ?? this.liveHighlight;
    if (this.contentContainer.children.at(-1) !== top) {
      this.contentContainer.addChild(this.foilSheen);
      this.contentContainer.addChild(this.roomDoorsGfx);
      this.contentContainer.addChild(this.printedChromeContainer);
      this.contentContainer.addChild(this.liveHighlight);
      if (highlights) this.contentContainer.addChild(highlights);
      if (this.handControls) this.contentContainer.addChild(this.handControls);
    }
  }
  private syncFoilTexture(): void {
    const hidden = this.hasHiddenIdentity();
    const identity = hidden ? undefined : this.deckCard().identity;
    const printing = identity
      ? peekCard(useScryfallStore.getState().cards, {
          name: identity.name,
          setCode: identity.setCode || undefined,
          cardNumber: identity.cardNumber || undefined,
        })
      : null;
    this.foilSheen.setAppearance(
      !hidden && !!this.card.foil,
      hidden ? undefined : this.card.cosmetics,
      !hidden && isEtchedOnlyPrinting(printing?.finishes),
    );
    this.foilSheen.setEnabled(!hidden);
    if (hidden) {
      this.foilSheen.setTexture(null);
      return;
    }
    const embedded = this.handRulesFace?.visible ? this.handRulesFace : null;
    const texture = embedded
      ? embedded.foilTexture
      : this._imageLoaded
        ? this.imageSpr.texture
        : null;
    if (!texture || texture === Texture.EMPTY) {
      this.foilSheen.setTexture(null);
      return;
    }
    this.foilSurface.set(0, 0, this.cw, this.ch);
    if (embedded) {
      embedded.writeFoilTextureUvs(this.contentContainer, this.foilSurface, this.foilUvs);
    } else {
      writeCardTextureUvs(this.imageSpr, this.contentContainer, this.foilSurface, this.foilUvs);
    }
    this.foilSheen.setTexture(texture, this.foilUvs, embedded?.foilSource ?? this.imageSpr);
    this.foilSheen.setArtWindows(getGeneratedCardArtWindows(texture));
  }
  setHandControls(spec: HandCardControlsSpec | null): void {
    if (this.kind !== "hand") return;
    if (spec && !this.handControls) {
      this.handControls = new HandCardControls(activeTheme);
      this.contentContainer.addChild(this.handControls);
    }
    this.handControlsSpec = spec;
    this.updateHandControls();
  }
  private updateHandControls(): void {
    const spec = this.handControlsSpec;
    this.handControls?.setSpec(
      spec
        ? {
            ...spec,
            rulesView: this.usesHandRulesView,
            alternateFace: spec.horizontal
              ? spec.alternateFace
              : (this.previewFace ?? gameCardFaceIndex(this.card)) === 1,
          }
        : null,
      this.cw,
      this.ch * PRINTED_ART_TOP_FRAC,
      this.scale.x,
      this.scale.y,
    );
  }
  syncHandControlsScale(): void {
    this.handControls?.setParentScale(
      this.scale.x,
      this.scale.y,
      this.cw,
      this.ch * PRINTED_ART_TOP_FRAC,
    );
  }
  setHandRulesScale(scale: number): void {
    this.handRulesScreenScale = this.projectedRasterScale(scale);
    this.handRulesFace?.setParentScale(this.handRulesScreenScale);
  }
  setHandRulesInteractive(active: boolean): void {
    this.handRulesInteractive = active;
    if (this.handRulesFace) this.handRulesFace.eventMode = active ? "passive" : "none";
  }
  setHandRulesActions(
    actions: HandActionOption[],
    onSelectAction: ((action: HandActionOption) => void) | null,
  ): void {
    this.handRulesActions = actions;
    this.onSelectHandRulesAction = onSelectAction;
    this.handRulesFace?.setActions(actions, onSelectAction);
  }
  setHandRulesHighlight(text: string): void {
    if (this.handRulesHighlight === text) return;
    this.handRulesHighlight = text;
    this.handRulesFace?.setHighlightedEffect(text);
  }
  triggerHandRulesHighlightFlash(): void {
    this.handRulesFace?.triggerHighlightFlash();
  }
  get isHandRulesAnimating(): boolean {
    return this.handRulesView && this.handRulesFace?.animating === true;
  }
  scrollHandRules(delta: number, mode: number, x: number, y: number): boolean {
    if (!this.handRulesFace?.visible) return false;
    this.handRulesFace.scrollBy(delta, mode, x, y);
    return true;
  }

  get handRulesKeyboardTarget() {
    return this.usesHandRulesView && this.handRulesFace?.visible
      ? this.handRulesFace.keyboardTarget
      : null;
  }

  private updateHandRulesFace(): void {
    if (!this.handRulesFace || (!this.handRulesFace.visible && !this.handRulesView)) return;
    const faceIndex = this.previewFace ?? gameCardFaceIndex(this.card);
    this.handRulesFace.setContent(this.card, faceIndex, this.cw, this.ch);
    this.syncHandFaceVisibility();
  }
  private fitArtCover(): void {
    const texture = this.imageSpr.texture;
    if (texture.width === 0 || texture.height === 0) return;
    const scale = Math.max(this.cw / texture.width, this.ch / texture.height);
    this.imageSpr.anchor.set(0.5, 0.5);
    this.imageSpr.rotation = 0;
    this.imageSpr.position.set(this.cw / 2, this.ch / 2);
    this.imageSpr.setSize(texture.width * scale, texture.height * scale);
  }
  private usesArtFrame(): boolean {
    return this.isBattlefield && this.imageIsArtwork && !this.hasHiddenIdentity();
  }

  private rebuildDecorations(forceRail: boolean): void {
    this.renderFrame();
    this.updateRail(forceRail);
    this.updatePT();
    this.updateDamage();
    this.updateBadge();
    this.updateCounters();
    this.updateKeywords();
    this.updateFoil();
    this.updateRingBearer();
    this.updateMana();
    this.updateCardFilter();
    this.updateEdgeGlow();
    this.updateRoomDoors(true);
    this.updateChoice(true);
    this.handRulesFace?.setTheme(activeTheme);
    this.handControls?.setTheme(activeTheme);
  }

  private redrawTheme(): void {
    if (this.placeholder.visible) this.syncPlaceholder();
    const neutral = hexToNum(activeTheme.gameTheme.canvas.neutral);
    for (const mask of [this.imageMask, this.frameMask, this.edgeGlowMask]) {
      mask.clear();
      mask.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS).fill(neutral);
    }
    this.rebuildDecorations(true);
    if (this.cardStyle() === "frame") void this.loadImage();
    this.redrawHoverDebug();
  }

  restyle(): void {
    this.lastSyncedRasterScale = -1;
    this.syncRasterHook();
    this.rebuildDecorations(true);
    this.loadImage();
  }

  private updateMana(): void {
    this.manaContainer.removeChildren().forEach((c) => c.destroy());
    if (!this.usesArtFrame()) return;
    const codes = parseManaCost(this.card.manaCost);
    if (codes.length === 0) return;
    const size = MANA_PIP_SIZE;
    const gap = 1;
    const totalW = codes.length * size + (codes.length - 1) * gap;
    let x = this.cw - totalW - 3;
    const y = 3;
    for (const code of codes) {
      const spr = new Sprite(Texture.EMPTY);
      applyManaSymbol(spr, code, size);
      spr.x = x;
      spr.y = y;
      this.manaContainer.addChild(spr);
      x += size + gap;
    }
  }
  private renderFrame(): void {
    if (!this.usesArtFrame()) {
      this.frameContainer.visible = false;
      this.frameTypeBandH = 0;
      this.frameNameBandH = 0;
      this.frameCounterReserve = 0;
      return;
    }
    this.frameContainer.visible = true;
    const tintHex = cardFrameTintHex(this.deckCard().colorIdentity, activeTheme.gameTheme.mana);
    const tintNum = hexToNum(tintHex);
    const shadowHex = activeTheme.gameTheme.canvas.shadow;
    const lightText = activeTheme.gameTheme.textOnTinted;
    this.frameGfx.clear();
    this.frameNameText.text = this.card.identity.name;
    this.frameTypeText.text = cardTypeLine(this.card);
    const pad = 3;
    this.frameTypeBandH = 0;
    this.frameNameBandH = 0;
    this.frameCounterReserve = 0;
    this.frameNameText.style.fill = lightText;
    this.frameTypeText.style.fill = lightText;
    this.frameTypeText.anchor.set(0, 1);
    this.frameTypeText.alpha = 0.78;
    this.frameTypeText.x = pad;
    this.frameTypeText.y = this.ch - pad;
    this.frameNameText.anchor.set(0, 1);
    this.frameNameText.alpha = 1;
    this.frameNameText.x = pad;
    this.frameNameText.y = this.frameTypeText.y - this.frameTypeText.height - 1;
    const captionTop = this.frameNameText.y - this.frameNameText.height;
    this.frameCounterReserve = this.ch - captionTop;
    const scrimTop = captionTop - 8;
    this.frameGfx.rect(0, scrimTop, this.cw, this.ch - scrimTop);
    this.frameGfx.fill(this.scrimGradient(scrimTop, shadowHex));
    this.frameGfx.roundRect(0.75, 0.75, this.cw - 1.5, this.ch - 1.5, CARD_RADIUS - 0.75);
    this.frameGfx.stroke({ color: tintNum, width: 1.5 });
  }
  /** Cached per (top, color) so the gradient texture isn't rebuilt on every
   *  state tick. */
  private scrimGradient(top: number, shadowHex: string): FillGradient {
    const key = `${top.toFixed(2)}|${shadowHex}`;
    if (this.frameScrimKey !== key || !this.frameScrimGrad) {
      this.frameScrimGrad?.destroy();
      this.frameScrimGrad = new FillGradient({
        type: "linear",
        start: { x: 0, y: top },
        end: { x: 0, y: this.ch },
        textureSpace: "global",
        colorStops: [
          { offset: 0, color: withAlpha(shadowHex, 0) },
          { offset: 0.4, color: withAlpha(shadowHex, 0.6) },
          { offset: 1, color: withAlpha(shadowHex, 0.94) },
        ],
      });
      this.frameScrimKey = key;
    }
    return this.frameScrimGrad;
  }
  get imageLoaded(): boolean {
    return this._imageLoaded;
  }

  get imageSettled(): boolean {
    return this.handRulesView && !this.hasHiddenIdentity()
      ? this.handRulesFace?.settled === true
      : this._imageSettled;
  }

  /**
   * Updates the card's visible content (art, P/T, badges, counters, keywords)
   * but does NOT touch `rotation` or `alpha` — the board/hand animation ticks
   * own those (the hand lerps rotation to the fan angle; the battlefield owns
   * alpha for combat dim / phased-out / exit fade). Writing them here would snap
   * them back to defaults on every state update, causing a re-lerp flicker.
   */
  updateCardContent(card: CardDto): void {
    const previous = this.card;
    if (card === previous) return;

    const imageKey = this.imageKey(card);
    const imageChanged = imageKey !== this.imageRequestKey;
    const typesChanged = !sameStrings(card.types, previous.types);
    const subtypesChanged = !sameStrings(card.subtypes, previous.subtypes);
    const supertypesChanged = !sameStrings(card.supertypes, previous.supertypes);
    const frameChanged = imageChanged || typesChanged || subtypesChanged || supertypesChanged;
    const statsChanged =
      typesChanged ||
      card.power !== previous.power ||
      card.toughness !== previous.toughness ||
      card.basePower !== previous.basePower ||
      card.baseToughness !== previous.baseToughness ||
      card.damage !== previous.damage;
    const badgeChanged = badgeRule(card) !== badgeRule(previous);
    const countersChanged = !sameCounters(card.counters, previous.counters);
    const keywordsChanged = !sameStrings(card.keywords, previous.keywords);
    const filterChanged =
      typesChanged ||
      card.summoningSick !== previous.summoningSick ||
      card.phasedOut !== previous.phasedOut;
    const edgeGlowChanged =
      typesChanged ||
      card.summoningSick !== previous.summoningSick ||
      card.isAttacking !== previous.isAttacking;

    if (
      card.id !== previous.id ||
      card.isFaceDown !== previous.isFaceDown ||
      card.identity.name !== previous.identity.name
    ) {
      this.previewFlipGeneration += 1;
      this.previewFlipPhase = "idle";
      this.previewOrientationCommit = null;
      this.previewFlip.cancel();
    }
    this.card = card;
    if (imageChanged) this.loadImage(imageKey);
    if (frameChanged) this.renderFrame();
    const previousRail = this.railState;
    this.updateRail();
    const railChanged = previousRail !== this.railState;
    if (statsChanged || frameChanged || railChanged) this.updatePT();
    if (card.damage !== previous.damage || card.toughness !== previous.toughness || frameChanged) {
      this.updateDamage();
    }
    if (badgeChanged || frameChanged) this.updateBadge();
    this.updateChoice();
    if (countersChanged || railChanged || frameChanged) {
      this.updateCounters();
      if (countersChanged && animationsEnabled()) {
        this.counterPopFx = oneShot(performance.now(), STAT_POP.durationMs);
      }
    }
    if (keywordsChanged || card.id !== previous.id) this.updateKeywords();
    if (card.foil !== previous.foil || card.cosmetics !== previous.cosmetics || imageChanged)
      this.updateFoil();
    if (card.isRingBearer !== previous.isRingBearer) this.updateRingBearer();
    if (card.manaCost !== previous.manaCost || frameChanged) this.updateMana();
    if (filterChanged) this.updateCardFilter();
    if (edgeGlowChanged) this.updateEdgeGlow();
    this.updateRoomDoors();
    this.updateHandRulesFace();
  }
  private updateRoomDoors(force = false): void {
    const state = roomDoorState(this.card) ?? -1;
    if (!force && state === this.roomDoorsState) return;
    this.roomDoorsState = state;
    this.roomDoorsGfx.clear();
    this.roomDoorsGfx.visible = state >= 0;
    if (state < 0) return;
    const theme = activeTheme.gameTheme;
    for (let half = 0; half < ROOM_DOOR_BOUNDS.length; half++) {
      const bounds = ROOM_DOOR_BOUNDS[half]!;
      const inset = 0.75;
      const x = bounds.x * this.cw + inset;
      const width = bounds.width * this.cw - inset * 2;
      const height = this.ch - inset * 2;
      if ((state & (1 << half)) === 0) {
        this.roomDoorsGfx
          .roundRect(x, inset, width, height, CARD_RADIUS - inset)
          .fill({ color: hexToNum(theme.canvas.shadow), alpha: 0.42 });
      } else {
        this.roomDoorsGfx
          .roundRect(x, inset, width, height, CARD_RADIUS - inset)
          .stroke({ color: hexToNum(theme.canvas.shadow), width: 2, alignment: 1 })
          .roundRect(x, inset, width, height, CARD_RADIUS - inset)
          .stroke({ color: hexToNum(theme.activeAction.active), width: 1.25, alignment: 1 });
      }
    }
  }
  private updateEdgeGlow(): void {
    const card = this.card;
    const onBattlefield = this.kind === "battlefield";
    const attacking = onBattlefield && !!card.isAttacking;
    const sick =
      onBattlefield &&
      !!card.summoningSick &&
      (card.types?.some((t) => t.toLowerCase() === "creature") ?? false);
    this.edgeGlowGfx.clear();
    if (!attacking && !sick) {
      this.edgeGlowGfx.visible = false;
      this.edgeGlowMask.visible = false;
      this.glowPulsing = false;
      return;
    }
    const color = attacking
      ? hexToNum(activeTheme.gameTheme.pt.lethal)
      : hexToNum(activeTheme.gameTheme.cardStatus.summoningSick);
    const maxAlpha = attacking ? EDGE_GLOW.attackingMaxAlpha : EDGE_GLOW.sickMaxAlpha;
    const layers = EDGE_GLOW.layers;
    const step = EDGE_GLOW.insetStep;
    const radius = this.cardRadius();
    for (let i = 0; i < layers; i++) {
      const inset = i * step;
      this.edgeGlowGfx.roundRect(
        inset,
        inset,
        this.cw - 2 * inset,
        this.ch - 2 * inset,
        Math.max(0, radius - inset),
      );
      this.edgeGlowGfx.stroke({
        color,
        width: EDGE_GLOW.strokeWidth,
        alpha: maxAlpha * (1 - i / layers),
      });
    }
    this.edgeGlowGfx.visible = true;
    this.edgeGlowMask.visible = true;
    this.edgeGlowGfx.alpha = 1;
    this.glowPulsing = sick && !attacking;
  }
  playStatPop(now: number): void {
    this.statPopFx = oneShot(now, STAT_POP.durationMs);
  }
  playDamageHit(now: number): void {
    this.hitFlashFx = oneShot(now, DAMAGE_HIT.durationMs);
  }
  tickEffects(now: number): void {
    if (this.glowPulsing) {
      this.edgeGlowGfx.alpha = animationsEnabled()
        ? pulse(now, EDGE_GLOW.pulsePeriodMs, EDGE_GLOW.pulseMin, EDGE_GLOW.pulseMax)
        : EDGE_GLOW.staticAlpha;
    }
    const sp = oneShotProgress(this.statPopFx, now);
    if (sp != null) this.ptContainer.scale.set(1 + STAT_POP.bumpScale * bump(sp));
    else if (this.statPopFx) {
      this.statPopFx = null;
      this.ptContainer.scale.set(1);
    }

    const cp = oneShotProgress(this.counterPopFx, now);
    if (cp != null) {
      this.counterContainer.scale.set(1 + STAT_POP.bumpScale * 0.65 * bump(cp));
      this.counterContainer.alpha = 0.7 + 0.3 * Math.min(1, cp * 4);
    } else if (this.counterPopFx) {
      this.counterPopFx = null;
      this.counterContainer.scale.set(1);
      this.counterContainer.alpha = 1;
    }

    const fp = oneShotProgress(this.hitFlashFx, now);
    if (fp != null) {
      this.hitFlashGfx.clear();
      this.hitFlashGfx.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS);
      this.hitFlashGfx.fill({
        color: hexToNum(activeTheme.gameTheme.textOnTinted),
        alpha: DAMAGE_HIT.maxAlpha * bump(fp),
      });
      this.hitFlashGfx.visible = true;
    } else if (this.hitFlashFx) {
      this.hitFlashFx = null;
      this.hitFlashGfx.visible = false;
      this.hitFlashGfx.clear();
    }
  }
  destroy(options?: DestroyOptions): void {
    this.clearPlaceholderGrace();
    this.loadGeneration++;
    this.previewFlipGeneration += 1;
    this.previewFlip.cancel();
    this.imageAbort?.abort();
    this.imageAbort = null;
    if (this.handRulesFace) this.handRulesFace.onRenderRequested = undefined;
    this.foilSheen.setTexture(null);
    this.foilSheen.destroy();
    this.handRulesFace?.destroy({ children: true });
    this.handRulesFace = null;
    this.placeholder.parent?.removeChild(this.placeholder);
    this.placeholder.destroy({ children: true });
    this.liveHighlight.destroy();
    if (this.graceBackSpr) {
      this.graceBackSpr.texture = Texture.EMPTY;
      this.graceBackSpr = null;
    }
    this.graceBackFallbackGfx = null;
    this.imageSpr.texture = Texture.EMPTY;
    this.ownedImageTexture?.destroy(true);
    this.ownedImageTexture = null;
    // If the card is removed mid-stomp the GSAP tween would keep mutating a
    // destroyed sprite's fxScale forever; kill it before teardown.
    gsap.killTweensOf(this.fxScale);
    gsap.killTweensOf(this.railContainer);
    gsap.killTweensOf(this.railMarkerGfx);
    gsap.killTweensOf(this.railMarkerGfx.position);
    gsap.killTweensOf(this.railMarkerGfx.scale);
    CardSprite.instances.delete(this);
    if (CardSprite.instances.size === 0) {
      CardSprite.unsubscribeLocale?.();
      CardSprite.unsubscribeLocale = null;
    }
    this.shadowGfx.destroy({ context: false });
    this.foilRing.destroy({ context: false });
    this.pulseRing.destroy();
    gsap.killTweensOf(this.promptReferenceGfx);
    if (this.sickFilter) {
      this.sickFilter.destroy();
      this.sickFilter = null;
    }
    this.frameScrimGrad?.destroy();
    this.frameScrimGrad = null;
    const frameNameStyle = this.frameNameText.style;
    const frameTypeStyle = this.frameTypeText.style;
    super.destroy(options);
    frameNameStyle.destroy();
    frameTypeStyle.destroy();
  }
  /** Phased-out cards are desaturated here, but their alpha fade is owned by the
   *  board tick. */
  private updateCardFilter(): void {
    const card = this.card;
    const onBattlefield = this.kind === "battlefield";
    const sick =
      onBattlefield &&
      !!card.summoningSick &&
      (card.types?.some((t) => t.toLowerCase() === "creature") ?? false);
    const phased = onBattlefield && !!card.phasedOut;
    // Rebuild only when the state changes — updateCardContent runs every tick.
    const key = this.ignored ? "ignored" : sick ? "sick" : phased ? "phased" : "none";
    if (key === this.lastFilterKey) return;
    this.lastFilterKey = key;
    if (key === "none") {
      this.contentContainer.filters = null;
      this.contentContainer.filterArea = undefined;
      return;
    }
    if (!this.sickFilter) this.sickFilter = new ColorMatrixFilter();
    const f = this.sickFilter;
    if (this.ignored) {
      f.saturate(IGNORED_CARD.saturate, false);
      f.brightness(IGNORED_CARD.brightness, true);
    } else if (sick) {
      f.saturate(SUMMONING_FILTER.sickSaturate, false);
      f.brightness(SUMMONING_FILTER.sickBrightness, true);
    } else {
      f.saturate(SUMMONING_FILTER.phasedSaturate, false);
    }
    this.contentContainer.filterArea = new Rectangle(0, 0, this.cw, this.ch);
    this.contentContainer.filters = [f];
  }
  setIgnored(active: boolean): void {
    if (this.ignored === active) return;
    this.ignored = active;
    this.updateCardFilter();
  }
  private updateRingBearer(): void {
    const isBearer = !!this.card.isRingBearer;
    this.ringBearerGfx.visible = isBearer;
    this.ringBearerIcon.visible = isBearer;
    if (!isBearer) {
      this.ringBearerGfx.clear();
      return;
    }
    const ringHex = activeTheme.gameTheme.badges.ring;
    const fgHex = activeTheme.gameTheme.textOnTinted;
    const discRadius = 13;
    const cx = discRadius + 2;
    const cy = discRadius + 2;
    this.ringBearerGfx.clear();
    this.ringBearerGfx.circle(cx, cy, discRadius);
    this.ringBearerGfx.fill({ color: hexToNum(ringHex), alpha: 0.95 });
    this.ringBearerGfx.circle(cx, cy, discRadius);
    this.ringBearerGfx.stroke({ color: hexToNum(fgHex), width: 1.5, alpha: 0.6 });
    const iconSize = 20;
    this.ringBearerIcon.x = cx;
    this.ringBearerIcon.y = cy;
    this.ringBearerIcon.width = iconSize;
    this.ringBearerIcon.height = iconSize;
    applyIcon(this.ringBearerIcon, "ring", fgHex, 64, iconSize, iconSize);
  }
  setMustAttack(active: boolean): void {
    if (active === this.mustAttackActive) return;
    this.mustAttackActive = active;
    this.mustAttackGfx.visible = active;
    this.mustAttackIcon.visible = active;
    if (!active) {
      this.mustAttackGfx.clear();
      return;
    }
    const discRadius = 13;
    const cx = discRadius + 2;
    const cy = this.ch - discRadius - 2;
    const fgHex = activeTheme.gameTheme.textOnTinted;
    this.mustAttackGfx.clear();
    this.mustAttackGfx.circle(cx, cy, discRadius);
    this.mustAttackGfx.fill({
      color: hexToNum(activeTheme.gameTheme.promptAction.attackAction),
      alpha: 0.95,
    });
    this.mustAttackGfx.circle(cx, cy, discRadius);
    this.mustAttackGfx.stroke({ color: hexToNum(fgHex), width: 1.5, alpha: 0.6 });
    const iconSize = 18;
    this.mustAttackIcon.x = cx;
    this.mustAttackIcon.y = cy;
    this.mustAttackIcon.width = iconSize;
    this.mustAttackIcon.height = iconSize;
    applyIcon(this.mustAttackIcon, "sword-brandish", fgHex, 64, iconSize, iconSize);
  }
  private updateKeywords(): void {
    this.keywordsContainer.removeChildren().forEach((c) => c.destroy({ children: true }));
    const custom = this.cardStyle() !== "realistic";
    if (!custom && this.card.id !== DEBUG_KEYWORD_CARD_ID) return;
    const { shown, hidden } = battlefieldKeywords(this.card.keywords, MAX_VISIBLE_KEYWORDS);
    if (shown.length === 0) return;
    const rowH = KEYWORD_ROW_H;
    const keywordTop = (this.card.choices?.length ?? 0) > 0 ? 0.42 : 0.3;
    let offsetY = Math.round(this.ch * keywordTop);
    const shadowNum = hexToNum(activeTheme.gameTheme.canvas.shadow);
    const addChip = (text: string) => {
      const chip = new Container();
      const bg = new Graphics();
      const txt = new Text({ text, style: KEYWORD_CHIP_STYLE });
      txt.resolution = TEXT_RASTER_RESOLUTION;
      txt.anchor.set(0, 0.5);
      txt.x = 3;
      txt.y = rowH / 2;
      const cw = Math.min(txt.width + 6, this.cw - 6);
      bg.roundRect(0, 0, cw, rowH, CHIP_RADIUS);
      bg.fill({ color: shadowNum, alpha: 0.7 });
      chip.addChild(bg);
      chip.addChild(txt);
      chip.x = 3;
      chip.y = offsetY;
      this.keywordsContainer.addChild(chip);
      offsetY += rowH + 2;
    };
    shown.forEach((kw) => addChip(truncateChipLabel(kw)));
    if (hidden > 0) addChip(`+${hidden}`);
  }
  setEntryGlowAlpha(alpha: number): void {
    if (alpha <= 0) {
      if (this.etbGlow.visible) {
        this.etbGlow.visible = false;
        this.etbGlow.clear();
      }
      return;
    }
    this.etbGlow.visible = true;
    this.etbGlow.clear();
    this.etbGlow.roundRect(-2, -2, this.cw + 4, this.ch + 4, CARD_RADIUS + 2);
    this.etbGlow.stroke({
      color: hexToNum(activeTheme.gameTheme.cardRing),
      width: 3,
      alpha,
    });
  }

  private stackBadgeTap: (() => void) | null = null;

  setStackBadgeInteractive(onTap: (() => void) | null): void {
    this.stackBadgeTap = onTap;
    this.stackCountContainer.eventMode = onTap ? "static" : "passive";
    this.stackCountContainer.cursor = onTap ? "pointer" : "default";
    if (!onTap) this.stackCountContainer.hitArea = null;
  }
  setStackCount(count: number): void {
    if (count <= 1) {
      this.stackCountContainer.visible = false;
      return;
    }
    this.stackCountContainer.visible = true;
    this.stackCountText.text = `×${count}`;
    const tw = this.stackCountText.width + 6;
    const th = this.stackCountText.height + 3;
    this.stackCountBg.clear();
    this.stackCountBg.roundRect(0, 0, tw, th, CHIP_RADIUS);
    this.stackCountBg.fill({
      color: hexToNum(activeTheme.gameTheme.canvas.shadow),
      alpha: 0.85,
    });
    this.stackCountText.x = 3;
    this.stackCountText.y = 1;
    this.stackCountContainer.x = 3;
    this.stackCountContainer.y = 2;
    if (this.stackBadgeTap) {
      const pad = isCoarsePointer() ? STACK_BADGE_TOUCH_PAD : 4;
      this.stackCountContainer.hitArea = new Rectangle(-pad, -pad, tw + pad * 2, th + pad * 2);
    }
  }
  setOrderBadge(n: number | null): void {
    if (n == null) {
      this.orderBadgeContainer.visible = false;
      return;
    }
    this.orderBadgeContainer.visible = true;
    this.orderBadgeText.text = String(n);
    const d = Math.max(this.orderBadgeText.width, this.orderBadgeText.height) + 10;
    this.orderBadgeBg.clear();
    this.orderBadgeBg.circle(d / 2, d / 2, d / 2);
    this.orderBadgeBg.fill({
      color: hexToNum(activeTheme.gameTheme.promptAction.attackAction),
      alpha: 0.95,
    });
    this.orderBadgeBg.stroke({
      color: hexToNum(activeTheme.gameTheme.canvas.shadow),
      width: 1.5,
      alpha: 0.9,
    });
    this.orderBadgeText.x = (d - this.orderBadgeText.width) / 2;
    this.orderBadgeText.y = (d - this.orderBadgeText.height) / 2;
    this.orderBadgeContainer.x = (this.cw - d) / 2;
    this.orderBadgeContainer.y = 4;
  }
  private updateFoil(): void {
    const isFoil = !!this.card.foil && !this.card.isFaceDown && !!this.card.identity.name;
    this.foilStar.visible = isFoil;
    this.foilRing.visible = isFoil;
    if (!this.card.isFaceDown && this.card.identity.name)
      this.foilSheen.setSurface(this.cw, this.ch, this.cardRadius(), activeTheme);
    this.syncFoilTexture();
  }
  private updatePT(): void {
    const card = this.card;
    const isCreature = card.types?.some((t) => t.toLowerCase() === "creature");
    // Hand cards already carry the printed P/T; drawing our overlay on top would
    // double it at a mismatched size, so the badge is battlefield-only.
    if (!this.isBattlefield || !isCreature || !card.power || !card.toughness) {
      this.ptContainer.visible = false;
      return;
    }
    this.ptContainer.visible = true;
    this.ptText.text = `${card.power}/${card.toughness}`;
    const bgColor = resolvePTBgColor(card);
    const tw = this.ptText.width + 6;
    const th = this.ptText.height + 4;
    this.ptBg.clear();
    this.ptBg.roundRect(0, 0, tw, th, CHIP_RADIUS);
    this.ptBg.fill({ color: bgColor, alpha: 0.85 });
    this.ptText.x = 3;
    this.ptText.y = 2;
    // Pivot at the badge center so the stat-pop scales in place, not from a corner.
    this.ptContainer.pivot.set(tw / 2, th / 2);
    const railReserve = this.railState ? RAIL_W + RAIL_RIGHT + 2 : 0;
    this.ptContainer.x = this.cw - tw - 3 - railReserve + tw / 2;
    this.ptContainer.y =
      this.ch - th - 3 - (this.frameTypeBandH > 0 ? this.frameTypeBandH + 1 : 0) + th / 2;
  }
  private updateBadge(): void {
    const rule = badgeRule(this.card);
    if (!rule) {
      this.badgeContainer.visible = false;
      return;
    }
    this.badgeContainer.visible = true;
    this.badgeText.text = rule.label;
    const bw = this.badgeText.width + 5;
    const bh = this.badgeText.height + 2;
    this.badgeBg.clear();
    this.badgeBg.roundRect(0, 0, bw, bh, CHIP_RADIUS);
    this.badgeBg.fill({ color: badgeColor(rule.colorKey), alpha: 0.9 });
    this.badgeText.x = 2.5;
    this.badgeText.y = 1;
    // Below the title line, not on top of it — a top-centered badge would cover
    // the mana cost cluster when the hand hover scales the card up.
    const titleBandY = Math.round(this.ch * BADGE_TITLE_BAND_FRAC);
    this.badgeContainer.x = (this.cw - bw) / 2;
    this.badgeContainer.y = titleBandY;
  }
  private updateChoice(force = false): void {
    const indicators = deriveCardChoiceIndicators(this.card);
    const signature = indicators
      .map((indicator) => `${indicator.kind}:${indicator.label}:${indicator.colors.join(",")}`)
      .join("|");
    if (!force && signature === this.lastChoiceSignature) return;
    this.lastChoiceSignature = signature;
    this.choiceContainer.removeChildren().forEach((child) => child.destroy());
    const indicator = indicators[0];
    if (!indicator) {
      this.choiceContainer.visible = false;
      return;
    }
    this.choiceContainer.visible = true;
    const background = new Graphics();
    const content = new Container();
    const hidden = indicators.length - 1;
    let contentWidth = 0;
    const contentHeight = 10;
    if (indicator.kind === "color") {
      const size = 9;
      const gap = 1;
      for (const color of indicator.colors) {
        const symbol = new Sprite(Texture.EMPTY);
        applyManaSymbol(symbol, color, size);
        symbol.x = contentWidth;
        symbol.y = (contentHeight - size) / 2;
        content.addChild(symbol);
        contentWidth += size + gap;
      }
      if (contentWidth > 0) contentWidth -= gap;
    } else {
      const text = new Text({
        text: truncateChipLabel(indicator.label),
        style: BADGE_STYLE,
      });
      text.resolution = TEXT_RASTER_RESOLUTION;
      text.y = (contentHeight - text.height) / 2;
      content.addChild(text);
      contentWidth = text.width;
    }
    if (hidden > 0) {
      const overflow = new Text({ text: `+${hidden}`, style: BADGE_STYLE });
      overflow.resolution = TEXT_RASTER_RESOLUTION;
      overflow.x = contentWidth + 2;
      overflow.y = (contentHeight - overflow.height) / 2;
      content.addChild(overflow);
      contentWidth += overflow.width + 2;
    }
    const width = contentWidth + 6;
    background.roundRect(0, 0, width, contentHeight + 2, CHIP_RADIUS);
    background.fill({
      color: hexToNum(activeTheme.gameTheme.cardStatus.choice),
      alpha: 0.95,
    });
    content.position.set(3, 1);
    this.choiceContainer.addChild(background);
    this.choiceContainer.addChild(content);
    this.choiceContainer.position.set((this.cw - width) / 2, Math.round(this.ch * 0.18));
  }
  private updateRail(force = false): void {
    const next = this.showsBattlefieldRail ? deriveCardRailState(this.card) : null;
    const prev = this.railState;
    if (!force && next === prev) return;
    this.railState = next;
    const canAnimate = animationsEnabled() && !prefersReducedMotion();
    gsap.killTweensOf(this.railContainer);
    gsap.killTweensOf(this.railMarkerGfx);
    gsap.killTweensOf(this.railMarkerGfx.position);
    gsap.killTweensOf(this.railMarkerGfx.scale);
    if (!next) {
      this.railRendered = true;
      this.railContainer.visible = false;
      this.railContainer.alpha = 1;
      this.railContainer.scale.set(1);
      this.railMarkerGfx.visible = false;
      this.railMarkerGfx.alpha = 0;
      this.railMarkerGfx.scale.set(1);
      return;
    }
    this.drawRail(next);
    const sameRail =
      !!prev && prev.id === next.id && prev.kind === next.kind && prev.max === next.max;
    const adjacentPositive =
      sameRail &&
      prev.current > 0 &&
      next.current > 0 &&
      Math.abs(prev.current - next.current) === 1;
    const animateMarker = adjacentPositive && canAnimate && !force && this.railRendered;
    this.railContainer.visible = true;
    this.railContainer.alpha = 1;
    this.railContainer.scale.set(1);
    const markerIndex = next.current > 0 ? next.current - 1 : -1;
    const markerX = this.railTrackX;
    const markerY = markerIndex >= 0 ? (this.railNotchYs[markerIndex] ?? null) : null;
    if (markerY == null) {
      this.railMarkerGfx.visible = false;
      this.railMarkerGfx.alpha = 0;
      this.railMarkerGfx.scale.set(1);
      this.railRendered = true;
      return;
    }
    this.railMarkerGfx.visible = true;
    if (animateMarker && prev) {
      const startIndex = prev.current - 1;
      const startY = this.railNotchYs[startIndex] ?? markerY;
      this.railMarkerGfx.position.set(markerX, startY);
      this.railMarkerGfx.alpha = 1;
      this.railMarkerGfx.scale.set(1);
      gsap.to(this.railMarkerGfx.position, {
        y: markerY,
        duration: RAIL_ANIM_MS,
        ease: "back.out(1.6)",
      });
    } else {
      this.railMarkerGfx.position.set(markerX, markerY);
      if (sameRail && prev?.current === 0 && next.current === 1 && canAnimate && !force) {
        this.railMarkerGfx.alpha = 0;
        this.railMarkerGfx.scale.set(0.7);
        gsap.to(this.railMarkerGfx, {
          alpha: 1,
          duration: RAIL_ANIM_MS,
          ease: "power2.out",
        });
        gsap.to(this.railMarkerGfx.scale, {
          x: 1,
          y: 1,
          duration: RAIL_ANIM_MS,
          ease: "back.out(1.6)",
        });
      } else {
        this.railMarkerGfx.alpha = 1;
        this.railMarkerGfx.scale.set(1);
      }
    }
    this.railRendered = true;
  }
  private drawRail(state: CardRailState): void {
    const theme = activeTheme.gameTheme;
    const accent = hexToNum(state.kind === "saga" ? theme.counter.lore : theme.counter.level);
    const shellX = this.cw - RAIL_RIGHT - RAIL_W;
    const shellY = Math.round(this.ch * RAIL_TOP_FRAC);
    const shellH = this.ch - shellY - Math.round(this.ch * RAIL_BOTTOM_FRAC);
    const trackX = shellX + RAIL_W / 2;
    this.railContainer.position.set(0, 0);
    this.railTrackX = trackX;
    this.railNotchYs = state.notches.map(
      (_, index) => shellY + (shellH * (index + 0.5)) / state.max,
    );
    this.railBgGfx.clear();
    this.railBgGfx.roundRect(shellX, shellY, RAIL_W, shellH, RAIL_W / 2);
    this.railBgGfx.fill({ color: hexToNum(theme.canvas.shadow), alpha: 0.78 });
    this.railBgGfx.roundRect(shellX, shellY, RAIL_W, shellH, RAIL_W / 2);
    this.railBgGfx.stroke({ color: accent, width: 1, alpha: 0.7 });
    this.railTrackGfx.clear();
    const firstY = this.railNotchYs[0] ?? shellY + shellH / 2;
    const lastY = this.railNotchYs[this.railNotchYs.length - 1] ?? firstY;
    this.railTrackGfx.roundRect(trackX - 1, firstY, 2, Math.max(1, lastY - firstY), 1);
    this.railTrackGfx.fill({ color: hexToNum(theme.textMuted), alpha: 0.5 });
    if (state.current > 0) {
      const currentY = this.railNotchYs[Math.min(state.current, state.max) - 1] ?? firstY;
      this.railTrackGfx.roundRect(trackX - 1, firstY, 2, Math.max(1, currentY - firstY), 1);
      this.railTrackGfx.fill({ color: accent, alpha: 0.85 });
    }
    for (let i = 0; i < this.railNotchYs.length; i++) {
      const y = this.railNotchYs[i]!;
      const reached = state.notches[i]?.reached ?? false;
      this.railTrackGfx.circle(trackX, y, 4.5);
      if (reached) this.railTrackGfx.fill({ color: accent, alpha: 0.45 });
      else this.railTrackGfx.fill({ color: hexToNum(theme.canvas.shadow), alpha: 1 });
      this.railTrackGfx.circle(trackX, y, 4.5);
      this.railTrackGfx.stroke({
        color: reached ? accent : hexToNum(theme.textMuted),
        width: 1,
        alpha: reached ? 0.85 : 0.7,
      });
    }
    while (this.railLabels.length < state.notches.length) {
      const label = new Text({ text: "", style: RAIL_LABEL_STYLE });
      label.resolution = TEXT_RASTER_RESOLUTION;
      label.anchor.set(0.5);
      this.railContainer.addChild(label);
      this.railLabels.push(label);
    }
    for (let i = 0; i < this.railLabels.length; i++) {
      const label = this.railLabels[i]!;
      const notch = state.notches[i];
      if (!notch) {
        label.visible = false;
        continue;
      }
      label.visible = true;
      label.text = notch.label;
      label.alpha = notch.active ? 1 : notch.reached ? 0.9 : 0.58;
      label.position.set(trackX, this.railNotchYs[i]!);
    }
    this.railMarkerGfx.clear();
    const active = state.notches.find((notch) => notch.active);
    if (!active) {
      this.railMarkerGfx.visible = false;
      return;
    }
    this.railMarkerGfx.visible = true;
    this.railMarkerGfx.position.set(trackX, this.railNotchYs[active.position - 1]!);
    this.railMarkerGfx.circle(0, 0, RAIL_MARKER_R);
    this.railMarkerGfx.fill({ color: accent, alpha: 0.96 });
    this.railMarkerGfx.circle(0, 0, RAIL_MARKER_R);
    this.railMarkerGfx.stroke({ color: hexToNum(theme.textOnTinted), width: 1.2, alpha: 0.64 });
  }
  private updateCounters(): void {
    this.counterContainer.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.counterContainer.scale.set(1);
    this.counterContainer.alpha = 1;
    const counters = this.card.counters;
    if (!counters) return;
    const suppressLore = this.railState?.kind === "saga";
    // P1P1 / M1M1 are deliberately excluded — the net buff/debuff is conveyed by
    // the green/red P/T color instead.
    const present = Object.entries(counters).filter(
      ([t, n]) => n > 0 && t !== "P1P1" && t !== "M1M1" && !(suppressLore && t === "Lore"),
    );
    if (present.length === 0) return;
    const entries = present.slice(0, MAX_VISIBLE_COUNTERS);
    const hiddenTypeCount = present.length - entries.length;
    const iconSize = COUNTER_HEIGHT - 4;
    const fgHex = activeTheme.gameTheme.textOnTinted;
    const counterY =
      this.ch -
      COUNTER_HEIGHT -
      3 -
      (this.frameCounterReserve > 0 ? this.frameCounterReserve + 1 : 0);
    let offsetX = 3;
    for (const [type, count] of entries) {
      const color = getCounterColor(type);
      const iconName = counterIconName(type);
      const textLabel = type.slice(0, 3);
      const badge = new Container();
      const bg = new Graphics();
      let contentWidth = 0;
      let glyph: Sprite | Text;
      if (iconName) {
        const sprite = new Sprite(Texture.EMPTY);
        applyIcon(sprite, iconName, fgHex, 64, iconSize, iconSize);
        sprite.x = 4;
        sprite.y = (COUNTER_HEIGHT - iconSize) / 2;
        glyph = sprite;
        contentWidth = iconSize;
      } else {
        glyph = new Text({ text: textLabel, style: COUNTER_STYLE });
        glyph.resolution = TEXT_RASTER_RESOLUTION;
        glyph.anchor.set(0, 0.5);
        glyph.x = 4;
        glyph.y = COUNTER_HEIGHT / 2;
        contentWidth = glyph.width;
      }
      let countText: Text | null = null;
      let countWidth = 0;
      if (count > 1) {
        countText = new Text({ text: ` ${count}`, style: COUNTER_STYLE });
        countText.resolution = TEXT_RASTER_RESOLUTION;
        countText.anchor.set(0, 0.5);
        countText.x = 4 + contentWidth;
        countText.y = COUNTER_HEIGHT / 2;
        countWidth = countText.width;
      }
      const bw = 4 + contentWidth + countWidth + 4;
      bg.roundRect(0, 0, bw, COUNTER_HEIGHT, COUNTER_RADIUS);
      bg.fill({ color, alpha: 0.9 });
      bg.stroke({ color: hexToNum(activeTheme.gameTheme.canvas.shadow), width: 1, alpha: 0.2 });
      badge.addChild(bg);
      badge.addChild(glyph);
      if (countText) badge.addChild(countText);
      badge.x = offsetX;
      badge.y = counterY;
      this.counterContainer.addChild(badge);
      offsetX += bw + 2;
    }
    if (hiddenTypeCount > 0) {
      const badge = new Container();
      const bg = new Graphics();
      const label = new Text({ text: `+${hiddenTypeCount}`, style: COUNTER_STYLE });
      label.resolution = TEXT_RASTER_RESOLUTION;
      label.anchor.set(0, 0.5);
      label.x = 4;
      label.y = COUNTER_HEIGHT / 2;
      const bw = 4 + label.width + 4;
      bg.roundRect(0, 0, bw, COUNTER_HEIGHT, COUNTER_RADIUS);
      bg.fill({ color: hexToNum(activeTheme.gameTheme.counter.default), alpha: 0.9 });
      bg.stroke({ color: hexToNum(activeTheme.gameTheme.canvas.shadow), width: 1, alpha: 0.2 });
      badge.addChild(bg);
      badge.addChild(label);
      badge.x = offsetX;
      badge.y = counterY;
      this.counterContainer.addChild(badge);
    }
    const bounds = this.counterContainer.getLocalBounds().rectangle;
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    this.counterContainer.pivot.set(centerX, centerY);
    this.counterContainer.position.set(centerX, centerY);
  }
  private updateDamage(): void {
    const card = this.card;
    const dmg = card.damage ?? 0;
    if (dmg <= 0) {
      this.damageGfx.visible = false;
      return;
    }
    const tough = parseInt(card.toughness ?? "0", 10);
    const alpha = Math.min(0.5, (tough > 0 ? dmg / tough : 1) * 0.5);
    this.damageGfx.visible = true;
    this.damageGfx.clear();
    // Mini-frame washes only the art window between the bars so they stay clean;
    // art / realistic washes the whole rounded card.
    if (this.frameNameBandH > 0) {
      const top = this.frameNameBandH;
      this.damageGfx.rect(0, top, this.cw, this.ch - top - this.frameTypeBandH);
    } else {
      this.damageGfx.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS);
    }
    this.damageGfx.fill({ color: hexToNum(activeTheme.gameTheme.pt.lethal), alpha });
  }

  setElevation(amount: number): void {
    const elevation = Math.max(0, Math.min(1, amount));
    if (elevation === this.elevation) return;
    this.elevation = elevation;
    this.updateShadow();
  }

  private updateShadow(): void {
    this.shadowGfx.position.set(
      CARD_SHADOW.restingOffsetX + this.elevation * CARD_SHADOW.liftOffsetX,
      CARD_SHADOW.restingOffsetY + this.elevation * CARD_SHADOW.liftOffsetY,
    );
    this.shadowGfx.alpha =
      CARD_SHADOW.restingAlpha +
      this.elevation * (CARD_SHADOW.liftedAlpha - CARD_SHADOW.restingAlpha);
  }

  setHitPad(pad: number): void {
    this.hitPad = pad;
  }
  setChromeScale(scale: number): void {
    if (this.chromeScale === scale) return;
    this.chromeScale = scale;
    this.refreshCardRadiusChrome();
    if (this.promptReferenceColor != null) this.setPromptReference(this.promptReferenceColor);
  }
  setRing(color: number | null, alpha = 1): void {
    this.lastRing = color == null ? null : { color, alpha };
    this.playableRingColor = null;
    this.pulseRing.hide();
    this.ringGfx.clear();
    if (color == null) return;
    this.drawRingStroke(color, alpha);
  }
  setPlayableRing(color: number | null): void {
    this.playableRingColor = color;
    if (color == null) {
      this.pulseRing.hide();
      return;
    }
    this.lastRing = null;
    this.ringGfx.clear();
    this.pulseRing.show(
      0,
      0,
      this.cw,
      this.ch,
      this.cardRadius(),
      color,
      PULSE_RING.strokeWidth * this.chromeScale,
    );
  }

  setPromptReference(color: number | null): void {
    if (this.promptReferenceColor === color && color == null) return;
    this.promptReferenceColor = color;
    gsap.killTweensOf(this.promptReferenceGfx);
    this.promptReferenceGfx.clear();
    this.promptReferenceGfx.alpha = 1;
    if (color == null) return;
    const radius = this.cardRadius();
    const outer = 7 * this.chromeScale;
    const inner = 3 * this.chromeScale;
    this.promptReferenceGfx
      .roundRect(-outer, -outer, this.cw + outer * 2, this.ch + outer * 2, radius + outer)
      .stroke({ color, width: outer * 1.25, alpha: 0.2 });
    this.promptReferenceGfx
      .roundRect(-inner, -inner, this.cw + inner * 2, this.ch + inner * 2, radius + inner)
      .stroke({ color, width: inner, alpha: 0.95 });
    if (animationsEnabled()) {
      gsap.fromTo(
        this.promptReferenceGfx,
        { alpha: 0.62 },
        { alpha: 1, duration: 0.65, ease: "sine.inOut", repeat: -1, yoyo: true },
      );
    }
  }

  setOwnerRing(color: number | null): void {
    this.lastOwnerRing = color;
    this.ownerRingGfx.clear();
    if (color == null) return;
    const o = RING_INSET + 3;
    this.ownerRingGfx.roundRect(-o, -o, this.cw + o * 2, this.ch + o * 2, this.cardRadius() + o);
    this.ownerRingGfx.stroke({ color, width: 2.5 * this.chromeScale });
  }
  setDoomed(active: boolean): void {
    if (this.doomedGfx.visible === active) return;
    this.doomedGfx.visible = active;
    this.doomedGfx.clear();
    if (!active) return;
    this.doomedGfx.roundRect(0, 0, this.cw, this.ch, CARD_RADIUS);
    this.doomedGfx.fill({
      color: hexToNum(activeTheme.gameTheme.pt.lethal),
      alpha: DOOMED_FILL_ALPHA,
    });
  }
  withShadowHidden<T>(fn: () => T): T {
    const prev = this.shadowGfx.visible;
    this.shadowGfx.visible = false;
    try {
      return fn();
    } finally {
      this.shadowGfx.visible = prev;
    }
  }
  private cardRadius(): number {
    return this.usesHandRulesView ? rulesCardRadius(this.cw, this.ch) : CARD_RADIUS;
  }
  private refreshCardRadiusChrome(): void {
    this.updateFoil();
    if (this.lastRing) {
      this.ringGfx.clear();
      this.drawRingStroke(this.lastRing.color, this.lastRing.alpha);
    }
    if (this.playableRingColor != null) {
      this.pulseRing.show(
        0,
        0,
        this.cw,
        this.ch,
        this.cardRadius(),
        this.playableRingColor,
        PULSE_RING.strokeWidth * this.chromeScale,
      );
    }
    if (this.lastOwnerRing != null) this.setOwnerRing(this.lastOwnerRing);
  }
  private drawRingStroke(color: number, alpha: number): void {
    this.ringGfx.roundRect(0, 0, this.cw, this.ch, this.cardRadius());
    this.ringGfx.stroke({ color, width: 2 * this.chromeScale, alpha });
  }
}
