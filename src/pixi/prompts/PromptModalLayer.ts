import {
  DISPLAY_FONT_FAMILY,
  getUiControlFloor,
  getUiControlHeight,
  getUiFontFloor,
  getUiFontSize,
  isTouchUi,
  UI_FONT_FAMILY,
} from "@/themes/typography";
import {
  Container,
  type FederatedWheelEvent,
  FederatedPointerEvent,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  TextStyle,
  type Texture,
} from "pixi.js";
import { OPPONENT_SEATS } from "@/components/game/game.types";
import { getInitials, opponentsInTurnOrder } from "@/components/game/game.utils";
import { stripUsernameTag } from "@/lib/username";
import { hexToNum, mixNum } from "@/pixi/colorUtils";
import { CardSprite } from "@/pixi/CardSprite";
import { cachedAvatarTexture, loadAvatarTexture } from "@/pixi/hud/avatarTextureCache";
import { loadManaSymbolTexture } from "@/pixi/manaSymbolCache";
import { ensureTextContrast, readableTextColor } from "@/themes/gameTheme";
import { TOUCH_MOVE_SLOP_PX } from "@/lib/responsive";
import {
  CARD_H,
  CARD_RADIUS,
  CARD_W,
  GAME_CARD_SIZES,
  PROMPT_CARD_GAP,
  PROMPT_CARD_MODAL_MAX_WIDTH,
  PROMPT_CARD_ROW_GAP,
  PROMPT_MODAL_VIEWPORT_MARGIN,
} from "@/components/game/game.constants";
import type {
  CardDto,
  ChooseCombatDamageAssignmentInput,
  PromptPresentation,
  ReorderItem,
  ScryDestination,
  SelectionOption,
  TargetRef,
} from "@/protocol";
import { animationsEnabled } from "@/pixi/effects/enabled";
import { noteUserInteraction } from "@/lib/interactionQuiet";
import { gsap } from "@/pixi/effects/gsap";
import { createRollToken, setRollTokenValue } from "./dice/DiceGeometry";
import {
  ROLL_IMPACT_MS,
  ROLL_SETTLE_MS,
  rollingDieValue,
  rollSeed,
  rollTrajectory,
} from "./dice/DiceAnimation";
import {
  CARD_ASPECT_RATIO,
  CARD_TILE_EDGE_INSET,
  MODAL_BODY_BOTTOM_PADDING,
  MODAL_MIN_HEIGHT,
  MODAL_SCROLL_LINE_HEIGHT,
  MODAL_SCROLL_MAX_STEP,
  MODAL_SCROLL_SCALE,
  PANEL_PADDING,
  REORDER_CARD_INSET,
  REORDER_LAYOUT_SETTLE_SECONDS,
  REORDER_MODAL_VERTICAL_RESERVE,
  REORDER_ORDER_ZONE_ID,
  REORDER_PREVIEW_SECONDS,
  ROW_GAP,
  type RollDisplayEntry,
  SCRY_LAYOUT_SETTLE_SECONDS,
  SOURCE_CARD_GAP,
  parseCombatNumber,
  promptRichText,
  promptText,
  PromptLayerBase,
  truncatePromptText,
} from "./PromptLayerBase";
import type { PromptButton } from "./PromptButton";
import { promptCardSections } from "./promptCardSections";

const CHOICE_MODAL_WIDTH = 560;
const CARD_PROMPT_MIN_WIDTH = 360;
const CHOICE_SEARCH_HEIGHT = 52;
const CHOICE_SEARCH_COUNT_MIN_WIDTH = 240;
const CARD_SECTION_HEADER_HEIGHT = 46;
const SCRY_POOL_DRAG_SCALE = 0.5;
const MODAL_SCROLL_HALF_LIFE_MS = 22;
const MODAL_SCROLL_SNAP_PIXELS = 0.5;
const MODAL_TRACKPAD_MAX_STEP = 320;
const MODAL_WHEEL_MAX_STEP = 240;
const MODAL_WHEEL_LINE_HEIGHT = 28;
const MODAL_WHEEL_SCALE = 0.85;
const SCROLLBAR_WIDTH = 5;
const SCROLLBAR_RIGHT_INSET = 5;
const SCROLLBAR_HIT_WIDTH = 16;
type PromptModalHeaderLayout = "stacked" | "inline-guidance";

interface CardGridSlot {
  card: CardDto;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CardGridHeaderLayout {
  label: string;
  x: number;
  y: number;
  width: number;
}

interface MountedCardTile {
  tile: Container;
  sprite: CardSprite;
  card: CardDto;
  width: number;
  height: number;
  selected: boolean;
  disabled: boolean;
  selectionOverlay: Container | null;
  disabledOverlay: Graphics | null;
}

interface CardGridState {
  cards: CardDto[];
  min: number;
  max: number;
  reveal: boolean;
  showFilter: boolean;
  horizontalScroll: boolean;
  width: number;
  cardAreaWidth: number;
  cardWidth: number;
  cardHeight: number;
  rowHeight: number;
  cardSizes: Array<{ width: number; height: number }>;
  body: Container;
  parent: Container;
  cardRow: Container | null;
  headerNodes: Container[];
  emptyNode: Text | null;
  panStatus: Text | null;
  panLimit: number;
  compactCardSpacing: number;
  visibleCount: number;
  updatePanStatus: (() => void) | null;
  slots: CardGridSlot[];
  mounted: Map<string, MountedCardTile>;
  layoutGeneration: number;
  mountedGeneration: number;
  mountedFirst: number;
  mountedLast: number;
  footer: Container;
  statusText: Text;
  confirmButton: PromptButton;
}

export abstract class PromptModalLayer extends PromptLayerBase {
  protected rematchBadges: Array<{ container: Container; face: Container; baseY: number }> = [];
  protected announcedRematchRequests = new Set<string>();
  protected cardGrid: CardGridState | null = null;

  private get successForeground(): string {
    return ensureTextContrast(
      this.theme.gameTheme.success,
      this.theme.appTheme.muted,
      this.theme.appTheme.foreground,
      4.5,
    );
  }

  protected renderModal(): void {
    const input = this.spec!.currentPrompt!.input;
    const isDiceRoll = input.type === "diceRolled";
    const boardContext =
      input.type === "chooseCombatDamageAssignment" ||
      input.type === "chooseDamageAssignmentOrder" ||
      (input.type === "chooseBoolean" && input.presentation.targets.length > 0);
    const backdrop = new Graphics().rect(0, 0, this.viewportWidth, this.viewportHeight).fill({
      color: hexToNum(this.theme.appTheme.overlay),
      alpha: isDiceRoll ? 0.3 : boardContext ? 0.38 : 0.76,
    });
    backdrop.eventMode = "static";
    if (isDiceRoll) {
      backdrop.cursor = "pointer";
      backdrop.on("pointertap", () => this.handleRollStagePress());
    } else {
      backdrop.on("pointerdown", () => this.setSelectionFilterFocused(false));
    }
    backdrop.hitArea = new Rectangle(0, 0, this.viewportWidth, this.viewportHeight);
    this.container.addChild(backdrop);
    switch (input.type) {
      case "chooseBoolean":
        this.renderBoolean(input.presentation, input.denyLabel, input.confirmLabel);
        break;
      case "chooseFromSelection":
        this.renderSelection(input.presentation, input.options, input.minTotal, input.maxTotal);
        break;
      case "chooseStartingPlayer": {
        const players = this.spec!.gameView.players;
        const options = input.playerIds.map((playerId) => ({
          label: players.find((player) => player.id === playerId)?.name ?? playerId,
          weight: 1,
          canRepeat: false,
        }));
        this.renderSelection(
          { title: "Choose who plays first", targets: [] },
          options,
          1,
          1,
          ([index]) =>
            this.spec!.respond({
              type: "chooseStartingPlayerDecision",
              playerId: input.playerIds[index],
            }),
        );
        break;
      }
      case "revealCards":
        this.renderCards(input.presentation, input.cards, 0, 0, true);
        break;
      case "chooseCards":
        this.renderCards(input.presentation, input.cards, input.min, input.max, false);
        break;
      case "chooseColor":
        this.renderColors(input.presentation, input.validColors, input.amount, input.repeatAllowed);
        break;
      case "chooseNumber":
        this.renderNumber(input.presentation, input.min, input.max);
        break;
      case "reorder":
        this.renderReorder(input.presentation, input.items);
        break;
      case "scry":
        this.renderScry(input.presentation, input.cards, input.zones);
        break;
      case "chooseCombatDamageAssignment":
        this.renderCombatDamage(input);
        break;
      case "chooseDamageAssignmentOrder":
        this.renderDamageOrder();
        break;
      case "diceRolled":
        this.renderDice(input.presentation, input.sides, input.rolls);
        break;
    }
    this.finalizeModalScroll();
    this.animateReorderLayout();
    this.animateScryLayout();
  }

  protected createModalShell(
    width: number,
    height: number,
    presentation: PromptPresentation,
    minimizable = true,
    footerHeight = 0,
    footerContentHeight = 36,
    cardHints = false,
    headerLayout: PromptModalHeaderLayout = "stacked",
    titleStyle: { size: number; color: string } | null = null,
  ): {
    panel: Container;
    body: Container;
    bodyTop: number;
    footer: Container;
    footerHintWidth: number;
  } {
    const sourceCard = this.spec?.gameOver ? null : this.promptSourceCard();
    footerContentHeight = Math.max(footerContentHeight, getUiControlFloor());
    if (footerHeight > 0) footerHeight = Math.max(footerHeight, footerContentHeight + 16);
    const modalHeight = this.layerPresentation.modalHeight(
      this.viewportHeight,
      height,
      PROMPT_MODAL_VIEWPORT_MARGIN,
    );
    const sourceSize = this.promptSourceCardDisplayDimensions();
    const clusterWidth = width + SOURCE_CARD_GAP + sourceSize.width;
    const externalSource =
      !!sourceCard &&
      sourceSize.width > 0 &&
      clusterWidth <= this.layoutWidth - 24 &&
      sourceSize.height <= this.viewportHeight - PROMPT_MODAL_VIEWPORT_MARGIN;
    const x = externalSource
      ? Math.round((this.layoutWidth - clusterWidth) / 2)
      : Math.round((this.layoutWidth - width) / 2);
    const clusterHeight = externalSource ? Math.max(modalHeight, sourceSize.height) : modalHeight;
    const y = Math.round((this.viewportHeight - clusterHeight) / 2);
    const sourceLeft = width + SOURCE_CARD_GAP;
    const panel = this.panel(width, modalHeight, x, y, 12);
    const panelBackground = panel.children[0] as Graphics;
    panel.eventMode = "static";
    panel.on("pointerdowncapture", (event: FederatedPointerEvent) => {
      const filter = this.selectionFilterView;
      if (!filter) return;
      let target = event.target as Container | null;
      while (target && target !== filter.container) target = target.parent;
      this.setSelectionFilterFocused(target === filter.container);
    });
    panel.hitArea = new Rectangle(0, 0, width, modalHeight);
    panel.accessible = true;
    panel.accessibleTitle = presentation.title;
    panel.tabIndex = -1;
    const sourceState = sourceCard ? this.promptCardState(sourceCard) : null;
    const sourceInitialScale =
      sourceSize.width > 0 && sourceSize.height > 0
        ? Math.min(sourceSize.width, sourceSize.height) / CARD_W
        : 1;
    const sourceSprite =
      sourceCard && sourceState
        ? new CardSprite(sourceCard, "hand", {
            previewFace: sourceState.face,
            handRulesView: sourceState.rulesView,
            handRulesScale: sourceInitialScale,
            onVisualChange: this.callbacks.onRenderRequested,
          })
        : null;
    let sourceWidth = 0;
    let sourceHeight = 0;
    let sourceX = 0;
    let sourceY = 0;
    let placeSourceSprite: (() => void) | null = null;
    if (sourceSprite && sourceCard) {
      this.configurePromptCardSprite(sourceSprite, sourceCard);
      sourceSprite.setHandRulesHighlight(this.spec?.currentPrompt?.sourceAbilityText ?? "");
      sourceWidth = sourceSize.width;
      sourceHeight = sourceSize.height;
      placeSourceSprite = () => {
        const rotated =
          sourceSprite.horizontalFrame && !this.promptCardState(sourceCard).horizontalFlipped;
        sourceSprite.rotation = rotated ? -Math.PI / 2 : 0;
        const horizontal = sourceSprite.horizontalFrame && !rotated;
        const cardWidth = horizontal ? CARD_H : CARD_W;
        const cardHeight = horizontal ? CARD_W : CARD_H;
        const scale = Math.min(sourceWidth / cardWidth, sourceHeight / cardHeight);
        sourceSprite.scale.set(scale);
        sourceSprite.setHandRulesScale(scale);
        sourceSprite.syncHandControlsScale();
        sourceSprite.position.set(
          sourceX + (cardWidth * scale) / 2,
          sourceY + (cardHeight * scale) / 2,
        );
      };
      sourceSprite.onReorient = placeSourceSprite;
      sourceSprite.cursor = "pointer";
      sourceSprite.accessible = true;
      sourceSprite.accessibleTitle = `${sourceCard.identity.name}, source card`;
      sourceSprite.accessibleHint = "Focus or hover, then change view or flip face";
      sourceSprite.tabIndex = 0;
      this.bindPromptCardActivation(sourceSprite, sourceCard, sourceSprite, false);
      panel.addChild(sourceSprite);
    }
    const inlineSource = !!sourceSprite && !externalSource;
    const inlineGuidance =
      this.layerPresentation.actionStyle === "minimal" &&
      headerLayout === "inline-guidance" &&
      !inlineSource &&
      width >= 720;
    const header = new Container();
    panel.addChild(header);
    const titleX = PANEL_PADDING;
    const overflowHeader = new Container();
    const titleWidth = Math.max(1, width - titleX - 60);
    const title = promptRichText(
      presentation.title,
      titleStyle?.size ?? (this.viewportWidth < 760 ? 18 : 22),
      titleStyle?.color ?? this.theme.appTheme.foreground,
      titleWidth,
      { weight: "700" },
    );
    title.position.set(titleX, 16);
    header.addChild(title);
    let bodyTop = 16 + title.height + 8;
    if (sourceSprite && placeSourceSprite) {
      if (externalSource) {
        sourceX = sourceLeft;
        sourceY = 0;
        panel.hitArea = new Rectangle(
          0,
          0,
          sourceLeft + sourceWidth,
          Math.max(modalHeight, sourceY + sourceHeight),
        );
      } else {
        sourceX = Math.max(PANEL_PADDING, width - PANEL_PADDING - sourceWidth);
        sourceY = 48;
        bodyTop = Math.max(bodyTop, sourceY + sourceHeight + 8);
      }
      sourceSprite.onReorient?.();
    }
    if (inlineGuidance) {
      const guidanceText = [presentation.description, presentation.text]
        .filter(Boolean)
        .join(" · ");
      if (guidanceText) {
        const guidanceX = titleX + title.width + 28;
        const guidance = promptRichText(
          guidanceText,
          12,
          this.theme.appTheme["muted-foreground"],
          Math.max(120, width - guidanceX - PANEL_PADDING - (minimizable ? 28 : 0)),
          { role: "body" },
        );
        guidance.alpha = 0.9;
        guidance.position.set(guidanceX, 16);
        header.addChild(guidance);
        bodyTop = Math.max(bodyTop, 16 + guidance.height + 8);
      }
      const targetBadges = this.buildPromptTargetBadges(
        presentation.targets,
        width - PANEL_PADDING * 2,
      );
      if (targetBadges) {
        targetBadges.position.set(PANEL_PADDING, bodyTop);
        header.addChild(targetBadges);
        bodyTop += targetBadges.height + 8;
      }
    } else {
      const targetBanner = this.buildPromptTargetBanner(
        presentation.targets,
        presentation.description,
        width - PANEL_PADDING * 2,
      );
      if (targetBanner) {
        targetBanner.position.set(PANEL_PADDING, bodyTop);
        header.addChild(targetBanner);
        bodyTop += targetBanner.height + 10;
      } else {
        if (presentation.description) {
          const description = promptRichText(
            presentation.description,
            14,
            this.theme.appTheme.foreground,
            width - PANEL_PADDING * 2,
            { role: "body" },
          );
          description.alpha = 0.9;
          description.position.set(PANEL_PADDING, bodyTop);
          header.addChild(description);
          bodyTop += description.height + 6;
        }
        const targetBadges = this.buildPromptTargetBadges(
          presentation.targets,
          width - PANEL_PADDING * 2,
        );
        if (targetBadges) {
          targetBadges.position.set(PANEL_PADDING, bodyTop);
          header.addChild(targetBadges);
          bodyTop += targetBadges.height + 10;
        }
      }
      if (presentation.text) {
        const rules = promptRichText(
          presentation.text,
          12,
          this.theme.appTheme["muted-foreground"],
          width - PANEL_PADDING * 2,
          { role: "body" },
        );
        rules.position.set(PANEL_PADDING, bodyTop);
        header.addChild(rules);
        bodyTop += rules.height + 8;
      }
    }
    if (minimizable) {
      const minimizeIcon = this.makeIcon(
        "lucide-inspect-board",
        22,
        this.theme.appTheme.foreground,
      );
      const minimize = new Container();
      minimize.addChild(minimizeIcon);
      minimize.eventMode = "static";
      minimize.cursor = "pointer";
      const targetSize = Math.max(32, getUiControlFloor());
      minimize.hitArea = new Rectangle(-targetSize / 2, -targetSize / 2, targetSize, targetSize);
      minimize.on("pointerover", () => {
        minimizeIcon.alpha = 0.75;
      });
      minimize.on("pointerout", () => {
        minimizeIcon.alpha = 1;
      });
      minimize.on("focusin", () => {
        minimizeIcon.alpha = 0.75;
      });
      minimize.on("focusout", () => {
        minimizeIcon.alpha = 1;
      });
      minimize.on("pointertap", () => this.spec!.onHideModal());
      minimize.accessible = true;
      minimize.accessibleTitle = "Hide prompt to inspect battlefield";
      minimize.tabIndex = 0;
      const minimizeInset = Math.max(22, 12 + getUiControlFloor() / 2);
      minimize.position.set(width - minimizeInset, minimizeInset);
      header.addChild(minimize);
    }

    let overflowHeight = 0;
    if (bodyTop > modalHeight - footerHeight - getUiControlHeight() * 2 - CHOICE_SEARCH_HEIGHT) {
      if (sourceSprite && !externalSource) {
        overflowHeader.addChild(sourceSprite);
        sourceX = Math.max(0, (width - PANEL_PADDING * 2 - sourceWidth) / 2);
        sourceY = 0;
        placeSourceSprite?.();
        overflowHeight = sourceHeight + 12;
      }
      for (const child of [...header.children]) {
        if (child === title || child.eventMode !== "none") continue;
        overflowHeader.addChild(child);
        child.position.set(0, overflowHeight);
        overflowHeight += child.height + 8;
      }
      bodyTop = Math.max(16 + title.height + 8, getUiControlHeight() + 20);
    }
    bodyTop = Math.round(bodyTop);
    const viewportHeight = Math.max(
      0,
      modalHeight - bodyTop - footerHeight - MODAL_BODY_BOTTOM_PADDING,
    );
    const mask = new Graphics()
      .rect(PANEL_PADDING, bodyTop, width - PANEL_PADDING * 2, viewportHeight)
      .fill({ color: hexToNum(this.theme.appTheme.foreground) });
    panel.addChild(mask);
    const scrollBody = new Container();
    scrollBody.position.set(PANEL_PADDING, bodyTop);
    scrollBody.mask = mask;
    panel.addChild(scrollBody);
    scrollBody.addChild(overflowHeader);
    const body = new Container();
    body.y = overflowHeight;
    scrollBody.addChild(body);

    const scrollTrack = new Graphics();
    scrollTrack.eventMode = "static";
    scrollTrack.cursor = "pointer";
    const scrollThumb = new Graphics();
    scrollThumb.eventMode = "none";
    scrollTrack.visible = false;
    scrollThumb.visible = false;
    panel.addChild(scrollTrack, scrollThumb);

    const footer = new Container();
    let footerBackground: Graphics | null = null;
    let footerHintWidth = 0;
    if (footerHeight > 0) {
      const footerTop = modalHeight - footerHeight;
      footerBackground = new Graphics()
        .moveTo(0, footerTop)
        .lineTo(width, footerTop)
        .lineTo(width, modalHeight - 12)
        .arc(width - 12, modalHeight - 12, 12, 0, Math.PI / 2)
        .lineTo(12, modalHeight)
        .arc(12, modalHeight - 12, 12, Math.PI / 2, Math.PI)
        .closePath()
        .fill({ color: hexToNum(this.theme.appTheme.card), alpha: 0.98 })
        .moveTo(0, footerTop)
        .lineTo(width, footerTop)
        .stroke({ color: hexToNum(this.theme.appTheme.border), width: 1, alpha: 0.8 });
      footer.position.set(
        PANEL_PADDING,
        footerTop + Math.max(8, (footerHeight - footerContentHeight) / 2),
      );
      if (cardHints) {
        const shortcuts = this.promptCardShortcutHint();
        if (shortcuts) {
          const hint = promptText(shortcuts, 10, this.theme.appTheme["muted-foreground"], {
            role: "meta",
          });
          hint.position.set(0, footerContentHeight - hint.height);
          footer.addChild(hint);
          footerHintWidth = hint.width;
        }
      }
      panel.addChild(footerBackground, footer);
    }

    panel.on("wheel", (event: FederatedWheelEvent) => this.scrollModal(event));
    this.modalBody = {
      panel,
      panelBackground,
      body: scrollBody,
      bodyTop,
      width,
      height: modalHeight,
      hitWidth: externalSource ? width + SOURCE_CARD_GAP + sourceWidth : width,
      externalSourceHeight: externalSource ? sourceHeight : 0,
      footerHeight,
      footerContentHeight,
      footer,
      footerBackground,
      mask,
      viewportHeight,
      scrollTrack,
      scrollThumb,
      scrollThumbHeight: 0,
      scrollThumbActive: false,
    };
    {
      let dragPointerId: number | null = null;
      let dragGrabOffset = 0;
      let trackHovered = false;
      const syncThumbHighlight = () => {
        const state = this.modalBody;
        if (!state) return;
        const active = trackHovered || dragPointerId !== null;
        if (state.scrollThumbActive === active) return;
        state.scrollThumbActive = active;
        this.drawModalScrollThumb(state);
        this.callbacks.onRenderRequested?.();
      };
      const scrollToLocalY = (localY: number, grabOffset: number) => {
        const state = this.modalBody;
        if (!state || this.modalScrollMax <= 0) return;
        const travel = Math.max(1, state.viewportHeight - state.scrollThumbHeight);
        const ratio = Math.max(0, Math.min(1, (localY - grabOffset - state.bodyTop) / travel));
        this.modalScrollOffset = ratio * this.modalScrollMax;
        this.modalScrollTarget = this.modalScrollOffset;
        this.syncModalScrollPosition();
        this.callbacks.onRenderRequested?.();
      };
      scrollTrack.on("pointerover", () => {
        trackHovered = true;
        syncThumbHighlight();
      });
      scrollTrack.on("pointerout", () => {
        trackHovered = false;
        syncThumbHighlight();
      });
      scrollTrack.on("pointerdown", (event: FederatedPointerEvent) => {
        if (event.button !== 0 || this.modalScrollMax <= 0) return;
        const state = this.modalBody;
        if (!state) return;
        event.stopPropagation();
        const localY = panel.toLocal(event.global).y;
        const thumbTop = state.scrollThumb.y;
        const onThumb = localY >= thumbTop && localY <= thumbTop + state.scrollThumbHeight;
        dragPointerId = event.pointerId;
        dragGrabOffset = onThumb ? localY - thumbTop : state.scrollThumbHeight / 2;
        scrollTrack.cursor = "grabbing";
        syncThumbHighlight();
        if (!onThumb) scrollToLocalY(localY, dragGrabOffset);
      });
      scrollTrack.on("globalpointermove", (event: FederatedPointerEvent) => {
        if (event.pointerId !== dragPointerId) return;
        scrollToLocalY(panel.toLocal(event.global).y, dragGrabOffset);
      });
      const finishThumbDrag = (event: FederatedPointerEvent) => {
        if (event.pointerId !== dragPointerId) return;
        dragPointerId = null;
        scrollTrack.cursor = "pointer";
        syncThumbHighlight();
      };
      scrollTrack.on("pointerup", finishThumbDrag);
      scrollTrack.on("pointerupoutside", finishThumbDrag);
      scrollTrack.on("pointercancel", finishThumbDrag);
    }
    {
      let touchId: number | null = null;
      let touchStartY = 0;
      let scrollStart = 0;
      let didScroll = false;
      let scrolledTouchId: number | null = null;
      panel.on("pointerdowncapture", (event: FederatedPointerEvent) => {
        if (event.pointerType !== "touch" || touchId !== null) return;
        scrolledTouchId = null;
        if (this.modalScrollMax <= 0) return;
        const state = this.modalBody!;
        const { x: localX, y: localY } = panel.toLocal(event.global);
        if (
          localX < PANEL_PADDING ||
          localX > state.width - PANEL_PADDING ||
          localY < state.bodyTop ||
          localY > state.bodyTop + state.viewportHeight
        )
          return;
        touchId = event.pointerId;
        didScroll = false;
        touchStartY = localY;
        scrollStart = this.modalScrollOffset;
      });
      panel.on("globalpointermove", (event: FederatedPointerEvent) => {
        if (touchId !== event.pointerId || this.drag?.pointerId === event.pointerId) return;
        const delta = panel.toLocal(event.global).y - touchStartY;
        if (!didScroll && Math.abs(delta) < TOUCH_MOVE_SLOP_PX) return;
        didScroll = true;
        scrolledTouchId = event.pointerId;
        event.preventDefault();
        this.promptCardLongPress.cancel();
        this.modalScrollOffset = Math.max(0, Math.min(this.modalScrollMax, scrollStart - delta));
        this.modalScrollTarget = this.modalScrollOffset;
        this.syncModalScrollPosition();
        this.callbacks.onRenderRequested?.();
      });
      panel.on("pointerup", (event: FederatedPointerEvent) => {
        if (touchId === event.pointerId) touchId = null;
      });
      panel.on("pointerupoutside", (event: FederatedPointerEvent) => {
        if (touchId === event.pointerId) touchId = null;
        if (scrolledTouchId === event.pointerId) scrolledTouchId = null;
      });
      const cancelTouch = (event: PointerEvent) => {
        if (touchId === event.pointerId) touchId = null;
        if (scrolledTouchId === event.pointerId) scrolledTouchId = null;
      };
      window.addEventListener("pointercancel", cancelTouch, true);
      panel.once("destroyed", () => window.removeEventListener("pointercancel", cancelTouch, true));
      panel.on("pointertapcapture", (event: FederatedPointerEvent) => {
        if (event.pointerType === "touch" && event.pointerId === scrolledTouchId) {
          event.stopImmediatePropagation();
          scrolledTouchId = null;
        }
      });
    }
    this.container.addChild(panel);
    return { panel, body, bodyTop, footer, footerHintWidth };
  }

  protected resizeModalShell(
    state: NonNullable<PromptModalLayer["modalBody"]>,
    height: number,
  ): void {
    state.height = height;
    state.viewportHeight = Math.max(
      0,
      height - state.bodyTop - state.footerHeight - MODAL_BODY_BOTTOM_PADDING,
    );
    const layoutHeight = Math.max(height, state.externalSourceHeight);
    state.panel.position.y = Math.round((this.viewportHeight - layoutHeight) / 2);
    state.panel.hitArea = new Rectangle(0, 0, state.hitWidth, layoutHeight);
    state.panelBackground
      .clear()
      .roundRect(0, 0, state.width, height, 12)
      .fill({ color: hexToNum(this.theme.appTheme.card), alpha: 0.97 })
      .stroke({ color: hexToNum(this.theme.appTheme.border), width: 1, alpha: 0.9 });
    state.mask
      .clear()
      .rect(PANEL_PADDING, state.bodyTop, state.width - PANEL_PADDING * 2, state.viewportHeight)
      .fill({ color: hexToNum(this.theme.appTheme.foreground) });
    const trackX = state.width - SCROLLBAR_RIGHT_INSET - SCROLLBAR_WIDTH;
    state.scrollTrack
      .clear()
      .roundRect(trackX, state.bodyTop, SCROLLBAR_WIDTH, state.viewportHeight, SCROLLBAR_WIDTH / 2)
      .fill({ color: hexToNum(this.theme.appTheme.border), alpha: 0.55 });
    state.scrollTrack.hitArea = new Rectangle(
      state.width - SCROLLBAR_HIT_WIDTH - 2,
      state.bodyTop,
      SCROLLBAR_HIT_WIDTH,
      state.viewportHeight,
    );
    if (state.footerBackground) {
      const footerTop = height - state.footerHeight;
      state.footerBackground
        .clear()
        .moveTo(0, footerTop)
        .lineTo(state.width, footerTop)
        .lineTo(state.width, height - 12)
        .arc(state.width - 12, height - 12, 12, 0, Math.PI / 2)
        .lineTo(12, height)
        .arc(12, height - 12, 12, Math.PI / 2, Math.PI)
        .closePath()
        .fill({ color: hexToNum(this.theme.appTheme.card), alpha: 0.98 })
        .moveTo(0, footerTop)
        .lineTo(state.width, footerTop)
        .stroke({ color: hexToNum(this.theme.appTheme.border), width: 1, alpha: 0.8 });
      state.footer.position.set(
        PANEL_PADDING,
        footerTop + Math.max(8, (state.footerHeight - state.footerContentHeight) / 2),
      );
    }
  }

  protected scrollModal(event: FederatedWheelEvent): void {
    const state = this.modalBody;
    if (!state || this.modalScrollMax <= 0) return;
    noteUserInteraction(300);
    event.preventDefault();
    event.stopPropagation();
    const rawDelta =
      event.deltaMode === 1
        ? event.deltaY * MODAL_WHEEL_LINE_HEIGHT
        : event.deltaMode === 2
          ? event.deltaY * state.viewportHeight
          : event.deltaY;
    const isDiscreteWheelNotch =
      event.deltaMode !== 0 ||
      (Math.abs(rawDelta) >= 100 && (rawDelta % 100 === 0 || rawDelta % 120 === 0));
    if (!isDiscreteWheelNotch || !animationsEnabled()) {
      const step = Math.max(-MODAL_TRACKPAD_MAX_STEP, Math.min(MODAL_TRACKPAD_MAX_STEP, rawDelta));
      const next = Math.max(0, Math.min(this.modalScrollMax, this.modalScrollOffset + step));
      this.modalScrollTarget = next;
      this.modalScrollOffset = next;
      this.syncModalScrollPosition();
      this.callbacks.onRenderRequested?.();
      return;
    }
    const scaled = event.deltaMode === 0 ? rawDelta * MODAL_WHEEL_SCALE : rawDelta;
    const delta = Math.max(-MODAL_WHEEL_MAX_STEP, Math.min(MODAL_WHEEL_MAX_STEP, scaled));
    this.modalScrollTarget = Math.max(
      0,
      Math.min(this.modalScrollMax, this.modalScrollTarget + delta),
    );
    this.callbacks.onRenderRequested?.();
  }

  protected finalizeModalScroll(): void {
    const state = this.modalBody;
    if (!state) return;
    const footerAvailableWidth = state.width - PANEL_PADDING * 2;
    const placedFooter = state.footer.getLocalBounds();
    if (
      isTouchUi() ||
      placedFooter.x < 0 ||
      placedFooter.x + placedFooter.width > footerAvailableWidth + 1
    ) {
      let footerWidth = 0;
      let footerTop = 0;
      let footerRowHeight = 0;
      for (const child of state.footer.children) {
        if (!child.visible) continue;
        const childBounds = child.getLocalBounds();
        const childWidth = childBounds.width;
        const childHeight = childBounds.height;
        if (footerWidth > 0 && footerWidth + ROW_GAP + childWidth > footerAvailableWidth) {
          footerWidth = 0;
          footerTop += footerRowHeight + ROW_GAP;
          footerRowHeight = 0;
        }
        if (footerWidth > 0) footerWidth += ROW_GAP;
        child.position.set(footerWidth - childBounds.x, footerTop - childBounds.y);
        footerWidth += childWidth;
        footerRowHeight = Math.max(footerRowHeight, childHeight);
      }
    }
    if (state.footerHeight > 0) {
      const footerBounds = state.footer.getLocalBounds();
      state.footerContentHeight = Math.max(0, footerBounds.y + footerBounds.height);
      state.footerHeight = Math.max(state.footerHeight, state.footerContentHeight + 16);
    }
    this.updateModalScrollMetrics();
  }

  protected updateModalScrollMetrics(): void {
    const state = this.modalBody;
    if (!state) return;
    let contentHeight: number;
    if (state.contentHeightOverride != null) {
      contentHeight = state.contentHeightOverride;
    } else {
      const mask = state.body.mask;
      state.body.mask = null;
      const bounds = state.body.getLocalBounds();
      state.body.mask = mask;
      contentHeight = Math.max(0, bounds.y + bounds.height);
    }
    const fittedHeight = Math.min(
      this.viewportHeight - PROMPT_MODAL_VIEWPORT_MARGIN,
      Math.max(
        MODAL_MIN_HEIGHT,
        state.bodyTop + contentHeight + state.footerHeight + MODAL_BODY_BOTTOM_PADDING,
      ),
    );
    this.resizeModalShell(state, fittedHeight);
    const overflow = contentHeight - state.viewportHeight;
    this.modalScrollMax = overflow > 1 ? overflow : 0;
    this.modalScrollOffset = Math.min(this.modalScrollOffset, this.modalScrollMax);
    this.modalScrollTarget = Math.min(this.modalScrollTarget, this.modalScrollMax);
    const scrollable = this.modalScrollMax > 0 && state.viewportHeight > 0;
    state.scrollTrack.visible = scrollable;
    state.scrollTrack.eventMode = scrollable ? "static" : "none";
    state.scrollThumb.visible = scrollable;
    if (scrollable) {
      state.scrollThumbHeight = Math.max(
        28,
        state.viewportHeight * Math.min(1, state.viewportHeight / contentHeight),
      );
      this.drawModalScrollThumb(state);
      state.scrollThumb.x = state.width - SCROLLBAR_RIGHT_INSET - SCROLLBAR_WIDTH;
    } else {
      state.scrollThumbHeight = 0;
    }
    this.syncModalScrollPosition();
  }

  private drawModalScrollThumb(state: NonNullable<PromptModalLayer["modalBody"]>): void {
    if (state.scrollThumbHeight <= 0) return;
    const color = state.scrollThumbActive
      ? this.theme.appTheme.foreground
      : this.theme.appTheme["muted-foreground"];
    state.scrollThumb
      .clear()
      .roundRect(0, 0, SCROLLBAR_WIDTH, state.scrollThumbHeight, SCROLLBAR_WIDTH / 2)
      .fill({ color: hexToNum(color) });
  }

  protected syncModalScrollPosition(): void {
    const state = this.modalBody;
    if (!state) return;
    state.body.y = state.bodyTop - this.modalScrollOffset;
    if (this.modalScrollMax > 0) {
      const travel = Math.max(0, state.viewportHeight - state.scrollThumbHeight);
      state.scrollThumb.y = state.bodyTop + travel * (this.modalScrollOffset / this.modalScrollMax);
    }
    this.syncCardGridViewport();
  }

  protected hasScrollMotion(): boolean {
    return (
      this.modalScrollOffset !== this.modalScrollTarget ||
      this.scryPoolScrollOffset !== this.scryPoolScrollTarget
    );
  }

  protected updateScrollMotion(deltaMs: number): void {
    const blend = 1 - Math.pow(0.5, Math.min(deltaMs, 50) / MODAL_SCROLL_HALF_LIFE_MS);
    if (this.modalScrollOffset !== this.modalScrollTarget) {
      const gap = this.modalScrollTarget - this.modalScrollOffset;
      this.modalScrollOffset =
        Math.abs(gap) < MODAL_SCROLL_SNAP_PIXELS
          ? this.modalScrollTarget
          : this.modalScrollOffset + gap * blend;
      this.syncModalScrollPosition();
    }
    if (this.scryPoolScrollOffset !== this.scryPoolScrollTarget) {
      const gap = this.scryPoolScrollTarget - this.scryPoolScrollOffset;
      this.setScryPoolScrollOffset(
        Math.abs(gap) < MODAL_SCROLL_SNAP_PIXELS
          ? this.scryPoolScrollTarget
          : this.scryPoolScrollOffset + gap * blend,
      );
    }
  }

  protected renderBoolean(
    presentation: PromptPresentation,
    denyLabel: string,
    confirmLabel: string,
  ): void {
    const width = this.modalPromptWidth(520);
    const height = Math.min(280, this.viewportHeight - 24);
    const footerHeight = 64;
    const buttonHeight = 44;
    const availableWidth = width - PANEL_PADDING * 2;
    const buttonWidth = Math.min(160, (availableWidth - ROW_GAP) / 2);
    const { footer } = this.createModalShell(
      width,
      height,
      presentation,
      true,
      footerHeight,
      buttonHeight,
    );
    const buttons = [
      this.makeButton(denyLabel, () => this.spec!.respond({ type: "decision", value: false }), {
        outline: true,
        width: buttonWidth,
        height: buttonHeight,
      }),
      this.makeButton(confirmLabel, () => this.spec!.respond({ type: "decision", value: true }), {
        width: buttonWidth,
        height: buttonHeight,
      }),
    ];
    this.addButtonRow(footer, buttons, 0, availableWidth);
  }

  protected renderSelection(
    presentation: PromptPresentation,
    options: SelectionOption[],
    minTotal: number,
    maxTotal: number,
    submit?: (chosenIndices: number[]) => void,
  ): void {
    const showFilter = options.length > 5;
    const indexedOptions = options.map((option, index) => ({ option, index }));
    const normalizedFilter = this.selectionFilter.toLocaleLowerCase();
    const visibleOptions = showFilter
      ? indexedOptions.filter(({ option }) =>
          option.label.toLocaleLowerCase().includes(normalizedFilter),
        )
      : indexedOptions;
    const compactSelection = this.layerPresentation.actionStyle === "minimal";
    const visibleRowCount = Math.max(1, Math.min(visibleOptions.length, 7));
    const width = this.modalPromptWidth(CHOICE_MODAL_WIDTH);
    const height = Math.min(
      Math.max(260, 132 + visibleRowCount * 66 + (showFilter ? 48 : 0) + 52),
      this.viewportHeight - 24,
    );
    const { panel, body, footer } = this.createModalShell(
      width,
      height,
      presentation,
      true,
      60,
      36,
      false,
      "stacked",
    );
    const availableWidth = Math.round(width - PANEL_PADDING * 2);
    const confirmWidth = compactSelection ? 112 : 130;
    const showWeights = options.some((option) => option.weight !== 1);
    let y = 4;

    if (showFilter) {
      const state = this.modalBody!;
      state.bodyTop += CHOICE_SEARCH_HEIGHT;
      this.resizeModalShell(state, state.height);
      state.body.position.set(PANEL_PADDING, state.bodyTop);
      this.renderChoiceFilter(
        panel,
        availableWidth,
        state.bodyTop - CHOICE_SEARCH_HEIGHT,
        visibleOptions.length,
        "Search choices",
        compactSelection,
        PANEL_PADDING,
      );
    }

    if (visibleOptions.length === 0) {
      const empty = promptText(
        "No choices match your search",
        compactSelection ? 14 : 12,
        this.theme.appTheme.muted,
        { width: availableWidth, align: "center" },
      );
      empty.position.set(0, y + 22);
      body.addChild(empty);
      y += 66;
    }

    const selectionColumns = this.layerPresentation.selectionColumns(
      visibleOptions.every(({ option }) => !option.canRepeat),
    );
    const selectionGap = selectionColumns > 1 ? 8 : 0;
    const optionWidth = (availableWidth - selectionGap * (selectionColumns - 1)) / selectionColumns;
    const optionRowHeight = this.layerPresentation.selectionRowHeight;
    const controlSize = getUiControlHeight();
    const quantityWidth = controlSize * 3 + 16;
    const stackedQuantity = optionWidth < quantityWidth + 180;
    let rowTop = y;
    for (const { option, index } of visibleOptions) {
      const count = this.counts.get(index) ?? 0;
      const currentTotal = this.selectionTotal(options);
      const selected = count > 0;
      const canIncrement = currentTotal + option.weight <= maxTotal;
      const disabled = !selected && !canIncrement;
      const label = promptRichText(
        option.label,
        compactSelection ? 16 : 13,
        this.theme.appTheme.foreground,
        Math.max(
          1,
          optionWidth - 58 - (option.canRepeat && !stackedQuantity ? quantityWidth + 8 : 0),
        ),
        { weight: "600" },
      );
      const labelBlockHeight =
        label.height + (showWeights ? Math.ceil(getUiFontSize("meta") * 1.35) + 4 : 0);
      const rowHeight = Math.max(
        optionRowHeight,
        labelBlockHeight + 20 + (option.canRepeat && stackedQuantity ? controlSize + 8 : 0),
        controlSize + 16,
      );
      const row = new Container();
      row.position.set(0, rowTop);
      row.eventMode = disabled ? "none" : "static";
      row.cursor = disabled ? "default" : "pointer";
      row.hitArea = new Rectangle(0, 0, optionWidth, rowHeight);
      row.accessible = true;
      row.accessibleTitle = `${option.label}${showWeights ? `, ${option.weight} point${option.weight === 1 ? "" : "s"}` : ""}${selected ? `, selected ${count} time${count === 1 ? "" : "s"}` : ""}`;
      row.accessibleHint = option.canRepeat
        ? "Activate to add one selection. Use the remove control to decrease the count."
        : "Activate to toggle this option.";
      row.tabIndex = disabled ? -1 : 0;
      const rowBackground = new Graphics();
      const drawRowBackground = (hover: boolean) => {
        rowBackground
          .clear()
          .roundRect(0.5, 0.5, optionWidth - 1, rowHeight - 1, 8.5)
          .fill({
            color: hexToNum(
              selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.background,
            ),
            alpha: selected ? (hover ? 0.2 : 0.12) : hover ? 0.78 : 0.55,
          })
          .stroke({
            color: hexToNum(
              selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.border,
            ),
            width: selected ? 2 : 1,
            alpha: selected ? 0.9 : hover ? 1 : 0.8,
          });
      };
      row.on("pointerover", () => drawRowBackground(true));
      row.on("pointerout", () => drawRowBackground(false));
      row.on("focusin", () => drawRowBackground(true));
      row.on("focusout", () => drawRowBackground(false));
      drawRowBackground(false);
      row.addChild(rowBackground);

      const indicator = new Graphics()
        .circle(22, rowHeight / 2, 10)
        .fill({
          color: hexToNum(
            selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.background,
          ),
          alpha: selected ? 1 : 0.55,
        })
        .stroke({
          color: hexToNum(
            selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme["muted-foreground"],
          ),
          width: 2,
          alpha: selected ? 1 : 0.7,
        });
      row.addChild(indicator);
      if (selected) {
        const check = this.makeIcon(
          "lucide-check",
          12,
          readableTextColor(
            this.theme.gameTheme.cardSelection,
            this.theme.gameTheme.canvas.shadow,
            this.theme.gameTheme.textOnTinted,
          ),
        );
        check.position.set(22, rowHeight / 2);
        row.addChild(check);
      }

      const textBlockTop =
        option.canRepeat && stackedQuantity
          ? 10
          : Math.max(10, Math.round((rowHeight - labelBlockHeight) / 2));
      label.position.set(42, textBlockTop);
      row.addChild(label);
      if (showWeights) {
        const weight = promptText(
          `${option.weight} point${option.weight === 1 ? "" : "s"}`,
          compactSelection ? 12 : 10,
          selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme["muted-foreground"],
          { weight: "600" },
        );
        weight.position.set(42, textBlockTop + label.height + 4);
        row.addChild(weight);
      }

      const increment = () => {
        if (!option.canRepeat && selected) {
          this.counts.delete(index);
          this.rebuild();
          return;
        }
        if (!canIncrement) return;
        if (option.canRepeat) {
          this.counts.set(index, count + 1);
        } else {
          if (maxTotal === 1) this.counts.clear();
          this.counts.set(index, 1);
        }
        this.rebuild();
      };
      row.on("pointertap", increment);

      if (option.canRepeat) {
        const controlX = optionWidth - quantityWidth - 8;
        const controlY = stackedQuantity ? labelBlockHeight + 18 : (rowHeight - controlSize) / 2;
        const minus = this.makeButton(
          "",
          () => {
            if (count <= 1) this.counts.delete(index);
            else this.counts.set(index, count - 1);
            this.rebuild();
          },
          {
            title: `Remove one ${option.label}`,
            icon: "lucide-minus",
            outline: true,
            compact: true,
            disabled: count === 0,
            width: controlSize,
            height: controlSize,
          },
        );
        minus.position.set(controlX, controlY);
        minus.on("pointertap", (event) => event.stopPropagation());
        const countBackground = new Graphics()
          .roundRect(controlX + controlSize + 8, controlY, controlSize, controlSize, 7)
          .fill({ color: hexToNum(this.theme.appTheme.muted), alpha: 0.55 });
        const countText = promptText(String(count), 13, this.theme.appTheme.foreground, {
          weight: "700",
        });
        countText.anchor.set(0.5);
        countText.position.set(controlX + controlSize * 1.5 + 8, controlY + controlSize / 2);
        const plus = this.makeButton("", increment, {
          title: `Add one ${option.label}`,
          icon: "lucide-plus",
          outline: true,
          compact: true,
          disabled: !canIncrement,
          width: controlSize,
          height: controlSize,
        });
        plus.position.set(controlX + (controlSize + 8) * 2, controlY);
        plus.on("pointertap", (event) => event.stopPropagation());
        row.addChild(minus, countBackground, countText, plus);
      }

      row.alpha = disabled ? 0.48 : 1;
      body.addChild(row);
      rowTop += rowHeight + Math.max(8, this.layerPresentation.selectionRowPitch - optionRowHeight);
    }

    const selectedTotal = this.selectionTotal(options);
    const canConfirm = selectedTotal >= minTotal && selectedTotal <= maxTotal;
    const unit = showWeights ? " points" : "";
    const requirement = compactSelection
      ? minTotal === maxTotal
        ? `${selectedTotal} of ${maxTotal}${unit}`
        : `${selectedTotal}${unit} · need ${minTotal}–${maxTotal}`
      : minTotal === maxTotal
        ? `${selectedTotal} of ${maxTotal}${unit} selected`
        : `${selectedTotal}${unit} selected · choose ${minTotal}–${maxTotal}`;
    const status = promptText(
      requirement,
      compactSelection ? 13 : 11,
      canConfirm ? this.successForeground : this.theme.appTheme["muted-foreground"],
      { weight: "600", width: Math.max(1, availableWidth - confirmWidth - 12) },
    );
    const confirmLabel = minTotal === 0 && selectedTotal === 0 ? "SKIP" : "CONFIRM";
    const confirm = this.makeButton(
      confirmLabel,
      () => {
        const chosenIndices = [...this.counts.entries()]
          .sort(([left], [right]) => Number(left) - Number(right))
          .flatMap(([selectedIndex, selectedCount]) =>
            Array.from({ length: selectedCount }, () => Number(selectedIndex)),
          );
        if (submit) submit(chosenIndices);
        else this.spec!.respond({ type: "selectionDecision", chosenIndices });
      },
      {
        disabled: !canConfirm,
        width: confirmWidth,
        title: `${confirmLabel}. ${requirement}`,
      },
    );
    confirm.position.set(availableWidth - confirm.buttonWidth, 0);
    status.position.set(2, Math.round((confirm.buttonHeight - status.height) / 2));
    footer.addChild(status, confirm);
  }

  protected selectionTotal(options: SelectionOption[]): number {
    let total = 0;
    for (const [index, count] of this.counts) {
      if (typeof index === "number") total += count * (options[index]?.weight ?? 0);
    }
    return total;
  }

  protected renderChoiceFilter(
    parent: Container,
    width: number,
    y: number,
    resultCount: number,
    placeholder: string,
    compact: boolean,
    x = 0,
  ): void {
    const filter = new Container();
    filter.position.set(x, y);
    parent.addChild(filter);
    const background = new Graphics();
    background.eventMode = "static";
    background.cursor = "text";
    background.accessible = true;
    background.accessibleTitle = `${placeholder}. Start typing to search.`;
    background.tabIndex = 0;
    background.on("focusin", () => this.setSelectionFilterFocused(true));
    background.on("focusout", () => this.setSelectionFilterFocused(false));
    if (!this.choiceSearchInput) {
      const input = document.createElement("input");
      input.type = "search";
      input.setAttribute("aria-label", placeholder);
      input.autocomplete = "off";
      input.autocapitalize = "off";
      input.spellcheck = false;
      input.style.cssText =
        "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;font-size:16px";
      input.addEventListener("focus", () => this.setSelectionFilterFocused(true));
      input.addEventListener("input", () => {
        this.applySelectionFilter(input.value, true);
      });
      input.addEventListener("blur", () => this.setSelectionFilterFocused(false));
      input.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          input.blur();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          if (input.value) {
            input.value = "";
            input.dispatchEvent(new Event("input"));
          } else {
            input.blur();
          }
        }
      });
      document.body.append(input);
      this.choiceSearchInput = input;
    }
    this.choiceSearchInput.setAttribute("aria-label", placeholder);
    if (this.choiceSearchInput.value !== this.selectionFilter)
      this.choiceSearchInput.value = this.selectionFilter;
    background.on("pointerdown", (event: FederatedPointerEvent) => {
      event.preventDefault();
      this.choiceSearchInput?.focus({ preventScroll: true });
    });
    const searchIcon = this.makeIcon(
      "lucide-search",
      15,
      this.selectionFilter
        ? this.theme.appTheme.foreground
        : this.theme.appTheme["muted-foreground"],
    );
    searchIcon.position.set(16, Math.max(40, getUiControlFloor()) / 2);
    const showResultCount = width >= CHOICE_SEARCH_COUNT_MIN_WIDTH;
    const searchMaxWidth = Math.max(1, width - (showResultCount ? 160 : 86));
    const searchText = promptText(
      this.selectionFilter || placeholder,
      compact ? 15 : 12,
      this.selectionFilter
        ? this.theme.appTheme.foreground
        : this.theme.appTheme["muted-foreground"],
      { width: searchMaxWidth, truncate: true, role: "input" },
    );
    searchText.position.set(30, (getUiControlHeight() - searchText.height) / 2);
    const countText = promptText(
      `${resultCount} result${resultCount === 1 ? "" : "s"}`,
      compact ? 12 : 10,
      this.theme.appTheme["muted-foreground"],
      { weight: "600" },
    );
    countText.anchor.set(1, 0.5);
    countText.position.set(
      width - (this.selectionFilter ? getUiControlHeight() + 8 : 10),
      getUiControlHeight() / 2,
    );
    countText.visible = showResultCount;
    const caret = new Graphics()
      .rect(
        searchText.x + (this.selectionFilter ? searchText.width + 2 : 0),
        searchText.y,
        1.5,
        searchText.height,
      )
      .fill({ color: hexToNum(this.theme.gameTheme.cardRing) });
    caret.eventMode = "none";
    const clear = this.makeButton(
      "",
      () => {
        this.applySelectionFilter("", true);
        this.choiceSearchInput?.focus({ preventScroll: true });
      },
      {
        title: "Clear filter",
        icon: "lucide-x",
        outline: true,
        compact: true,
        width: 30,
        height: 30,
      },
    );
    clear.position.set(width - clear.buttonWidth, 0);
    clear.visible = !!this.selectionFilter;
    clear.eventMode = this.selectionFilter ? "static" : "none";
    clear.accessible = !!this.selectionFilter;
    filter.addChild(background, searchIcon, searchText, countText, caret, clear);
    this.selectionFilterView = {
      container: filter,
      background,
      searchIcon,
      searchText,
      countText,
      caret,
      clearButton: clear,
      placeholder,
      searchMaxWidth,
      width,
      y: 0,
    };
    this.setSelectionFilterFocused(this.selectionFilterFocused);
  }

  protected applySelectionFilter(nextFilter: string, focused?: boolean): void {
    this.selectionFilter = nextFilter;
    if (focused !== undefined) this.selectionFilterFocused = focused;
    if (this.choiceSearchInput && this.choiceSearchInput.value !== nextFilter) {
      this.choiceSearchInput.value = nextFilter;
    }
    this.modalScrollOffset = 0;
    this.modalScrollTarget = 0;
    if (this.cardGrid) {
      this.updateCardGridFilter();
    } else {
      this.rebuild();
    }
  }

  private updateSelectionFilterView(resultCount: number): void {
    const view = this.selectionFilterView;
    if (!view) return;
    const active = !!this.selectionFilter;
    const ink = active ? this.theme.appTheme.foreground : this.theme.appTheme["muted-foreground"];
    view.searchIcon.tint = hexToNum(ink);
    view.searchText.style.fill = hexToNum(ink);
    truncatePromptText(
      view.searchText,
      this.selectionFilter || view.placeholder,
      view.searchMaxWidth,
    );
    view.searchText.y = (getUiControlHeight() - view.searchText.height) / 2;
    view.countText.text = `${resultCount} result${resultCount === 1 ? "" : "s"}`;
    view.countText.x = view.width - (active ? getUiControlHeight() + 8 : 10);
    view.caret
      .clear()
      .rect(
        view.searchText.x + (active ? view.searchText.width + 2 : 0),
        view.searchText.y,
        1.5,
        view.searchText.height,
      )
      .fill({ color: hexToNum(this.theme.gameTheme.cardRing) });
    view.clearButton.visible = active;
    view.clearButton.eventMode = active ? "static" : "none";
    view.clearButton.accessible = active;
    this.setSelectionFilterFocused(this.selectionFilterFocused);
  }

  private layoutCardGrid(
    cards: CardDto[],
    showFilter: boolean,
    horizontalScroll: boolean,
    cardAreaWidth: number,
    cardWidth: number,
    cardHeight: number,
    rowHeight: number,
    cardSizes: Array<{ width: number; height: number }>,
  ): {
    visibleCount: number;
    rows: number;
    sectionHeaderHeight: number;
    headersHeight: number;
    compactCardSpacing: number;
    compactScrollRowWidth: number;
    compactScrollOverflow: boolean;
    headers: CardGridHeaderLayout[];
    slots: CardGridSlot[];
    contentHeight: number;
  } {
    const normalizedFilter = this.selectionFilter.toLocaleLowerCase();
    const visibleIndices = showFilter
      ? cards.reduce<number[]>((indices, card, index) => {
          if (card.identity.name.toLocaleLowerCase().includes(normalizedFilter))
            indices.push(index);
          return indices;
        }, [])
      : null;
    const visibleCount = visibleIndices?.length ?? cards.length;
    const sections = promptCardSections(cards, visibleIndices ?? cards.map((_, index) => index));
    const sectionHeaderHeight = sections.some((section) => section.label !== null)
      ? CARD_SECTION_HEADER_HEIGHT
      : 0;
    const columns = horizontalScroll
      ? Math.max(1, visibleCount)
      : Math.max(
          1,
          Math.min(
            visibleCount,
            Math.floor((cardAreaWidth + PROMPT_CARD_GAP) / (cardWidth + PROMPT_CARD_GAP)),
          ),
        );
    const rows = horizontalScroll
      ? Math.min(1, visibleCount)
      : sections.reduce((total, section) => total + Math.ceil(section.indices.length / columns), 0);
    const headersHeight = horizontalScroll
      ? sectionHeaderHeight
      : sectionHeaderHeight * sections.length;
    const compactCardSpacing =
      visibleCount <= 1
        ? 0
        : horizontalScroll
          ? cardWidth + PROMPT_CARD_GAP
          : Math.min(
              cardWidth + PROMPT_CARD_GAP,
              Math.max(0, (cardAreaWidth - cardWidth) / (visibleCount - 1)),
            );
    const compactScrollRowWidth =
      visibleCount > 0 ? (visibleCount - 1) * compactCardSpacing + cardWidth : 0;
    const compactScrollOverflow = horizontalScroll && compactScrollRowWidth > cardAreaWidth;
    const startY = 4;
    const rowX = (cardsInRow: number) => {
      const rowWidth = horizontalScroll
        ? cardWidth + compactCardSpacing * Math.max(0, visibleCount - 1)
        : cardsInRow * cardWidth + Math.max(0, cardsInRow - 1) * PROMPT_CARD_GAP;
      return CARD_TILE_EDGE_INSET + Math.max(0, (cardAreaWidth - rowWidth) / 2);
    };
    const headers: CardGridHeaderLayout[] = [];
    const slots: CardGridSlot[] = [];
    let position = 0;
    let sectionTop = startY;
    let maxBottom = startY;
    sections.forEach((section, sectionIndex) => {
      if (section.label !== null) {
        const lastSection = sectionIndex === sections.length - 1;
        const headerX = horizontalScroll
          ? rowX(visibleCount) + position * compactCardSpacing
          : CARD_TILE_EDGE_INSET;
        const headerWidth = horizontalScroll
          ? Math.max(
              1,
              (section.indices.length - 1) * compactCardSpacing +
                (lastSection ? cardWidth : compactCardSpacing - PROMPT_CARD_GAP),
            )
          : cardAreaWidth;
        headers.push({ label: section.label, x: headerX, y: sectionTop, width: headerWidth });
        if (!horizontalScroll) sectionTop += sectionHeaderHeight;
      }
      const cardsTop = horizontalScroll ? startY + sectionHeaderHeight : sectionTop;
      section.indices.forEach((index, sectionPosition) => {
        const card = cards[index]!;
        const cardSize = cardSizes[index]!;
        const row = horizontalScroll ? 0 : Math.floor(sectionPosition / columns);
        const column = horizontalScroll ? position : sectionPosition % columns;
        const cardsInRow = Math.min(columns, section.indices.length - row * columns);
        const x =
          rowX(cardsInRow) +
          column * (horizontalScroll ? compactCardSpacing : cardWidth + PROMPT_CARD_GAP) +
          (cardWidth - cardSize.width) / 2;
        const y = cardsTop + row * rowHeight + (cardHeight - cardSize.height) / 2;
        slots.push({ card, index, x, y, width: cardSize.width, height: cardSize.height });
        if (y + cardSize.height > maxBottom) maxBottom = y + cardSize.height;
        position++;
      });
      if (!horizontalScroll) sectionTop += Math.ceil(section.indices.length / columns) * rowHeight;
    });
    const contentHeight =
      showFilter && visibleCount === 0
        ? startY + 46
        : horizontalScroll
          ? startY + rows * rowHeight + sectionHeaderHeight + (compactScrollOverflow ? 28 : 0)
          : maxBottom;
    return {
      visibleCount,
      rows,
      sectionHeaderHeight,
      headersHeight,
      compactCardSpacing,
      compactScrollRowWidth,
      compactScrollOverflow,
      headers,
      slots,
      contentHeight,
    };
  }

  private renderCardGridHeaders(
    parent: Container,
    headers: CardGridHeaderLayout[],
    existing: Container[],
  ): Container[] {
    for (const node of existing) {
      node.parent?.removeChild(node);
      node.destroy({ children: true });
    }
    const created: Container[] = [];
    for (const item of headers) {
      const group = new Container();
      const header = promptText(
        item.label,
        this.viewportWidth < 760 ? 18 : 22,
        this.theme.appTheme.foreground,
        { weight: "800", truncate: true, width: item.width },
      );
      header.position.set(item.x, item.y);
      const ruleY = item.y + header.height + 6;
      const rule = new Graphics()
        .moveTo(item.x, ruleY)
        .lineTo(item.x + item.width, ruleY)
        .stroke({ color: hexToNum(this.theme.appTheme.border), width: 2 });
      group.addChild(header, rule);
      parent.addChild(group);
      created.push(group);
    }
    return created;
  }

  protected renderCards(
    presentation: PromptPresentation,
    cards: CardDto[],
    min: number,
    max: number,
    reveal: boolean,
  ): void {
    const showFilter = !reveal && cards.length > 1;
    const horizontalScroll =
      this.layerPresentation.cardLayout(this.viewportHeight) === "horizontal-scroll";
    const { width: preferredCardWidth } = this.promptCardDimensions(
      this.layerPresentation.cardMaxHeight(this.viewportHeight),
    );
    const maxCardWidthRatio = Math.max(
      1,
      ...cards.map((card) => this.promptCardDisplayDimensions(card, CARD_W).width / CARD_W),
    );
    const preferredRowWidth =
      cards.length * preferredCardWidth * maxCardWidthRatio +
      Math.max(0, cards.length - 1) * PROMPT_CARD_GAP +
      PANEL_PADDING * 2 +
      CARD_TILE_EDGE_INSET * 2;
    const width = this.modalPromptWidth(
      Math.min(PROMPT_CARD_MODAL_MAX_WIDTH, Math.max(CARD_PROMPT_MIN_WIDTH, preferredRowWidth)),
    );
    const cardAreaWidth = width - PANEL_PADDING * 2 - CARD_TILE_EDGE_INSET * 2;
    const portraitCardWidth = Math.max(
      1,
      Math.min(preferredCardWidth, cardAreaWidth / maxCardWidthRatio),
    );
    const cardSizes = cards.map((card) =>
      this.promptCardDisplayDimensions(card, portraitCardWidth),
    );
    const cardWidth = Math.max(0, ...cardSizes.map((size) => size.width));
    const cardHeight = Math.max(0, ...cardSizes.map((size) => size.height));
    const rowHeight = cardHeight + PROMPT_CARD_ROW_GAP;
    const layout = this.layoutCardGrid(
      cards,
      showFilter,
      horizontalScroll,
      cardAreaWidth,
      cardWidth,
      cardHeight,
      rowHeight,
      cardSizes,
    );
    const height = Math.min(
      this.viewportHeight - 24,
      244 + layout.rows * rowHeight + layout.headersHeight,
    );
    const { panel, body, footer } = this.createModalShell(
      width,
      height,
      reveal
        ? {
            ...presentation,
            description:
              presentation.description ??
              `${cards.length} card${cards.length === 1 ? "" : "s"} shown`,
          }
        : presentation,
      true,
      60,
      36,
      true,
    );
    if (showFilter) {
      const state = this.modalBody!;
      this.renderChoiceFilter(
        panel,
        width - PANEL_PADDING * 2,
        state.bodyTop,
        layout.visibleCount,
        "Search cards by name",
        horizontalScroll,
        PANEL_PADDING,
      );
      state.bodyTop += 52;
      this.resizeModalShell(state, state.height);
      state.body.position.set(PANEL_PADDING, state.bodyTop);
    }
    const startY = 4;
    let emptyNode: Text | null = null;
    if (showFilter) {
      emptyNode = promptText(
        "No cards match your search",
        12,
        this.theme.appTheme["muted-foreground"],
        { width: width - PANEL_PADDING * 2, align: "center" },
      );
      emptyNode.position.set(0, startY + 22);
      emptyNode.visible = layout.visibleCount === 0;
      body.addChild(emptyNode);
    }
    const cardRow = layout.compactScrollOverflow ? new Container() : null;
    if (cardRow) {
      cardRow.eventMode = "static";
      cardRow.once("destroyed", () => gsap.killTweensOf(cardRow));
      body.addChild(cardRow);
    }
    const parent = cardRow ?? body;
    const headerNodes = this.renderCardGridHeaders(parent, layout.headers, []);
    let panStatus: Text | null = null;
    let updatePanStatus: (() => void) | null = null;
    const panLimit = Math.min(0, cardAreaWidth - layout.compactScrollRowWidth);
    if (cardRow) {
      const rowsHeight = layout.rows * rowHeight + layout.sectionHeaderHeight;
      const promptId = this.spec?.currentPrompt?.promptId ?? null;
      if (this.compactScrollPan?.promptId !== promptId) {
        this.compactScrollPan = { promptId, x: CARD_TILE_EDGE_INSET };
      }
      cardRow.x = Math.min(CARD_TILE_EDGE_INSET, Math.max(panLimit, this.compactScrollPan.x));
      panStatus = promptText("", 11, this.theme.appTheme["muted-foreground"], {
        weight: "600",
      });
      cardRow.mask = new Graphics()
        .rect(
          CARD_TILE_EDGE_INSET,
          startY - CARD_TILE_EDGE_INSET,
          cardAreaWidth,
          rowsHeight + CARD_H,
        )
        .fill({ color: hexToNum(this.theme.appTheme.foreground) });
      let panning = false;
      let panMoved = false;
      let panStartX = 0;
      let panOrigin = 0;
      let panLastX = 0;
      let panLastAt = 0;
      let panVelocity = 0;
      updatePanStatus = () => {
        const grid = this.cardGrid;
        const limit = grid?.panLimit ?? panLimit;
        const total = grid?.visibleCount ?? cards.length;
        const spacing = grid?.compactCardSpacing ?? layout.compactCardSpacing;
        const pitch = cardWidth + spacing;
        if (this.compactScrollPan) this.compactScrollPan.x = cardRow.x;
        if (panStatus) {
          panStatus.visible = limit < 0 && total > 0;
          if (panStatus.visible) {
            const first = Math.min(
              total,
              Math.max(1, Math.round((CARD_TILE_EDGE_INSET - cardRow.x) / Math.max(1, pitch)) + 1),
            );
            panStatus.text = `${first} / ${total}`;
            panStatus.position.set(
              PANEL_PADDING + cardAreaWidth - panStatus.width,
              startY + rowsHeight + 8,
            );
          }
        }
        this.syncCardGridViewport();
      };
      body.eventMode = "static";
      body.hitArea = new Rectangle(0, 0, width, height);
      body.cursor = "grab";
      body.on("pointerdown", (event: FederatedPointerEvent) => {
        if ((this.cardGrid?.panLimit ?? panLimit) >= 0) return;
        gsap.killTweensOf(cardRow);
        panning = true;
        panMoved = false;
        for (const child of cardRow.children) this.suppressedTapItems.delete(child);
        panStartX = event.global.x;
        panOrigin = cardRow.x;
        panLastX = event.global.x;
        panLastAt = performance.now();
        panVelocity = 0;
        cardRow.cursor = "grabbing";
      });
      body.on("pointermove", (event: FederatedPointerEvent) => {
        if (!panning) return;
        const limit = this.cardGrid?.panLimit ?? panLimit;
        cardRow.x = Math.min(0, Math.max(limit, panOrigin + (event.global.x - panStartX)));
        if (this.compactScrollPan) this.compactScrollPan.x = cardRow.x;
        if (!panMoved && Math.abs(event.global.x - panStartX) > 8) {
          panMoved = true;
          for (const child of cardRow.children) this.suppressedTapItems.add(child);
        }
        const now = performance.now();
        const elapsed = now - panLastAt;
        if (elapsed > 0) {
          panVelocity = 0.7 * panVelocity + 0.3 * ((event.global.x - panLastX) / elapsed);
          panLastX = event.global.x;
          panLastAt = now;
        }
        updatePanStatus?.();
      });
      const stopPan = () => {
        if (!panning) return;
        panning = false;
        cardRow.cursor = "grab";
        const limit = this.cardGrid?.panLimit ?? panLimit;
        const projected = Math.min(0, Math.max(limit, cardRow.x + panVelocity * 180));
        if (Math.abs(projected - cardRow.x) > 2) {
          gsap.to(cardRow, {
            x: projected,
            duration: 0.4,
            ease: "power3.out",
            onUpdate: () => updatePanStatus?.(),
          });
        }
      };
      body.on("pointerup", stopPan);
      body.on("pointerupoutside", stopPan);
      body.addChild(panStatus);
    }
    const chosen = [...this.selectedIds];
    const canConfirm = reveal || (chosen.length >= min && chosen.length <= max);
    const status = promptText(
      reveal
        ? `${cards.length} card${cards.length === 1 ? "" : "s"} revealed`
        : `${chosen.length} of ${max} selected`,
      11,
      canConfirm ? this.successForeground : this.theme.appTheme["muted-foreground"],
      { weight: "600" },
    );
    status.position.set(0, 10);
    footer.addChild(status);
    const confirm = this.makeCardGridConfirmButton(reveal, min, max, width);
    footer.addChild(confirm);
    if (horizontalScroll && layout.compactScrollOverflow && this.spec?.action.onBrowseRevealGrid) {
      const grid = this.makeButton("GRID", () => this.spec!.action.onBrowseRevealGrid?.(), {
        width: 96,
      });
      grid.position.set(confirm.x - grid.buttonWidth - 8, 0);
      footer.addChild(grid);
    }
    this.modalBody!.contentHeightOverride = body.y + layout.contentHeight;
    this.cardGrid = {
      cards,
      min,
      max,
      reveal,
      showFilter,
      horizontalScroll,
      width,
      cardAreaWidth,
      cardWidth,
      cardHeight,
      rowHeight,
      cardSizes,
      body,
      parent,
      cardRow,
      headerNodes,
      emptyNode,
      panStatus,
      panLimit,
      compactCardSpacing: layout.compactCardSpacing,
      visibleCount: layout.visibleCount,
      updatePanStatus,
      slots: layout.slots,
      mounted: new Map(),
      layoutGeneration: 1,
      mountedGeneration: 0,
      mountedFirst: -1,
      mountedLast: -1,
      footer,
      statusText: status,
      confirmButton: confirm,
    };
    updatePanStatus?.();
  }

  private makeCardGridConfirmButton(
    reveal: boolean,
    min: number,
    max: number,
    modalWidth: number,
  ): PromptButton {
    const chosen = [...this.selectedIds];
    const canConfirm = reveal || (chosen.length >= min && chosen.length <= max);
    const label = reveal ? "CONTINUE" : chosen.length === 0 && min === 0 ? "SKIP" : "CONFIRM";
    const confirm = this.makeButton(
      label,
      () => {
        if (reveal) this.spec!.respond({ type: "revealCardsAcknowledged" });
        else
          this.spec!.respond({ type: "chooseCardsDecision", chosenCardIds: [...this.selectedIds] });
      },
      { disabled: !canConfirm, width: 136 },
    );
    confirm.position.set(modalWidth - PANEL_PADDING * 2 - confirm.buttonWidth, 0);
    return confirm;
  }

  private isCardGridTileDisabled(cardId: string): boolean {
    const grid = this.cardGrid;
    if (!grid || grid.reveal) return false;
    return grid.max !== 1 && this.selectedIds.size >= grid.max && !this.selectedIds.has(cardId);
  }

  private toggleCardGridSelection(cardId: string): void {
    const grid = this.cardGrid;
    if (!grid || grid.reveal) return;
    if (this.isCardGridTileDisabled(cardId)) return;
    if (this.selectedIds.has(cardId)) {
      this.selectedIds.delete(cardId);
    } else {
      if (grid.max === 1) this.selectedIds.clear();
      this.selectedIds.add(cardId);
    }
    this.syncCardGridSelection();
  }

  private syncCardGridSelection(): void {
    const grid = this.cardGrid;
    if (!grid) return;
    for (const mounted of grid.mounted.values()) {
      const selected = this.selectedIds.has(mounted.card.id);
      const disabled = this.isCardGridTileDisabled(mounted.card.id);
      if (mounted.selected !== selected || mounted.disabled !== disabled) {
        this.syncMountedCardTileState(mounted, selected, disabled, !grid.reveal);
      }
    }
    const chosenCount = this.selectedIds.size;
    const canConfirm = grid.reveal || (chosenCount >= grid.min && chosenCount <= grid.max);
    grid.statusText.text = grid.reveal
      ? `${grid.cards.length} card${grid.cards.length === 1 ? "" : "s"} revealed`
      : `${chosenCount} of ${grid.max} selected`;
    grid.statusText.style.fill = hexToNum(
      canConfirm ? this.successForeground : this.theme.appTheme["muted-foreground"],
    );
    const oldButton = grid.confirmButton;
    const x = oldButton.x;
    const y = oldButton.y;
    const nextButton = this.makeCardGridConfirmButton(grid.reveal, grid.min, grid.max, grid.width);
    nextButton.position.set(x, y);
    grid.footer.removeChild(oldButton);
    oldButton.destroy();
    grid.footer.addChild(nextButton);
    grid.confirmButton = nextButton;
    this.callbacks.onRenderRequested?.();
  }

  private updateCardGridFilter(): void {
    const grid = this.cardGrid;
    const bodyState = this.modalBody;
    if (!grid || !bodyState) return;
    const layout = this.layoutCardGrid(
      grid.cards,
      grid.showFilter,
      grid.horizontalScroll,
      grid.cardAreaWidth,
      grid.cardWidth,
      grid.cardHeight,
      grid.rowHeight,
      grid.cardSizes,
    );
    grid.headerNodes = this.renderCardGridHeaders(grid.parent, layout.headers, grid.headerNodes);
    if (grid.emptyNode) grid.emptyNode.visible = grid.showFilter && layout.visibleCount === 0;
    grid.slots = layout.slots;
    grid.layoutGeneration++;
    grid.visibleCount = layout.visibleCount;
    grid.compactCardSpacing = layout.compactCardSpacing;
    grid.panLimit = Math.min(0, grid.cardAreaWidth - layout.compactScrollRowWidth);
    if (grid.cardRow) {
      gsap.killTweensOf(grid.cardRow);
      grid.cardRow.x = CARD_TILE_EDGE_INSET;
    }
    this.updateSelectionFilterView(layout.visibleCount);
    bodyState.contentHeightOverride = grid.body.y + layout.contentHeight;
    this.updateModalScrollMetrics();
    grid.updatePanStatus?.();
    this.callbacks.onRenderRequested?.();
  }

  protected syncCardGridViewport(): void {
    const grid = this.cardGrid;
    const bodyState = this.modalBody;
    if (!grid || !bodyState) return;
    let first = -1;
    let last = -1;
    if (!grid.horizontalScroll) {
      const viewTop = this.modalScrollOffset - grid.body.y - grid.rowHeight;
      const viewBottom =
        this.modalScrollOffset - grid.body.y + bodyState.viewportHeight + grid.rowHeight;
      for (let i = 0; i < grid.slots.length; i++) {
        const slot = grid.slots[i]!;
        if (slot.y + slot.height >= viewTop && slot.y <= viewBottom) {
          if (first === -1) first = i;
          last = i;
        }
      }
    } else if (grid.cardRow) {
      const bufferX = grid.cardWidth + PROMPT_CARD_GAP;
      const viewLeft = CARD_TILE_EDGE_INSET - grid.cardRow.x - bufferX;
      const viewRight = CARD_TILE_EDGE_INSET - grid.cardRow.x + grid.cardAreaWidth + bufferX;
      for (let i = 0; i < grid.slots.length; i++) {
        const slot = grid.slots[i]!;
        if (slot.x + slot.width >= viewLeft && slot.x <= viewRight) {
          if (first === -1) first = i;
          last = i;
        }
      }
    } else if (grid.slots.length > 0) {
      first = 0;
      last = grid.slots.length - 1;
    }
    if (
      first === grid.mountedFirst &&
      last === grid.mountedLast &&
      grid.mountedGeneration === grid.layoutGeneration
    ) {
      return;
    }
    grid.mountedFirst = first;
    grid.mountedLast = last;
    grid.mountedGeneration = grid.layoutGeneration;
    const visibleIds = new Set<string>();
    if (first !== -1) {
      for (let i = first; i <= last; i++) visibleIds.add(grid.slots[i]!.card.id);
    }
    for (const [id, mounted] of grid.mounted) {
      if (visibleIds.has(id)) continue;
      if (this.activePromptCard?.sprite === mounted.sprite) {
        this.activePromptCard = null;
        this.activePromptCardId = null;
      }
      mounted.tile.parent?.removeChild(mounted.tile);
      mounted.tile.destroy({ children: true });
      grid.mounted.delete(id);
    }
    if (first === -1) return;
    for (let i = first; i <= last; i++) {
      const slot = grid.slots[i]!;
      const selected = this.selectedIds.has(slot.card.id);
      const disabled = this.isCardGridTileDisabled(slot.card.id);
      const existing = grid.mounted.get(slot.card.id);
      if (existing) {
        existing.tile.position.set(slot.x, slot.y);
        if (existing.selected !== selected || existing.disabled !== disabled) {
          this.syncMountedCardTileState(existing, selected, disabled, !grid.reveal);
        }
        continue;
      }
      const mounted = this.createMountedCardTile(
        slot.card,
        selected,
        disabled,
        slot.width,
        slot.height,
        grid.reveal ? undefined : () => this.toggleCardGridSelection(slot.card.id),
        grid.reveal ? false : () => !this.isCardGridTileDisabled(slot.card.id),
      );
      mounted.tile.position.set(slot.x, slot.y);
      if (!grid.reveal && slot.card.zone === "battlefield" && slot.card.tapped) {
        mounted.tile.addChild(this.createTappedBadge(slot.width, slot.height));
      }
      grid.parent.addChild(mounted.tile);
      grid.mounted.set(slot.card.id, mounted);
    }
  }

  private createTappedBadge(cardWidth: number, cardHeight: number): Container {
    const badge = new Container();
    badge.eventMode = "none";
    const { card, foreground } = this.theme.appTheme;
    const ink = ensureTextContrast(foreground, card, foreground, 4.5);
    const label = promptText("Tapped", 12, ink, { weight: "700" });
    const iconSize = Math.min(32, cardWidth * 0.22);
    const width = Math.max(iconSize, label.width) + 16;
    const height = iconSize + label.height + 12;
    const inset = 8;
    const controlsBottom = cardHeight * 0.12 + Math.max(20, getUiControlFloor());
    badge.position.set(
      cardWidth - width - inset,
      Math.min(controlsBottom + inset, cardHeight - height - inset),
    );
    const background = new Graphics()
      .roundRect(0, 0, width, height, 8)
      .fill({ color: hexToNum(card) })
      .stroke({ color: hexToNum(ink), width: 1, alpha: 0.55 });
    const icon = this.makeIcon("lucide-rotate-cw-bold", iconSize, ink);
    icon.position.set(width / 2, 6 + iconSize / 2);
    label.anchor.set(0.5, 0);
    label.position.set(width / 2, 6 + iconSize);
    badge.addChild(background, icon, label);
    return badge;
  }

  protected createCardTile(
    card: CardDto,
    selected: boolean,
    disabled: boolean,
    width: number,
    height: number,
    onPress?: () => void,
    actionable = !!onPress,
  ): Container {
    return this.createMountedCardTile(
      card,
      selected,
      disabled,
      width,
      height,
      onPress,
      actionable && !disabled,
    ).tile;
  }

  private createMountedCardTile(
    card: CardDto,
    selected: boolean,
    disabled: boolean,
    width: number,
    height: number,
    onPress?: () => void,
    actionable: boolean | (() => boolean) = !!onPress,
  ): MountedCardTile {
    const tile = new Container();
    tile.eventMode = "static";
    tile.hitArea = new Rectangle(0, 0, width, height);
    tile.accessible = true;
    const state = this.promptCardState(card);
    const initialScale = Math.min(width, height) / CARD_W;
    const sprite = new CardSprite(card, "hand", {
      previewFace: state.face,
      handRulesView: state.rulesView,
      handRulesScale: initialScale,
      onVisualChange: this.callbacks.onRenderRequested,
      graceVisual: "cardBack",
    });
    this.configurePromptCardSprite(sprite, card);
    const placeSprite = () => {
      const rotated = sprite.horizontalFrame && !this.promptCardState(card).horizontalFlipped;
      sprite.rotation = rotated ? -Math.PI / 2 : 0;
      const horizontal = sprite.horizontalFrame && !rotated;
      const cardWidth = horizontal ? CARD_H : CARD_W;
      const cardHeight = horizontal ? CARD_W : CARD_H;
      const scale = Math.min(width / cardWidth, height / cardHeight);
      sprite.scale.set(scale);
      sprite.setHandRulesScale(scale);
      sprite.syncHandControlsScale();
      sprite.position.set((cardWidth * scale) / 2, (cardHeight * scale) / 2);
    };
    sprite.onReorient = placeSprite;
    placeSprite();
    sprite.eventMode = "passive";
    tile.addChild(sprite);
    this.bindPromptCardActivation(tile, card, sprite, actionable);
    const mounted: MountedCardTile = {
      tile,
      sprite,
      card,
      width,
      height,
      selected: false,
      disabled: false,
      selectionOverlay: null,
      disabledOverlay: null,
    };
    this.syncMountedCardTileState(mounted, selected, disabled, !!onPress);
    tile.on("pointertap", () => {
      if (this.suppressedTapItems.delete(tile)) return;
      if (mounted.disabled) return;
      onPress?.();
    });
    return mounted;
  }

  private syncMountedCardTileState(
    mounted: MountedCardTile,
    selected: boolean,
    disabled: boolean,
    selectable: boolean,
  ): void {
    const { tile, card, width, height } = mounted;
    const radius = (CARD_RADIUS * width) / CARD_W;
    mounted.selected = selected;
    mounted.disabled = disabled;
    tile.cursor = disabled ? "default" : selectable ? "pointer" : "default";
    tile.accessibleTitle = `${card.identity.name}${selected ? ", selected" : ""}${
      disabled ? ", unavailable" : ""
    }${selectable && card.zone === "battlefield" ? (card.tapped ? ", tapped" : ", untapped") : ""}`;
    const baseHint = disabled
      ? "This card is not currently available"
      : selectable
        ? selected
          ? "Activate to deselect this card"
          : "Activate to select this card"
        : "Focus or hover, then change view or flip face";
    tile.accessibleHint =
      selectable && card.zone === "battlefield" ? `${tile.accessibleTitle}. ${baseHint}` : baseHint;
    tile.tabIndex = disabled ? -1 : 0;
    tile.alpha = disabled ? 0.72 : 1;
    if (disabled) {
      mounted.sprite.setElevation(0);
      mounted.sprite.setRing(null);
      if (!mounted.disabledOverlay) {
        const unavailable = new Graphics()
          .roundRect(0, 0, width, height, radius)
          .fill({ color: hexToNum(this.theme.appTheme.card), alpha: 0.28 });
        unavailable.eventMode = "none";
        tile.addChildAt(unavailable, 1);
        mounted.disabledOverlay = unavailable;
      }
    } else if (mounted.disabledOverlay) {
      tile.removeChild(mounted.disabledOverlay);
      mounted.disabledOverlay.destroy();
      mounted.disabledOverlay = null;
    }
    if (selected) {
      if (!mounted.selectionOverlay) {
        const overlay = new Container();
        overlay.eventMode = "none";
        const ring = new Graphics()
          .roundRect(0, 0, width, height, radius)
          .stroke({ color: hexToNum(this.theme.gameTheme.cardSelection), width: 4 });
        ring.eventMode = "none";
        const badge = new Graphics()
          .circle(width - 14, 14, 12)
          .fill({ color: hexToNum(this.theme.gameTheme.cardSelection) })
          .stroke({ color: hexToNum(this.theme.appTheme.card), width: 2 });
        badge.eventMode = "none";
        const check = this.makeIcon(
          "lucide-check",
          13,
          readableTextColor(
            this.theme.gameTheme.cardSelection,
            this.theme.gameTheme.canvas.shadow,
            this.theme.gameTheme.textOnTinted,
          ),
        );
        check.position.set(width - 14, 14);
        overlay.addChild(ring, badge, check);
        tile.addChild(overlay);
        mounted.selectionOverlay = overlay;
      }
    } else if (mounted.selectionOverlay) {
      tile.removeChild(mounted.selectionOverlay);
      mounted.selectionOverlay.destroy({ children: true });
      mounted.selectionOverlay = null;
    }
  }

  protected createScryDestinationTile(
    card: CardDto,
    selected: boolean,
    disabled: boolean,
    width: number,
    height: number,
    onPress?: () => void,
  ): Container {
    const tile = new Container();
    tile.eventMode = "static";
    tile.cursor = disabled ? "default" : "pointer";
    tile.hitArea = new Rectangle(0, 0, width, height);
    tile.accessible = !disabled;
    tile.accessibleTitle = `${card.identity.name}${selected ? ", selected" : ""}`;
    tile.accessibleHint = selected
      ? "Activate to deselect this card"
      : "Activate to select this card";
    tile.tabIndex = disabled ? -1 : 0;
    const sprite = new CardSprite(card, "zone", { graceVisual: "cardBack" });
    const state = this.promptCardState(card);
    sprite.onVisualChange = this.callbacks.onRenderRequested;
    sprite.setPreviewFace(state.face);
    const placeSprite = () => {
      const rotated = sprite.horizontalFrame && !state.horizontalFlipped;
      sprite.rotation = rotated ? -Math.PI / 2 : 0;
      const horizontal = sprite.horizontalFrame && !rotated;
      const cardWidth = horizontal ? CARD_H : CARD_W;
      const cardHeight = horizontal ? CARD_W : CARD_H;
      const scale = Math.min(width / cardWidth, height / cardHeight);
      sprite.scale.set(scale);
      sprite.position.set((cardWidth * scale) / 2, (cardHeight * scale) / 2);
    };
    sprite.onReorient = placeSprite;
    placeSprite();
    sprite.eventMode = "none";
    tile.addChild(sprite);
    if (disabled) this.bindPromptCardLongPress(tile, card, sprite);
    else this.bindPromptCardActivation(tile, card, sprite, true);
    if (selected) {
      const ring = new Graphics()
        .roundRect(0, 0, width, height, CARD_RADIUS)
        .stroke({ color: hexToNum(this.theme.gameTheme.cardSelection), width: 3 });
      ring.eventMode = "none";
      tile.addChild(ring);
    }
    tile.alpha = disabled ? 0.72 : 1;
    tile.on("pointertap", () => {
      if (this.suppressedTapItems.delete(tile)) return;
      if (!disabled) onPress?.();
    });
    return tile;
  }

  protected renderColors(
    presentation: PromptPresentation,
    validColors: string[],
    amount: number,
    repeatAllowed: boolean,
  ): void {
    const width = this.modalPromptWidth(620);
    const height = Math.min(
      this.viewportHeight - 24,
      amount <= 1 ? 230 : 190 + validColors.length * 64,
    );
    const { body, footer } = this.createModalShell(
      width,
      height,
      presentation,
      true,
      amount <= 1 ? 0 : 60,
    );
    const availableWidth = width - PANEL_PADDING * 2;
    const colors: Record<string, string> = {
      White: this.theme.gameTheme.mana.W,
      Blue: this.theme.gameTheme.mana.U,
      Black: this.theme.gameTheme.mana.B,
      Red: this.theme.gameTheme.mana.R,
      Green: this.theme.gameTheme.mana.G,
      Colorless: this.theme.gameTheme.mana.C,
      W: this.theme.gameTheme.mana.W,
      U: this.theme.gameTheme.mana.U,
      B: this.theme.gameTheme.mana.B,
      R: this.theme.gameTheme.mana.R,
      G: this.theme.gameTheme.mana.G,
      C: this.theme.gameTheme.mana.C,
    };
    if (amount <= 1) {
      const colorLayout = this.layerPresentation.colorChoiceLayout(
        validColors.length,
        availableWidth,
        ROW_GAP,
      );
      const { columns, buttonWidth, buttonHeight } = colorLayout;
      const gap = columns > 1 ? ROW_GAP : 0;
      const buttons = validColors.map((color) =>
        this.makeButton(
          "",
          () => this.spec!.respond({ type: "colorDecision", chosenColors: { [color]: 1 } }),
          {
            title: color,
            color: colors[color] ?? this.theme.appTheme.muted,
            foreground: readableTextColor(
              colors[color] ?? this.theme.appTheme.muted,
              this.theme.gameTheme.canvas.background,
              this.theme.gameTheme.textOnTinted,
            ),
            width: buttonWidth,
            height: buttonHeight,
            iconTexture: loadManaSymbolTexture(this.manaSymbol(color)),
            iconTint: false,
            iconSize: 28,
          },
        ),
      );
      if (colorLayout.grid) {
        buttons.forEach((button, index) => {
          button.position.set(
            (index % columns) * (buttonWidth + gap),
            8 + Math.floor(index / columns) * (buttonHeight + gap),
          );
          body.addChild(button);
        });
      } else {
        this.addButtonRow(body, buttons, 18, availableWidth);
      }
      return;
    }

    const total = [...this.counts.values()].reduce((sum, value) => sum + value, 0);
    let y = 4;
    const controlSize = Math.max(34, getUiControlFloor());
    const quantityWidth = controlSize * 3 + 16;
    const stackedControls = availableWidth < quantityWidth + 200;
    const rowHeight =
      Math.max(
        64,
        Math.ceil(getUiFontSize("label") * 1.35) + Math.ceil(getUiFontSize("meta") * 1.35) + 20,
      ) + (stackedControls ? controlSize + 8 : 0);
    for (const color of validColors) {
      const count = this.counts.get(color) ?? 0;
      const colorValue = colors[color] ?? this.theme.appTheme.muted;
      const selected = count > 0;
      const row = new Container();
      row.position.set(0, y);
      const rowBackground = new Graphics()
        .roundRect(0, 0, availableWidth, rowHeight, 9)
        .fill({
          color: hexToNum(selected ? colorValue : this.theme.appTheme.background),
          alpha: selected ? 0.12 : 0.55,
        })
        .stroke({
          color: hexToNum(selected ? colorValue : this.theme.appTheme.border),
          width: selected ? 2 : 1,
          alpha: selected ? 0.9 : 0.8,
        });
      const manaIcon = this.makeManaIcon(this.manaSymbol(color), 30);
      manaIcon.position.set(30, 28);
      const colorText = promptText(color, 13, this.theme.appTheme.foreground, {
        weight: "600",
        role: "label",
      });
      colorText.position.set(54, 13);
      const stateText = promptText(
        selected ? `${count} selected` : "Not selected",
        10,
        selected ? colorValue : this.theme.appTheme["muted-foreground"],
        { weight: "600" },
      );
      stateText.position.set(54, colorText.y + colorText.height + 2);
      row.addChild(rowBackground, manaIcon, colorText, stateText);

      const controlX = availableWidth - quantityWidth - 8;
      const controlY = stackedControls
        ? rowHeight - controlSize - 8
        : (rowHeight - controlSize) / 2;
      const minus = this.makeButton(
        "",
        () => {
          if (count <= 1) this.counts.delete(color);
          else this.counts.set(color, count - 1);
          this.rebuild();
        },
        {
          title: `Remove one ${color}`,
          icon: "lucide-minus",
          color: colorValue,
          outline: true,
          disabled: count <= 0,
          compact: true,
          width: controlSize,
          height: controlSize,
        },
      );
      minus.position.set(controlX, controlY);
      const countBackground = new Graphics()
        .roundRect(controlX + controlSize + 8, controlY, controlSize, controlSize, 7)
        .fill({ color: hexToNum(this.theme.appTheme.muted), alpha: 0.55 });
      const countText = promptText(String(count), 14, this.theme.appTheme.foreground, {
        weight: "700",
      });
      countText.anchor.set(0.5);
      countText.position.set(controlX + controlSize * 1.5 + 8, controlY + controlSize / 2);
      const plus = this.makeButton(
        "",
        () => {
          this.counts.set(color, count + 1);
          this.rebuild();
        },
        {
          title: `Add one ${color}`,
          icon: "lucide-plus",
          color: colorValue,
          outline: true,
          disabled: total >= amount || (!repeatAllowed && count >= 1),
          compact: true,
          width: controlSize,
          height: controlSize,
        },
      );
      plus.position.set(controlX + (controlSize + 8) * 2, controlY);
      row.addChild(minus, countBackground, countText, plus);
      body.addChild(row);
      y += rowHeight + 8;
    }

    const ready = total === amount;
    let previewX = 0;
    for (const [color, count] of this.counts) {
      if (typeof color !== "string" || count <= 0) continue;
      const icon = this.makeManaIcon(this.manaSymbol(color), 24);
      icon.position.set(previewX + 12, 18);
      footer.addChild(icon);
      previewX += 27;
      if (count > 1) {
        const countLabel = promptText(`×${count}`, 10, this.theme.appTheme.foreground, {
          weight: "700",
        });
        countLabel.position.set(previewX - 1, 11);
        footer.addChild(countLabel);
        previewX += countLabel.width + 8;
      }
    }
    const status = promptText(
      ready ? "Ready" : `${amount - total} left`,
      11,
      ready ? this.successForeground : this.theme.appTheme["muted-foreground"],
      { weight: "600" },
    );
    status.position.set(previewX + (previewX > 0 ? 4 : 0), 11);
    footer.addChild(status);
    const confirm = this.makeButton(
      "CONFIRM",
      () => {
        const chosenColors: Record<string, number> = {};
        for (const [color, count] of this.counts) {
          if (typeof color === "string" && count > 0) chosenColors[color] = count;
        }
        this.spec!.respond({ type: "colorDecision", chosenColors });
      },
      { disabled: !ready, width: 120 },
    );
    confirm.position.set(availableWidth - confirm.buttonWidth, 0);
    footer.addChild(confirm);
  }

  protected renderNumber(presentation: PromptPresentation, min: number, max: number): void {
    const range = max - min + 1;
    const width = this.modalPromptWidth(520);
    const height = Math.min(range <= 10 ? 250 : 275, this.viewportHeight - 24);
    const { body, footer } = this.createModalShell(
      width,
      height,
      presentation,
      true,
      range <= 10 ? 0 : 60,
    );
    const availableWidth = width - PANEL_PADDING * 2;
    if (range <= 10) {
      const buttons = Array.from({ length: range }, (_, index) => {
        const value = min + index;
        return this.makeButton(
          String(value),
          () => this.spec!.respond({ type: "numberDecision", chosenNumber: value }),
          {
            outline: true,
            compact: true,
            width: 48,
            height: 52,
          },
        );
      });
      this.addButtonRow(body, buttons, 20, availableWidth);
      return;
    }

    const parsedValue = Number(this.numberBuffer);
    const isValid =
      this.numberBuffer !== "" &&
      this.numberBuffer !== "-" &&
      Number.isInteger(parsedValue) &&
      parsedValue >= min &&
      parsedValue <= max;
    const showInvalid = this.numberBuffer !== "" && this.numberBuffer !== "-" && !isValid;
    const setValue = (value: number) => {
      this.numberValue = Math.max(min, Math.min(max, value));
      this.numberBuffer = String(this.numberValue);
      this.rebuild();
    };
    const numberLayout = this.layerPresentation.numberControlLayout(availableWidth);
    const controlGap = numberLayout.gap;
    const edgeWidth = Math.max(numberLayout.edgeWidth, getUiControlFloor());
    const stepWidth = Math.max(numberLayout.stepWidth, getUiControlFloor());
    const valueWidth = Math.max(
      numberLayout.minimumValueWidth,
      availableWidth - edgeWidth * 2 - stepWidth * 2 - controlGap * 4,
    );
    let x = 0;
    const minimum = this.makeButton("MIN", () => setValue(min), {
      title: `Set to minimum ${min}`,
      outline: true,
      width: edgeWidth,
      height: 56,
    });
    minimum.position.set(x, 12);
    body.addChild(minimum);
    x += edgeWidth + controlGap;

    const decrease = this.makeButton("", () => setValue((isValid ? parsedValue : min) - 1), {
      title: "Decrease value",
      icon: "lucide-minus",
      iconSize: 20,
      outline: true,
      disabled: isValid && parsedValue <= min,
      width: stepWidth,
      height: 56,
    });
    decrease.position.set(x, 12);
    body.addChild(decrease);
    x += stepWidth + controlGap;

    const focused = this.numberInputFocused;
    const valueX = x;
    const valueBackground = new Graphics()
      .roundRect(x, 12, valueWidth, 56, 9)
      .fill({ color: hexToNum(this.theme.appTheme.background), alpha: focused ? 0.9 : 0.72 })
      .stroke({
        color: hexToNum(
          showInvalid
            ? this.theme.appTheme.destructive
            : focused
              ? this.theme.gameTheme.cardRing
              : this.theme.appTheme.border,
        ),
        width: 2,
        alpha: focused || showInvalid ? 1 : 0.75,
      });
    valueBackground.eventMode = "static";
    valueBackground.cursor = "text";
    valueBackground.accessible = true;
    valueBackground.accessibleTitle = isValid
      ? `Current value ${parsedValue}. Type to replace or edit the value.`
      : `Enter a whole number from ${min} to ${max}.`;
    valueBackground.tabIndex = 0;
    valueBackground.on("pointertap", () => {
      if (this.numberInputFocused) return;
      this.numberInputFocused = true;
      this.rebuild();
    });
    valueBackground.on("focusin", () => {
      if (this.numberInputFocused) return;
      this.numberInputFocused = true;
      this.rebuild();
    });
    const valueText = promptText(
      this.numberBuffer ? `${this.numberBuffer}${focused ? "│" : ""}` : "Type…",
      this.numberBuffer ? 24 : 16,
      this.numberBuffer ? this.theme.appTheme.foreground : this.theme.appTheme["muted-foreground"],
      { weight: this.numberBuffer ? "700" : "500", role: "input" },
    );
    valueText.anchor.set(0.5);
    valueText.position.set(x + valueWidth / 2, 40);
    body.addChild(valueBackground, valueText);
    x += valueWidth + controlGap;

    const increase = this.makeButton("", () => setValue((isValid ? parsedValue : min) + 1), {
      title: "Increase value",
      icon: "lucide-plus",
      iconSize: 20,
      outline: true,
      disabled: isValid && parsedValue >= max,
      width: stepWidth,
      height: 56,
    });
    increase.position.set(x, 12);
    body.addChild(increase);
    x += stepWidth + controlGap;

    const maximum = this.makeButton("MAX", () => setValue(max), {
      title: `Set to maximum ${max}`,
      outline: true,
      width: edgeWidth,
      height: 56,
    });
    maximum.position.set(x, 12);
    body.addChild(maximum);
    if (x + maximum.buttonWidth > availableWidth) {
      valueBackground.position.set((availableWidth - valueWidth) / 2 - valueX, -12);
      valueText.position.set(availableWidth / 2, 28);
      this.addButtonRow(body, [minimum, decrease, increase, maximum], 68, availableWidth);
    }

    const rangeText = promptText(
      `Whole number from ${min} to ${max}`,
      11,
      showInvalid ? this.theme.appTheme.destructive : this.theme.appTheme["muted-foreground"],
      { weight: showInvalid ? "600" : "500", width: availableWidth },
    );
    rangeText.position.set(0, 11);
    footer.addChild(rangeText);
    const confirm = this.makeButton(
      "CONFIRM",
      () => this.spec!.respond({ type: "numberDecision", chosenNumber: parsedValue }),
      { disabled: !isValid, width: 126 },
    );
    confirm.position.set(availableWidth - confirm.buttonWidth, 0);
    footer.addChild(confirm);
  }

  protected renderReorder(presentation: PromptPresentation, items: ReorderItem[]): void {
    const width = this.modalPromptWidth(PROMPT_CARD_MODAL_MAX_WIDTH);
    const contentWidth = width - PANEL_PADDING * 2;
    const zoneWidth = contentWidth - CARD_TILE_EDGE_INSET * 2;
    const { width: preferredCardWidth } = this.promptCardDimensions(
      this.layerPresentation.reorderCardMaxHeight(
        this.viewportHeight,
        REORDER_MODAL_VERTICAL_RESERVE,
      ),
    );
    const maxCardWidthRatio = Math.max(
      ...items.map((item) => this.promptCardDisplayDimensions(item.card, CARD_W).width / CARD_W),
    );
    const portraitCardWidth = Math.max(
      1,
      Math.min(preferredCardWidth, (zoneWidth - REORDER_CARD_INSET * 2) / maxCardWidthRatio),
    );
    const cardSizes = new Map(
      items.map((item) => [
        item.id,
        this.promptCardDisplayDimensions(item.card, portraitCardWidth),
      ]),
    );
    const cardWidth = Math.max(...[...cardSizes.values()].map((size) => size.width));
    const cardHeight = Math.max(...[...cardSizes.values()].map((size) => size.height));
    const sourceCard = this.promptSourceCard();
    const sourceIsInternal =
      !!sourceCard &&
      width + SOURCE_CARD_GAP + this.promptSourceCardDisplayDimensions().width >
        this.layoutWidth - 24;
    const height = Math.min(
      this.viewportHeight - 24,
      cardHeight +
        REORDER_MODAL_VERTICAL_RESERVE +
        (sourceIsInternal ? preferredCardWidth * CARD_ASPECT_RATIO : 0),
    );
    const { body, footer } = this.createModalShell(width, height, presentation, true, 60, 36, true);
    const byId = new Map(items.map((item) => [item.id, item]));
    const instruction = promptText(
      "Drag to reorder · Leftmost resolves first",
      12,
      this.theme.gameTheme.promptAction.defenseAction,
      { weight: "600", role: "body", width: contentWidth - CARD_TILE_EDGE_INSET * 2 },
    );
    instruction.position.set(CARD_TILE_EDGE_INSET, 2);
    body.addChild(instruction);
    body.sortableChildren = true;

    const orderLabel = promptText("RESOLUTION ORDER", 11, this.theme.appTheme["muted-foreground"], {
      weight: "700",
    });
    orderLabel.position.set(CARD_TILE_EDGE_INSET, instruction.y + instruction.height + 8);
    body.addChild(orderLabel);
    const orderZone = new Rectangle(
      CARD_TILE_EDGE_INSET,
      orderLabel.y + orderLabel.height + 8,
      zoneWidth,
      cardHeight + REORDER_CARD_INSET + getUiControlHeight() + 20,
    );
    const orderBackground = new Graphics()
      .roundRect(orderZone.x, orderZone.y, orderZone.width, orderZone.height, 8)
      .fill({ color: hexToNum(this.theme.appTheme.background), alpha: 0.45 })
      .stroke({ color: hexToNum(this.theme.appTheme["muted-foreground"]), width: 2, alpha: 0.45 });
    body.addChild(orderBackground);
    this.dropZones.push({
      id: REORDER_ORDER_ZONE_ID,
      rect: orderZone,
      container: body,
      visual: orderBackground,
      dropX: orderZone.x + REORDER_CARD_INSET,
      dropY: orderZone.y + REORDER_CARD_INSET,
      targetAlpha: 1,
    });

    this.order.forEach((id, index) => {
      const item = byId.get(id);
      const cardSize = cardSizes.get(id);
      if (!item || !cardSize) return;
      const tile = this.createCardTile(
        item.card,
        false,
        false,
        cardSize.width,
        cardSize.height,
        undefined,
        true,
      );
      tile.accessibleTitle = `${item.card.identity.name}, position ${index + 1}`;
      tile.accessibleHint = "Drag to reorder or use the earlier and later controls";
      tile.zIndex = index + 1;
      const slotX = this.reorderCardX(orderZone, cardWidth, index, this.order.length);
      const slotY = orderZone.y + REORDER_CARD_INSET;
      const x = slotX + (cardWidth - cardSize.width) / 2;
      const y = slotY + (cardHeight - cardSize.height) / 2;
      tile.position.set(x, y);
      this.makeDraggable(
        tile,
        (dropX, dropY) => this.dropReorderCard(id, cardWidth, dropX, dropY),
        (dropX, dropY) => this.reorderDropPosition(id, cardWidth, dropX, dropY),
        (dragX, dragY) => this.previewReorderGap(id, cardWidth, dragX, dragY),
      );
      const rank = new Graphics()
        .circle(0, 0, Math.max(13, getUiFontFloor("meta") * 1.2))
        .fill(hexToNum(index === 0 ? this.theme.gameTheme.cardRing : this.theme.appTheme.muted));
      const rankText = promptText(
        String(index + 1),
        11,
        index === 0
          ? readableTextColor(
              this.theme.gameTheme.cardRing,
              this.theme.gameTheme.canvas.shadow,
              this.theme.gameTheme.textOnTinted,
            )
          : this.theme.appTheme["muted-foreground"],
        { weight: "700" },
      );
      rankText.anchor.set(0.5);
      tile.addChild(rank, rankText);

      const move = (offset: number) => {
        const target = Math.max(0, Math.min(this.order.length - 1, index + offset));
        if (target === index) return;
        this.captureReorderCardPositions();
        const next = [...this.order];
        next.splice(index, 1);
        next.splice(target, 0, id);
        this.order = next;
        this.rebuild();
      };
      const previous = this.makeButton("", () => move(-1), {
        title: "Move earlier",
        icon: "lucide-chevron-left",
        outline: true,
        compact: true,
        disabled: index === 0,
        width: 32,
        backgroundColor: this.theme.gameTheme.cardRing,
        backgroundAlpha: 0.08,
        borderColor: this.theme.gameTheme.cardRing,
        borderAlpha: 0.42,
        hoverBackgroundAlpha: 0.24,
        hoverBorderAlpha: 1,
      });
      const next = this.makeButton("", () => move(1), {
        title: "Move later",
        icon: "lucide-chevron-right",
        outline: true,
        compact: true,
        disabled: index === this.order.length - 1,
        width: 32,
        backgroundColor: this.theme.gameTheme.cardRing,
        backgroundAlpha: 0.08,
        borderColor: this.theme.gameTheme.cardRing,
        borderAlpha: 0.42,
        hoverBackgroundAlpha: 0.24,
        hoverBorderAlpha: 1,
      });
      const controlGap = 10;
      const controlRowWidth = previous.buttonWidth + next.buttonWidth + controlGap;
      const slotPitch =
        this.order.length > 1
          ? Math.max(0, (zoneWidth - cardWidth - REORDER_CARD_INSET * 2) / (this.order.length - 1))
          : cardWidth;
      const stackedControls = slotPitch < controlRowWidth + controlGap;
      const controlX = stackedControls
        ? orderZone.x + 8
        : slotX + (cardWidth - controlRowWidth) / 2;
      const controlY =
        slotY +
        cardHeight +
        8 +
        (stackedControls ? index * (Math.max(previous.buttonHeight, next.buttonHeight) + 8) : 0);
      const controls = new Container();
      controls.position.set(controlX, controlY);
      controls.zIndex = 100 + index;
      next.position.x = previous.buttonWidth + controlGap;
      controls.addChild(previous, next);
      if (stackedControls) {
        const name = promptText(
          `${index + 1}. ${item.card.identity.name}`,
          12,
          this.theme.appTheme.foreground,
          {
            role: "label",
            width: Math.max(1, zoneWidth - controlRowWidth - 32),
            truncate: true,
          },
        );
        name.position.set(controlRowWidth + 12, (previous.buttonHeight - name.height) / 2);
        controls.addChild(name);
      }
      body.addChild(tile, controls);
      this.reorderCardVisuals.set(id, {
        tile,
        controls,
        slotOffsetX: x - slotX,
        slotOffsetY: y - slotY,
        controlsOffsetX: controlX - x,
        controlsOffsetY: controlY - y,
        rank,
        rankText,
        cardName: item.card.identity.name,
      });
    });

    const confirm = this.makeButton(
      "CONFIRM ORDER",
      () => this.spec!.respond({ type: "reorderDecision", orderedIds: [...this.order] }),
      { width: 150 },
    );
    confirm.position.set(contentWidth - confirm.buttonWidth, 0);
    footer.addChild(confirm);
  }

  protected reorderCardX(zone: Rectangle, cardWidth: number, index: number, count: number): number {
    if (count <= 1) return zone.x + REORDER_CARD_INSET;
    const available = Math.max(0, zone.width - cardWidth - REORDER_CARD_INSET * 2);
    const spacing = Math.min(cardWidth + 12, available / (count - 1));
    return zone.x + REORDER_CARD_INSET + index * spacing;
  }

  protected reorderInsertIndex(
    zone: Rectangle,
    cardWidth: number,
    count: number,
    x: number,
  ): number {
    if (count === 0) return 0;
    const available = Math.max(0, zone.width - cardWidth - REORDER_CARD_INSET * 2);
    const spacing = Math.min(cardWidth + 12, available / count);
    if (spacing === 0) return count;
    const firstCenter = zone.x + REORDER_CARD_INSET + cardWidth / 2;
    return Math.max(0, Math.min(count, Math.round((x - firstCenter) / spacing)));
  }

  protected previewReorderGap(cardId: string, cardWidth: number, x: number, y: number): void {
    const orderZone = this.dropZones.find((zone) => zone.id === REORDER_ORDER_ZONE_ID);
    const target = this.findDropZone(x, y);
    if (!orderZone) return;

    let index: number | null = null;
    if (target?.id === REORDER_ORDER_ZONE_ID) {
      const point = target.container.toLocal({ x, y });
      index = this.reorderInsertIndex(target.rect, cardWidth, this.order.length - 1, point.x);
    }
    if (this.reorderPreview?.cardId === cardId && this.reorderPreview.index === index) return;
    this.reorderPreview = { cardId, index };

    const previewOrder = this.order.filter((id) => id !== cardId);
    if (index != null) previewOrder.splice(index, 0, cardId);
    else previewOrder.splice(this.order.indexOf(cardId), 0, cardId);

    for (const [previewIndex, id] of previewOrder.entries()) {
      const visual = this.reorderCardVisuals.get(id);
      if (!visual) continue;
      const first = previewIndex === 0;
      visual.rank
        .clear()
        .circle(0, 0, Math.max(13, getUiFontFloor("meta") * 1.2))
        .fill(hexToNum(first ? this.theme.gameTheme.cardRing : this.theme.appTheme.muted));
      visual.rankText.text = String(previewIndex + 1);
      visual.rankText.tint = hexToNum(
        first
          ? readableTextColor(
              this.theme.gameTheme.cardRing,
              this.theme.gameTheme.canvas.shadow,
              this.theme.gameTheme.textOnTinted,
            )
          : this.theme.appTheme["muted-foreground"],
      );
      visual.tile.accessibleTitle = `${visual.cardName}, position ${previewIndex + 1}`;
      if (id === cardId) {
        gsap.killTweensOf(visual.controls);
        if (animationsEnabled()) {
          gsap.to(visual.controls, {
            alpha: 0,
            duration: REORDER_PREVIEW_SECONDS,
            ease: "power2.out",
            overwrite: true,
          });
        } else {
          visual.controls.alpha = 0;
        }
        continue;
      }

      const slotX = this.reorderCardX(orderZone.rect, cardWidth, previewIndex, previewOrder.length);
      const slotY = orderZone.rect.y + REORDER_CARD_INSET;
      const targetX = slotX + visual.slotOffsetX;
      const targetY = slotY + visual.slotOffsetY;
      const controlsX = targetX + visual.controlsOffsetX;
      const controlsY = targetY + visual.controlsOffsetY;
      if (!animationsEnabled()) {
        visual.tile.position.set(targetX, targetY);
        visual.controls.position.set(controlsX, controlsY);
        continue;
      }
      gsap.to(visual.tile.position, {
        x: targetX,
        y: targetY,
        duration: REORDER_PREVIEW_SECONDS,
        ease: "power2.out",
        overwrite: true,
      });
      gsap.to(visual.controls.position, {
        x: controlsX,
        y: controlsY,
        duration: REORDER_PREVIEW_SECONDS,
        ease: "power2.out",
        overwrite: true,
      });
    }
  }

  protected dropReorderCard(cardId: string, cardWidth: number, x: number, y: number): void {
    const target = this.findDropZone(x, y);
    if (!target || target.id !== REORDER_ORDER_ZONE_ID) {
      this.rebuild();
      return;
    }
    this.captureReorderCardPositions();
    const next = this.order.filter((id) => id !== cardId);
    const point = target.container.toLocal({ x, y });
    const index = this.reorderInsertIndex(target.rect, cardWidth, next.length, point.x);
    next.splice(index, 0, cardId);
    this.order = next;
    this.rebuild();
  }

  protected reorderDropPosition(
    cardId: string,
    cardWidth: number,
    x: number,
    y: number,
  ): { x: number; y: number } | null {
    const target = this.findDropZone(x, y);
    if (!target || target.id !== REORDER_ORDER_ZONE_ID) return null;
    const nextOrder = this.order.filter((id) => id !== cardId);
    const point = target.container.toLocal({ x, y });
    const index = this.reorderInsertIndex(target.rect, cardWidth, nextOrder.length, point.x);
    const visual = this.reorderCardVisuals.get(cardId);
    return {
      x:
        this.reorderCardX(target.rect, cardWidth, index, nextOrder.length + 1) +
        (visual?.slotOffsetX ?? 0),
      y: target.rect.y + REORDER_CARD_INSET + (visual?.slotOffsetY ?? 0),
    };
  }

  protected animateReorderLayout(): void {
    if (animationsEnabled()) {
      for (const [id, { tile, controls }] of this.reorderCardVisuals) {
        const previous = this.reorderPreviousPositions.get(id);
        if (!previous) continue;
        const start = tile.parent!.toLocal(previous);
        const x = tile.x;
        const y = tile.y;
        if (Math.hypot(x - start.x, y - start.y) < 0.5) continue;
        const controlX = controls.x;
        const controlY = controls.y;
        controls.position.set(controlX + start.x - x, controlY + start.y - y);
        tile.position.copyFrom(start);
        gsap.to(tile.position, {
          x,
          y,
          duration: REORDER_LAYOUT_SETTLE_SECONDS,
          ease: "power3.out",
        });
        gsap.to(controls.position, {
          x: controlX,
          y: controlY,
          duration: REORDER_LAYOUT_SETTLE_SECONDS,
          ease: "power3.out",
        });
      }
    }
    this.reorderPreviousPositions.clear();
  }

  protected captureReorderCardPositions(): void {
    this.reorderPreviousPositions.clear();
    for (const [cardId, visual] of this.reorderCardVisuals) {
      const position = visual.tile.toGlobal({ x: 0, y: 0 });
      this.reorderPreviousPositions.set(cardId, { x: position.x, y: position.y });
    }
  }

  protected clearReorderCardVisuals(): void {
    for (const { tile, controls } of this.reorderCardVisuals.values()) {
      gsap.killTweensOf(tile.position);
      gsap.killTweensOf(tile.scale);
      gsap.killTweensOf(controls.position);
      gsap.killTweensOf(controls);
    }
    this.reorderCardVisuals.clear();
    this.reorderPreview = null;
  }

  protected renderScry(
    presentation: PromptPresentation,
    cards: CardDto[],
    zones: ScryDestination[],
  ): void {
    const width = this.modalPromptWidth(PROMPT_CARD_MODAL_MAX_WIDTH);
    const poolWidth = width - PANEL_PADDING * 2;
    const zoneGap = 12;
    const zoneColumns = Math.max(
      1,
      Math.min(
        zones.length,
        Math.floor((poolWidth + zoneGap) / (Math.max(160, getUiFontSize("label") * 10) + zoneGap)),
      ),
    );
    const zoneWidth = (poolWidth - zoneGap * (zoneColumns - 1)) / zoneColumns;
    const scryLayout = this.layerPresentation.scryLayout(
      this.viewportHeight,
      cards.length,
      GAME_CARD_SIZES.battlefield.width,
    );
    const stackDepth = scryLayout.stackDepth;
    const height = this.viewportHeight - 24;
    const footerHeight = scryLayout.footerHeight;
    const { body, footer } = this.createModalShell(
      width,
      height,
      presentation,
      true,
      footerHeight,
      36,
      scryLayout.cardHints,
      "inline-guidance",
    );
    const { width: preferredCardWidth } = this.promptCardDimensions(scryLayout.cardMaxHeight);
    const maxCardWidthRatio = Math.max(
      1,
      ...cards.map((card) => this.promptCardDisplayDimensions(card, CARD_W).width / CARD_W),
    );
    const portraitCardWidth = Math.max(
      1,
      Math.min(preferredCardWidth, (poolWidth - CARD_TILE_EDGE_INSET * 2) / maxCardWidthRatio),
    );
    const cardSizes = new Map(
      cards.map((card) => [card.id, this.promptCardDisplayDimensions(card, portraitCardWidth)]),
    );
    const cardWidth = Math.max(...[...cardSizes.values()].map((size) => size.width));
    const cardHeight = Math.max(...[...cardSizes.values()].map((size) => size.height));
    const destinationPortraitWidth = scryLayout.destinationPortraitWidth;
    const destinationCardSizes = new Map(
      cards.map((card) => [
        card.id,
        this.promptCardDisplayDimensions(card, destinationPortraitWidth),
      ]),
    );
    const destinationCardWidth = Math.max(
      ...[...destinationCardSizes.values()].map((size) => size.width),
    );
    const destinationCardHeight = Math.max(
      ...[...destinationCardSizes.values()].map((size) => size.height),
    );
    cards.forEach((card) => {
      const cardSize = cardSizes.get(card.id)!;
      const destinationCardSize = destinationCardSizes.get(card.id)!;
      this.scryCardOffsets.set(card.id, {
        x: (cardWidth - cardSize.width) / 2,
        y: (cardHeight - cardSize.height) / 2,
        width: cardSize.width,
        height: cardSize.height,
      });
      this.scryDestinationCardOffsets.set(card.id, {
        x: (destinationCardWidth - destinationCardSize.width) / 2,
        y: (destinationCardHeight - destinationCardSize.height) / 2,
        width: destinationCardSize.width,
        height: destinationCardSize.height,
      });
    });
    body.sortableChildren = true;
    const byId = new Map(cards.map((card) => [card.id, card]));
    const poolLabel = promptText("CARDS TO PLACE", 11, this.theme.appTheme["muted-foreground"], {
      weight: "700",
    });
    poolLabel.position.set(0, 2);
    body.addChild(poolLabel);
    const poolHeight = cardHeight + 20;
    const pool = new Rectangle(0, poolLabel.y + poolLabel.height + 8, poolWidth, poolHeight);
    const poolIds = this.scryItems.pool ?? [];
    const poolSpacing =
      scryLayout.overlapPoolCards && poolIds.length > 1
        ? Math.min(
            cardWidth + PROMPT_CARD_GAP,
            Math.max(0, (poolWidth - CARD_TILE_EDGE_INSET * 2 - cardWidth) / (poolIds.length - 1)),
          )
        : cardWidth + PROMPT_CARD_GAP;
    const poolContentWidth =
      CARD_TILE_EDGE_INSET * 2 + Math.max(0, poolIds.length - 1) * poolSpacing + cardWidth;
    this.scryPoolScrollMax = scryLayout.overlapPoolCards
      ? 0
      : Math.max(0, poolContentWidth - poolWidth);
    if (this.scryPoolScrollToEnd) {
      this.scryPoolScrollOffset = this.scryPoolScrollMax;
      this.scryPoolScrollToEnd = false;
    }
    this.scryPoolScrollOffset = Math.min(this.scryPoolScrollOffset, this.scryPoolScrollMax);
    const poolLayer = new Container();
    poolLayer.eventMode = "static";
    poolLayer.sortableChildren = true;
    const poolMask = new Graphics()
      .rect(pool.x, pool.y, pool.width, pool.height)
      .fill({ color: hexToNum(this.theme.appTheme.foreground) });
    body.addChild(poolMask);
    poolLayer.mask = poolMask;
    body.addChild(poolLayer);
    const poolBg = new Graphics()
      .roundRect(pool.x, pool.y, pool.width, pool.height, 8)
      .fill({ color: hexToNum(this.theme.appTheme.background), alpha: 0.6 })
      .stroke({ color: hexToNum(this.theme.appTheme["muted-foreground"]), width: 2, alpha: 0.45 });
    poolLayer.addChild(poolBg);
    const poolMarker = new Graphics()
      .roundRect(pool.x, pool.y, pool.width, pool.height, 8)
      .stroke({ color: hexToNum(this.theme.gameTheme.cardRing), width: 2.5 });
    poolMarker.eventMode = "none";
    poolMarker.visible = false;
    poolMarker.zIndex = 500;
    poolLayer.addChild(poolMarker);
    const poolScrollThumb = new Graphics();
    poolScrollThumb.eventMode = "none";
    poolScrollThumb.zIndex = 501;
    poolLayer.addChild(poolScrollThumb);
    poolLayer.on("wheel", (event: FederatedWheelEvent) => this.scrollScryPool(event));
    const contentDropX = CARD_TILE_EDGE_INSET + poolIds.length * poolSpacing;
    const visibleDropX = Math.max(
      pool.x + 4,
      Math.min(contentDropX - this.scryPoolScrollOffset, pool.x + pool.width - cardWidth - 4),
    );
    this.dropZones.push({
      id: "pool",
      rect: pool,
      container: body,
      visual: poolBg,
      dropX: visibleDropX,
      dropY: pool.y + 10,
      targetAlpha: 1,
      marker: poolMarker,
    });
    if (this.scryPoolScrollMax > 0) {
      const trackWidth = pool.width - 24;
      const thumbWidth = Math.max(24, trackWidth * (poolWidth / poolContentWidth));
      const travel = trackWidth - thumbWidth;
      poolScrollThumb
        .clear()
        .roundRect(
          pool.x + 12 + travel * (this.scryPoolScrollOffset / this.scryPoolScrollMax),
          pool.y + pool.height - 6,
          thumbWidth,
          3,
          2,
        )
        .fill({ color: hexToNum(this.theme.appTheme["muted-foreground"]), alpha: 0.85 });
    }
    poolIds.forEach((id, index) => {
      const card = byId.get(id);
      const cardSize = cardSizes.get(id);
      if (!card || !cardSize) return;
      const tile = this.createCardTile(
        card,
        this.scrySelectedId === id,
        false,
        cardSize.width,
        cardSize.height,
        () => {
          this.scrySelectedId = this.scrySelectedId === id ? null : id;
          this.rebuild();
        },
      );
      const offsetX = (cardWidth - cardSize.width) / 2;
      const offsetY = (cardHeight - cardSize.height) / 2;
      const contentX = CARD_TILE_EDGE_INSET + index * poolSpacing + offsetX;
      this.scryPoolSlotX.set(id, contentX);
      this.makeDraggable(
        tile,
        (x, y) => this.dropScryCard(id, x, y),
        (x, y) => this.scryDropPosition(id, x, y),
        (dragX, dragY) => this.autoScrollScryPool(dragX, dragY),
        SCRY_POOL_DRAG_SCALE,
        true,
      );
      this.placeScryCardTile(
        poolLayer,
        tile,
        id,
        contentX - this.scryPoolScrollOffset,
        pool.y + 10 + offsetY,
      );
    });

    const zoneLabels = zones.map((destination, index) => {
      const ids = this.scryItems[`zone-${index}`] ?? [];
      return promptText(
        `${this.scryDestinationLabel(destination)}${ids.length ? ` · ${ids.length}` : ""}`,
        11,
        this.scrySelectedId
          ? this.theme.gameTheme.cardRing
          : this.theme.appTheme["muted-foreground"],
        { weight: "700", width: zoneWidth - 8, role: "label" },
      );
    });
    const labelHeight = Math.max(0, ...zoneLabels.map((label) => label.height));
    const zoneY = pool.y + pool.height + Math.max(scryLayout.zoneGap, labelHeight + 8);
    const zoneHeight = Math.max(
      destinationCardHeight + scryLayout.destinationVerticalPadding + stackDepth,
      2 *
        (scryLayout.hint.textOffsetY -
          scryLayout.hint.centerOffsetY +
          Math.ceil(getUiFontSize("label") * 1.35) * 2 +
          8),
    );
    zones.forEach((destination, index) => {
      const key = `zone-${index}`;
      const ids = this.scryItems[key] ?? [];
      const rect = new Rectangle(
        (index % zoneColumns) * (zoneWidth + zoneGap),
        zoneY + Math.floor(index / zoneColumns) * (zoneHeight + labelHeight + 16),
        zoneWidth,
        zoneHeight,
      );
      const zoneBg = new Graphics()
        .roundRect(rect.x, rect.y, rect.width, rect.height, 8)
        .fill({
          color: hexToNum(
            this.scrySelectedId ? this.theme.gameTheme.cardRing : this.theme.appTheme.background,
          ),
          alpha: this.scrySelectedId ? 0.08 : 0.45,
        })
        .stroke({
          color: hexToNum(
            this.scrySelectedId
              ? this.theme.gameTheme.cardRing
              : this.theme.appTheme["muted-foreground"],
          ),
          width: 2,
          alpha: this.scrySelectedId ? 0.75 : 0.45,
        });
      zoneBg.eventMode = "static";
      zoneBg.cursor = this.scrySelectedId ? "pointer" : "default";
      zoneBg.accessible = true;
      zoneBg.accessibleTitle = `Move selected card to ${this.scryDestinationLabel(destination)}`;
      zoneBg.tabIndex = this.scrySelectedId ? 0 : -1;
      zoneBg.on("pointertap", () => {
        if (this.scrySelectedId) this.moveScryCard(this.scrySelectedId, key);
      });
      body.addChild(zoneBg);
      const label = zoneLabels[index]!;
      label.position.set(rect.x + 4, rect.y - label.height - 8);
      body.addChild(label);
      const dropX = rect.x + (rect.width - destinationCardWidth) / 2;
      const dropY = rect.y + (rect.height - destinationCardHeight) / 2;
      const marker = new Graphics()
        .roundRect(rect.x, rect.y, rect.width, rect.height, 8)
        .stroke({ color: hexToNum(this.theme.gameTheme.cardRing), width: 2.5 });
      marker.eventMode = "none";
      marker.visible = false;
      marker.zIndex = 500;
      body.addChild(marker);
      this.dropZones.push({
        id: key,
        rect,
        container: body,
        visual: zoneBg,
        dropX,
        dropY,
        targetAlpha: 1,
        marker,
      });
      ids.forEach((id, cardIndex) => {
        const card = byId.get(id);
        const cardSize = destinationCardSizes.get(id);
        if (!card || !cardSize) return;
        const tile = this.createScryDestinationTile(
          card,
          this.scrySelectedId === id,
          cardIndex !== ids.length - 1,
          cardSize.width,
          cardSize.height,
          cardIndex === ids.length - 1
            ? () => {
                this.scrySelectedId = this.scrySelectedId === id ? null : id;
                this.rebuild();
              }
            : undefined,
        );
        const offsetX = (destinationCardWidth - cardSize.width) / 2;
        const offsetY = (destinationCardHeight - cardSize.height) / 2;
        const tileX = rect.x + (rect.width - destinationCardWidth) / 2 + offsetX;
        const tileY = dropY + (cardIndex - (ids.length - 1)) * 16 + offsetY;
        if (cardIndex === ids.length - 1) {
          this.makeDraggable(
            tile,
            (x, y) => this.dropScryCard(id, x, y),
            (x, y) => this.scryDropPosition(id, x, y),
            (dragX, dragY) => this.autoScrollScryPool(dragX, dragY),
          );
        }
        this.placeScryCardTile(body, tile, id, tileX, tileY);
      });
      if (ids.length === 0) this.addScryDestinationHint(body, destination, rect);
    });

    const allPlaced = poolIds.length === 0;
    const status = promptText(
      `${cards.length - poolIds.length} of ${cards.length} placed`,
      11,
      allPlaced ? this.successForeground : this.theme.appTheme["muted-foreground"],
      { weight: "600" },
    );
    status.position.set(0, 3);
    footer.addChild(status);
    const confirm = this.makeButton(
      "CONFIRM",
      () => {
        this.spec!.respond({
          type: "scryDecision",
          zoneCardIds: zones.map((_, index) =>
            [...(this.scryItems[`zone-${index}`] ?? [])].reverse(),
          ),
        });
      },
      { disabled: !allPlaced, width: 120 },
    );
    confirm.position.set(poolWidth - confirm.buttonWidth, 0);
    footer.addChild(confirm);
  }

  protected autoScrollScryPool(x: number, y: number): void {
    if (this.scryPoolScrollMax <= 0) return;
    const zone = this.dropZones.find((candidate) => candidate.id === "pool");
    if (!zone) return;
    const point = zone.container.toLocal({ x, y });
    const edge = Math.min(48, zone.rect.width / 4);
    if (point.y < zone.rect.top - edge || point.y > zone.rect.bottom + edge) return;
    const direction =
      point.x < zone.rect.left + edge ? -1 : point.x > zone.rect.right - edge ? 1 : 0;
    if (direction === 0) return;
    this.scryPoolScrollTarget = Math.max(
      0,
      Math.min(this.scryPoolScrollMax, this.scryPoolScrollTarget + direction * 24),
    );
    this.setScryPoolScrollOffset(this.scryPoolScrollTarget);
    this.callbacks.onRenderRequested?.();
  }

  protected scrollScryPool(event: FederatedWheelEvent): void {
    if (this.scryPoolScrollMax <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    const dominant = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const rawDelta = event.deltaMode === 1 ? dominant * MODAL_SCROLL_LINE_HEIGHT : dominant;
    const delta = Math.max(
      -MODAL_SCROLL_MAX_STEP,
      Math.min(MODAL_SCROLL_MAX_STEP, rawDelta * MODAL_SCROLL_SCALE),
    );
    this.scryPoolScrollTarget = Math.max(
      0,
      Math.min(this.scryPoolScrollMax, this.scryPoolScrollTarget + delta),
    );
    if (!animationsEnabled()) this.setScryPoolScrollOffset(this.scryPoolScrollTarget);
    this.callbacks.onRenderRequested?.();
  }

  protected setScryPoolScrollOffset(offset: number): void {
    this.scryPoolScrollOffset = Math.max(0, Math.min(this.scryPoolScrollMax, offset));
    for (const [cardId, tile] of this.scryCardTiles) {
      if (this.drag?.item === tile) continue;
      if (this.scryCardSource(cardId) !== "pool") continue;
      const contentX = this.scryPoolSlotX.get(cardId);
      if (contentX === undefined) continue;
      gsap.killTweensOf(tile.position);
      tile.x = contentX - this.scryPoolScrollOffset;
    }
  }

  protected dropScryCard(cardId: string, x: number, y: number): void {
    const target = this.findDropZone(x, y);
    if (!target) {
      this.rebuild();
      return;
    }
    this.moveScryCard(cardId, target.id);
  }

  protected moveScryCard(cardId: string, targetId: string): void {
    const source = this.scryCardSource(cardId);
    if (!source || source === targetId) {
      this.rebuild();
      return;
    }
    this.captureScryCardPositions();
    this.scryItems[source] = this.scryItems[source]!.filter((id) => id !== cardId);
    this.scryItems[targetId] = [...(this.scryItems[targetId] ?? []), cardId];
    if (targetId === "pool") this.scryPoolScrollToEnd = true;
    this.scrySelectedId = null;
    this.rebuild();
  }

  protected scryCardSource(cardId: string): string | undefined {
    return Object.entries(this.scryItems).find(([, ids]) => ids.includes(cardId))?.[0];
  }

  protected scryDropPosition(
    cardId: string,
    x: number,
    y: number,
  ): { x: number; y: number } | null {
    const target = this.findDropZone(x, y);
    if (!target || target.id === this.scryCardSource(cardId)) return null;
    const layout =
      target.id === "pool"
        ? this.scryCardOffsets.get(cardId)
        : this.scryDestinationCardOffsets.get(cardId);
    const tile = this.scryCardTiles.get(cardId);
    if (!layout || !tile) return null;
    const bounds =
      tile.hitArea instanceof Rectangle ? tile.hitArea : tile.getLocalBounds().rectangle;
    return {
      x: target.dropX + layout.x + layout.width / 2 - (bounds.x + bounds.width / 2),
      y: target.dropY + layout.y + layout.height / 2 - (bounds.y + bounds.height / 2),
    };
  }

  protected captureScryCardPositions(): void {
    this.scryPreviousPositions.clear();
    this.scryPreviousCardSizes.clear();
    for (const [cardId, tile] of this.scryCardTiles) {
      const bounds =
        tile.hitArea instanceof Rectangle ? tile.hitArea : tile.getLocalBounds().rectangle;
      const center = tile.toGlobal({
        x: bounds.x + bounds.width / 2,
        y: bounds.y + bounds.height / 2,
      });
      this.scryPreviousPositions.set(cardId, { x: center.x, y: center.y });
      this.scryPreviousCardSizes.set(cardId, {
        width: bounds.width * Math.abs(tile.scale.x),
        height: bounds.height * Math.abs(tile.scale.y),
      });
    }
  }

  protected placeScryCardTile(
    body: Container,
    tile: Container,
    cardId: string,
    x: number,
    y: number,
  ): void {
    tile.position.set(x, y);
    body.addChild(tile);
    this.scryCardTiles.set(cardId, tile);
  }

  protected animateScryLayout(): void {
    if (animationsEnabled()) {
      for (const [cardId, tile] of this.scryCardTiles) {
        const previous = this.scryPreviousPositions.get(cardId);
        if (!previous) continue;
        const bounds =
          tile.hitArea instanceof Rectangle ? tile.hitArea : tile.getLocalBounds().rectangle;
        const previousSize = this.scryPreviousCardSizes.get(cardId);
        const startCenter = tile.parent!.toLocal(previous);
        const x = tile.x;
        const y = tile.y;
        const centerX = bounds.x + bounds.width / 2;
        const centerY = bounds.y + bounds.height / 2;
        const targetCenterX = x + centerX;
        const targetCenterY = y + centerY;
        const startScale = previousSize
          ? Math.min(previousSize.width / bounds.width, previousSize.height / bounds.height)
          : 1;
        const resized = Math.abs(startScale - 1) > 0.001;
        if (
          Math.hypot(targetCenterX - startCenter.x, targetCenterY - startCenter.y) < 0.5 &&
          !resized
        )
          continue;
        tile.position.set(x + startCenter.x - targetCenterX, y + startCenter.y - targetCenterY);
        const timeline = gsap.timeline();
        timeline.to(
          tile.position,
          {
            x,
            y,
            duration: SCRY_LAYOUT_SETTLE_SECONDS,
            ease: "power3.out",
          },
          0,
        );
        if (resized) {
          tile.origin.set(centerX, centerY);
          tile.scale.set(startScale);
          timeline.to(
            tile.scale,
            {
              x: 1,
              y: 1,
              duration: SCRY_LAYOUT_SETTLE_SECONDS,
              ease: "power2.inOut",
              onComplete: () => tile.origin.set(0, 0),
            },
            0,
          );
        }
      }
    }
    this.scryPreviousPositions.clear();
    this.scryPreviousCardSizes.clear();
  }

  protected clearScryCardTiles(): void {
    for (const tile of this.scryCardTiles.values()) {
      gsap.killTweensOf(tile.position);
      gsap.killTweensOf(tile.scale);
    }
    this.scryCardTiles.clear();
    this.scryCardOffsets.clear();
    this.scryDestinationCardOffsets.clear();
    this.scryPoolSlotX.clear();
  }

  protected scryDestinationLabel(destination: ScryDestination): string {
    switch (destination) {
      case "libraryTop":
        return "TOP OF LIBRARY";
      case "libraryBottom":
        return "BOTTOM OF LIBRARY";
      case "graveyard":
        return "GRAVEYARD";
      case "exile":
        return "EXILE";
      case "hand":
        return "HAND";
    }
  }

  protected addScryDestinationHint(
    body: Container,
    destination: ScryDestination,
    rect: Rectangle,
  ): void {
    const hintStyle = this.layerPresentation.scryHint;
    const color = this.theme.appTheme["muted-foreground"];
    const centerX = rect.x + rect.width / 2;
    const centerY = rect.y + rect.height / 2 - hintStyle.centerOffsetY;
    if (destination === "libraryTop" || destination === "libraryBottom") {
      if (destination === "libraryTop") {
        const deck = this.makeIcon("deck", hintStyle.deckSize, color);
        deck.position.set(centerX + hintStyle.deckOffsetX, centerY);
        body.addChild(deck);
      } else {
        const card = new Graphics();
        for (let x = -24; x < 24; x += 10) {
          card.moveTo(x, -18).lineTo(Math.min(x + 6, 24), -18);
          card.moveTo(x, 18).lineTo(Math.min(x + 6, 24), 18);
        }
        for (let y = -18; y < 18; y += 10) {
          card.moveTo(-24, y).lineTo(-24, Math.min(y + 6, 18));
          card.moveTo(24, y).lineTo(24, Math.min(y + 6, 18));
        }
        card.stroke({ color: hexToNum(color), width: 2, alpha: 0.7 });
        card.scale.set(hintStyle.cardScale);
        card.position.set(centerX + hintStyle.deckOffsetX, centerY);
        body.addChild(card);
      }
      const arrow = this.makeIcon("arrow-dunk", hintStyle.arrowSize, color);
      arrow.position.set(centerX - hintStyle.arrowOffsetX, centerY - hintStyle.arrowOffsetY);
      body.addChild(arrow);
    } else {
      const icon = this.makeIcon(destination, hintStyle.iconSize, color);
      icon.position.set(centerX, centerY);
      body.addChild(icon);
    }
    const hint = promptText(this.scryDestinationHint(destination), 11, color, {
      weight: "600",
      align: "center",
      width: rect.width - 12,
      role: "label",
    });
    hint.anchor.set(0.5, 0);
    hint.position.set(centerX, centerY + hintStyle.textOffsetY);
    body.addChild(hint);
  }

  protected scryDestinationHint(destination: ScryDestination): string {
    switch (destination) {
      case "libraryTop":
        return "Put on top";
      case "libraryBottom":
        return "Send to bottom";
      case "graveyard":
        return "To graveyard";
      case "exile":
        return "Exile";
      case "hand":
        return "To hand";
    }
  }
  protected renderDamageOrder(): void {
    const damageOrder = this.spec!.damageOrder;
    if (!damageOrder) return;
    const width = this.modalPromptWidth(540);
    const height = Math.min(this.viewportHeight - 24, 270 + damageOrder.blockerCards.length * 72);
    const input = this.spec!.currentPrompt?.input;
    const targets: TargetRef[] =
      input?.type === "chooseDamageAssignmentOrder"
        ? [
            { kind: "card", id: input.attackerId, intent: "damage" },
            ...damageOrder.blockerCards.map((card) => ({
              kind: "card" as const,
              id: card.id,
              intent: "damage" as const,
            })),
          ]
        : damageOrder.blockerCards.map((card) => ({
            kind: "card" as const,
            id: card.id,
            intent: "damage" as const,
          }));
    const presentation: PromptPresentation = {
      title: "Order Combat Damage",
      description: `${damageOrder.attackerName} is blocked by ${damageOrder.blockerCards.length} creatures. Choose which blocker receives damage first.`,
      targets,
    };
    const { body, footer, footerHintWidth } = this.createModalShell(
      width,
      height,
      presentation,
      true,
      60,
      36,
      true,
    );
    const availableWidth = width - PANEL_PADDING * 2;
    const selectedCount = damageOrder.order.length;
    const complete =
      selectedCount >= damageOrder.blockerCards.length && damageOrder.blockerCards.length > 0;
    const progressBackground = new Graphics()
      .roundRect(0, 4, availableWidth, 36, 8)
      .fill({
        color: hexToNum(complete ? this.theme.gameTheme.success : this.theme.appTheme.background),
        alpha: complete ? 0.12 : 0.6,
      })
      .stroke({
        color: hexToNum(complete ? this.successForeground : this.theme.appTheme.border),
        width: 1,
        alpha: 0.8,
      });
    const progressText = promptText(
      complete
        ? "Order complete"
        : selectedCount === 0
          ? "Choose the first blocker"
          : `Choose blocker ${selectedCount + 1} of ${damageOrder.blockerCards.length}`,
      12,
      complete ? this.successForeground : this.theme.appTheme.foreground,
      { weight: "600", width: Math.max(1, availableWidth - 88), role: "label" },
    );
    progressText.position.set(12, 14);
    const progressCount = promptText(
      `${selectedCount}/${damageOrder.blockerCards.length}`,
      12,
      complete ? this.successForeground : this.theme.appTheme["muted-foreground"],
      { weight: "700" },
    );
    progressCount.anchor.set(1, 0);
    progressCount.position.set(availableWidth - 12, 14);
    body.addChild(progressBackground, progressText, progressCount);

    let y = Math.max(52, progressText.y + progressText.height + 12);
    for (const card of damageOrder.blockerCards) {
      const index = damageOrder.order.indexOf(card.id);
      const selected = index >= 0;
      const row = new Container();
      row.position.set(0, y);
      row.eventMode = "static";
      row.cursor = "pointer";
      row.hitArea = new Rectangle(0, 0, availableWidth, 62);
      row.accessible = true;
      row.accessibleTitle = selected
        ? `${card.identity.name}, damage order ${index + 1}, ${card.power ?? "unknown"} power and ${card.toughness ?? "unknown"} toughness`
        : `${card.identity.name}, not ordered, ${card.power ?? "unknown"} power and ${card.toughness ?? "unknown"} toughness`;
      row.accessibleHint = "Activate to add or remove this blocker from the damage order.";
      row.tabIndex = 0;
      const background = new Graphics()
        .roundRect(0, 0, availableWidth, 62, 8)
        .fill({
          color: hexToNum(
            selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.background,
          ),
          alpha: selected ? 0.11 : 0.58,
        })
        .stroke({
          color: hexToNum(
            selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.border,
          ),
          width: selected ? 2 : 1,
          alpha: selected ? 0.9 : 0.8,
        });
      const rankBackground = new Graphics().circle(25, 31, 14).fill({
        color: hexToNum(selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.muted),
        alpha: selected ? 1 : 0.72,
      });
      const rank = promptText(
        selected ? String(index + 1) : "—",
        14,
        selected
          ? readableTextColor(
              this.theme.gameTheme.cardSelection,
              this.theme.appTheme.background,
              this.theme.appTheme.foreground,
            )
          : this.theme.appTheme.foreground,
        {
          weight: "700",
        },
      );
      rank.anchor.set(0.5);
      rank.position.set(25, 31);
      const label = promptText(card.identity.name, 13, this.theme.appTheme.foreground, {
        weight: "600",
        role: "label",
        width: availableWidth - 132,
        truncate: true,
      });
      label.position.set(50, 12);
      const stats = promptText(
        `${card.power ?? "?"}/${card.toughness ?? "?"}${card.damage ? ` · ${card.damage} damage marked` : ""}`,
        10,
        this.theme.appTheme["muted-foreground"],
        { weight: "600", width: Math.max(1, availableWidth - 64) },
      );
      stats.position.set(50, label.y + label.height + 4);
      const state = promptText(
        selected ? `ORDER ${index + 1}` : "SELECT",
        10,
        selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme["muted-foreground"],
        { weight: "700", letterSpacing: 0.7, role: "label" },
      );
      state.anchor.set(1, 0.5);
      state.position.set(availableWidth - 14, 31);
      row.addChild(background, rankBackground, rank, label, stats, state);
      const target: TargetRef = { kind: "card", id: card.id, intent: "damage" };
      row.on("pointerover", () => this.callbacks.onReferenceChange?.(target));
      row.on("pointerout", () => this.callbacks.onReferenceChange?.(null));
      row.on("focusin", () => this.callbacks.onReferenceChange?.(target));
      row.on("focusout", () => this.callbacks.onReferenceChange?.(null));
      row.on("pointertap", () => damageOrder.onToggle(card.id));
      body.addChild(row);
      const rowHeight = Math.max(62, stats.y + stats.height + 10);
      background
        .clear()
        .roundRect(0, 0, availableWidth, rowHeight, 8)
        .fill({
          color: hexToNum(
            selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.background,
          ),
          alpha: selected ? 0.11 : 0.58,
        })
        .stroke({
          color: hexToNum(
            selected ? this.theme.gameTheme.cardSelection : this.theme.appTheme.border,
          ),
          width: selected ? 2 : 1,
          alpha: selected ? 0.9 : 0.8,
        });
      row.hitArea = new Rectangle(0, 0, availableWidth, rowHeight);
      y += rowHeight + 8;
    }

    const auto = this.makeButton("AUTO", damageOrder.onAuto, {
      outline: true,
      disabled: this.spec!.action.isWaitingForResponse,
    });
    const footerLeft = footerHintWidth > 0 ? footerHintWidth + 12 : 0;
    auto.position.set(footerLeft, 0);
    footer.addChild(auto);
    if (selectedCount > 0) {
      const undo = this.makeButton("UNDO", damageOrder.onUndo, {
        outline: true,
        disabled: this.spec!.action.isWaitingForResponse,
      });
      undo.position.set(footerLeft + auto.buttonWidth + 8, 0);
      footer.addChild(undo);
    }
    const confirm = this.makeButton("CONFIRM ORDER", damageOrder.onConfirm, {
      disabled: this.spec!.action.isWaitingForResponse || !complete,
      icon: "lucide-swords",
      width: 156,
    });
    confirm.position.set(availableWidth - confirm.buttonWidth, 0);
    footer.addChild(confirm);
  }

  protected renderCombatDamage(input: ChooseCombatDamageAssignmentInput): void {
    const width = this.modalPromptWidth(600);
    const availableWidth = width - PANEL_PADDING * 2;
    const assignees = [...input.blockerIds, ...(input.defenderId ? [input.defenderId] : [])];
    const height = Math.min(this.viewportHeight - 24, 284 + assignees.length * 70);
    const attacker = this.spec!.gameView.battlefield.find((card) => card.id === input.attackerId);
    const targets: TargetRef[] = [
      { kind: "card", id: input.attackerId, intent: "damage" },
      ...input.blockerIds.map((id) => ({
        kind: "card" as const,
        id,
        intent: "damage" as const,
      })),
      ...(input.defenderId
        ? [{ kind: "player" as const, id: input.defenderId, intent: "damage" as const }]
        : []),
    ];
    const presentation: PromptPresentation = {
      title: "Assign Combat Damage",
      description: attacker
        ? `${attacker.identity.name} assigns ${input.totalDamage} combat damage.`
        : undefined,
      targets,
    };
    const { body, footer } = this.createModalShell(width, height, presentation, true, 64, 38);
    const assigned = Object.values(this.damageAssigned).reduce((sum, damage) => sum + damage, 0);
    const remaining = input.totalDamage - assigned;
    const waiting = this.spec!.action.isWaitingForResponse;
    const allocation = promptText(
      `${assigned} of ${input.totalDamage} assigned`,
      10,
      this.theme.appTheme["muted-foreground"],
      { weight: "600" },
    );
    allocation.anchor.set(1, 0);
    allocation.position.set(availableWidth, 4);
    const progressTrack = new Graphics()
      .roundRect(0, 28, availableWidth, 6, 3)
      .fill({ color: hexToNum(this.theme.appTheme.muted), alpha: 0.72 });
    body.addChild(allocation, progressTrack);
    if (assigned > 0) {
      const progressWidth = Math.min(
        availableWidth,
        (availableWidth * assigned) / input.totalDamage,
      );
      const progress = new Graphics()
        .roundRect(0, 28, progressWidth, 6, 3)
        .fill({ color: hexToNum(this.theme.gameTheme.cardRing), alpha: 0.92 });
      body.addChild(progress);
    }
    const guidance = promptText(
      input.defenderId
        ? "Divide damage freely. Assign lethal to all blockers before the defender."
        : "Divide combat damage among the blockers as you choose.",
      10,
      this.theme.appTheme["muted-foreground"],
      { weight: "500", width: availableWidth, role: "body" },
    );
    guidance.position.set(0, 43);
    body.addChild(guidance);

    let y = guidance.y + guidance.height + 12;
    const controlSize = Math.max(36, getUiControlFloor());
    const lethalWidth = Math.max(80, Math.ceil(getUiFontFloor("label") * 7) + 20);
    const controlsWidth = lethalWidth + controlSize * 3 + 32;
    const stackedControls = availableWidth < controlsWidth + 180;
    const splitControls = availableWidth < controlsWidth + 24;
    const labelWidth = Math.max(1, availableWidth - 24 - (stackedControls ? 0 : controlsWidth + 8));
    assignees.forEach((id) => {
      const damage = this.damageAssigned[id] ?? 0;
      const lethal =
        id === input.defenderId ? null : this.combatLethal(id, input.attackerHasDeathtouch);
      const blocked =
        id === input.defenderId &&
        input.blockerIds.some(
          (blockerId) =>
            (this.damageAssigned[blockerId] ?? 0) <
            this.combatLethal(blockerId, input.attackerHasDeathtouch),
        );
      const label = this.combatLabel(id);
      const lethalReached = lethal != null && damage >= lethal;
      const rowColor = lethalReached
        ? this.theme.gameTheme.promptAction.attackAction
        : damage > 0
          ? this.theme.gameTheme.cardRing
          : this.theme.appTheme.border;
      const rowBg = new Graphics()
        .roundRect(0.5, y + 0.5, availableWidth - 1, 61, 9)
        .fill({
          color: hexToNum(damage > 0 ? rowColor : this.theme.appTheme.background),
          alpha: damage > 0 ? 0.09 : 0.56,
        })
        .stroke({
          color: hexToNum(rowColor),
          width: 1,
          alpha: blocked ? 0.5 : damage > 0 ? 0.86 : 1,
        });
      rowBg.eventMode = "static";
      rowBg.cursor = "default";
      rowBg.accessible = true;
      rowBg.accessibleTitle = `Damage assigned to ${label}: ${damage}${
        lethalReached
          ? ", lethal damage assigned"
          : lethal == null
            ? ""
            : `, lethal damage ${lethal}`
      }${blocked ? ", unavailable until all blockers have lethal damage assigned" : ""}`;
      rowBg.tabIndex = 0;
      const target: TargetRef =
        id === input.defenderId
          ? { kind: "player", id, intent: "damage" }
          : { kind: "card", id, intent: "damage" };
      rowBg.on("pointerover", () => this.callbacks.onReferenceChange?.(target));
      rowBg.on("pointerout", () => this.callbacks.onReferenceChange?.(null));
      rowBg.on("focusin", () => this.callbacks.onReferenceChange?.(target));
      rowBg.on("focusout", () => this.callbacks.onReferenceChange?.(null));
      body.addChild(rowBg);

      const defender = this.spec!.gameView.players.find((player) => player.id === id);
      const card = this.spec!.gameView.battlefield.find((candidate) => candidate.id === id);
      const name = promptText(label, 12, this.theme.appTheme.foreground, {
        weight: "600",
        width: labelWidth,
        role: "label",
      });
      name.position.set(12, y + 8);
      const detail = defender
        ? `Defender · ${defender.life} → ${defender.life - damage} life`
        : card
          ? `${card.power ?? "?"}/${card.toughness ?? "?"}${card.damage ? ` · ${card.damage} marked` : ""}`
          : lethal != null
            ? `Lethal ${lethal}`
            : "";
      const detailText = promptText(
        detail,
        10,
        lethalReached
          ? this.theme.gameTheme.promptAction.attackAction
          : this.theme.appTheme["muted-foreground"],
        {
          weight: lethalReached ? "700" : "500",
          width: labelWidth,
        },
      );
      detailText.position.set(12, name.y + name.height + 4);
      body.addChild(name, detailText);
      const controlY = stackedControls ? detailText.y + detailText.height + 10 : y + 12;
      const rowHeight = Math.max(
        detailText.y + detailText.height - y + 12,
        controlY - y + controlSize * (splitControls ? 2 : 1) + (splitControls ? 8 : 0) + 12,
      );
      rowBg
        .clear()
        .roundRect(0.5, y + 0.5, availableWidth - 1, rowHeight - 1, 9)
        .fill({
          color: hexToNum(damage > 0 ? rowColor : this.theme.appTheme.background),
          alpha: damage > 0 ? 0.09 : 0.56,
        })
        .stroke({
          color: hexToNum(rowColor),
          width: 1,
          alpha: blocked ? 0.5 : damage > 0 ? 0.86 : 1,
        });
      const controlX = Math.max(12, availableWidth - controlsWidth);
      const quantityX = splitControls
        ? availableWidth - controlSize * 3 - 24
        : controlX + lethalWidth + 8;
      const quantityY = controlY + (splitControls ? controlSize + 8 : 0);
      if (lethalReached) {
        const skull = this.makeIcon(
          "lucide-skull",
          18,
          this.theme.gameTheme.promptAction.attackAction,
        );
        skull.position.set(availableWidth - 20, y + 20);
        body.addChild(skull);
      }

      const lethalDisabled = waiting || blocked || lethalReached || remaining <= 0;
      if (lethal != null) {
        const lethalButton = this.makeButton(
          `LETHAL ${lethal}`,
          () => {
            this.damageAssigned[id] = Math.min(lethal, damage + remaining);
            this.normalizeDamage(input, assignees);
            this.rebuild();
          },
          {
            title: `Assign lethal damage to ${label}`,
            outline: true,
            disabled: lethalDisabled,
            compact: true,
            width: lethalWidth,
            height: controlSize,
            paddingX: 6,
            fontSize: 9,
            letterSpacing: 0.3,
            borderColor: lethalReached
              ? this.theme.gameTheme.promptAction.attackAction
              : this.theme.appTheme.border,
          },
        );
        lethalButton.alpha = lethalDisabled ? 0.46 : 1;
        lethalButton.position.set(controlX, controlY);
        body.addChild(lethalButton);
      }

      const minusDisabled = waiting || damage <= 0;
      const minus = this.makeButton(
        "",
        () => {
          this.damageAssigned[id] = Math.max(0, damage - 1);
          this.normalizeDamage(input, assignees);
          this.rebuild();
        },
        {
          title: `Remove one damage from ${label}`,
          icon: "lucide-minus",
          outline: true,
          disabled: minusDisabled,
          compact: true,
          width: controlSize,
          height: controlSize,
        },
      );
      minus.alpha = minusDisabled ? 0.46 : 1;
      const amountBackground = new Graphics()
        .roundRect(quantityX + controlSize + 8, quantityY, controlSize, controlSize, 7)
        .fill({ color: hexToNum(this.theme.appTheme.muted), alpha: 0.68 });
      const amount = promptText(String(damage), 14, this.theme.appTheme.foreground, {
        weight: "700",
      });
      amount.anchor.set(0.5);
      const plusDisabled = waiting || blocked || remaining <= 0;
      const plus = this.makeButton(
        "",
        () => {
          this.damageAssigned[id] = damage + 1;
          this.normalizeDamage(input, assignees);
          this.rebuild();
        },
        {
          title: `Assign one damage to ${label}`,
          icon: "lucide-plus",
          outline: true,
          disabled: plusDisabled,
          compact: true,
          width: controlSize,
          height: controlSize,
        },
      );
      plus.alpha = plusDisabled ? 0.46 : 1;
      minus.position.set(quantityX, quantityY);
      amount.position.set(quantityX + controlSize * 1.5 + 8, quantityY + controlSize / 2);
      plus.position.set(quantityX + (controlSize + 8) * 2, quantityY);
      body.addChild(minus, amountBackground, amount, plus);
      y += rowHeight + 8;
    });

    const legal = remaining === 0 && this.damageAssignmentLegal(input);
    const confirmDisabled = waiting || !legal;
    const confirm = this.makeButton(
      "ASSIGN DAMAGE",
      () =>
        this.spec!.respond({
          type: "combatDamageAssignmentDecision",
          assignments: assignees.map((assigneeId) => ({
            assigneeId,
            damage: this.damageAssigned[assigneeId] ?? 0,
          })),
        }),
      { disabled: confirmDisabled, width: 142 },
    );
    confirm.alpha = confirmDisabled ? 0.56 : 1;
    confirm.position.set(availableWidth - confirm.buttonWidth, 0);
    const auto = this.makeButton(
      "AUTO",
      () => {
        this.autoAssignDamage(input, assignees);
        this.rebuild();
      },
      {
        title: "Automatically distribute combat damage",
        icon: "lucide-wand-sparkles",
        outline: true,
        disabled: waiting,
      },
    );
    auto.alpha = waiting ? 0.46 : 1;
    auto.position.set(availableWidth - confirm.buttonWidth - 8 - auto.buttonWidth, 0);
    footer.addChild(auto, confirm);
  }

  protected combatLabel(id: string): string {
    return (
      this.spec!.gameView.battlefield.find((card) => card.id === id)?.identity.name ??
      this.spec!.gameView.players.find((player) => player.id === id)?.name ??
      id
    );
  }

  protected combatLethal(id: string, deathtouch: boolean): number {
    const card = this.spec!.gameView.battlefield.find((candidate) => candidate.id === id);
    if (!card) return 0;
    if (card.types?.includes("Planeswalker")) {
      return Math.max(0, card.counters?.LOYALTY ?? card.counters?.Loyalty ?? 0);
    }
    if (deathtouch) return 1;
    return Math.max(0, parseCombatNumber(card.toughness) - (card.damage ?? 0));
  }

  protected normalizeDamage(input: ChooseCombatDamageAssignmentInput, assignees: string[]): void {
    if (input.defenderId && !this.damageAssignmentLegal(input)) {
      this.damageAssigned[input.defenderId] = 0;
    }
    let assigned = Object.values(this.damageAssigned).reduce((sum, damage) => sum + damage, 0);
    if (assigned <= input.totalDamage) return;
    for (let index = assignees.length - 1; index >= 0 && assigned > input.totalDamage; index -= 1) {
      const id = assignees[index]!;
      const remove = Math.min(this.damageAssigned[id] ?? 0, assigned - input.totalDamage);
      this.damageAssigned[id] = (this.damageAssigned[id] ?? 0) - remove;
      assigned -= remove;
    }
  }

  protected damageAssignmentLegal(input: ChooseCombatDamageAssignmentInput): boolean {
    return (
      !input.defenderId ||
      (this.damageAssigned[input.defenderId] ?? 0) === 0 ||
      input.blockerIds.every(
        (id) =>
          (this.damageAssigned[id] ?? 0) >= this.combatLethal(id, input.attackerHasDeathtouch),
      )
    );
  }

  protected autoAssignDamage(input: ChooseCombatDamageAssignmentInput, assignees: string[]): void {
    this.damageAssigned = {};
    let remaining = input.totalDamage;
    for (const id of assignees) {
      if (remaining <= 0 || id === input.defenderId) continue;
      const damage = Math.min(remaining, this.combatLethal(id, input.attackerHasDeathtouch));
      this.damageAssigned[id] = damage;
      remaining -= damage;
    }
    if (remaining > 0) {
      const target = input.defenderId ?? assignees.at(-1);
      if (target) this.damageAssigned[target] = (this.damageAssigned[target] ?? 0) + remaining;
    }
    this.normalizeDamage(input, assignees);
  }

  protected renderDice(
    presentation: PromptPresentation,
    sides: number,
    rolls: Array<{
      label?: string;
      playerId?: string;
      round?: number;
      naturalResults: number[];
      finalResults: number[];
      ignoredRolls: number[];
      highlighted: boolean;
    }>,
  ): void {
    const maxRound = Math.max(0, ...rolls.map((roll) => roll.round ?? 0));
    const activeRolls =
      maxRound > 0 ? rolls.filter((roll) => (roll.round ?? 0) === maxRound) : rolls;
    let tieSummary: string | null = null;
    if (maxRound > 0) {
      const priorRounds = new Map<number, number[]>();
      for (const roll of rolls) {
        const round = roll.round ?? 0;
        if (round >= maxRound) continue;
        const values = priorRounds.get(round) ?? [];
        values.push(...roll.finalResults);
        priorRounds.set(round, values);
      }
      if (priorRounds.size === 1) {
        const firstValues = [...priorRounds.values()][0] ?? [];
        tieSummary =
          firstValues.length > 0
            ? `Tiebreaker · Round 1 tied ${firstValues.join("–")}`
            : "Tiebreaker";
      } else if (priorRounds.size > 1) {
        tieSummary = `Tiebreaker · ${priorRounds.size} tied rounds`;
      }
    }
    const entries: RollDisplayEntry[] = activeRolls.flatMap((roll, rollIndex) => {
      const round = roll.round ?? 0;
      const kept = roll.finalResults.map((value, resultIndex) => {
        const natural = roll.naturalResults[resultIndex] ?? value;
        return {
          sides,
          value,
          playerId: roll.playerId,
          label:
            roll.finalResults.length > 1
              ? `${roll.label ?? `Roll ${rollIndex + 1}`} ${resultIndex + 1}`
              : roll.label,
          detail: natural === value ? undefined : `${natural} → ${value}`,
          round,
          highlighted: roll.highlighted,
          ignored: false,
        };
      });
      return [
        ...kept,
        ...roll.ignoredRolls.map((value) => ({
          sides,
          value,
          playerId: roll.playerId,
          label: roll.label,
          detail: "Ignored",
          round,
          highlighted: false,
          ignored: true,
        })),
      ];
    });
    this.renderRollResults(presentation, sides, entries, "Dice roll", tieSummary, () =>
      this.spec!.respond({ type: "diceRolledAcknowledged" }),
    );
  }

  protected handleRollStagePress(): void {
    if (!this.rollSettled) {
      this.skipRollAnimation();
      return;
    }
    this.rollOnConfirm?.();
  }

  protected skipRollAnimation(): void {
    this.stopRollAnimation();
    this.rollElapsedMs = this.rollDurationMs;
    this.settleRollVisuals();
    this.callbacks.onRenderRequested?.();
  }

  private drawRollAccentBar(color: string): void {
    if (!this.rollAccentBar || this.rollCardWidth <= 0) return;
    const inset = 18;
    const barWidth = Math.max(24, this.rollCardWidth - inset * 2);
    this.rollAccentBar
      .clear()
      .roundRect(inset, 0, barWidth, 3, 1.5)
      .fill({ color: hexToNum(color) });
  }

  protected renderRollResults(
    presentation: PromptPresentation,
    sides: number,
    entries: RollDisplayEntry[],
    fallbackTitle: string,
    tieSummary: string | null,
    onConfirm: () => void,
  ): void {
    this.rollVisuals = [];
    this.rollHighlightText = null;
    this.rollHighlightLabel = null;
    this.rollAccentBar = null;
    this.rollWinnerColor = null;
    this.rollCardWidth = 0;
    this.rollConfirm = null;
    let confirmed = false;
    const confirmOnce = () => {
      if (confirmed) return;
      confirmed = true;
      onConfirm();
    };
    this.rollOnConfirm = confirmOnce;
    const visibleEntries = entries.length
      ? entries
      : [
          {
            sides,
            value: "—",
            round: 0,
            highlighted: false,
            ignored: false,
          },
        ];
    const distinctPlayers = new Set(
      visibleEntries.map((entry) => entry.playerId ?? entry.label ?? ""),
    );
    const isContest =
      visibleEntries.length >= 2 &&
      visibleEntries.every((entry) => !entry.ignored && Boolean(entry.playerId || entry.label)) &&
      distinctPlayers.size >= 2;
    const winner = visibleEntries.find((entry) => entry.highlighted && !entry.ignored) ?? null;
    const winnerColor = winner ? this.rollPlayerColor(winner.playerId) : null;
    const promptBaseSeed = rollSeed(this.spec?.currentPrompt?.promptId, 0, 0);
    const rollEntries = visibleEntries.map((entry, index) => {
      const seed = rollSeed(this.spec?.currentPrompt?.promptId, entry.round, index);
      const trajectory = rollTrajectory(
        seed,
        isContest ? { index, total: visibleEntries.length, promptSeed: promptBaseSeed } : undefined,
      );
      return { entry, index, seed, trajectory };
    });
    this.rollDurationMs = Math.max(
      ...rollEntries.map(({ trajectory }) => trajectory.flightMs + ROLL_IMPACT_MS + ROLL_SETTLE_MS),
    );
    this.rollSettled = !animationsEnabled() || this.rollElapsedMs >= this.rollDurationMs;

    const maxCardWidth = Math.max(
      264,
      Math.min(isContest && visibleEntries.length > 2 ? 560 : 420, this.layoutWidth - 32),
    );
    const cardPadX = 24;
    const innerMaxWidth = maxCardWidth - cardPadX * 2;
    const isTwoPlayerVs = isContest && visibleEntries.length === 2;
    const vsGap = isTwoPlayerVs ? 32 : 0;
    const columns = isTwoPlayerVs
      ? 2
      : isContest
        ? innerMaxWidth / visibleEntries.length >= 76
          ? visibleEntries.length
          : Math.max(1, Math.floor(innerMaxWidth / 104))
        : Math.min(visibleEntries.length, Math.max(1, Math.floor(innerMaxWidth / 96)));
    const rows = Math.max(1, Math.ceil(visibleEntries.length / columns));
    const colWidth = isTwoPlayerVs
      ? Math.min(120, Math.floor((innerMaxWidth - vsGap) / 2))
      : isContest
        ? Math.min(120, Math.floor(innerMaxWidth / columns))
        : Math.min(112, Math.max(72 + 28, Math.floor(innerMaxWidth / columns)));
    const dieSize = isTwoPlayerVs
      ? Math.min(78, Math.floor((innerMaxWidth - vsGap) / 2 - 20))
      : isContest
        ? Math.min(72, Math.max(54, colWidth - 28))
        : visibleEntries.length <= 3
          ? 72
          : 62;
    const contentWidth = isTwoPlayerVs ? colWidth * 2 + vsGap : colWidth * columns;
    const cardWidth = Math.max(276, Math.min(maxCardWidth, contentWidth + cardPadX * 2));
    this.rollCardWidth = cardWidth;
    const availableWidth = cardWidth - cardPadX * 2;

    const panel = new Container();
    panel.eventMode = "static";
    panel.cursor = "pointer";
    panel.on("pointertap", () => this.handleRollStagePress());

    const shadowBg = new Graphics();
    const cardBg = new Graphics();
    const accentBar = new Graphics();
    this.rollAccentBar = accentBar;
    this.rollWinnerColor = winnerColor;

    const rawTitle = (presentation.title || fallbackTitle).replace(/\s*·\s*d\d+$/i, "").trim();
    const eyebrow = promptText(
      `${rawTitle.toUpperCase()}  ·  D${sides}`,
      10,
      this.theme.appTheme["muted-foreground"],
      {
        weight: "700",
        letterSpacing: 1.4,
        width: availableWidth,
        align: "center",
      },
    );
    eyebrow.anchor.set(0.5, 0);
    eyebrow.position.set(cardWidth / 2, 18);

    let cursorY = eyebrow.y + eyebrow.height;
    let tieText: Text | null = null;
    if (tieSummary) {
      tieText = promptText(tieSummary, 11, this.theme.appTheme["muted-foreground"], {
        weight: "600",
        width: availableWidth,
        align: "center",
      });
      tieText.anchor.set(0.5, 0);
      tieText.position.set(cardWidth / 2, cursorY + 4);
      cursorY = tieText.y + tieText.height;
    }

    const stageTop = cursorY + 18;
    const playerHeaderHeight = isContest ? 38 : 0;
    const hasDetails = visibleEntries.some((entry) => Boolean(entry.detail));
    const detailHeight = hasDetails ? 18 : 0;
    const rowBlockHeight = playerHeaderHeight + dieSize + 18 + detailHeight;
    const rowGap = rows > 1 ? 16 : 0;
    const stageHeight = rows * rowBlockHeight + (rows - 1) * rowGap;

    const stage = new Container();
    stage.accessible = true;
    stage.accessibleTitle = visibleEntries
      .map(
        (entry) =>
          `${entry.label ? `${entry.label}: ` : ""}${entry.value}${entry.ignored ? ", ignored" : ""}`,
      )
      .join(". ");

    const mutedBorder = this.theme.appTheme.border;
    const shadowColor = hexToNum(this.theme.gameTheme.canvas.shadow);
    const players = this.spec?.gameView.players ?? [];

    rollEntries.forEach(({ entry, index, seed, trajectory }) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const rowCount = Math.min(columns, visibleEntries.length - row * columns);
      const rowTotalWidth = isTwoPlayerVs ? colWidth * 2 + vsGap : rowCount * colWidth;
      const rowLeft = (cardWidth - rowTotalWidth) / 2;
      const cellCenterX = isTwoPlayerVs
        ? rowLeft + (column === 0 ? colWidth / 2 : colWidth + vsGap + colWidth / 2)
        : rowLeft + (column + 0.5) * colWidth;
      const rowTop = stageTop + row * (rowBlockHeight + rowGap);
      const dieY = rowTop + playerHeaderHeight + dieSize / 2 + 4;

      const playerColor = this.rollPlayerColor(entry.playerId);
      const playerObj = entry.playerId
        ? players.find((player) => player.id === entry.playerId)
        : undefined;
      const displayName = stripUsernameTag(entry.label ?? playerObj?.name ?? "");

      if (isContest && displayName) {
        const avatarUrl = entry.playerId
          ? (this.spec?.playerAvatars?.[entry.playerId] ?? null)
          : null;
        const avatarSize = 28;
        const avatar = this.buildTargetPlayerAvatar(
          displayName,
          playerColor,
          avatarUrl,
          avatarSize,
          2,
        );
        avatar.position.set(cellCenterX, rowTop + avatarSize / 2);
        stage.addChild(avatar);
      }

      const dieShadow = new Graphics()
        .ellipse(0, 0, dieSize * 0.38, dieSize * 0.11)
        .fill({ color: shadowColor, alpha: 0.24 });
      dieShadow.position.set(cellCenterX, dieY + dieSize * 0.5);
      stage.addChild(dieShadow);

      const token = createRollToken({
        sides: entry.sides,
        size: dieSize,
        fill: this.theme.appTheme.card,
        border: entry.ignored ? this.theme.appTheme.destructive : playerColor,
        mutedBorder,
        foreground: this.theme.appTheme.foreground,
        shadow: this.theme.gameTheme.canvas.shadow,
      });
      token.root.position.set(cellCenterX, dieY);
      setRollTokenValue(token, entry.value);
      stage.addChild(token.root);

      const ignoredMark = entry.ignored
        ? new Graphics()
            .moveTo(-dieSize * 0.4, dieSize * 0.4)
            .lineTo(dieSize * 0.4, -dieSize * 0.4)
            .stroke({ color: hexToNum(this.theme.appTheme.destructive), width: 2.75 })
        : null;
      if (ignoredMark) {
        ignoredMark.alpha = this.rollSettled ? 1 : 0;
        token.root.addChild(ignoredMark);
      }

      if (entry.detail) {
        const detailText = promptText(
          entry.detail,
          11,
          entry.ignored ? this.theme.appTheme.destructive : this.theme.appTheme["muted-foreground"],
          { weight: "600", width: colWidth - 8, align: "center" },
        );
        detailText.anchor.set(0.5, 0);
        detailText.position.set(cellCenterX, dieY + dieSize / 2 + 10);
        stage.addChild(detailText);
      }

      const minX = cardPadX + dieSize * 0.48;
      const maxX = cardWidth - cardPadX - dieSize * 0.48;
      const startX = Math.max(minX, Math.min(maxX, cellCenterX + trajectory.startX));
      const startY = Math.max(stageTop + dieSize * 0.35, dieY + trajectory.startY);
      this.rollVisuals.push({
        token,
        shadow: dieShadow,
        finalValue: entry.value,
        sides: entry.sides,
        seed,
        trajectory,
        baseX: cellCenterX,
        baseY: dieY,
        startX,
        startY,
        restingRotation: 0,
        highlighted: Boolean(entry.highlighted && !entry.ignored),
        mutedOnSettle: Boolean((winner && !entry.highlighted) || entry.ignored),
        ignored: entry.ignored,
        ignoredMark,
      });
    });

    if (isTwoPlayerVs) {
      const vsCenterX = cardWidth / 2;
      const vsCenterY = stageTop + playerHeaderHeight + dieSize / 2 + 4;
      const vsRule = new Graphics()
        .moveTo(vsCenterX, vsCenterY - 24)
        .lineTo(vsCenterX, vsCenterY - 10)
        .moveTo(vsCenterX, vsCenterY + 10)
        .lineTo(vsCenterX, vsCenterY + 24)
        .stroke({ color: hexToNum(this.theme.appTheme.border), width: 1 });
      const vsLabel = promptText("VS", 10, this.theme.appTheme["muted-foreground"], {
        weight: "800",
        letterSpacing: 1.5,
      });
      vsLabel.anchor.set(0.5);
      vsLabel.position.set(vsCenterX, vsCenterY);
      stage.addChild(vsRule, vsLabel);
    }

    let bottomCursor = stageTop + stageHeight;
    let winnerText: Text | null = null;
    if (winner) {
      const winnerName = stripUsernameTag(
        winner.label ??
          players.find((player) => player.id === winner.playerId)?.name ??
          String(winner.value),
      );
      const isLocalWinner =
        (winner.playerId != null && winner.playerId === this.spec?.localPlayerId) ||
        winnerName.toLowerCase() === "you";
      const settledLabel = isContest
        ? isLocalWinner
          ? "You won the dice roll!"
          : `${winnerName} won the dice roll!`
        : winnerName;
      const settledColor = winnerColor
        ? ensureTextContrast(
            winnerColor,
            this.theme.appTheme.card,
            this.theme.appTheme.foreground,
            4.5,
          )
        : this.theme.appTheme.foreground;
      winnerText = new Text({
        text: this.rollSettled ? settledLabel : "Rolling…",
        style: new TextStyle({
          fontFamily: DISPLAY_FONT_FAMILY,
          fontSize: 17,
          fontWeight: "700",
          fill: hexToNum(this.rollSettled ? settledColor : this.theme.appTheme["muted-foreground"]),
          align: "center",
          wordWrap: true,
          wordWrapWidth: availableWidth,
        }),
      });
      winnerText.anchor.set(0.5, 0);
      winnerText.position.set(cardWidth / 2, bottomCursor + 8);
      this.rollHighlightText = winnerText;
      this.rollHighlightLabel = settledLabel;
      bottomCursor = winnerText.y + winnerText.height;
    }

    const confirm = this.makeButton("Continue", confirmOnce, {
      disabled: !this.rollSettled,
      width: 132,
      height: Math.max(34, getUiControlFloor()),
      radius: 999,
      variant: "primary",
    });
    confirm.on("pointertap", (event: FederatedPointerEvent) => event.stopPropagation());
    this.rollConfirm = confirm;
    confirm.position.set(Math.round((cardWidth - confirm.buttonWidth) / 2), bottomCursor + 14);
    const cardHeight = confirm.y + confirm.buttonHeight + 20;

    shadowBg
      .roundRect(-2, 7, cardWidth + 4, cardHeight + 2, 18)
      .fill({ color: shadowColor, alpha: 0.24 });
    cardBg
      .roundRect(0, 0, cardWidth, cardHeight, 16)
      .fill({ color: hexToNum(this.theme.appTheme.card) })
      .stroke({
        color: mixNum(
          hexToNum(this.theme.appTheme.border),
          hexToNum(this.theme.appTheme.foreground),
          0.08,
        ),
        width: 1,
      });

    const initialAccent =
      this.rollSettled && winnerColor
        ? winnerColor
        : !isContest
          ? this.rollPlayerColor(visibleEntries[0]?.playerId)
          : this.theme.appTheme.border;
    this.drawRollAccentBar(initialAccent);

    panel.hitArea = new Rectangle(0, 0, cardWidth, cardHeight);
    panel.position.set(
      Math.round((this.layoutWidth - cardWidth) / 2),
      Math.round((this.viewportHeight - cardHeight) / 2),
    );
    panel.addChild(shadowBg, cardBg, accentBar, eyebrow);
    if (tieText) panel.addChild(tieText);
    panel.addChild(stage);
    if (winnerText) panel.addChild(winnerText);
    panel.addChild(confirm);
    this.container.addChild(panel);
    this.startRollAnimation();
  }

  private resolveTargetPlayers(targets: TargetRef[]) {
    const players = this.spec?.gameView.players;
    if (!players || targets.length === 0) return [];
    const seen = new Set<string>();
    const targetPlayers = [];
    for (const target of targets) {
      if (target.kind !== "player" || seen.has(target.id)) continue;
      const player = players.find((candidate) => candidate.id === target.id);
      if (!player) continue;
      seen.add(target.id);
      targetPlayers.push(player);
    }
    return targetPlayers;
  }

  protected buildPromptTargetBanner(
    targets: TargetRef[],
    description: string | undefined,
    maxWidth: number,
  ): Container | null {
    const targetPlayers = this.resolveTargetPlayers(targets);
    if (targetPlayers.length !== 1) return null;
    const player = targetPlayers[0]!;
    const baseName = stripUsernameTag(player.name);
    const isLocal = player.id === this.spec?.localPlayerId && !this.spec?.action.spectator;
    const showYouTag = isLocal && baseName.toLowerCase() !== "you";
    const playerColor = this.rollPlayerColor(player.id);
    const gt = this.theme.gameTheme;

    const avatarDiameter = 24;
    const avatarRing = 2;
    const avatarOuter = avatarDiameter + avatarRing * 2;
    const avatarGap = 10;
    const textX = avatarOuter + avatarGap;

    let youTag: Container | null = null;
    let youTagSpace = 0;
    if (showYouTag) {
      const tagInk = readableTextColor(playerColor, gt.canvas.shadow, gt.textOnTinted);
      const tagLabel = promptText("YOU", 10, tagInk, {
        weight: "800",
        letterSpacing: 0.6,
        role: "meta",
      });
      const tagH = Math.max(18, Math.ceil(tagLabel.height) + 4);
      const tagW = Math.ceil(tagLabel.width) + 12;
      youTag = new Container();
      youTag.eventMode = "none";
      const tagBg = new Graphics()
        .roundRect(0, 0, tagW, tagH, tagH / 2)
        .fill({ color: hexToNum(playerColor) });
      tagBg.eventMode = "none";
      tagLabel.position.set(
        Math.round((tagW - tagLabel.width) / 2),
        Math.round((tagH - tagLabel.height) / 2),
      );
      youTag.addChild(tagBg, tagLabel);
      youTag.boundsArea = new Rectangle(0, 0, tagW, tagH);
      youTagSpace = tagW + 8;
    }

    const textWidth = Math.max(80, maxWidth - textX - youTagSpace);
    const label = description
      ? promptRichText(description, 14, this.theme.appTheme.foreground, textWidth, {
          role: "body",
        })
      : promptText(baseName, 14, this.theme.appTheme.foreground, {
          weight: "600",
          width: textWidth,
          truncate: true,
          role: "label",
        });
    if (description) label.alpha = 0.9;
    const rowHeight = Math.max(avatarOuter, Math.ceil(label.height));

    const banner = new Container();
    banner.eventMode = "none";
    const avatar = this.buildTargetPlayerAvatar(
      baseName,
      playerColor,
      this.spec?.playerAvatars?.[player.id] ?? null,
      avatarDiameter,
      avatarRing,
    );
    avatar.position.set(avatarOuter / 2, rowHeight / 2);
    label.position.set(textX, Math.round((rowHeight - label.height) / 2));
    banner.addChild(avatar, label);
    let contentWidth = textX + label.width;
    if (youTag) {
      youTag.position.set(
        Math.min(maxWidth - youTag.width, Math.ceil(contentWidth) + 8),
        Math.round((rowHeight - youTag.height) / 2),
      );
      banner.addChild(youTag);
      contentWidth = youTag.x + youTag.width;
    }
    banner.boundsArea = new Rectangle(0, 0, Math.min(maxWidth, contentWidth), rowHeight);
    return banner;
  }

  protected buildPromptTargetBadges(targets: TargetRef[], maxWidth: number): Container | null {
    const targetPlayers = this.resolveTargetPlayers(targets);
    if (targetPlayers.length === 0) return null;

    const row = new Container();
    row.eventMode = "none";
    const gap = 14;
    const rowGap = 6;
    const avatarDiameter = 22;
    const avatarRing = 2;
    const avatarOuter = avatarDiameter + avatarRing * 2;
    const avatarGap = 8;
    const maxLabelWidth = Math.max(40, maxWidth - avatarOuter - avatarGap);
    let x = 0;
    let y = 0;
    let maxRowRight = 0;

    for (const player of targetPlayers) {
      const baseName = stripUsernameTag(player.name);
      const isLocal = player.id === this.spec?.localPlayerId && !this.spec?.action.spectator;
      const displayName =
        isLocal && baseName.toLowerCase() !== "you" ? `${baseName} (You)` : baseName;
      const playerColor = this.rollPlayerColor(player.id);
      const label = promptText(displayName, 13, this.theme.appTheme.foreground, {
        weight: "600",
        width: maxLabelWidth,
        truncate: true,
        role: "label",
      });
      const itemHeight = Math.max(avatarOuter, Math.ceil(label.height));
      const itemWidth = Math.min(maxWidth, Math.ceil(avatarOuter + avatarGap + label.width));
      if (x > 0 && x + itemWidth > maxWidth) {
        x = 0;
        y += itemHeight + rowGap;
      }

      const item = new Container();
      item.eventMode = "none";
      item.position.set(x, y);
      const avatar = this.buildTargetPlayerAvatar(
        baseName,
        playerColor,
        this.spec?.playerAvatars?.[player.id] ?? null,
        avatarDiameter,
        avatarRing,
      );
      avatar.position.set(avatarOuter / 2, itemHeight / 2);
      label.position.set(avatarOuter + avatarGap, Math.round((itemHeight - label.height) / 2));
      item.addChild(avatar, label);
      row.addChild(item);

      x += itemWidth + gap;
      maxRowRight = Math.max(maxRowRight, x - gap);
    }

    row.boundsArea = new Rectangle(0, 0, maxRowRight, y + avatarOuter);
    return row;
  }

  private buildTargetPlayerAvatar(
    name: string,
    playerColor: string,
    avatarUrl: string | null,
    diameter: number,
    ringWidth: number,
  ): Container {
    const gt = this.theme.gameTheme;
    const radius = diameter / 2;
    const avatar = new Container();
    avatar.eventMode = "none";
    const ring = new Graphics()
      .circle(0, 0, radius + ringWidth)
      .fill({ color: hexToNum(playerColor) });
    const face = new Graphics()
      .circle(0, 0, radius)
      .fill({ color: hexToNum(gt.phaseStrip.background) });
    const initials = new Text({
      text: getInitials(name),
      style: new TextStyle({
        fontFamily: UI_FONT_FAMILY,
        fontSize: Math.max(9, getUiFontFloor("meta")),
        fontWeight: "800",
        fill: hexToNum(
          readableTextColor(gt.phaseStrip.background, gt.canvas.shadow, gt.textOnTinted),
        ),
      }),
    });
    initials.anchor.set(0.5);
    const photo = new Sprite();
    photo.anchor.set(0.5);
    photo.visible = false;
    const photoMask = new Graphics()
      .circle(0, 0, radius)
      .fill({ color: hexToNum(gt.textOnTinted) });
    photo.mask = photoMask;
    photoMask.visible = false;
    const showPhoto = (texture: Texture) => {
      const cover = diameter / Math.min(texture.width, texture.height);
      photo.texture = texture;
      photo.width = texture.width * cover;
      photo.height = texture.height * cover;
      photo.visible = photoMask.visible = true;
      initials.visible = false;
    };
    if (avatarUrl) {
      const cached = cachedAvatarTexture(avatarUrl);
      if (cached) showPhoto(cached);
      else {
        void loadAvatarTexture(avatarUrl)
          .then((texture) => {
            if (avatar.destroyed) return;
            showPhoto(texture);
            this.callbacks.onRenderRequested?.();
          })
          .catch(() => {});
      }
    }
    for (const child of [ring, face, initials, photo, photoMask]) child.eventMode = "none";
    avatar.addChild(ring, face, initials, photoMask, photo);
    return avatar;
  }

  protected rollPlayerColor(playerId: string | undefined): string {
    const colors = this.theme.gameTheme.playerColors;
    if (!playerId || playerId === this.spec?.localPlayerId) return colors.self;
    const opponentIndex = this.spec
      ? opponentsInTurnOrder(this.spec.gameView.players, this.spec.localPlayerId).findIndex(
          (player) => player.id === playerId,
        )
      : 0;
    const seat = OPPONENT_SEATS[Math.max(0, Math.min(OPPONENT_SEATS.length - 1, opponentIndex))]!;
    return colors[seat];
  }

  protected startRollAnimation(): void {
    if (!animationsEnabled() || this.rollSettled) {
      this.settleRollVisuals(false);
      return;
    }
    const timeline = gsap.timeline({ paused: true });
    this.rollTimeline = timeline;
    for (const visual of this.rollVisuals) {
      const trajectory = visual.trajectory;
      const totalSpin = trajectory.spinDirection * trajectory.turns * Math.PI * 2;
      const finalRotation = totalSpin + visual.restingRotation;
      const startRotation = visual.restingRotation - trajectory.spinDirection * 0.5;
      const dx = visual.baseX - visual.startX;
      const dy = visual.baseY - visual.startY;
      const landingAt = trajectory.flightMs / 1000;
      const hop1End = landingAt * 0.28;
      const hop2End = landingAt * 0.58;

      const bounce1X = visual.startX + dx * 0.62 + trajectory.controlX * 0.35;
      const bounce1Y = visual.startY + dy * 0.68;
      const hop1PeakX = visual.startX + dx * 0.3 + trajectory.controlX * 0.5;
      const hop1PeakY = Math.min(visual.startY, bounce1Y) + trajectory.controlY - 12;

      const bounce2X = visual.startX + dx * 0.88 - trajectory.controlX * 0.2;
      const bounce2Y = visual.startY + dy * 0.92;
      const hop2PeakX = (bounce1X + bounce2X) / 2;
      const hop2PeakY = Math.min(bounce1Y, bounce2Y) - 14;

      const rollMidX = (bounce2X + visual.baseX) / 2 + trajectory.controlX * 0.1;
      const rollMidY = Math.min(bounce2Y, visual.baseY) - 4;

      visual.token.root.position.set(visual.startX, visual.startY);
      visual.token.root.alpha = 1;
      visual.token.root.rotation = startRotation;
      visual.token.root.scale.set(0.88);
      visual.shadow.x = visual.startX;
      visual.shadow.scale.set(0.76);
      visual.shadow.alpha = 0.55;

      timeline.to(
        visual.token.root,
        {
          rotation: finalRotation,
          duration: landingAt,
          ease: "power3.out",
        },
        0,
      );
      timeline.to(
        visual.token.root,
        {
          pixi: { scaleX: 1, scaleY: 1 },
          motionPath: {
            path: [
              { x: visual.startX, y: visual.startY },
              { x: hop1PeakX, y: hop1PeakY },
              { x: bounce1X, y: bounce1Y },
            ],
            curviness: 1.2,
          },
          duration: hop1End,
          ease: "power1.out",
        },
        0,
      );
      timeline.to(
        visual.shadow,
        {
          x: bounce1X,
          pixi: { scaleX: 0.96, scaleY: 0.96 },
          alpha: 0.92,
          duration: hop1End,
          ease: "power1.out",
        },
        0,
      );
      timeline.to(
        visual.token.root,
        {
          motionPath: {
            path: [
              { x: bounce1X, y: bounce1Y },
              { x: hop2PeakX, y: hop2PeakY },
              { x: bounce2X, y: bounce2Y },
            ],
            curviness: 1.1,
          },
          duration: hop2End - hop1End,
          ease: "power2.out",
        },
        hop1End,
      );
      timeline.to(
        visual.shadow,
        {
          x: bounce2X,
          pixi: { scaleX: 0.98, scaleY: 0.98 },
          alpha: 0.96,
          duration: hop2End - hop1End,
          ease: "power2.out",
        },
        hop1End,
      );
      timeline.to(
        visual.token.root,
        {
          motionPath: {
            path: [
              { x: bounce2X, y: bounce2Y },
              { x: rollMidX, y: rollMidY },
              { x: visual.baseX, y: visual.baseY },
            ],
            curviness: 0.8,
          },
          duration: landingAt - hop2End,
          ease: "power3.out",
        },
        hop2End,
      );
      timeline.to(
        visual.shadow,
        {
          x: visual.baseX,
          pixi: { scaleX: 1, scaleY: 1 },
          alpha: 1,
          duration: landingAt - hop2End,
          ease: "power3.out",
        },
        hop2End,
      );
      timeline.to(
        visual.token.root,
        {
          y: visual.baseY + 2,
          rotation: finalRotation + trajectory.spinDirection * 0.055,
          pixi: { scaleX: 1.05, scaleY: 0.95 },
          duration: ROLL_IMPACT_MS / 1000,
          ease: "power1.out",
        },
        landingAt,
      );
      timeline.to(
        visual.token.root,
        {
          x: visual.baseX,
          y: visual.baseY,
          rotation: finalRotation,
          pixi: { scaleX: 1, scaleY: 1 },
          duration: ROLL_SETTLE_MS / 1000,
          ease: "back.out(1.2)",
        },
        landingAt + ROLL_IMPACT_MS / 1000,
      );
      if (visual.ignoredMark) {
        timeline.to(
          visual.ignoredMark,
          { alpha: 1, duration: 0.14, ease: "power2.out" },
          landingAt + ROLL_IMPACT_MS / 1000,
        );
      }
    }
    timeline.eventCallback("onComplete", () => {
      if (this.rollTimeline !== timeline) return;
      this.rollTimeline = null;
      this.rollElapsedMs = this.rollDurationMs;
      this.settleRollVisuals();
    });
    timeline.seek(Math.min(this.rollElapsedMs / 1000, timeline.duration()), true);
    timeline.play();
    this.syncRollVisuals();
  }

  protected settleRollVisuals(animateReveal = true): void {
    this.rollSettled = true;
    this.rollRevealTimeline?.kill();
    this.rollRevealTimeline = null;
    const motion = animateReveal && animationsEnabled();
    const reveal = motion
      ? gsap.timeline({ onUpdate: () => this.callbacks.onRenderRequested?.() })
      : null;
    if (reveal) this.rollRevealTimeline = reveal;
    for (const visual of this.rollVisuals) {
      const settledScale = visual.highlighted ? 1.08 : visual.mutedOnSettle ? 0.9 : 1;
      visual.token.root.position.set(visual.baseX, visual.baseY);
      visual.token.root.rotation = visual.restingRotation;
      visual.token.root.alpha = 1;
      visual.shadow.x = visual.baseX;
      visual.shadow.alpha = visual.mutedOnSettle ? 0.6 : 1;
      visual.token.face.context = visual.mutedOnSettle
        ? visual.token.mutedFaceContext
        : visual.token.faceContext;
      visual.token.flashOverlay.alpha = 0;
      visual.token.burstRing.alpha = 0;
      visual.token.burstRing.scale.set(1);
      if (visual.ignoredMark) visual.ignoredMark.alpha = 1;
      if (visual.highlighted) {
        if (reveal) {
          visual.token.root.scale.set(1);
          visual.shadow.scale.set(1);
          reveal.to(
            visual.token.root,
            { pixi: { scaleX: 1.15, scaleY: 1.15 }, duration: 0.28, ease: "sine.out" },
            0,
          );
          reveal.to(
            visual.token.root,
            {
              pixi: { scaleX: settledScale, scaleY: settledScale },
              duration: 0.55,
              ease: "sine.inOut",
            },
            0.28,
          );
          reveal.to(
            visual.shadow,
            {
              pixi: { scaleX: settledScale, scaleY: settledScale },
              duration: 0.45,
              ease: "sine.out",
            },
            0,
          );
          reveal.to(visual.token.flashOverlay, { alpha: 0.8, duration: 0.24, ease: "sine.out" }, 0);
          reveal.to(
            visual.token.flashOverlay,
            { alpha: 0, duration: 0.78, ease: "sine.inOut" },
            0.24,
          );
          reveal.fromTo(
            visual.token.burstRing,
            { alpha: 0.72, pixi: { scaleX: 1, scaleY: 1 } },
            { alpha: 0, pixi: { scaleX: 1.52, scaleY: 1.52 }, duration: 0.95, ease: "power2.out" },
            0,
          );
        } else {
          visual.token.root.scale.set(settledScale);
          visual.shadow.scale.set(settledScale);
        }
      } else {
        if (reveal) {
          reveal.to(
            visual.token.root,
            {
              pixi: { scaleX: settledScale, scaleY: settledScale },
              duration: 0.45,
              ease: "sine.out",
            },
            0,
          );
          reveal.to(
            visual.shadow,
            {
              pixi: { scaleX: settledScale, scaleY: settledScale },
              duration: 0.45,
              ease: "sine.out",
            },
            0,
          );
        } else {
          visual.token.root.scale.set(settledScale);
          visual.shadow.scale.set(settledScale);
        }
      }
      setRollTokenValue(visual.token, visual.finalValue);
    }
    if (this.rollWinnerColor) {
      this.drawRollAccentBar(this.rollWinnerColor);
    }
    if (this.rollHighlightText && this.rollHighlightLabel) {
      const settledColor = this.rollWinnerColor
        ? ensureTextContrast(
            this.rollWinnerColor,
            this.theme.appTheme.card,
            this.theme.appTheme.foreground,
            4.5,
          )
        : this.theme.appTheme.foreground;
      this.rollHighlightText.style.fill = hexToNum(settledColor);
      this.rollHighlightText.text = this.rollHighlightLabel;
    }
    this.rollConfirm?.setDisabled(false);
    if (reveal && this.rollHighlightText) {
      reveal.fromTo(
        this.rollHighlightText,
        { alpha: 0.45 },
        { alpha: 1, duration: 0.42, ease: "sine.out" },
        0,
      );
    }
    if (reveal) {
      reveal.eventCallback("onComplete", () => {
        if (this.rollRevealTimeline === reveal) this.rollRevealTimeline = null;
        this.callbacks.onRenderRequested?.();
      });
    }
    this.callbacks.onRenderRequested?.();
  }

  protected stopRollAnimation(): void {
    this.rollTimeline?.kill();
    this.rollTimeline = null;
    this.rollRevealTimeline?.kill();
    this.rollRevealTimeline = null;
    for (const visual of this.rollVisuals) {
      gsap.killTweensOf(visual.token.root);
      gsap.killTweensOf(visual.shadow);
      gsap.killTweensOf(visual.token.burstRing);
      gsap.killTweensOf(visual.token.flashOverlay);
    }
  }
  protected syncRollVisuals(): void {
    if (this.rollSettled) return;
    if (!animationsEnabled()) {
      this.stopRollAnimation();
      this.rollElapsedMs = this.rollDurationMs;
      this.settleRollVisuals();
      return;
    }
    if (this.rollTimeline) {
      this.rollElapsedMs = Math.min(this.rollDurationMs, this.rollTimeline.time() * 1000);
    }
    for (const visual of this.rollVisuals) {
      const elapsedMs = this.rollElapsedMs;
      setRollTokenValue(
        visual.token,
        elapsedMs >= visual.trajectory.flightMs
          ? visual.finalValue
          : rollingDieValue(
              visual.sides,
              Math.max(0, elapsedMs),
              visual.seed,
              visual.trajectory.flightMs,
              visual.finalValue,
            ),
      );
    }
  }

  protected renderGameOver(): void {
    const gameOver = this.spec!.gameOver!;
    const players = [gameOver.me, ...gameOver.opponents];
    let heading = "Draw";
    let color = this.theme.appTheme["muted-foreground"];
    if (gameOver.engineCrash) {
      heading = "Engine Crashed";
      color = this.theme.appTheme.destructive;
    } else if (gameOver.spectator) {
      heading = "Game Over";
    } else if (gameOver.winnerId === gameOver.me.id) {
      heading = "You win";
      color = this.successForeground;
    } else if (gameOver.me.status === "conceded" || gameOver.winnerId != null) {
      heading = "You lose";
      color = this.theme.appTheme.destructive;
    }
    const winner = players.find((player) => player.id === gameOver.winnerId);
    const summary = gameOver.engineCrash
      ? gameOver.engineCrash.split("\n")[0]
      : gameOver.me.status === "conceded"
        ? `You conceded on turn ${gameOver.turn}`
        : winner
          ? `${winner.name} won on turn ${gameOver.turn}`
          : `Game ended in a draw on turn ${gameOver.turn}`;
    const backdrop = new Graphics()
      .rect(0, 0, this.viewportWidth, this.viewportHeight)
      .fill({ color: hexToNum(this.theme.appTheme.background), alpha: 0.72 });
    backdrop.eventMode = "static";
    this.container.addChild(backdrop);
    const panelWidth = Math.min(520, this.layoutWidth - 24);
    const rowHeight = Math.max(60, Math.ceil(getUiFontSize("meta") * 1.35) * 2 + 20);
    const buttonHeight = Math.max(44, getUiControlFloor());
    const buttonGap = 8;
    const footerContentHeight = buttonHeight * 4 + buttonGap * 3;
    const {
      panel: group,
      body,
      footer,
    } = this.createModalShell(
      panelWidth,
      this.viewportHeight - 24,
      { title: heading, description: summary, targets: [] },
      false,
      footerContentHeight + 16,
      footerContentHeight,
      false,
      "stacked",
      { size: 34, color },
    );
    group.accessibleTitle = `Game over: ${heading}. ${summary}`;
    const accent = new Graphics()
      .roundRect(0, 0, panelWidth, 4, 12)
      .fill({ color: hexToNum(color) });
    group.addChild(accent);
    let playerY = 4;
    if (gameOver.statusMessage) {
      const waiting = promptText(gameOver.statusMessage, 13, this.theme.appTheme.foreground, {
        width: panelWidth - PANEL_PADDING * 2,
        role: "label",
      });
      waiting.position.set(0, playerY);
      waiting.accessible = true;
      waiting.accessibleTitle = gameOver.statusMessage;
      body.addChild(waiting);
      playerY += waiting.height + 16;
    }
    const freshRequests = gameOver.rematchRequests.filter(
      (id) => !this.announcedRematchRequests.has(id),
    );
    this.announcedRematchRequests = new Set(gameOver.rematchRequests);
    const badgeRadius = Math.min(18, (rowHeight - 16) / 2);
    for (const player of players) {
      const isWinner = player.id === gameOver.winnerId;
      const requested = gameOver.rematchRequests.includes(player.id);
      const rowColor = requested
        ? this.theme.appTheme.primary
        : isWinner
          ? this.successForeground
          : player.status === "conceded"
            ? this.theme.appTheme.destructive
            : this.theme.appTheme.border;
      const row = new Graphics()
        .roundRect(0, playerY, panelWidth - PANEL_PADDING * 2, rowHeight, 7)
        .fill({ color: hexToNum(this.theme.appTheme.background), alpha: 0.5 })
        .stroke({
          color: hexToNum(rowColor),
          width: requested || isWinner ? 2 : 1,
          alpha: requested ? 1 : 0.65,
        });
      const textX = requested ? 20 + badgeRadius * 2 : 10;
      const name = promptText(
        player.id === gameOver.me.id ? `${player.name} · You` : player.name,
        11,
        this.theme.appTheme.foreground,
        {
          weight: "600",
          width: panelWidth - PANEL_PADDING * 2 - textX - 10,
          truncate: true,
          role: "label",
        },
      );
      name.position.set(textX, playerY + 8);
      const nextGameStatus = requested ? "Wants to play again" : gameOver.playerStatuses[player.id];
      const life = promptText(
        nextGameStatus ? `${player.life} life · ${nextGameStatus}` : `${player.life} life`,
        11,
        requested
          ? ensureTextContrast(
              this.theme.appTheme.primary,
              this.theme.appTheme.background,
              this.theme.appTheme.foreground,
              4.5,
            )
          : this.theme.appTheme["muted-foreground"],
        { weight: "600", width: panelWidth - PANEL_PADDING * 2 - textX - 90, truncate: true },
      );
      life.position.set(textX, name.y + name.height + 4);
      const statusLabel = isWinner
        ? "WINNER"
        : player.status === "conceded"
          ? "CONCEDED"
          : player.status === "lost"
            ? "LOST"
            : gameOver.winnerId == null
              ? "DRAW"
              : "LOST";
      const status = promptText(statusLabel, 9, isWinner ? this.successForeground : rowColor, {
        weight: "700",
        letterSpacing: 0.7,
      });
      status.anchor.set(1, 0.5);
      status.position.set(
        panelWidth - PANEL_PADDING * 2 - 10,
        name.y + name.height + 4 + status.height / 2,
      );
      body.addChild(row, name, life, status);
      if (requested) {
        const badge = this.makeRematchBadge(badgeRadius, freshRequests.includes(player.id));
        const baseY = playerY + rowHeight / 2;
        badge.container.position.set(10 + badgeRadius, baseY);
        body.addChild(badge.container);
        this.rematchBadges.push({ ...badge, baseY });
      }
      playerY += rowHeight + 8;
    }

    const width = panelWidth - PANEL_PADDING * 2;
    const playAgain = this.makeButton(
      gameOver.ready ? "Ready · cancel" : "Play again",
      () => this.spec?.gameOver?.onPlayAgain?.(),
      {
        width,
        height: buttonHeight,
        variant: "primary",
        disabled: gameOver.busy || !gameOver.onPlayAgain,
        icon: "lucide-rotate-ccw",
      },
    );
    const changeDeck = this.makeButton(
      "Play again with another deck",
      () => this.spec?.gameOver?.onChangeDeck?.(),
      {
        width,
        height: buttonHeight,
        variant: "secondary",
        outline: true,
        disabled: gameOver.busy || !gameOver.onChangeDeck,
      },
    );
    changeDeck.y = buttonHeight + buttonGap;
    const review = this.makeButton("Review game", () => this.spec?.gameOver?.onReview?.(), {
      width,
      height: buttonHeight,
      variant: "secondary",
      outline: true,
      disabled: gameOver.busy || !gameOver.onReview,
      icon: "lucide-history",
    });
    review.y = (buttonHeight + buttonGap) * 2;
    const home = this.makeButton("Home", () => this.spec?.gameOver?.onHome(), {
      width,
      height: buttonHeight,
      variant: "secondary",
      outline: true,
      disabled: gameOver.busy,
      icon: "lucide-log-out",
    });
    home.y = (buttonHeight + buttonGap) * 3;
    footer.addChild(playAgain, changeDeck, review, home);
    this.finalizeModalScroll();
  }

  private makeRematchBadge(
    radius: number,
    pop: boolean,
  ): { container: Container; face: Container } {
    const ink = hexToNum(this.theme.appTheme["primary-foreground"]);
    const disc = new Graphics()
      .circle(0, 0, radius)
      .fill({ color: hexToNum(this.theme.appTheme.primary) })
      .stroke({ color: ink, width: 3, alignment: 0 })
      .roundRect(-3.5, -radius * 0.62, 7, radius * 0.8, 3.5)
      .fill({ color: ink })
      .circle(0, radius * 0.52, 4)
      .fill({ color: ink });
    const face = new Container();
    face.addChild(disc);
    const container = new Container();
    container.eventMode = "none";
    container.addChild(face);
    if (pop && animationsEnabled()) {
      gsap.fromTo(face.scale, { x: 0, y: 0 }, { x: 1, y: 1, duration: 0.6, ease: "back.out(3)" });
    }
    return { container, face };
  }
}
