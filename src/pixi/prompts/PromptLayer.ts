import {
  getUiControlFloor,
  getUiControlHeight,
  getUiFontFloor,
  getUiFontSize,
  UI_FONT_FAMILY,
} from "@/themes/typography";
import { TOUCH_MOVE_SLOP_PX } from "@/lib/responsive";
import { topModal } from "@/lib/modalStack";
import { registerEscapeHandler } from "@/lib/escapeKey";
import { playSound } from "@/lib/soundRuntime";
import { summarizeCombat } from "@/components/game/combatSummary";
import { getInitials } from "@/components/game/game.utils";
import type { WaitingForPlayer } from "@/components/game/game.types";
import { cachedAvatarTexture, loadAvatarTexture } from "@/pixi/hud/avatarTextureCache";
import {
  Application,
  Container,
  FederatedPointerEvent,
  Graphics,
  GraphicsPath,
  Rectangle,
  Sprite,
  Text,
  TextStyle,
  type Texture,
  type Ticker,
} from "pixi.js";
import type { Theme } from "@/hooks/useTheme";
import { readableTextColor, withAlpha } from "@/themes/gameTheme";
import { hexToNum, mixNum } from "@/pixi/colorUtils";
import { CardSprite, isRealisticOnlyCard } from "@/pixi/CardSprite";
import {
  ACTION_DRAWER_BUMP_EVENT,
  AUTOPASS_DELAY_MAX_MS,
  AUTOPASS_DELAY_MIN_MS,
  GAME_CARD_SIZES,
  PHASE_BAR_ENTRIES,
  PHASES,
} from "@/components/game/game.constants";
import { passPriorityLabel, usePhaseStopStore } from "@/stores/usePhaseStopStore";
import { usePromptPreferencesStore } from "@/stores/usePromptPreferencesStore";
import { useGameStore } from "@/stores/useGameStore";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { type PromptActionViewKey, useGameDevStore } from "@/stores/useGameDevStore";
import { resolveCombo, useKeybindingsStore } from "@/stores/useKeybindingsStore";
import {
  comboSymbols,
  formatCombo,
  normalizeCombo,
  setVirtualTextInputActive,
} from "@/lib/keybindings";
import {
  ATTACK_DRAG_HINT,
  getPromptContextLines,
} from "@/components/game/panels/promptContextHints";
import type { CardDto, StepKind } from "@/protocol";
import { PromptButton } from "./PromptButton";
import { PromptGlow, promptPanelOutline } from "./PromptGlow";
import { PromptPhaseControls, phaseTileLayout } from "./PromptPhaseControls";
import { PromptTurnBanner, TURN_IMPACT_SECONDS } from "./PromptTurnBanner";
import { animationsEnabled } from "@/pixi/effects/enabled";
import { gsap } from "@/pixi/effects/gsap";
import type { PromptLayerCallbacks, PromptOverlaySpec, TurnHandoffSpec } from "./prompt.types";
import type { PromptLayerPresentation } from "./PromptLayerPresentation";
import type { ScreenBounds } from "@/pixi/types";
import {
  type ActionViewLayout,
  FILTER_CARET_PERIOD_MS,
  MODAL_TYPES,
  type WaitingHourglassVisual,
  actionTitle,
  actionViewKey,
  isAutopassWindow,
  promptRichText,
  promptText,
  promptTypeForView,
  sameGameOverPresentation,
  samePromptPresentation,
} from "./PromptLayerBase";
import { PromptModalLayer } from "./PromptModalLayer";

const ACTION_CARD_SIZE = GAME_CARD_SIZES.battlefield;
const ACTION_CARD_GAP = 8;
const COMPACT_PHASE_PILL_HEIGHT = 22;
const COMPACT_PHASE_PILL_MIN_WIDTH = 48;
const COMPACT_PHASE_PILL_PADDING_X = 8;
const ACTION_CONTROL_RADIUS = 6;
const ACTION_MENU_ICON_SIZE = 14;
const PANEL_PAD_X = 12;
const TITLE_ROW_MIN_HEIGHT = 36;
const TURN_BORDER_WIDTH = 2;
const PRIORITY_BADGE_RADIUS = 20;
const PRIORITY_BADGE_OVERLAP = 10;
const WAITING_AVATAR_DIAMETER = 22;
const WAITING_AVATAR_RING = 2;
const PHASE_REVEAL_SECONDS = 0.22;
const PHASE_TAB_DROP_SECONDS = 0.25;
const PHASE_TAB_RISE_SECONDS = 0.3;
const PHASE_TAB_HEIGHT = 24;
const PHASE_TAB_OVERLAP = 4;

export class PromptLayer extends PromptModalLayer {
  private phasePulseFired = false;
  private phaseBounds: Rectangle | null = null;
  private actionContextTop: number | null = null;
  private actionPanelBounds: ScreenBounds | null = null;
  private phaseControlsOpen = false;
  private phaseExpansion = { value: 0 };
  private phaseTabSlide = { x: 0, rise: 1 };
  private phaseTabPlaced = false;
  private phaseTabIndex = 0;
  private phaseColumns: ReturnType<typeof phaseTileLayout> | null = null;
  private placePhaseTab: ((x: number) => void) | null = null;
  private phaseTabSweep: gsap.core.Timeline | null = null;
  private heldTurn: {
    fromTurn: number;
    turnColor: string;
    step: StepKind;
    activePlayerId: string;
  } | null = null;
  private readonly turnBanner: PromptTurnBanner;
  private phaseLayout: ((progress: number) => void) | null = null;
  private priorityBadge: { container: Container; baseY: number } | null = null;
  private priorityViewHeight: number | null = null;
  private readonly unsubscribePromptPreferences: () => void;
  private readonly unsubscribeIgnoredCards: () => void;
  private readonly unsubscribePhaseStops: () => void;
  private readonly unsubscribePreferences: () => void;
  private readonly unsubscribeKeybindings: () => void;
  private readonly unregisterEscape: () => void;
  private keyListener: (event: KeyboardEvent) => void;
  private onStageMove = (event: FederatedPointerEvent): void => this.moveDrag(event);
  private onStageUp = (event: FederatedPointerEvent): void => this.finishDrag(event);
  private onStageCancel = (event: FederatedPointerEvent): void => this.cancelPointerDrag(event);
  private lastModifierMask = -1;
  private onModifierEvent = (event: KeyboardEvent | PointerEvent): void =>
    this.updateEndTurnModifiers(event);
  private onModifierReset = (): void => {
    this.lastModifierMask = 0;
    this.setEndTurnModifiersHeld(false);
    this.setSelectionFilterFocused(false);
  };
  private onActionBump = (event: Event): void =>
    this.bumpActionPanel((event as CustomEvent<boolean>).detail === true);
  private readonly onTick = (ticker: Ticker): void => this.update(ticker.deltaMS);
  private ambientColor: number | null = null;

  protected constructor(
    app: Application,
    presentation: PromptLayerPresentation,
    callbacks: PromptLayerCallbacks = {},
  ) {
    super(app, presentation, callbacks);
    this.turnBanner = new PromptTurnBanner(() => this.callbacks.onRenderRequested?.());
    this.app.stage.addChild(this.turnBanner.container);
    this.app.stage.on("globalpointermove", this.onStageMove);
    this.app.stage.on("pointerup", this.onStageUp);
    this.app.stage.on("pointerupoutside", this.onStageUp);
    this.app.stage.on("pointercancel", this.onStageCancel);
    this.app.ticker.add(this.onTick);
    this.keyListener = (event) => {
      if (this.handleKey(event)) playSound("buttonClick");
    };
    window.addEventListener("keydown", this.keyListener);
    this.unregisterEscape = registerEscapeHandler({
      priority: "prompt",
      scope: () => this.app.canvas,
      handle: (event) => this.handleEscape(event),
    });
    window.addEventListener("keydown", this.onModifierEvent);
    window.addEventListener("keyup", this.onModifierEvent);
    window.addEventListener("pointermove", this.onModifierEvent);
    window.addEventListener("pointerdown", this.onModifierEvent);
    window.addEventListener("blur", this.onModifierReset);
    document.addEventListener("visibilitychange", this.onModifierReset);
    window.addEventListener(ACTION_DRAWER_BUMP_EVENT, this.onActionBump);
    this.unsubscribePromptPreferences = usePromptPreferencesStore.subscribe((state, previous) => {
      if (
        state.fullControl === previous.fullControl &&
        state.confirmPassWithMana === previous.confirmPassWithMana
      ) {
        return;
      }
      this.resetAutopassState();
      this.rebuild();
    });
    this.unsubscribeIgnoredCards = useGameStore.subscribe((state, previous) => {
      if (state.ignoredCardIds === previous.ignoredCardIds) return;
      this.resetAutopassState();
      this.rebuild();
    });
    this.unsubscribePhaseStops = usePhaseStopStore.subscribe(() => this.rebuild());
    this.unsubscribePreferences = usePreferencesStore.subscribe((state, previous) => {
      if (
        state.promptCardStyle === previous.promptCardStyle &&
        state.mobileHandedness === previous.mobileHandedness &&
        state.inGameCardPreviewSize === previous.inGameCardPreviewSize &&
        state.phaseStopLayout === previous.phaseStopLayout
      ) {
        return;
      }
      if (
        state.promptCardStyle !== previous.promptCardStyle ||
        state.mobileHandedness !== previous.mobileHandedness
      ) {
        this.promptCardStates.clear();
      }
      this.rebuild();
    });
    this.unsubscribeKeybindings = useKeybindingsStore.subscribe(() => this.rebuild());
  }
  setTheme(theme: Theme): void {
    this.theme = theme;
    this.rebuild();
  }

  setAmbientColor(color: number | null): void {
    if (color === this.ambientColor) return;
    this.ambientColor = color;
    this.rebuild();
  }

  setViewport(width: number, height: number, viewportRight: number | null = null): void {
    if (
      width === this.viewportWidth &&
      height === this.viewportHeight &&
      viewportRight === this.viewportRight
    ) {
      return;
    }
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.viewportRight = viewportRight;
    this.rebuild();
  }

  getActionPanelBounds(): ScreenBounds | null {
    return this.actionPanelBounds;
  }

  getControlTop(): number {
    if (this.blocksBoard) return 0;
    if (!this.container.visible) return this.viewportHeight;
    return Math.min(
      this.actionBounds?.y ?? this.viewportHeight,
      this.phaseBounds?.y ?? this.viewportHeight,
      this.actionContextTop ?? this.viewportHeight,
    );
  }

  private togglePhaseControls(): void {
    this.phaseControlsOpen = !this.phaseControlsOpen;
    gsap.killTweensOf(this.phaseExpansion);
    this.rebuild();
    const value = this.phaseControlsOpen ? 1 : 0;
    if (!animationsEnabled()) {
      this.phaseExpansion.value = value;
      this.rebuild();
      return;
    }
    gsap.to(this.phaseExpansion, {
      value,
      duration: PHASE_REVEAL_SECONDS,
      ease: "power2.out",
      onUpdate: () => {
        this.phaseLayout?.(this.phaseExpansion.value);
        this.callbacks.onRenderRequested?.();
      },
      onComplete: () => this.rebuild(),
    });
  }

  private startTurnHandoff(handoff: TurnHandoffSpec): void {
    const spec = this.spec!;
    if (usePreferencesStore.getState().turnBanner) {
      this.turnBanner.show(this.theme, handoff, this.layoutWidth, this.viewportHeight);
    }
    const columns = this.phaseColumns;
    if (!columns || !animationsEnabled()) return;
    const lastX = columns.columnX(PHASE_BAR_ENTRIES.length - 1);
    const firstX = columns.columnX(0);
    const targetIndex = Math.max(
      0,
      PHASE_BAR_ENTRIES.findIndex((entry) => entry.steps.includes(handoff.step)),
    );
    const targetX = columns.columnX(targetIndex);
    const slide = this.phaseTabSlide;
    this.phaseTabSweep?.kill();
    gsap.killTweensOf(slide);
    const fromTurn = spec.gameView.turn;
    this.heldTurn = {
      fromTurn,
      turnColor: this.heldTurn?.turnColor ?? spec.turnColor,
      step: this.heldTurn?.step ?? spec.gameView.step,
      activePlayerId: this.heldTurn?.activePlayerId ?? spec.gameView.activePlayerId,
    };
    this.phaseTabSweep = gsap
      .timeline({
        onUpdate: () => {
          this.placePhaseTab?.(slide.x);
          this.callbacks.onRenderRequested?.();
        },
        onComplete: () => {
          this.phaseTabSweep = null;
          this.releaseHeldTurn();
          this.rebuild();
        },
      })
      .to(slide, {
        x: lastX,
        duration: TURN_IMPACT_SECONDS - PHASE_TAB_DROP_SECONDS,
        ease: "sine.inOut",
      })
      .to(slide, { rise: 0, duration: PHASE_TAB_DROP_SECONDS, ease: "power2.in" })
      .call(() => {
        this.heldTurn = {
          fromTurn,
          turnColor: handoff.color,
          step: handoff.step,
          activePlayerId: handoff.playerId,
        };
        this.phaseTabIndex = targetIndex;
        slide.x = firstX;
        this.rebuild();
      })
      .to(slide, { rise: 1, duration: PHASE_TAB_RISE_SECONDS, ease: "back.out(1.4)" })
      .to(slide, { x: targetX, duration: 0.4, ease: "sine.inOut" });
  }

  private releaseHeldTurn(): void {
    if (!this.phaseTabSweep && this.spec?.gameView.turn !== this.heldTurn?.fromTurn) {
      this.heldTurn = null;
    }
  }

  setSpec(spec: PromptOverlaySpec | null): void {
    const previousSpec = this.spec;
    const nextActionPromptType = spec?.action.promptType;
    if (nextActionPromptType !== this.actionPromptType) {
      this.actionPromptType = nextActionPromptType;
      this.actionContextOpen = false;
    }
    const promptChanged =
      previousSpec?.currentPrompt !== spec?.currentPrompt ||
      !sameGameOverPresentation(previousSpec?.gameOver, spec?.gameOver);
    const overrideChanged =
      previousSpec?.action.promptActionOverride !== spec?.action.promptActionOverride;
    const autopassChanged = isAutopassWindow(previousSpec) !== isAutopassWindow(spec);
    const presentationChanged = promptChanged || !samePromptPresentation(previousSpec, spec);
    if (promptChanged) {
      this.resetLocalState(spec);
      if (spec?.currentPrompt && MODAL_TYPES.has(spec.currentPrompt.input.type)) {
        spec.onShowModal();
      }
    }
    this.spec = spec;
    const handoff = spec?.turnHandoff;
    if (handoff && handoff.turn !== previousSpec?.turnHandoff?.turn) this.startTurnHandoff(handoff);
    this.releaseHeldTurn();
    if (!promptChanged && (overrideChanged || autopassChanged)) this.resetAutopassState();
    const modalUnavailable = !!spec?.modalHidden || !!spec?.action.isWaitingForResponse;
    if (modalUnavailable) this.selectionFilterFocused = false;
    if (this.drag && !promptChanged && !modalUnavailable) return;
    if (!presentationChanged) return;
    this.rebuild();
  }

  get blocksBoard(): boolean {
    return this.modalOpen;
  }

  hitTest(x: number, y: number): boolean {
    if (!this.container.visible) return false;
    if (this.modalOpen) return true;
    if (this.phaseBounds?.contains(x, y)) return true;
    return this.actionBounds?.contains(x, y) ?? false;
  }

  private get leftHanded(): boolean {
    return usePreferencesStore.getState().mobileHandedness === "left";
  }

  destroy(): void {
    this.choiceSearchInput?.blur();
    this.choiceSearchInput?.remove();
    this.choiceSearchInput = null;
    setVirtualTextInputActive(this, false);
    window.removeEventListener("keydown", this.keyListener);
    this.unregisterEscape();
    window.removeEventListener("keydown", this.onModifierEvent);
    window.removeEventListener("keyup", this.onModifierEvent);
    window.removeEventListener("pointermove", this.onModifierEvent);
    window.removeEventListener("pointerdown", this.onModifierEvent);
    window.removeEventListener("blur", this.onModifierReset);
    document.removeEventListener("visibilitychange", this.onModifierReset);
    window.removeEventListener(ACTION_DRAWER_BUMP_EVENT, this.onActionBump);
    this.app.stage.off("globalpointermove", this.onStageMove);
    this.app.stage.off("pointerup", this.onStageUp);
    this.unsubscribePromptPreferences();
    this.unsubscribeIgnoredCards();
    this.unsubscribePhaseStops();
    this.unsubscribePreferences();
    this.unsubscribeKeybindings();
    this.app.stage.off("pointerupoutside", this.onStageUp);
    this.app.stage.off("pointercancel", this.onStageCancel);
    this.app.ticker.remove(this.onTick);
    this.actionLongPress.reset();
    this.promptCardLongPress.reset();
    this.promptCardPointerId = null;
    this.callbacks.onReferenceChange?.(null);
    this.cancelDrag();
    this.entranceTween?.kill();
    this.stopRollAnimation();
    if (this.rollHighlightText) gsap.killTweensOf(this.rollHighlightText);
    this.clearScryCardTiles();
    this.stopWaitingAnimation();
    gsap.killTweensOf(this.actionFeedback);
    gsap.killTweensOf(this.phaseExpansion);
    gsap.killTweensOf(this.phaseTabSlide);
    this.phaseTabSweep?.kill();
    this.turnBanner.destroy();
    this.clearReorderCardVisuals();
    this.cardGrid = null;
    this.container.destroy({ children: true });
  }

  private resetLocalState(spec: PromptOverlaySpec | null): void {
    this.promptCardStates.clear();
    this.cardGrid = null;
    this.activePromptCard = null;
    this.activePromptCardId = null;
    this.selectedIds.clear();
    this.counts.clear();
    this.choiceSearchInput?.blur();
    if (this.choiceSearchInput) this.choiceSearchInput.value = "";
    this.selectionFilter = "";
    this.selectionFilterFocused = false;
    this.numberInputFocused = false;
    this.order = [];
    this.autopassRemainingMs = null;
    this.autopassTotalMs = 0;
    this.scryItems = {};
    this.scrySelectedId = null;
    this.damageAssigned = {};
    this.cancelDrag();
    this.dropZones = [];
    this.clearScryCardTiles();
    this.scryPreviousPositions.clear();
    this.clearReorderCardVisuals();
    this.reorderPreviousPositions.clear();
    this.reorderPreview = null;
    if (this.rollHighlightText) gsap.killTweensOf(this.rollHighlightText);
    this.stopRollAnimation();
    this.rollAccentBar = null;
    this.rollWinnerColor = null;
    this.rollOnConfirm = null;
    this.rollVisuals = [];
    this.rollHighlightText = null;
    this.rollAccentBar = null;
    this.rollWinnerColor = null;
    this.rollCardWidth = 0;
    this.rollConfirm = null;
    this.rollOnConfirm = null;
    this.rollSettled = false;
    this.rollElapsedMs = 0;
    this.modalScrollOffset = 0;
    this.modalScrollTarget = 0;
    this.modalScrollMax = 0;
    this.scryPoolScrollOffset = 0;
    this.scryPoolScrollTarget = 0;
    this.scryPoolScrollMax = 0;
    this.scryPoolScrollToEnd = false;
    const input = spec?.currentPrompt?.input;
    if (!input) return;
    if (input.type === "chooseNumber") {
      this.numberValue = input.min;
      this.numberBuffer = String(input.min);
      this.numberInputFocused = true;
    }
    if (input.type === "reorder") this.order = input.items.map((item) => item.id);
    if (input.type === "scry") {
      this.scryItems = {
        pool: input.cards.map((card) => card.id),
        ...Object.fromEntries(input.zones.map((_, index) => [`zone-${index}`, []])),
      };
    }
    if (isAutopassWindow(spec)) {
      this.autopassTotalMs =
        AUTOPASS_DELAY_MIN_MS + Math.random() * (AUTOPASS_DELAY_MAX_MS - AUTOPASS_DELAY_MIN_MS);
      this.autopassRemainingMs = this.autopassTotalMs;
    }
  }
  protected rebuild(): void {
    this.promptCardLongPress.reset();
    this.promptCardPointerId = null;
    this.stopWaitingAnimation();
    this.activePromptCard = null;
    this.callbacks.onReferenceChange?.(null);
    this.cancelDrag();
    this.selectionFilterView = null;
    if (this.rollHighlightText) gsap.killTweensOf(this.rollHighlightText);
    this.stopRollAnimation();
    this.rollAccentBar = null;
    this.rollWinnerColor = null;
    this.rollOnConfirm = null;
    this.dropZones = [];
    this.clearScryCardTiles();
    this.clearReorderCardVisuals();
    this.actionBounds = null;
    this.phaseBounds = null;
    this.actionContextTop = null;
    this.autopassFill = null;
    this.priorityButtons = null;
    this.actionGlow = null;
    if (!this.phaseTabSweep) gsap.killTweensOf(this.phaseTabSlide);
    this.phaseColumns = null;
    this.placePhaseTab = null;
    this.phaseLayout = null;
    this.priorityBadge = null;
    for (const badge of this.rematchBadges) gsap.killTweensOf(badge.face.scale);
    this.rematchBadges = [];
    if (!this.spec?.gameOver) this.announcedRematchRequests.clear();
    this.actionPulseNodes = [];
    this.modalOpen = false;
    if (
      this.choiceSearchInput &&
      ((this.spec?.currentPrompt?.input.type !== "chooseCards" &&
        this.spec?.currentPrompt?.input.type !== "chooseFromSelection") ||
        this.spec?.modalHidden ||
        this.spec?.action.isWaitingForResponse)
    )
      this.choiceSearchInput.blur();
    setVirtualTextInputActive(this, false);
    this.modalBody = null;
    this.cardGrid = null;
    this.container.removeChildren().forEach((child) => child.destroy({ children: true }));
    if (!this.spec || this.viewportWidth <= 0 || this.viewportHeight <= 0) {
      this.actionPanelBounds = null;
      this.container.visible = false;
      this.presentPrompt(null);
      return;
    }
    this.container.visible = true;
    if (this.spec.gameOver) {
      this.modalOpen = true;
      this.renderGameOver();
      this.presentPrompt("gameOver");
      return;
    }
    const input = this.spec.currentPrompt?.input;
    if (
      input &&
      MODAL_TYPES.has(input.type) &&
      !this.spec.modalHidden &&
      !this.spec.action.isWaitingForResponse
    ) {
      setVirtualTextInputActive(
        this,
        (input.type === "chooseFromSelection" && input.options.length > 5) ||
          (input.type === "chooseCards" && input.cards.length > 1 && this.selectionFilterFocused),
      );
      this.modalOpen = true;
      this.renderModal();
      this.presentPrompt(this.spec.currentPrompt);
      return;
    }
    this.renderActionPanel();
    this.syncActionFeedback(performance.now());
    this.presentPrompt("action");
  }

  private presentPrompt(key: object | string | null): void {
    if (key === this.entranceKey) return;
    this.entranceKey = key;
    this.entranceTween?.kill();
    this.entranceTween = null;
    this.container.alpha = 1;
    if (key === null || !animationsEnabled()) return;
    this.entranceTween = gsap.fromTo(
      this.container,
      { alpha: 0 },
      {
        alpha: 1,
        duration: this.spec?.gameOver ? 0.28 : 0.18,
        ease: "power2.out",
        onComplete: () => {
          this.entranceTween = null;
        },
      },
    );
  }

  private renderSpectatorPhaseStrip(): void {
    const spec = this.spec!;
    const margin = this.viewportHeight <= 520 ? 6 : 12;
    const width = Math.min(this.viewportWidth - margin * 2, getUiControlHeight() >= 44 ? 320 : 300);
    const { columns, phaseWidth, columnX } = phaseTileLayout(width);
    const cellHeight = getUiControlHeight();
    const rows = Math.ceil(PHASE_BAR_ENTRIES.length / columns);
    const height = PANEL_PAD_X * 2 + rows * cellHeight + (rows - 1) * 4;
    const x = this.viewportWidth - width - margin;
    const y = this.viewportHeight - height - margin;
    const surface = this.theme.gameTheme.phaseStrip.background;
    const ink = readableTextColor(
      surface,
      this.theme.gameTheme.canvas.shadow,
      this.theme.gameTheme.textOnTinted,
    );
    const turnInk = readableTextColor(
      spec.turnColor,
      this.theme.gameTheme.canvas.shadow,
      this.theme.gameTheme.textOnTinted,
    );
    const step = spec.gameView.step;
    const panel = new Container();
    panel.position.set(x, y);
    panel.eventMode = "static";
    panel.hitArea = new Rectangle(0, 0, width, height);
    panel.accessible = true;
    panel.accessibleTitle = PHASES.find((phase) => phase.id === step)?.label ?? "Phase";
    const background = this.makeActionPanelSurface(width, height, 8, false, false);
    const border = new Graphics()
      .roundRect(0, 0, width, height, 8)
      .stroke({ color: hexToNum(spec.turnColor), width: TURN_BORDER_WIDTH });
    border.eventMode = "none";
    panel.addChild(background, border);
    PHASE_BAR_ENTRIES.forEach((entry, index) => {
      const current = entry.steps.includes(step);
      const tileX = columnX(index);
      const tileY = PANEL_PAD_X + Math.floor(index / columns) * (cellHeight + 4);
      const tile = new Graphics()
        .roundRect(tileX, tileY, phaseWidth, cellHeight, 4)
        .fill({ color: hexToNum(current ? spec.turnColor : surface) });
      tile.eventMode = "none";
      const label = promptText(
        (current && PHASES.find((phase) => phase.id === step)?.short) || entry.short,
        getUiFontSize("meta"),
        current ? turnInk : ink,
        { weight: "700" },
      );
      label.anchor.set(0.5);
      label.position.set(tileX + phaseWidth / 2, tileY + cellHeight / 2);
      panel.addChild(tile, label);
    });
    this.container.addChild(panel);
    this.actionPanelBounds = { x, y, width, height };
    this.actionBounds = new Rectangle(x, y, width, height);
  }

  private renderActionPanel(): void {
    const spec = this.spec!;
    const action = spec.action;
    if (action.spectator && action.promptType !== "gameOver") {
      this.renderSpectatorPhaseStrip();
      return;
    }
    const shortScreen = this.viewportHeight <= 520;
    const minimal = this.layerPresentation.actionStyle === "minimal";
    const touch = getUiControlHeight() >= 44;
    if (
      action.promptType === "gameOver" ||
      !action.selfClusterMaxHeight ||
      action.selfClusterMaxHeight <= 0
    ) {
      this.actionPanelBounds = null;
      this.container.visible = false;
      return;
    }

    const viewKey = actionViewKey(action);
    const effectivePromptType = promptTypeForView(action.promptType, action.promptActionOverride);
    const preview = action.promptActionOverride != null;
    const isNoActionView = viewKey === "noAction";
    const hasAction = !isNoActionView;
    const showPriorityMode = action.promptActionOverride
      ? viewKey === "chooseAction" || viewKey === "noAction"
      : isNoActionView || action.promptType === "chooseAction";
    const contextLines = this.actionContextLines();
    const showActionContext =
      !minimal &&
      effectivePromptType !== "chooseAction" &&
      (contextLines.length > 0 || this.hasActionCombatInfo());
    if (!showActionContext) this.actionContextOpen = false;
    const fixedWidth = minimal
      ? null
      : Math.min(this.viewportWidth - 24, touch ? 320 : shortScreen ? 230 : 300);
    const fixedContentWidth =
      fixedWidth == null ? this.viewportWidth - 24 : fixedWidth - PANEL_PAD_X * 2;
    const phaseAnchor = action.compactPhaseControl?.anchor ?? null;
    const controls = minimal
      ? this.makeCompactActionControls(phaseAnchor === null, showPriorityMode, preview)
      : null;
    const viewAvailableWidth = fixedContentWidth;
    const view = this.buildActionView(viewKey, viewAvailableWidth, minimal, touch, preview);
    const stackedControls = !!controls && view.width + controls.width + 4 > fixedContentWidth;
    const rowWidth = controls
      ? stackedControls
        ? Math.max(view.width, controls.width)
        : view.width + 4 + controls.width
      : view.width;
    const contentWidth = fixedWidth == null ? rowWidth : fixedContentWidth;
    const width = fixedWidth ?? Math.min(this.viewportWidth - 12, Math.max(40, contentWidth + 12));
    const modeButton = !minimal && showPriorityMode ? this.makePriorityModePill(preview) : null;
    const menuButton = !minimal ? this.makeActionMenuButton(false) : null;
    const contextButton = !minimal && showActionContext ? this.makeActionContextButton() : null;
    const held = this.heldTurn;
    const phaseSpec = held
      ? {
          ...spec,
          turnColor: held.turnColor,
          gameView: {
            ...spec.gameView,
            step: held.step,
            activePlayerId: held.activePlayerId,
          },
        }
      : spec;
    const gameView = phaseSpec.gameView;
    const phaseTabHeight = minimal
      ? 0
      : Math.max(PHASE_TAB_HEIGHT, getUiControlFloor(), getUiFontFloor("label") * 1.35 + 8);
    const phaseTabRise = minimal ? 0 : phaseTabHeight - PHASE_TAB_OVERLAP;
    const titleRowHeight = Math.max(
      TITLE_ROW_MIN_HEIGHT,
      Math.max(
        modeButton?.buttonHeight ?? 0,
        menuButton?.height ?? 0,
        contextButton?.buttonHeight ?? 0,
        getUiFontFloor("label") * 1.35,
      ) + 12,
    );
    const baseHeaderHeight = minimal ? 0 : titleRowHeight;
    const input = spec.currentPrompt?.input;
    const panelTitle = hasAction
      ? actionTitle(
          effectivePromptType,
          input && "presentation" in input ? input.presentation.title : undefined,
        )
      : "Waiting";
    const sectionPaddingX = minimal ? 6 : PANEL_PAD_X;
    const sectionPaddingTop = minimal ? 4 : 0;
    const sectionPaddingBottom = minimal ? 4 : PANEL_PAD_X;
    const viewHeight =
      stackedControls && controls
        ? view.height + 4 + controls.height
        : Math.max(view.height, controls?.height ?? 0);
    const bodyHeight = sectionPaddingTop + viewHeight + sectionPaddingBottom;
    const phaseControls =
      !minimal && (this.phaseControlsOpen || this.phaseExpansion.value > 0)
        ? new PromptPhaseControls(
            this.theme,
            phaseSpec,
            width,
            () => this.togglePhaseControls(),
            Math.max(
              getUiControlHeight(),
              this.viewportHeight -
                (shortScreen ? 118 : 0) -
                baseHeaderHeight -
                bodyHeight -
                phaseTabRise -
                12,
            ),
          )
        : null;
    const phaseHeight = phaseControls?.contentHeight ?? 0;
    const headerHeight = baseHeaderHeight + phaseHeight;
    const leftHanded = this.leftHanded;
    const edgeMargin = minimal || shortScreen ? 6 : 12;
    const x = minimal && leftHanded ? edgeMargin : this.viewportWidth - width - edgeMargin;
    const bottomLimit = this.viewportHeight - (minimal ? 6 : shortScreen ? 118 : 0);
    const visibleBodyHeight = Math.min(
      bodyHeight,
      Math.max(
        getUiControlFloor() + sectionPaddingTop + sectionPaddingBottom,
        bottomLimit - edgeMargin - headerHeight - phaseTabRise,
      ),
    );
    const panelHeight = headerHeight + visibleBodyHeight;
    const unclampedY = minimal
      ? this.viewportHeight - panelHeight - 6
      : shortScreen
        ? this.viewportHeight - panelHeight - 118
        : this.viewportHeight - panelHeight;
    const y = minimal
      ? Math.max(6, Math.min(this.viewportHeight - panelHeight - 6, unclampedY))
      : unclampedY;
    this.actionPanelBounds = minimal
      ? null
      : { x, y: y - phaseTabRise, width, height: panelHeight + phaseTabRise };
    const radius = minimal ? 16 : 8;
    const squareBottom = !minimal && !shortScreen;
    const panel = new Container();
    panel.position.set(x, y + panelHeight);
    panel.pivot.set(0, panelHeight);
    panel.eventMode = "static";
    panel.hitArea = new Rectangle(0, -phaseTabRise, width, panelHeight + phaseTabRise);
    panel.accessible = true;
    panel.accessibleTitle = panelTitle;
    panel.tabIndex = -1;

    const turnColor = phaseSpec.turnColor;
    const tabInk = readableTextColor(
      turnColor,
      this.theme.gameTheme.canvas.shadow,
      this.theme.gameTheme.textOnTinted,
    );
    const phase = PHASES.find((entry) => entry.id === gameView.step);
    const phaseIndex = PHASE_BAR_ENTRIES.findIndex((entry) => entry.steps.includes(gameView.step));
    if (phaseIndex >= 0) this.phaseTabIndex = phaseIndex;
    const phaseTiles = phaseTileLayout(width);
    if (!minimal) this.phaseColumns = phaseTiles;
    const phaseTabX = phaseTiles.columnX(this.phaseTabIndex);
    const phaseTab = minimal
      ? null
      : new PromptButton(this.theme, {
          label: phase?.short ?? "",
          title: `${phase?.label ?? "Phase"}: ${this.phaseControlsOpen ? "hide" : "show"} phase stops`,
          width: phaseTiles.phaseWidth,
          height: phaseTabHeight,
          fontSize: 11,
          fontWeight: "700",
          paddingX: 0,
          radius: PHASE_TAB_OVERLAP,
          flat: true,
          backgroundColor: turnColor,
          foreground: tabInk,
          pressOffsetY: 0,
          onPress: () => this.togglePhaseControls(),
        });
    if (phaseTab) phaseTab.position.set(phaseTabX, -phaseTabRise);
    const panelShape = {
      width,
      height: panelHeight,
      radius,
      squareBottom,
      tab: phaseTab
        ? {
            x: phaseTab.x,
            width: phaseTab.buttonWidth,
            height: phaseTabRise,
            radius: PHASE_TAB_OVERLAP,
          }
        : undefined,
    };
    const phaseTabLayer = new Container();
    const phaseSurfaces: Container[] = [];
    const border = minimal ? null : new Graphics();
    if (border) border.eventMode = "none";
    const drawBorder = () =>
      border!
        .clear()
        .path(new GraphicsPath(promptPanelOutline(panelShape)))
        .stroke({ color: hexToNum(turnColor), width: TURN_BORDER_WIDTH })
        .rect(panelShape.tab!.x, 0, panelShape.tab!.width, TURN_BORDER_WIDTH / 2)
        .fill({ color: hexToNum(turnColor) });
    if (border) drawBorder();
    if (hasAction && !minimal) {
      const attacking =
        effectivePromptType === "chooseAttackers" && action.pendingAttackers.length > 0;
      this.actionGlow = new PromptGlow({
        ...panelShape,
        color: hexToNum(attacking ? this.theme.gameTheme.promptAction.attackAction : turnColor),
      });
    }

    if (!minimal) {
      const background = this.makeActionPanelSurface(
        width,
        panelHeight,
        radius,
        squareBottom,
        false,
      );
      if (this.actionGlow) panel.addChild(this.actionGlow.spill);
      phaseSurfaces.push(background);
      panel.addChild(phaseTabLayer, background, border!);
      if (this.actionGlow) panel.addChild(this.actionGlow);
    }
    if (phaseTab) phaseTabLayer.addChild(phaseTab);
    if (phaseControls) {
      const clip = new Graphics()
        .rect(0, 0, width, phaseHeight)
        .fill({ color: hexToNum(this.theme.appTheme.foreground) });
      panel.addChild(phaseControls, clip);
      phaseControls.mask = clip;
      for (const surface of phaseSurfaces) {
        surface.pivot.y = panelHeight;
        surface.y = panelHeight;
      }
      this.phaseLayout = (progress) => {
        const hiddenHeight = phaseHeight * (1 - progress);
        const visibleHeight = panelHeight - hiddenHeight;
        const tabRise = phaseTabRise * (1 - progress);
        panelShape.height = visibleHeight;
        panelShape.tab!.height = tabRise;
        for (const surface of phaseSurfaces) surface.scale.y = visibleHeight / panelHeight;
        border!.y = hiddenHeight;
        drawBorder();
        if (this.actionGlow) {
          this.actionGlow.y = hiddenHeight;
          this.actionGlow.spill.y = hiddenHeight;
          this.actionGlow.setHeight(visibleHeight);
        }
        phaseTabLayer.y = hiddenHeight + phaseTabRise - tabRise;
        phaseTab!.visible = progress < 1;
        phaseControls.y = hiddenHeight;
        phaseControls.visible = progress > 0;
        phaseControls.eventMode = progress === 1 ? "static" : "none";
        clip.y = hiddenHeight;
        clip.scale.y = progress;
        const hitArea = panel.hitArea as Rectangle;
        hitArea.y = hiddenHeight - tabRise;
        hitArea.height = visibleHeight + tabRise;
        this.actionPanelBounds!.y = y + hiddenHeight - tabRise;
        this.actionPanelBounds!.height = visibleHeight + tabRise;
        this.actionBounds!.y = y + hiddenHeight - tabRise;
        this.actionBounds!.height = visibleHeight + tabRise;
      };
    }
    if (phaseTab) {
      const placeTab = (tabX: number) => {
        phaseTab.x = tabX;
        panelShape.tab!.x = tabX;
        const { rise } = this.phaseTabSlide;
        if (!phaseControls) {
          panelShape.tab!.height = phaseTabRise * rise;
          phaseTabLayer.y = phaseTabRise * (1 - rise);
        }
        drawBorder();
        this.actionGlow?.redraw();
        phaseControls?.setCurrentTileX(tabX);
        phaseControls?.setCurrentTileRise(rise);
        if (this.phaseTabSweep) {
          phaseTab.setLabel(PHASE_BAR_ENTRIES[phaseTiles.columnAt(tabX)].short);
        }
      };
      this.placePhaseTab = placeTab;
      const startX = this.phaseTabPlaced ? this.phaseTabSlide.x : phaseTabX;
      this.phaseTabPlaced = true;
      this.phaseTabSlide.x = startX;
      if (this.phaseTabSweep) {
        placeTab(startX);
      } else if (startX < phaseTabX && animationsEnabled()) {
        placeTab(startX);
        gsap.to(this.phaseTabSlide, {
          x: phaseTabX,
          duration: PHASE_REVEAL_SECONDS,
          ease: "power2.out",
          onUpdate: () => {
            placeTab(this.phaseTabSlide.x);
            this.callbacks.onRenderRequested?.();
          },
        });
      } else {
        this.phaseTabSlide.x = phaseTabX;
      }
    }

    if (!minimal) {
      const rowCenter = phaseHeight + titleRowHeight / 2;
      let right = width - PANEL_PAD_X + (menuButton!.width - ACTION_MENU_ICON_SIZE) / 2;
      menuButton!.container.position.set(
        right - menuButton!.width,
        rowCenter - menuButton!.height / 2,
      );
      panel.addChild(menuButton!.container);
      right -= menuButton!.width + 5;
      if (showPriorityMode) {
        const mode = modeButton!;
        mode.position.set(right - mode.buttonWidth, rowCenter - mode.buttonHeight / 2);
        panel.addChild(mode);
        right -= mode.buttonWidth + 6;
      }
      const infoWidth = showActionContext ? contextButton!.buttonWidth + 4 : 0;
      const title = promptRichText(
        panelTitle,
        15,
        this.theme.appTheme.foreground,
        Math.max(20, right - PANEL_PAD_X - infoWidth),
        { weight: "600", role: "label", maxLines: 1 },
      );
      title.position.set(PANEL_PAD_X, rowCenter - title.height / 2);
      panel.addChild(title);
      if (showActionContext) {
        const info = contextButton!;
        info.position.set(title.x + title.width + 4, rowCenter - info.buttonHeight / 2);
        panel.addChild(info);
      }
    }

    const contentY = headerHeight + sectionPaddingTop;
    const actionBody = new Container();
    if (controls) {
      view.container.position.set(
        sectionPaddingX,
        contentY + (stackedControls ? 0 : (viewHeight - view.height) / 2),
      );
      controls.container.position.set(
        sectionPaddingX +
          (stackedControls ? Math.max(0, view.width - controls.width) : view.width + 4),
        contentY + (stackedControls ? view.height + 4 : (viewHeight - controls.height) / 2),
      );
      actionBody.addChild(view.container, controls.container);
    } else {
      view.container.position.set(
        sectionPaddingX + Math.max(0, (contentWidth - view.width) / 2),
        contentY,
      );
      actionBody.addChild(view.container);
    }
    panel.addChild(actionBody);
    const pass = this.priorityButtons?.pass;
    if (
      !minimal &&
      pass &&
      effectivePromptType === "chooseAction" &&
      !action.isWaitingForResponse &&
      !action.isWaitingForOthers
    ) {
      const container = this.makePriorityBadge();
      const baseY = contentY + pass.buttonHeight / 2;
      container.position.set(
        view.container.x - PRIORITY_BADGE_RADIUS + PRIORITY_BADGE_OVERLAP,
        baseY,
      );
      panel.addChild(container);
      this.priorityBadge = { container, baseY };
    }
    if (visibleBodyHeight < bodyHeight) {
      const mask = new Graphics()
        .rect(0, headerHeight, width, visibleBodyHeight)
        .fill({ color: hexToNum(this.theme.appTheme.foreground) });
      panel.addChild(mask);
      actionBody.mask = mask;
      const scroll = (offset: number) => {
        actionBody.y = Math.max(visibleBodyHeight - bodyHeight, Math.min(0, offset));
        this.callbacks.onRenderRequested?.();
      };
      panel.on("wheel", (event) => {
        event.preventDefault();
        event.stopPropagation();
        scroll(actionBody.y - event.deltaY * (event.deltaMode === 1 ? 16 : 1));
      });
      let pointerId: number | null = null;
      let scrolledPointerId: number | null = null;
      let startY = 0;
      let startOffset = 0;
      panel.on("pointerdowncapture", (event: FederatedPointerEvent) => {
        if (event.pointerType !== "touch" || panel.toLocal(event.global).y < headerHeight) return;
        pointerId = event.pointerId;
        scrolledPointerId = null;
        startY = event.global.y;
        startOffset = actionBody.y;
      });
      panel.on("globalpointermove", (event: FederatedPointerEvent) => {
        if (event.pointerId !== pointerId) return;
        const delta = event.global.y - startY;
        if (Math.abs(delta) < TOUCH_MOVE_SLOP_PX && scrolledPointerId === null) return;
        scrolledPointerId = event.pointerId;
        this.actionLongPress.cancel();
        event.preventDefault();
        scroll(startOffset + delta);
      });
      const finishScroll = () => {
        pointerId = null;
      };
      panel.on("pointerup", finishScroll);
      panel.on("pointerupoutside", finishScroll);
      panel.on("pointercancel", finishScroll);
      panel.on("pointertapcapture", (event: FederatedPointerEvent) => {
        if (event.pointerId !== scrolledPointerId) return;
        event.stopImmediatePropagation();
        scrolledPointerId = null;
      });
    }

    if (minimal) {
      panel.on("pointerdown", (event: FederatedPointerEvent) => {
        this.actionLongPress.start(event, "action-panel", () => {
          this.actionContextOpen = true;
          this.renderActionContextPopover(x, y, width, panelTitle);
        });
      });
      panel.on("globalpointermove", (event: FederatedPointerEvent) => {
        this.actionLongPress.move(event.global.x, event.global.y);
      });
      const finish = () => {
        this.actionLongPress.cancel();
        if (!this.actionContextOpen) {
          this.actionLongPress.releaseFired();
          return;
        }
        this.actionContextOpen = false;
        this.actionLongPress.releaseFired();
        this.rebuild();
      };
      panel.on("pointerup", finish);
      panel.on("pointerupoutside", finish);
      panel.on("pointertapcapture", (event: FederatedPointerEvent) => {
        if (this.actionLongPress.consumeTap("action-panel")) event.stopImmediatePropagation();
      });
    }

    this.container.addChild(panel);
    this.actionBounds = new Rectangle(x, y - phaseTabRise, width, panelHeight + phaseTabRise);
    this.phaseLayout?.(this.phaseExpansion.value);
    if (phaseAnchor) {
      const phase = this.makeCompactPhaseButton();
      if (phase) {
        phase.container.position.set(phaseAnchor.x, phaseAnchor.y - phase.height / 2);
        this.container.addChild(phase.container);
        this.phaseBounds = new Rectangle(
          phaseAnchor.x,
          phaseAnchor.y - phase.height / 2,
          phase.width,
          phase.height,
        );
      }
    }
    if (this.actionContextOpen && showActionContext) {
      this.renderActionContextPopover(x, y, width, panelTitle);
    }
    if (minimal && action.dimmed) this.container.visible = false;
  }

  private buildActionView(
    viewKey: PromptActionViewKey,
    availableWidth: number,
    minimal: boolean,
    touch: boolean,
    preview: boolean,
  ): ActionViewLayout {
    const action = this.spec!.action;
    const disabled = action.isWaitingForResponse || action.isWaitingForOthers || preview;
    const attackColor = this.theme.gameTheme.promptAction.attackAction;
    const muted = this.theme.appTheme["muted-foreground"];

    switch (viewKey) {
      case "chooseAction":
        return this.buildChooseActionView(availableWidth, minimal, disabled);
      case "chooseAttackers": {
        const container = new Container();
        let y = 0;
        let width = 0;
        if (action.attackError) {
          const textWidth = minimal ? Math.min(192, availableWidth) : availableWidth;
          const text = promptText(action.attackError, minimal ? 10 : 12, attackColor, {
            weight: "600",
            role: "body",
            width: textWidth,
            align: "center",
          });
          text.anchor.set(0.5, 0);
          text.position.set(textWidth / 2, y);
          container.addChild(text);
          y += text.height + 6;
          width = textWidth;
        }
        if (!minimal && !action.attackError && action.mustAttackHint) {
          const text = promptText(action.mustAttackHint, 11, muted, {
            weight: "500",
            role: "body",
            width: availableWidth,
            align: "center",
          });
          text.anchor.set(0.5, 0);
          text.position.set(availableWidth / 2, y);
          container.addChild(text);
          y += text.height + 6;
          width = availableWidth;
        }
        if (!minimal) {
          const pending = action.pendingAttackers.length > 0;
          const hint = promptText(
            pending ? "Pick a target — click an opponent or planeswalker" : ATTACK_DRAG_HINT,
            11,
            pending ? this.theme.appTheme.foreground : muted,
            {
              weight: pending ? "700" : "400",
              role: "body",
              width: availableWidth,
              align: "center",
            },
          );
          hint.anchor.set(0.5, 0);
          hint.position.set(availableWidth / 2 + (pending ? 9 : 0), y);
          container.addChild(hint);
          if (pending) {
            const hintWidth = Math.min(hint.width, availableWidth - 24);
            const crosshair = this.makeIcon("lucide-crosshair", 14, this.theme.appTheme.foreground);
            crosshair.position.set(availableWidth / 2 - hintWidth / 2 - 1, y + 7);
            container.addChild(crosshair);
            this.actionPulseNodes.push(
              { node: hint, maxAlpha: 1 },
              { node: crosshair, maxAlpha: 1 },
            );
          } else {
            hint.alpha = 0.7;
          }
          y += hint.height + 6;
          width = availableWidth;
        }
        const attackCount = action.attackAssignmentCount + action.pendingAttackers.length;
        const attackAll = action.multipleAttackDefenders
          ? () => action.onBeginAttackTargetPick(action.availableAttackerIds)
          : () =>
              action.onDeclareAttackers(
                action.availableAttackerIds,
                action.selectedAttackDefenderId ?? undefined,
              );
        const buttons = [
          this.makeActionButton(
            "Attack All",
            "lucide-swords",
            attackAll,
            "attackAction",
            disabled,
            minimal,
            touch,
          ),
          this.makeActionButton(
            !minimal && attackCount > 0 ? `Attack (${attackCount})` : "Attack",
            "lucide-sword",
            action.onSubmitAttack,
            "attackAction",
            disabled || attackCount === 0,
            minimal,
            touch,
            { badge: minimal && attackCount > 0 ? String(attackCount) : undefined },
          ),
          this.makeActionButton(
            "Pass",
            "lucide-ban",
            action.onPassPriority,
            "priority",
            disabled,
            minimal,
            touch,
          ),
        ];
        const row = this.layoutActionRow(buttons, 6);
        row.container.position.set(minimal ? 0 : Math.max(0, (availableWidth - row.width) / 2), y);
        container.addChild(row.container);
        return {
          container,
          width: Math.max(width, minimal ? row.width : availableWidth),
          height: y + row.height,
        };
      }
      case "chooseBlockers": {
        const container = new Container();
        let y = 0;
        let width = 0;
        const error = action.blockError ?? action.blockRequirementError;
        const hint = action.pendingAttacker
          ? "Attacker selected — click your blocker."
          : action.pendingBlocker
            ? "Blocker selected — click the attacker to block."
            : null;
        if (error) {
          const textWidth = minimal ? Math.min(192, availableWidth) : availableWidth;
          const text = promptText(error, minimal ? 10 : 12, attackColor, {
            weight: "600",
            role: "body",
            width: textWidth,
            align: "center",
          });
          text.anchor.set(0.5, 0);
          text.position.set(textWidth / 2, y);
          container.addChild(text);
          y += text.height + 6;
          width = textWidth;
        }
        if (!minimal && hint) {
          const text = promptText(hint, 11, muted, {
            style: "italic",
            role: "body",
            width: availableWidth,
            align: "center",
          });
          text.anchor.set(0.5, 0);
          text.position.set(availableWidth / 2, y);
          container.addChild(text);
          y += text.height + 6;
          width = availableWidth;
        } else if (!minimal && !error && action.blockRestrictionHint) {
          const text = promptText(action.blockRestrictionHint, 11, muted, {
            weight: "500",
            role: "body",
            width: availableWidth,
            align: "center",
          });
          text.anchor.set(0.5, 0);
          text.position.set(availableWidth / 2, y);
          container.addChild(text);
          y += text.height + 6;
          width = availableWidth;
        }
        const buttons: PromptButton[] = [];
        if (action.blockAssignments.length > 0) {
          buttons.push(
            this.makeActionButton(
              `Block ${action.blockAssignments.length}`,
              "lucide-shield",
              () => action.onDeclareBlockers(action.blockAssignments),
              "defenseAction",
              disabled || !!action.blockRequirementError,
              minimal,
              touch,
              {
                badge: minimal ? String(action.blockAssignments.length) : undefined,
              },
            ),
          );
        }
        buttons.push(
          this.makeActionButton(
            "No Blocks",
            "lucide-ban",
            action.onPassPriority,
            "cancel",
            disabled,
            minimal,
            touch,
          ),
        );
        const row = this.layoutActionRow(buttons, 6);
        const finalWidth = Math.max(width, row.width);
        row.container.position.set(
          minimal ? (finalWidth - row.width) / 2 : Math.max(0, (availableWidth - row.width) / 2),
          y,
        );
        container.addChild(row.container);
        return {
          container,
          width: minimal ? finalWidth : availableWidth,
          height: y + row.height,
        };
      }
      case "chooseDamageOrder": {
        const width = Math.max(120, availableWidth * 0.6);
        const container = new Container();
        const complete =
          action.damageOrderCount >= action.damageOrderTotal && action.damageOrderTotal > 0;
        const instruction = promptText(
          action.damageOrderCount === 0
            ? "Click blockers in the order damage is dealt."
            : complete
              ? "Order set — confirm to deal damage."
              : `Click the next blocker (${action.damageOrderCount}/${action.damageOrderTotal}).`,
          12,
          muted,
          { style: "italic", width, align: "center", role: "body" },
        );
        instruction.anchor.set(0.5, 0);
        instruction.position.set(width / 2, 0);
        container.addChild(instruction);
        let y = instruction.height + 6;
        const controls = [
          this.makeButton("AUTO", action.onDefaultDamageOrder, {
            action: "attackAction",
            flat: true,
            radius: ACTION_CONTROL_RADIUS,
            disabled,
            width: action.damageOrderCount > 0 ? (width - 6) / 2 : width,
            height: 36,
            fontSize: 12,
            fontWeight: "700",
          }),
        ];
        if (action.damageOrderCount > 0) {
          controls.push(
            this.makeButton("UNDO", action.onUndoDamageOrder, {
              action: "attackAction",
              flat: true,
              radius: ACTION_CONTROL_RADIUS,
              disabled,
              width: (width - 6) / 2,
              height: 36,
              fontSize: 12,
              fontWeight: "700",
            }),
          );
        }
        const row = this.layoutActionRow(controls, 6);
        row.container.position.set(0, y);
        container.addChild(row.container);
        y += row.height;
        if (complete) {
          y += 6;
          const confirm = this.makeButton("CONFIRM ORDER", action.onConfirmDamageOrder, {
            action: "attackAction",
            flat: true,
            radius: ACTION_CONTROL_RADIUS,
            disabled,
            width,
            height: 36,
            icon: "lucide-swords",
            iconSize: 14,
            fontSize: 14,
            fontWeight: "900",
            letterSpacing: 1.68,
          });
          confirm.position.set(0, y);
          container.addChild(confirm);
          y += confirm.buttonHeight;
        }
        return { container, width, height: y };
      }
      case "chooseTargetSpell": {
        const buttons: PromptButton[] = [];
        if (action.onCompleteTargets) {
          const cancel = action.targetCompletionKind === "cancel";
          buttons.push(
            this.makeActionButton(
              action.targetCompletionLabel ?? "Done",
              cancel ? "lucide-ban" : "lucide-check",
              action.onCompleteTargets,
              cancel ? "cancel" : "priority",
              disabled,
              minimal,
              touch,
            ),
          );
        }
        return this.layoutActionRow(buttons, 6);
      }
      case "promptLabel":
        return this.buildPromptLabelView(availableWidth, minimal, touch, disabled);
      case "promptRequired": {
        const hidden = this.spec!.modalHidden;
        const button = this.makeButton(
          minimal ? "PROMPT" : hidden ? "Open prompt" : "Prompt open",
          this.spec!.onShowModal,
          {
            title: hidden ? "Prompt required. Click to reopen." : "Prompt is open.",
            action: "priority",
            flat: true,
            radius: minimal ? 20 : ACTION_CONTROL_RADIUS,
            disabled,
            width: minimal ? undefined : availableWidth,
            height: minimal ? 40 : 36,
            paddingX: minimal ? 12 : 12,
            icon: "lucide-alert-circle",
            iconSize: 14,
            fontSize: minimal ? 12 : 14,
            fontWeight: minimal ? "900" : "700",
            letterSpacing: minimal ? 0.72 : 0,
          },
        );
        return { container: button, width: button.buttonWidth, height: button.buttonHeight };
      }
      case "payManaCost":
        return this.buildPayManaView(availableWidth, minimal, touch, disabled);
      case "mulligan": {
        if (minimal) {
          return this.layoutActionRow(
            [
              this.makeActionButton(
                "Keep",
                "lucide-check-bold",
                action.onMulliganKeep,
                "priority",
                disabled,
                true,
                touch,
              ),
              this.makeActionButton(
                "Mulligan",
                "lucide-rotate-cw-bold",
                action.onMulliganDraw,
                "secondary",
                disabled,
                true,
                touch,
                {
                  badge: (action.mulliganCount ?? 0) > 0 ? String(action.mulliganCount) : undefined,
                },
              ),
            ],
            6,
          );
        }
        const width = availableWidth;
        const row = this.layoutActionRow(
          [
            this.makeButton("Keep", action.onMulliganKeep, {
              action: "priority",
              flat: true,
              radius: ACTION_CONTROL_RADIUS,
              disabled,
              width: (width - 6) / 2,
              height: 36,
              icon: "lucide-check-bold",
              iconSize: 14,
              fontSize: 14,
              fontWeight: "900",
              letterSpacing: 1.12,
            }),
            this.makeButton("Mulligan", action.onMulliganDraw, {
              variant: "secondary",
              flat: true,
              radius: ACTION_CONTROL_RADIUS,
              disabled,
              width: (width - 6) / 2,
              height: 36,
              icon: "lucide-rotate-cw-bold",
              iconSize: 14,
              fontSize: 14,
              fontWeight: "900",
              letterSpacing: 1.12,
            }),
          ],
          6,
        );
        return row;
      }
      case "mulliganPutBack":
        return this.buildMulliganPutBackView(availableWidth, minimal, touch, disabled);
      case "noAction":
      default:
        return this.buildNoActionView(availableWidth, minimal);
    }
  }

  private makeActionButton(
    label: string,
    icon: string,
    onPress: (() => void) | undefined,
    role: keyof Theme["gameTheme"]["promptAction"] | "priority" | "primary" | "secondary",
    disabled: boolean,
    minimal: boolean,
    touch: boolean,
    options: { badge?: string; title?: string } = {},
  ): PromptButton {
    const showLabel = minimal || touch;
    return this.makeButton(label, onPress, {
      ...(role === "primary" || role === "secondary" ? { variant: role } : { action: role }),
      flat: true,
      compact: minimal,
      radius: ACTION_CONTROL_RADIUS,
      disabled,
      height: minimal || touch ? 48 : undefined,
      labelPlacement: showLabel ? "stacked" : "hidden",
      tooltip: !showLabel,
      title: options.title ?? label,
      badge: options.badge,
      icon,
      iconSize: touch ? 16 : 14,
      fontSize: minimal ? 9 : touch ? 10 : 12,
      fontWeight: "700",
      letterSpacing: showLabel ? 0.4 : 0,
      paddingX: touch ? 10 : 6,
    });
  }

  private layoutActionRow(buttons: PromptButton[], gap: number): ActionViewLayout {
    const maxWidth =
      this.layerPresentation.actionStyle === "minimal"
        ? this.viewportWidth - 24
        : Math.min(
            this.viewportWidth - 40,
            getUiControlHeight() >= 44 ? 304 : this.viewportHeight <= 520 ? 214 : 284,
          );
    return this.layoutWrappedActionButtons(buttons, maxWidth, gap);
  }

  private buildChooseActionView(
    availableWidth: number,
    minimal: boolean,
    disabled: boolean,
  ): ActionViewLayout {
    const action = this.spec!.action;
    const stackEmpty = this.spec!.gameView.stack.length === 0;
    const endLabel = stackEmpty ? (action.isMyTurn ? "END TURN" : "NEXT TURN") : "RESOLVE STACK";
    const endTitle = stackEmpty
      ? action.isMyTurn
        ? "Pass until end of turn"
        : "Pass until the next turn"
      : "Pass until the stack is empty";
    const endCombo = resolveCombo("pass-end-of-turn", useKeybindingsStore.getState().overrides);
    const passCombo = resolveCombo("pass-priority", useKeybindingsStore.getState().overrides);
    const morphed = this.endTurnModifiersHeld;
    const counting = this.autopassRemainingMs != null;
    const passLabel = morphed
      ? endLabel
      : minimal
        ? counting
          ? "PASSING"
          : "PASS"
        : counting
          ? "AUTO-PASSING"
          : passPriorityLabel(
              this.spec!.gameView,
              this.spec!.localPlayerId,
              this.spec!.gameView.battlefield.some((card) => card.isAttacking),
            );
    const combo = morphed ? endCombo : passCombo;
    let height = Math.max(
      minimal ? 44 : 40,
      getUiControlFloor(),
      Math.ceil(getUiFontFloor("label") * 1.35) + 12,
    );

    if (minimal) {
      const end = this.makeButton("", action.onPassEndTurn, {
        flat: true,
        radius: 16,
        disabled,
        width: 48,
        height,
        icon: "lucide-skip-forward",
        iconSize: 20,
        labelPlacement: "hidden",
        foreground: this.theme.appTheme["secondary-foreground"],
        backgroundColor: this.theme.appTheme.secondary,
        backgroundAlpha: 0.95,
        hoverBackgroundAlpha: 1,
        title: endCombo ? `${endTitle} (${comboSymbols(endCombo)})` : endTitle,
      });
      const pass = this.makeButton(
        passLabel,
        morphed ? action.onPassEndTurn : action.onPassPriority,
        {
          action: "priority",
          flat: true,
          radius: 20,
          disabled,
          width: morphed ? 168 : 120,
          height,
          paddingX: 16,
          fontSize: 12,
          fontWeight: "900",
          letterSpacing: 1.44,
          title: morphed ? endTitle : "Pass priority",
        },
      );
      if (counting) {
        this.addAutopassFill(
          pass,
          pass.buttonWidth,
          height,
          20,
          this.theme.appTheme["primary-foreground"],
        );
      }
      this.priorityButtons = { pass, end };
      return this.layoutActionRow([pass, end], 4);
    }

    const touch = getUiControlHeight() >= 44;
    const labelWidth = Math.max(140, getUiFontSize("label") * 10);
    const textEndWidth = Math.min(availableWidth, Math.max(120, getUiFontSize("label") * 10));
    const endIconOnly = touch && textEndWidth + labelWidth > availableWidth;
    const endWidth = endIconOnly ? Math.max(48, getUiControlHeight()) : textEndWidth;
    const priorityColumn = touch && !morphed && endWidth + labelWidth > availableWidth;
    const end = morphed
      ? null
      : this.makeButton(endLabel, action.onPassEndTurn, {
          flat: true,
          radius: 0,
          disabled,
          height,
          width: !touch ? undefined : priorityColumn ? availableWidth : endWidth,
          icon: endIconOnly ? "lucide-skip-forward" : undefined,
          iconSize: 20,
          labelPlacement: endIconOnly ? "hidden" : "inline",
          tooltip: endIconOnly,
          paddingX: 14,
          fontSize: 10,
          fontWeight: "700",
          letterSpacing: 1,
          foreground: withAlpha(this.theme.appTheme["primary-foreground"], 0.75),
          backgroundColor: this.theme.gameTheme.canvas.shadow,
          backgroundAlpha: 0.15,
          hoverBackgroundAlpha: 0.3,
          title: endCombo ? `${endTitle} (${comboSymbols(endCombo)})` : endTitle,
        });
    const pass = this.makeButton(
      passLabel,
      morphed ? action.onPassEndTurn : action.onPassPriority,
      {
        color: this.theme.appTheme.primary,
        flat: true,
        radius: 0,
        disabled,
        height,
        width: priorityColumn ? availableWidth : availableWidth - (end?.buttonWidth ?? 0),
        paddingX: 16,
        fontSize: 12,
        fontWeight: "900",
        letterSpacing: 0.6,
        foreground: this.theme.appTheme["primary-foreground"],
        backgroundColor: this.theme.appTheme["primary-foreground"],
        backgroundAlpha: morphed ? 0.15 : 0,
        hoverBackgroundAlpha: morphed ? 0.2 : 0.1,
        shortcut: !touch && combo ? comboSymbols(combo) : undefined,
        title: morphed ? endTitle : "Pass priority",
      },
    );
    height = Math.max(height, pass.buttonHeight, end?.buttonHeight ?? 0);
    if (counting) {
      this.addAutopassFill(
        pass,
        pass.buttonWidth,
        height,
        0,
        this.theme.appTheme["primary-foreground"],
      );
    }
    const totalHeight = priorityColumn ? height * 2 : height;
    const container = new Container();
    const clipped = new Container();
    const surface = new Graphics()
      .roundRect(0, 0, availableWidth, totalHeight, ACTION_CONTROL_RADIUS)
      .fill({ color: hexToNum(this.theme.appTheme.primary) });
    const mask = new Graphics()
      .roundRect(0, 0, availableWidth, totalHeight, ACTION_CONTROL_RADIUS)
      .fill({ color: 0xffffff });
    const ring = new Graphics()
      .roundRect(0.5, 0.5, availableWidth - 1, totalHeight - 1, ACTION_CONTROL_RADIUS - 0.5)
      .stroke({
        color: hexToNum(this.theme.appTheme["primary-foreground"]),
        width: 1,
        alpha: 0.2,
      });
    surface.eventMode = "none";
    mask.eventMode = "none";
    ring.eventMode = "none";
    clipped.addChild(surface, pass);
    if (end) {
      end.position.set(priorityColumn ? 0 : pass.buttonWidth, priorityColumn ? height : 0);
      const divider = new Graphics()
        .moveTo(priorityColumn ? 0 : pass.buttonWidth, priorityColumn ? height : 0)
        .lineTo(priorityColumn ? availableWidth : pass.buttonWidth, height)
        .stroke({
          color: hexToNum(this.theme.appTheme["primary-foreground"]),
          width: 1,
          alpha: 0.2,
        });
      divider.eventMode = "none";
      clipped.addChild(end, divider);
    }
    clipped.mask = mask;
    container.addChild(mask, clipped, ring);
    this.priorityButtons = { pass, end };
    this.priorityViewHeight = totalHeight;
    return { container, width: availableWidth, height: totalHeight };
  }

  private buildNoActionView(availableWidth: number, minimal: boolean): ActionViewLayout {
    const container = new Container();
    const width = minimal ? 30 : availableWidth;
    const height = minimal ? 48 : (this.priorityViewHeight ?? 48);
    const color = this.theme.appTheme["muted-foreground"];
    const hourglassWidth = 21;
    const labelGap = 11;
    const hourglass = this.makeWaitingHourglass(color);
    if (minimal) {
      hourglass.container.position.set(width / 2, height / 2);
      container.addChild(hourglass.container);
    } else {
      const waitingFor = this.spec?.action.waitingFor;
      const avatar = waitingFor ? this.makeWaitingAvatar(waitingFor) : null;
      const avatarWidth = avatar ? WAITING_AVATAR_DIAMETER + labelGap : 0;
      const label = promptText(waitingFor ? "WAITING FOR" : "WAITING FOR OTHERS", 11, color, {
        weight: "600",
        letterSpacing: 1.54,
        width: Math.max(1, width - hourglassWidth - labelGap - avatarWidth),
      });
      label.anchor.set(0, 0.5);
      label.alpha = 0.9;
      const groupWidth = hourglassWidth + labelGap + label.width + avatarWidth;
      const groupX = Math.max(0, (width - groupWidth) / 2);
      hourglass.container.position.set(groupX + hourglassWidth / 2, height / 2);
      label.position.set(groupX + hourglassWidth + labelGap, height / 2);
      container.addChild(hourglass.container, label);
      if (avatar) {
        avatar.position.set(
          label.x + label.width + labelGap + WAITING_AVATAR_DIAMETER / 2,
          height / 2,
        );
        container.addChild(avatar);
      }
    }
    this.startWaitingAnimation(hourglass);
    return { container, width, height };
  }

  private makeWaitingAvatar(player: WaitingForPlayer): Container {
    const gt = this.theme.gameTheme;
    const radius = WAITING_AVATAR_DIAMETER / 2;
    const avatar = new Container();
    avatar.eventMode = "static";
    avatar.hitArea = new Rectangle(
      -radius - WAITING_AVATAR_RING,
      -radius - WAITING_AVATAR_RING,
      WAITING_AVATAR_DIAMETER + WAITING_AVATAR_RING * 2,
      WAITING_AVATAR_DIAMETER + WAITING_AVATAR_RING * 2,
    );
    avatar.accessibleTitle = player.name;
    const ring = new Graphics()
      .circle(0, 0, radius + WAITING_AVATAR_RING)
      .fill({ color: hexToNum(player.color) });
    const face = new Graphics()
      .circle(0, 0, radius)
      .fill({ color: hexToNum(gt.phaseStrip.background) });
    const initials = new Text({
      text: getInitials(player.name),
      style: new TextStyle({
        fontFamily: UI_FONT_FAMILY,
        fontSize: Math.max(9, getUiFontFloor("meta")),
        fontWeight: "800",
        fill: hexToNum(gt.textOnTinted),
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
      const cover = WAITING_AVATAR_DIAMETER / Math.min(texture.width, texture.height);
      photo.texture = texture;
      photo.width = texture.width * cover;
      photo.height = texture.height * cover;
      photo.visible = photoMask.visible = true;
      initials.visible = false;
    };
    if (player.avatarUrl) {
      const cached = cachedAvatarTexture(player.avatarUrl);
      if (cached) showPhoto(cached);
      else
        void loadAvatarTexture(player.avatarUrl)
          .then((texture) => {
            if (avatar.destroyed) return;
            showPhoto(texture);
            this.callbacks.onRenderRequested?.();
          })
          .catch(() => {});
    }
    const tooltipLabel = promptText(player.name, 11, this.theme.appTheme["popover-foreground"], {
      weight: "600",
    });
    tooltipLabel.anchor.set(0.5);
    const tooltipWidth = tooltipLabel.width + 16;
    const tooltipHeight = Math.max(20, tooltipLabel.height + 8);
    const tooltip = new Container();
    tooltip.eventMode = "none";
    tooltip.visible = false;
    tooltip.addChild(
      new Graphics()
        .roundRect(-tooltipWidth / 2, -tooltipHeight / 2, tooltipWidth, tooltipHeight, 4)
        .fill({ color: hexToNum(this.theme.appTheme.popover) }),
      tooltipLabel,
    );
    tooltip.position.set(0, -radius - WAITING_AVATAR_RING - 6 - tooltipHeight / 2);
    for (const child of [ring, face, initials, photo, photoMask]) child.eventMode = "none";
    avatar.addChild(ring, face, initials, photoMask, photo, tooltip);
    const setHovered = (hovered: boolean) => {
      tooltip.visible = hovered;
      this.callbacks.onRenderRequested?.();
    };
    avatar.on("pointerover", () => setHovered(true));
    avatar.on("pointerout", () => setHovered(false));
    return avatar;
  }

  private makeWaitingHourglass(color: string): WaitingHourglassVisual {
    const colorValue = hexToNum(color);
    const container = new Container();
    container.eventMode = "none";
    const topSand = new Graphics()
      .moveTo(-5.45, -7)
      .quadraticCurveTo(-5.7, -7, -5.7, -6.75)
      .bezierCurveTo(-5.2, -5.2, -1.65, -1.3, -1.25, 0)
      .lineTo(1.25, 0)
      .bezierCurveTo(1.65, -1.3, 5.2, -5.2, 5.7, -6.75)
      .quadraticCurveTo(5.7, -7, 5.45, -7)
      .closePath()
      .fill({ color: colorValue, alpha: 0.92 });
    topSand.position.y = -1;
    const bottomSand = new Graphics()
      .moveTo(-5.45, 0)
      .quadraticCurveTo(-5.7, 0, -5.7, -0.25)
      .bezierCurveTo(-5.2, -1.8, -1.65, -5.7, -1.25, -7)
      .lineTo(1.25, -7)
      .bezierCurveTo(1.65, -5.7, 5.2, -1.8, 5.7, -0.25)
      .quadraticCurveTo(5.7, 0, 5.45, 0)
      .closePath()
      .fill({ color: colorValue, alpha: 0.92 });
    bottomSand.position.y = 8;
    const stream = new Graphics()
      .roundRect(-0.7, -1, 1.4, 9, 0.7)
      .fill({ color: colorValue, alpha: 0.92 });
    const glass = new Graphics()
      .moveTo(-7.1, -9)
      .bezierCurveTo(-7, -4.7, -2.35, -2.3, -1.5, 0)
      .bezierCurveTo(-2.35, 2.3, -7, 4.7, -7.1, 9)
      .moveTo(7.1, -9)
      .bezierCurveTo(7, -4.7, 2.35, -2.3, 1.5, 0)
      .bezierCurveTo(2.35, 2.3, 7, 4.7, 7.1, 9)
      .stroke({ color: colorValue, width: 1.2, alpha: 0.58, cap: "round" });
    const frame = new Graphics()
      .roundRect(-9.6, -10.7, 19.2, 2.6, 1.3)
      .roundRect(-9.6, 8.1, 19.2, 2.6, 1.3)
      .fill({ color: colorValue, alpha: 0.92 });
    container.addChild(topSand, bottomSand, stream, glass, frame);
    return { container, topSand, bottomSand, stream };
  }

  private startWaitingAnimation(hourglass: WaitingHourglassVisual): void {
    const enabled = animationsEnabled();
    hourglass.container.rotation = 0;
    hourglass.container.scale.set(1);
    hourglass.topSand.scale.y = 1;
    hourglass.bottomSand.scale.y = 0.04;
    hourglass.bottomSand.alpha = 0.22;
    hourglass.stream.scale.y = 0.1;
    hourglass.stream.alpha = 0;
    const timeline = gsap.timeline({ paused: !enabled, repeat: -1, repeatDelay: 0.35 });
    timeline
      .to(hourglass.stream, { alpha: 0.92, duration: 0.12, ease: "power2.out" }, 0.12)
      .to(hourglass.stream.scale, { y: 1, duration: 0.18, ease: "power2.out" }, 0.12)
      .to(hourglass.topSand.scale, { y: 0.08, duration: 1.35, ease: "power1.in" }, 0.18)
      .to(hourglass.bottomSand, { alpha: 0.92, duration: 0.3, ease: "sine.out" }, 0.18)
      .to(hourglass.bottomSand.scale, { y: 1, duration: 1.35, ease: "power1.out" }, 0.18)
      .to(hourglass.stream, { alpha: 0, duration: 0.18, ease: "power2.in" }, 1.38)
      .to(hourglass.container.scale, { x: 1.06, y: 0.9, duration: 0.1, ease: "power2.in" }, 1.73)
      .to(hourglass.container, { rotation: Math.PI, duration: 0.44, ease: "power3.inOut" }, 1.81)
      .to(hourglass.container.scale, { x: 1, y: 1, duration: 0.2, ease: "back.out(1.8)" }, 2.08);
    this.waitingTimeline = timeline;
    this.waitingAnimationActive = enabled;
  }

  private stopWaitingAnimation(): void {
    this.waitingTimeline?.kill();
    this.waitingTimeline = null;
    this.waitingAnimationActive = false;
  }

  private buildPromptLabelView(
    availableWidth: number,
    minimal: boolean,
    touch: boolean,
    disabled: boolean,
  ): ActionViewLayout {
    const action = this.spec!.action;
    const input = this.spec!.currentPrompt?.input;
    const label =
      input?.type === "chooseBoardTargets"
        ? input.presentation.title
        : action.promptType === "chooseBoardTargets"
          ? "Choose a target"
          : action.promptType === "scry"
            ? "Scry"
            : action.promptType === "chooseCards"
              ? "Choose cards"
              : "Waiting...";
    const container = new Container();
    const sourceCard = this.promptSourceCard();
    const source = sourceCard ? this.makeActionCardThumbnail(sourceCard) : null;
    const completion = action.onCompleteTargets
      ? this.makeActionButton(
          action.targetCompletionLabel ?? "Done",
          action.targetCompletionKind === "cancel" ? "lucide-ban" : "lucide-check",
          action.onCompleteTargets,
          action.targetCompletionKind === "cancel" ? "cancel" : "priority",
          disabled,
          minimal,
          touch,
        )
      : null;
    const sourceWidth = !minimal && source ? ACTION_CARD_SIZE.width + ACTION_CARD_GAP : 0;
    const rowWidth = Math.max(1, availableWidth - sourceWidth);
    const stackCompletion = !!completion && rowWidth < 110 + completion.buttonWidth + 6;
    const stripWidth = Math.min(
      minimal ? 208 : rowWidth,
      Math.max(44, rowWidth - (!stackCompletion && completion ? completion.buttonWidth + 6 : 0)),
    );
    const strip = new Container();
    const foreground = minimal
      ? this.theme.gameTheme.textOnTinted
      : this.theme.appTheme["card-foreground"];
    const text = promptRichText(label, 12, foreground, Math.max(1, stripWidth - 38), {
      weight: "600",
      align: "center",
      letterSpacing: 0.3,
    });
    const stripHeight = Math.max(36, getUiControlFloor(), text.height + 12);
    const stripBackground = new Graphics()
      .roundRect(0, 0, stripWidth, stripHeight, ACTION_CONTROL_RADIUS)
      .fill({ color: hexToNum(foreground), alpha: 0.05 })
      .stroke({
        color: hexToNum(foreground),
        width: 1,
        alpha: 0.2,
      });
    const crosshair = this.makeIcon("lucide-crosshair", 14, foreground);
    crosshair.position.set(14, stripHeight / 2);
    crosshair.alpha = 0.8;
    this.actionPulseNodes.push({ node: crosshair, maxAlpha: 0.8 });
    text.position.set(32, (stripHeight - text.height) / 2);
    text.alpha = 0.8;
    strip.addChild(stripBackground, crosshair, text);
    if (minimal) {
      let y = 0;
      if (source) {
        source.position.set(
          (Math.max(
            stripWidth,
            completion && !stackCompletion
              ? stripWidth + completion.buttonWidth + 6
              : (completion?.buttonWidth ?? 0),
          ) -
            ACTION_CARD_SIZE.width) /
            2,
          0,
        );
        container.addChild(source);
        y = ACTION_CARD_SIZE.height + ACTION_CARD_GAP;
      }
      strip.position.set(0, y);
      container.addChild(strip);
      let width = stripWidth;
      if (completion) {
        completion.position.set(
          stackCompletion ? 0 : stripWidth + 6,
          y + (stackCompletion ? stripHeight + 8 : 0),
        );
        container.addChild(completion);
        width = stackCompletion
          ? Math.max(width, completion.buttonWidth)
          : width + 6 + completion.buttonWidth;
      }
      return {
        container,
        width,
        height:
          y +
          (stackCompletion && completion
            ? stripHeight + 8 + completion.buttonHeight
            : Math.max(stripHeight, completion?.buttonHeight ?? 0)),
      };
    }
    let x = 0;
    if (source) {
      source.position.set(0, 0);
      container.addChild(source);
      x = ACTION_CARD_SIZE.width + ACTION_CARD_GAP;
    }
    const actionRowY = source ? Math.max(0, (ACTION_CARD_SIZE.height - stripHeight) / 2) : 0;
    strip.position.set(x, actionRowY);
    container.addChild(strip);
    x += stripWidth;
    if (completion) {
      completion.position.set(
        stackCompletion ? sourceWidth : x + 6,
        actionRowY + (stackCompletion ? stripHeight + 8 : 0),
      );
      container.addChild(completion);
      x = stackCompletion
        ? sourceWidth + Math.max(stripWidth, completion.buttonWidth)
        : x + 6 + completion.buttonWidth;
    }
    return {
      container,
      width: x,
      height: Math.max(
        source ? ACTION_CARD_SIZE.height : 0,
        actionRowY + stripHeight,
        completion ? completion.y + completion.buttonHeight : 0,
      ),
    };
  }

  private buildPayManaView(
    availableWidth: number,
    minimal: boolean,
    touch: boolean,
    disabled: boolean,
  ): ActionViewLayout {
    const action = this.spec!.action;
    const info = action.payManaCostInfo;
    const container = new Container();
    const buttons = [
      this.makeActionButton(
        info?.canConfirmFromPool ? "Confirm" : "Auto",
        info?.canConfirmFromPool ? "lucide-check" : "lucide-wand-sparkles",
        info?.canConfirmFromPool ? action.onPayManaCost : action.onAutoManaCost,
        "priority",
        disabled,
        minimal,
        touch,
      ),
    ];
    if (info?.delveAvailable && info.onOpenDelve) {
      buttons.push(
        this.makeActionButton(
          "Delve",
          "exile",
          info.onOpenDelve,
          "defenseAction",
          disabled,
          minimal,
          touch,
        ),
      );
    }
    if (info?.lifeToPay != null && info.onPayLife) {
      buttons.push(
        this.makeActionButton(
          `${info.lifeToPay} Life`,
          "lucide-heart-crack",
          info.onPayLife,
          "attackAction",
          disabled,
          minimal,
          touch,
        ),
      );
    }
    if (info?.cancellable) {
      buttons.push(
        this.makeActionButton(
          "Cancel",
          "lucide-ban",
          action.onCancelManaCost,
          "cancel",
          disabled,
          minimal,
          touch,
        ),
      );
    }
    const rows = this.layoutWrappedActionButtons(
      buttons,
      minimal ? this.viewportWidth - 24 : availableWidth,
      12,
    );
    rows.container.position.set(minimal ? 0 : Math.max(0, (availableWidth - rows.width) / 2), 0);
    container.addChild(rows.container);
    return {
      container,
      width: minimal ? rows.width : availableWidth,
      height: rows.height,
    };
  }

  private buildMulliganPutBackView(
    availableWidth: number,
    minimal: boolean,
    touch: boolean,
    disabled: boolean,
  ): ActionViewLayout {
    const action = this.spec!.action;
    const selected = action.mulliganSelectedCount ?? 0;
    const count = action.mulliganPutBackCount ?? 0;
    const canConfirm = !disabled && selected === count;
    if (minimal) {
      const label = promptText(
        `${selected}/${count} selected`,
        10,
        this.theme.appTheme["muted-foreground"],
        {
          weight: "600",
          letterSpacing: 0.8,
        },
      );
      label.anchor.set(0, 0.5);
      const button = this.makeActionButton(
        "Confirm",
        "lucide-check",
        action.onMulliganPutBackConfirm,
        "primary",
        !canConfirm,
        true,
        touch,
      );
      label.position.set(0, button.buttonHeight / 2);
      button.position.set(label.width + 6, 0);
      const container = new Container();
      container.addChild(label, button);
      return {
        container,
        width: label.width + 6 + button.buttonWidth,
        height: button.buttonHeight,
      };
    }
    const width = Math.max(120, availableWidth * 0.6);
    const container = new Container();
    const label = promptText(
      `SELECTED ${selected} OF ${count} · LIBRARY BOTTOM`,
      10,
      canConfirm ? this.theme.appTheme.foreground : this.theme.appTheme["muted-foreground"],
      {
        weight: "600",
        width,
        letterSpacing: 0.8,
      },
    );
    label.anchor.set(0.5, 0);
    label.position.set(width / 2, 0);
    const button = this.makeButton("CONFIRM", action.onMulliganPutBackConfirm, {
      flat: true,
      radius: ACTION_CONTROL_RADIUS,
      disabled: !canConfirm,
      width,
      height: 36,
      icon: "lucide-check",
      iconSize: 14,
      fontSize: 14,
      fontWeight: "900",
      letterSpacing: 1.12,
    });
    button.position.set(0, label.height + 6);
    container.addChild(label, button);
    return { container, width, height: label.height + 6 + button.buttonHeight };
  }

  private makePriorityBadge(): Container {
    const r = PRIORITY_BADGE_RADIUS;
    const base = hexToNum(this.theme.appTheme.primary);
    const ink = hexToNum(this.theme.appTheme["primary-foreground"]);
    const badge = new Graphics()
      .circle(0, 0, r)
      .fill({ color: base })
      .stroke({ color: ink, width: 3, alignment: 0 })
      .roundRect(-3.5, -r * 0.62, 7, r * 0.8, 3.5)
      .fill({ color: ink })
      .circle(0, r * 0.52, 4)
      .fill({ color: ink });
    const container = new Container();
    container.eventMode = "none";
    container.addChild(badge);
    return container;
  }

  private actionSurfaceColor(): number {
    const baseCard = hexToNum(this.theme.appTheme.card);
    return this.ambientColor == null ? baseCard : mixNum(baseCard, this.ambientColor, 0.35);
  }

  private makeActionPanelSurface(
    width: number,
    height: number,
    radius: number,
    squareBottom: boolean,
    outlined = true,
  ): Container {
    const card = this.actionSurfaceColor();
    const surface = new Graphics().roundRect(0, 0, width, height, radius).fill({ color: card });
    if (squareBottom) surface.rect(0, height - radius, width, radius).fill({ color: card });
    if (outlined && squareBottom) {
      surface
        .moveTo(0, height)
        .lineTo(0, radius)
        .quadraticCurveTo(0, 0, radius, 0)
        .lineTo(width - radius, 0)
        .quadraticCurveTo(width, 0, width, radius)
        .lineTo(width, height)
        .stroke({ color: hexToNum(this.theme.appTheme.border), width: 1, alpha: 0.35 });
    } else if (outlined) {
      surface
        .roundRect(0, 0, width, height, radius)
        .stroke({ color: hexToNum(this.theme.appTheme.border), width: 1, alpha: 0.35 });
    }
    surface.eventMode = "none";
    return surface;
  }

  private makeCompactActionControls(
    includePhase: boolean,
    showPriorityMode: boolean,
    disabled: boolean,
  ): ActionViewLayout {
    const phase = includePhase ? this.makeCompactPhaseButton() : null;
    const menu = this.makeActionMenuButton(true);
    const priorityMode = showPriorityMode ? this.makePriorityModePill(disabled, true) : null;
    const utility = new Container();
    if (priorityMode) {
      utility.addChild(priorityMode);
      menu.container.position.set(priorityMode.buttonWidth, 0);
    }
    utility.addChild(menu.container);
    const utilities: ActionViewLayout = {
      container: utility,
      width: menu.width + (priorityMode?.buttonWidth ?? 0),
      height: Math.max(menu.height, priorityMode?.buttonHeight ?? 0),
    };
    const controlViews = phase
      ? this.leftHanded
        ? [phase, utilities]
        : [utilities, phase]
      : [utilities];
    const height = controlViews.reduce(
      (controlHeight, control) => Math.max(controlHeight, control.height),
      0,
    );
    const container = new Container();
    let width = 0;
    for (const control of controlViews) {
      control.container.position.set(width, (height - control.height) / 2);
      container.addChild(control.container);
      width += control.width + 4;
    }
    return {
      container,
      width: Math.max(0, width - 4),
      height,
    };
  }

  private makeCompactPhaseButton(): ActionViewLayout | null {
    const action = this.spec!.action;
    const control = action.compactPhaseControl;
    if (!control) return null;
    const label = PHASES.find((phase) => phase.id === action.step)?.short ?? action.step;
    const text = promptText(
      label,
      10,
      readableTextColor(
        this.theme.gameTheme.phaseStrip.background,
        this.theme.gameTheme.canvas.shadow,
        this.theme.gameTheme.textOnTinted,
      ),
      { weight: "800", role: "label" },
    );
    const width = Math.max(
      COMPACT_PHASE_PILL_MIN_WIDTH,
      Math.ceil(text.width) + COMPACT_PHASE_PILL_PADDING_X * 2,
    );
    const pillHeight = Math.max(COMPACT_PHASE_PILL_HEIGHT, text.height + 4);
    const touchHeight = Math.max(48, getUiControlFloor(), pillHeight + 8);
    const pillY = (touchHeight - pillHeight) / 2;
    const background = new Graphics()
      .roundRect(0, pillY, width, pillHeight, pillHeight / 2)
      .fill({ color: hexToNum(this.theme.gameTheme.phaseStrip.background) })
      .roundRect(0, pillY, width, pillHeight, pillHeight / 2)
      .stroke({ color: hexToNum(control.color), width: 2, alignment: 0.5 });
    text.anchor.set(0.5);
    text.position.set(width / 2, touchHeight / 2);
    const button = new Container();
    button.addChild(background, text);
    if (control.pulse && animationsEnabled()) {
      if (!this.phasePulseFired) {
        this.phasePulseFired = true;
        const ring = new Graphics()
          .roundRect(-4, pillY - 4, width + 8, pillHeight + 8, (pillHeight + 8) / 2)
          .stroke({ color: hexToNum(control.color), width: 2, alignment: 0.5 });
        ring.eventMode = "none";
        button.addChild(ring);
        gsap.fromTo(
          ring,
          { alpha: 0.95 },
          {
            alpha: 0,
            duration: 1.1,
            ease: "sine.out",
            onComplete: () => ring.destroy(),
          },
        );
      }
    } else {
      this.phasePulseFired = false;
    }
    button.eventMode = "static";
    button.cursor = "pointer";
    button.hitArea = new Rectangle(0, 0, width, touchHeight);
    button.accessible = true;
    button.accessibleTitle = "Open phase stops";
    button.tabIndex = 0;
    const setPressed = (pressed: boolean) => {
      background.alpha = pressed ? 0.82 : 1;
      text.scale.set(pressed ? 0.96 : 1);
    };
    button.on("pointerdown", (event: FederatedPointerEvent) => {
      event.stopPropagation();
      setPressed(true);
    });
    button.on("pointerup", () => setPressed(false));
    button.on("pointerupoutside", () => setPressed(false));
    button.on("pointercancel", () => setPressed(false));
    button.on("pointerout", () => setPressed(false));
    button.on("pointertap", control.onOpen);
    return {
      container: button,
      width,
      height: touchHeight,
    };
  }

  private makeActionMenuButton(minimal: boolean): ActionViewLayout {
    const size = Math.max(minimal ? 44 : 18, getUiControlFloor());
    const button = new Container();
    const icon = this.makeIcon(
      "lucide-settings",
      ACTION_MENU_ICON_SIZE,
      minimal ? this.theme.gameTheme.textOnTinted : this.theme.appTheme["card-foreground"],
    );
    icon.position.set(size / 2, size / 2);
    button.addChild(icon);
    button.eventMode = "static";
    button.cursor = "pointer";
    button.hitArea = new Rectangle(0, 0, size, size);
    button.on("pointerover", () => {
      icon.alpha = 0.75;
    });
    button.on("pointerout", () => {
      icon.alpha = 1;
    });
    button.on("focusin", () => {
      icon.alpha = 0.75;
    });
    button.on("focusout", () => {
      icon.alpha = 1;
    });
    button.accessible = true;
    button.accessibleTitle = "Open game menu";
    button.tabIndex = 0;
    let activatedPointerId: number | null = null;
    button.on("pointerdown", (event: FederatedPointerEvent) => {
      activatedPointerId = event.pointerId;
      event.stopPropagation();
      this.spec!.action.onToggleBoardMenu();
    });
    button.on("pointertap", (event: FederatedPointerEvent) => {
      if (activatedPointerId === event.pointerId) return;
      this.spec!.action.onToggleBoardMenu();
    });
    return { container: button, width: size, height: size };
  }

  private makeActionContextButton(): PromptButton {
    const open = this.actionContextOpen;
    return this.makeButton(
      "PROMPT INFO",
      () => {
        this.actionContextOpen = !this.actionContextOpen;
        this.rebuild();
      },
      {
        title: open ? "Hide prompt details" : "Show prompt details",
        icon: "lucide-info",
        iconSize: 14,
        labelPlacement: "hidden",
        flat: true,
        foreground: open ? this.theme.appTheme.foreground : this.theme.appTheme["muted-foreground"],
        backgroundColor: this.theme.appTheme.foreground,
        backgroundAlpha: 0,
        hoverBackgroundAlpha: 0.08,
        width: 20,
        height: 20,
        paddingX: 3,
      },
    );
  }

  private actionContextLines(): string[] {
    const action = this.spec!.action;
    const promptType = promptTypeForView(action.promptType, action.promptActionOverride);
    const lines = getPromptContextLines(promptType, {
      mulliganCount: action.mulliganCount,
      attackError: action.attackError,
      mustAttackHint: action.mustAttackHint,
      blockRestrictionHint: action.blockRestrictionHint,
      payManaCostInfo: action.payManaCostInfo,
      mulliganPutBackCount: action.mulliganPutBackCount,
      mulliganSelectedCount: action.mulliganSelectedCount,
    });
    const info = action.payManaCostInfo;
    if (promptType === "payManaCost" && info) {
      const manaInPool = Object.values(info.manaPool).reduce((total, amount) => total + amount, 0);
      lines.push(
        info.canConfirmFromPool
          ? `PAYMENT READY · ${manaInPool} MANA IN POOL`
          : manaInPool > 0
            ? `${manaInPool} MANA IN POOL · CHOOSE PAYMENT`
            : "CHOOSE HOW TO PAY",
      );
    }
    return lines;
  }

  private hasActionCombatInfo(): boolean {
    const action = this.spec!.action;
    if (action.combatPairings.length > 0) return true;
    const isAttackDecl = action.promptType === "chooseAttackers";
    const isBlockDecl = action.promptType === "chooseBlockers";
    const activeAttackers = isAttackDecl ? action.pendingAttackers : action.attackerIds;
    const sample =
      useGameDevStore.getState().gameStateOverrides.forceCombatSummary &&
      activeAttackers.length === 0;
    return (isAttackDecl || isBlockDecl || sample) && (activeAttackers.length > 0 || sample);
  }

  private makePriorityModePill(disabled: boolean, minimal = false): PromptButton {
    const state = usePromptPreferencesStore.getState();
    const combo = resolveCombo("toggle-priority-mode", useKeybindingsStore.getState().overrides);
    const fullControl = state.fullControl;
    const hint = combo ? ` (${formatCombo(combo)})` : "";
    const iconOnly = !minimal && getUiControlHeight() >= 44;
    const button = this.makeButton(
      minimal ? (fullControl ? "FULL" : "AUTO") : fullControl ? "FULL CTRL" : "AUTOPASS",
      () => {
        const next = !usePromptPreferencesStore.getState().fullControl;
        usePromptPreferencesStore.getState().setFullControl(next);
      },
      {
        title: fullControl
          ? `Full control — you stop at every priority window${hint}`
          : `Autopass: dead priority windows pass automatically${hint}`,
        icon: fullControl ? "lucide-hand" : "lucide-zap",
        iconSize: iconOnly ? 20 : minimal ? 16 : 12,
        labelPlacement: iconOnly ? "hidden" : minimal ? "stacked" : undefined,
        tooltip: iconOnly,
        outline: true,
        foreground: fullControl
          ? this.theme.appTheme["selection-foreground"]
          : minimal
            ? this.theme.gameTheme.textOnTinted
            : this.theme.appTheme["accent-foreground"],
        backgroundColor: fullControl
          ? this.theme.appTheme.selection
          : minimal
            ? this.theme.gameTheme.textOnTinted
            : this.theme.appTheme.accent,
        backgroundAlpha: fullControl ? 0.95 : minimal ? 0 : 0.5,
        borderColor: fullControl
          ? this.theme.appTheme["selection-border"]
          : this.theme.appTheme.border,
        hoverBackgroundAlpha: fullControl ? 1 : minimal ? 0.1 : 0.95,
        hoverBorderAlpha: 1,
        pressOffsetY: 1,
        borderAlpha: minimal && !fullControl ? 0 : 0.8,
        disabled,
        width: iconOnly ? getUiControlHeight() : minimal ? 64 : fullControl ? 88 : 86,
        height: minimal ? 44 : 22,
        paddingX: 8,
        fontSize: minimal ? 8 : 9,
        fontWeight: "700",
        letterSpacing: minimal ? 0.4 : 1.08,
      },
    );
    if (minimal) {
      button.on("pointerdown", (event: FederatedPointerEvent) => event.stopPropagation());
    }
    return button;
  }

  private layoutWrappedActionButtons(
    buttons: PromptButton[],
    maxWidth: number,
    gap: number,
  ): ActionViewLayout {
    const container = new Container();
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    let width = 0;
    for (const button of buttons) {
      if (x > 0 && x + button.buttonWidth > maxWidth) {
        x = 0;
        y += rowHeight + gap;
        rowHeight = 0;
      }
      button.position.set(x, y);
      container.addChild(button);
      x += button.buttonWidth + gap;
      width = Math.max(width, Math.min(maxWidth, x - gap));
      rowHeight = Math.max(rowHeight, button.buttonHeight);
    }
    return { container, width, height: y + rowHeight };
  }

  private makeActionCardThumbnail(card: CardDto): Container {
    const container = new Container();
    const sprite = new CardSprite(card, "hand");
    sprite.onVisualChange = this.callbacks.onRenderRequested;
    sprite.setHandRulesView(
      usePreferencesStore.getState().promptCardStyle === "rules" && !isRealisticOnlyCard(card),
    );
    const place = () => {
      sprite.scale.set(1);
      const scale = Math.min(
        ACTION_CARD_SIZE.width / sprite.width,
        ACTION_CARD_SIZE.height / sprite.height,
      );
      sprite.scale.set(scale);
      sprite.setHandRulesScale(scale);
      sprite.position.set(sprite.pivot.x * scale, sprite.pivot.y * scale);
    };
    sprite.onReorient = place;
    place();
    sprite.eventMode = "none";
    container.addChild(sprite);
    container.hitArea = new Rectangle(0, 0, ACTION_CARD_SIZE.width, ACTION_CARD_SIZE.height);
    container.eventMode = "static";
    container.cursor = "pointer";
    this.bindPromptCardLongPress(container, card, sprite, true);
    return container;
  }

  private addAutopassFill(
    button: PromptButton,
    width: number,
    height: number,
    radius: number,
    color: string,
  ): void {
    const progress = 1 - this.autopassRemainingMs! / this.autopassTotalMs;
    const fill = new Graphics()
      .roundRect(0, 0, width, height, radius)
      .fill({ color: hexToNum(color), alpha: 0.25 });
    fill.scale.x = progress;
    fill.eventMode = "none";
    button.addProgressFill(fill);
    this.autopassFill = fill;
  }

  private updateEndTurnModifiers(event: KeyboardEvent | PointerEvent): void {
    const mask =
      (event.metaKey ? 8 : 0) |
      (event.ctrlKey ? 4 : 0) |
      (event.altKey ? 2 : 0) |
      (event.shiftKey ? 1 : 0);
    if (mask === this.lastModifierMask) return;
    this.lastModifierMask = mask;
    const combo = resolveCombo("pass-end-of-turn", useKeybindingsStore.getState().overrides);
    if (!combo) {
      this.setEndTurnModifiersHeld(false);
      return;
    }
    const normalized = normalizeCombo(combo);
    const hasModifier =
      !!normalized.meta || !!normalized.ctrl || !!normalized.alt || !!normalized.shift;
    const held =
      hasModifier &&
      (!normalized.meta || event.metaKey) &&
      (!normalized.ctrl || event.ctrlKey) &&
      (!normalized.alt || event.altKey) &&
      (!normalized.shift || event.shiftKey);
    this.setEndTurnModifiersHeld(held);
  }

  private setEndTurnModifiersHeld(held: boolean): void {
    if (held === this.endTurnModifiersHeld) return;
    this.endTurnModifiersHeld = held;
    if (this.spec?.action.promptType === "chooseAction") this.rebuild();
  }

  private resetAutopassState(): void {
    this.autopassRemainingMs = null;
    this.autopassTotalMs = 0;
    if (!isAutopassWindow(this.spec)) return;
    this.autopassTotalMs =
      AUTOPASS_DELAY_MIN_MS + Math.random() * (AUTOPASS_DELAY_MAX_MS - AUTOPASS_DELAY_MIN_MS);
    this.autopassRemainingMs = this.autopassTotalMs;
  }

  private bumpActionPanel(endTurn = false): void {
    if (
      !this.spec ||
      this.spec.action.isWaitingForResponse ||
      this.spec.action.isWaitingForOthers ||
      !animationsEnabled()
    )
      return;
    this.actionFeedbackEndTurn = endTurn;
    gsap.fromTo(
      this.actionFeedback,
      { press: 1 },
      {
        press: 0,
        duration: 0.28,
        ease: "power2.out",
        overwrite: "auto",
      },
    );
    this.syncActionFeedback(performance.now());
  }

  private syncActionFeedback(elapsed: number): void {
    if (!animationsEnabled()) {
      gsap.killTweensOf(this.actionFeedback);
      this.actionFeedback.press = 0;
    }
    this.actionGlow?.update(elapsed);
    const buttons = this.priorityButtons;
    if (!buttons) return;
    buttons.pass.setPressFeedback(
      this.actionFeedbackEndTurn && buttons.end ? 0 : this.actionFeedback.press,
    );
    buttons.end?.setPressFeedback(this.actionFeedbackEndTurn ? this.actionFeedback.press : 0);
  }

  private buildActionCombatInfo(availableWidth: number): ActionViewLayout | null {
    const action = this.spec!.action;
    const container = new Container();
    const destructive = this.theme.appTheme.destructive;
    const muted = this.theme.appTheme["muted-foreground"];
    let y = 0;
    let visible = false;
    for (const pairing of action.combatPairings) {
      visible = true;
      const attacker = promptText(pairing.attacker, 12, this.theme.appTheme.foreground, {
        weight: "600",
        width: availableWidth - 16,
      });
      const defender = promptText(
        `${pairing.attacker === "You" ? "attack" : "attacks"} ${pairing.defender}${pairing.count > 1 ? ` ×${pairing.count}` : ""}`,
        12,
        destructive,
        { weight: "600", width: availableWidth - 16 },
      );
      const height = attacker.height + defender.height + 20;
      const background = new Graphics()
        .roundRect(0, y, availableWidth, height, ACTION_CONTROL_RADIUS)
        .fill({ color: hexToNum(destructive), alpha: 0.1 });
      attacker.position.set(8, y + 8);
      defender.position.set(8, attacker.y + attacker.height + 4);
      container.addChild(background, attacker, defender);
      y += height + 8;
    }
    const isAttackDecl = action.promptType === "chooseAttackers";
    const isBlockDecl = action.promptType === "chooseBlockers";
    const activeAttackers = isAttackDecl ? action.pendingAttackers : action.attackerIds;
    const sample =
      useGameDevStore.getState().gameStateOverrides.forceCombatSummary &&
      activeAttackers.length === 0;
    if ((isAttackDecl || isBlockDecl || sample) && (activeAttackers.length > 0 || sample)) {
      visible = true;
      const summary = summarizeCombat(activeAttackers, action.blockAssignments, action.resolveCard);
      const attackerCount = sample ? 3 : summary.attackerCount;
      const blockedCount = sample ? 1 : summary.blockedCount;
      const unblockedCount = attackerCount - blockedCount;
      const incomingDamage = sample ? 7 : summary.estimatedDamage;
      const firstStrike = sample || summary.firstStrike;
      const lethal =
        sample ||
        (isBlockDecl &&
          action.combatDefenderLife != null &&
          incomingDamage >= action.combatDefenderLife);
      const showIncoming = isBlockDecl || sample;
      const details = [
        promptText(
          `${attackerCount} ${attackerCount === 1 ? "attacker" : "attackers"}`,
          12,
          this.theme.appTheme.foreground,
          {
            weight: "600",
            width: availableWidth - 32,
          },
        ),
        ...(showIncoming
          ? [
              promptText(`${blockedCount} blocked · ${unblockedCount} open`, 12, muted, {
                width: availableWidth - 32,
              }),
            ]
          : []),
        promptText(
          `${showIncoming ? "Est." : "Open"} ${incomingDamage}${lethal ? " · LETHAL?" : ""}`,
          12,
          lethal ? destructive : this.theme.appTheme.foreground,
          {
            weight: lethal ? "700" : "600",
            width: availableWidth - 32,
          },
        ),
        ...(firstStrike
          ? [
              promptText("First or double strike", 12, this.theme.appTheme.warning, {
                weight: "500",
                width: availableWidth - 32,
              }),
            ]
          : []),
      ];
      const height = 16 + details.reduce((total, text) => total + text.height + 4, 0);
      const background = new Graphics()
        .roundRect(0, y, availableWidth, height, ACTION_CONTROL_RADIUS)
        .fill({ color: hexToNum(destructive), alpha: 0.1 })
        .stroke({ color: hexToNum(destructive), width: 1, alpha: 0.25 });
      const swords = this.makeIcon("lucide-swords", 14, destructive);
      swords.position.set(14, y + 18);
      container.addChild(background, swords);
      let textY = y + 8;
      for (const text of details) {
        text.position.set(24, textY);
        container.addChild(text);
        textY += text.height + 4;
      }
      y += height;
    }
    return visible ? { container, width: availableWidth, height: y } : null;
  }

  private renderActionContextPopover(
    panelX: number,
    panelY: number,
    panelWidth: number,
    titleValue: string,
  ): void {
    const lines = this.actionContextLines();
    const width = Math.min(this.viewportWidth - 16, 320, Math.max(240, panelX + panelWidth - 8));
    const popover = new Container();
    const title = promptText(titleValue.toUpperCase(), 11, this.theme.appTheme.foreground, {
      weight: "700",
      letterSpacing: 1.32,
      width: width - 24,
    });
    title.position.set(12, 8);
    title.alpha = 0.9;
    popover.addChild(title);
    let y = 8 + title.height + 6;
    if (
      promptTypeForView(this.spec!.action.promptType, this.spec!.action.promptActionOverride) ===
      "payManaCost"
    ) {
      const sourceCard = this.promptSourceCard();
      if (sourceCard) {
        const source = this.makeActionCardThumbnail(sourceCard);
        source.position.set((width - ACTION_CARD_SIZE.width) / 2, y);
        popover.addChild(source);
        y += ACTION_CARD_SIZE.height + 8;
      }
    }
    for (const line of lines) {
      const text = promptRichText(line, 11, this.theme.appTheme["muted-foreground"], width - 24, {
        role: "body",
      });
      text.position.set(12, y);
      popover.addChild(text);
      y += text.height + 4;
    }
    const combat = this.buildActionCombatInfo(width - 24);
    if (combat) {
      combat.container.position.set(12, y + 2);
      popover.addChild(combat.container);
      y += combat.height + 6;
    }
    const contentHeight = y + 4;
    const height = Math.min(contentHeight, this.viewportHeight * 0.55, Math.max(48, panelY - 16));
    const content = new Container();
    for (const child of [...popover.children]) content.addChild(child);
    popover.addChild(this.makeActionPanelSurface(width, height, 8, false), content);
    if (height < contentHeight) {
      const mask = new Graphics()
        .rect(0, 0, width, height)
        .fill({ color: hexToNum(this.theme.appTheme.foreground) });
      popover.addChild(mask);
      content.mask = mask;
      const scroll = (offset: number) => {
        content.y = Math.max(height - contentHeight, Math.min(0, offset));
        this.callbacks.onRenderRequested?.();
      };
      popover.on("wheel", (event) => {
        event.preventDefault();
        event.stopPropagation();
        scroll(content.y - event.deltaY * (event.deltaMode === 1 ? 16 : 1));
      });
      let pointerId: number | null = null;
      let startY = 0;
      let startOffset = 0;
      popover.on("pointerdown", (event: FederatedPointerEvent) => {
        if (event.pointerType !== "touch") return;
        pointerId = event.pointerId;
        startY = event.global.y;
        startOffset = content.y;
      });
      popover.on("globalpointermove", (event: FederatedPointerEvent) => {
        if (event.pointerId !== pointerId) return;
        scroll(startOffset + event.global.y - startY);
      });
      const finishScroll = () => {
        pointerId = null;
      };
      popover.on("pointerup", finishScroll);
      popover.on("pointerupoutside", finishScroll);
      popover.on("pointercancel", finishScroll);
    }
    popover.position.set(
      Math.max(8, panelX + panelWidth - width),
      Math.max(8, panelY - height - 8),
    );
    this.actionContextTop = popover.y;
    popover.eventMode = "static";
    popover.hitArea = new Rectangle(0, 0, width, height);
    popover.zIndex = 20;
    this.container.addChild(popover);
  }
  private cancelPointerDrag(event: FederatedPointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    this.cancelDrag();
    this.rebuild();
  }

  private handleEscape(event: KeyboardEvent): boolean {
    if (
      !this.spec ||
      (event.target instanceof HTMLElement &&
        event.target.closest(
          "input, textarea, select, [contenteditable]:not([contenteditable=false])",
        ))
    )
      return false;
    if (this.modalOpen) {
      if (this.selectionFilter) {
        this.applySelectionFilter("");
      } else if (this.selectionFilterFocused) {
        this.setSelectionFilterFocused(false);
      } else if (!this.spec.gameOver) {
        this.spec.onHideModal();
      }
      return true;
    }
    const action = this.spec.action;
    if (action.isWaitingForResponse || action.isWaitingForOthers) return false;
    if (actionViewKey(action) === "payManaCost") {
      if (action.payManaCostInfo?.cancellable) action.onCancelManaCost();
      return true;
    }
    if (action.targetCompletionKind === "cancel" && action.onCompleteTargets) {
      action.onCompleteTargets();
      return true;
    }
    return false;
  }

  private handleKey(event: KeyboardEvent): boolean | void {
    const modal = topModal();
    if (
      (modal && !modal.contains(this.app.canvas)) ||
      event.defaultPrevented ||
      event.isComposing ||
      event.key === "Escape"
    )
      return;
    if (!this.spec || !this.modalOpen) return;
    if (event.target === this.choiceSearchInput) return;
    const primaryActionKey = event.key === "Enter" || event.code === "Space";
    if (
      !this.selectionFilterFocused &&
      event.code !== "Space" &&
      this.handlePromptCardShortcut(event)
    )
      return;
    if (this.spec.gameOver && primaryActionKey && !event.repeat) {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("button, input, textarea, select, a, [contenteditable='true']")
      )
        return;
      event.preventDefault();
      if (!this.spec.gameOver.busy) this.spec.gameOver.onPlayAgain?.();
      return true;
    }
    const input = this.spec.currentPrompt?.input;
    const searchingCards = input?.type === "chooseCards" && input.cards.length > 1;
    if (
      ((input?.type === "chooseFromSelection" && input.options.length > 5) ||
        (searchingCards && this.selectionFilterFocused)) &&
      (event.key === "Backspace" ||
        (event.key.length === 1 &&
          (this.selectionFilterFocused || event.code !== "Space") &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey))
    ) {
      event.preventDefault();
      this.applySelectionFilter(
        event.key === "Backspace"
          ? this.selectionFilter.slice(0, -1)
          : `${this.selectionFilter}${event.key}`,
        true,
      );
      return;
    }
    if (!input) return;
    if (input.type === "chooseNumber" && input.max - input.min + 1 > 10) {
      const parsed = Number(this.numberBuffer);
      if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        event.preventDefault();
        this.numberValue = Math.max(input.min, (Number.isInteger(parsed) ? parsed : input.min) - 1);
        this.numberBuffer = String(this.numberValue);
        this.rebuild();
      } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        event.preventDefault();
        this.numberValue = Math.min(input.max, (Number.isInteger(parsed) ? parsed : input.min) + 1);
        this.numberBuffer = String(this.numberValue);
        this.rebuild();
      } else if (/^\d$/.test(event.key) || (event.key === "-" && input.min < 0)) {
        event.preventDefault();
        this.numberBuffer =
          event.key === "-"
            ? this.numberBuffer.startsWith("-")
              ? this.numberBuffer
              : `-${this.numberBuffer}`
            : this.numberBuffer === "0"
              ? event.key
              : `${this.numberBuffer}${event.key}`;
        this.rebuild();
      } else if (event.key === "Backspace") {
        event.preventDefault();
        this.numberBuffer = this.numberBuffer.slice(0, -1);
        this.rebuild();
      } else if (
        primaryActionKey &&
        !event.repeat &&
        this.numberBuffer !== "" &&
        this.numberBuffer !== "-" &&
        Number.isInteger(parsed) &&
        parsed >= input.min &&
        parsed <= input.max
      ) {
        event.preventDefault();
        this.spec.respond({ type: "numberDecision", chosenNumber: parsed });
        return true;
      }
      return;
    }
    if (!primaryActionKey || event.repeat) return;
    if (input.type === "chooseBoolean") {
      event.preventDefault();
      this.spec.respond({ type: "decision", value: true });
      return true;
    } else if (input.type === "revealCards") {
      event.preventDefault();
      this.spec.respond({ type: "revealCardsAcknowledged" });
      return true;
    } else if (input.type === "chooseCards") {
      const chosen = [...this.selectedIds];
      if (chosen.length >= input.min && chosen.length <= input.max) {
        event.preventDefault();
        this.spec.respond({ type: "chooseCardsDecision", chosenCardIds: chosen });
        return true;
      }
    } else if (input.type === "chooseColor") {
      const total = [...this.counts.values()].reduce((sum, value) => sum + value, 0);
      if (total === input.amount) {
        const chosenColors: Record<string, number> = {};
        for (const [color, count] of this.counts) {
          if (typeof color === "string" && count > 0) chosenColors[color] = count;
        }
        event.preventDefault();
        this.spec.respond({ type: "colorDecision", chosenColors });
        return true;
      }
    } else if (input.type === "chooseFromSelection") {
      const total = this.selectionTotal(input.options);
      if (total >= input.minTotal && total <= input.maxTotal) {
        event.preventDefault();
        const chosenIndices = [...this.counts.entries()]
          .sort(([left], [right]) => Number(left) - Number(right))
          .flatMap(([index, count]) => Array.from({ length: count }, () => Number(index)));
        this.spec.respond({ type: "selectionDecision", chosenIndices });
        return true;
      }
    } else if (input.type === "reorder") {
      event.preventDefault();
      this.spec.respond({ type: "reorderDecision", orderedIds: [...this.order] });
      return true;
    } else if (input.type === "scry") {
      if ((this.scryItems.pool ?? []).length === 0) {
        event.preventDefault();
        this.spec.respond({
          type: "scryDecision",
          zoneCardIds: input.zones.map((_, index) =>
            [...(this.scryItems[`zone-${index}`] ?? [])].reverse(),
          ),
        });
        return true;
      }
    } else if (input.type === "chooseDamageAssignmentOrder") {
      if (
        this.spec.damageOrder &&
        this.spec.damageOrder.order.length >= this.spec.damageOrder.blockerCards.length
      ) {
        event.preventDefault();
        this.spec.damageOrder.onConfirm();
        return true;
      }
    } else if (input.type === "diceRolled") {
      event.preventDefault();
      this.handleRollStagePress();
      return true;
    } else if (input.type === "chooseCombatDamageAssignment") {
      const assignees = [...input.blockerIds, ...(input.defenderId ? [input.defenderId] : [])];
      const remaining =
        input.totalDamage -
        Object.values(this.damageAssigned).reduce((sum, value) => sum + value, 0);
      if (remaining === 0 && this.damageAssignmentLegal(input)) {
        event.preventDefault();
        this.spec.respond({
          type: "combatDamageAssignmentDecision",
          assignments: assignees.map((assigneeId) => ({
            assigneeId,
            damage: this.damageAssigned[assigneeId] ?? 0,
          })),
        });
        return true;
      }
    }
  }

  isAnimating(): boolean {
    if (this.turnBanner.isAnimating()) return true;
    if (this.drag && (this.drag.hasMoved || this.drag.settling)) return true;
    if (this.hasScrollMotion()) return true;
    if (this.autopassRemainingMs != null) return true;
    if (this.selectionFilterView && this.selectionFilterFocused) return true;
    if (
      this.modalOpen &&
      this.spec?.currentPrompt?.input.type === "diceRolled" &&
      (!this.rollSettled || this.rollRevealTimeline != null)
    ) {
      return true;
    }
    if (
      this.entranceTween?.isActive() === true ||
      this.phaseTabSweep?.isActive() === true ||
      gsap.isTweening(this.phaseExpansion) ||
      gsap.isTweening(this.phaseTabSlide) ||
      gsap.isTweening(this.actionFeedback)
    ) {
      return true;
    }
    if (!animationsEnabled()) return false;
    return (
      this.actionGlow != null ||
      (this.priorityBadge != null && this.autopassRemainingMs == null) ||
      this.rematchBadges.length > 0 ||
      this.actionPulseNodes.length > 0 ||
      this.waitingTimeline?.isActive() === true
    );
  }

  update(deltaMs: number): void {
    const elapsed = performance.now();
    const motionEnabled = animationsEnabled();
    this.updateDragMotion(deltaMs);
    this.updateScrollMotion(deltaMs);
    this.syncActionFeedback(elapsed);
    const wave = (period: number) =>
      motionEnabled ? Math.sin((elapsed / period) * Math.PI * 2) : 0;
    const bob = ({ container, baseY }: { container: Container; baseY: number }) => {
      container.y = baseY + wave(1100) * 4;
      container.scale.set(1 + wave(700) * 0.07);
      container.rotation = wave(1700) * 0.09;
    };
    if (this.priorityBadge) {
      this.priorityBadge.container.visible = this.autopassRemainingMs == null;
      bob(this.priorityBadge);
    }
    for (const badge of this.rematchBadges) bob(badge);
    if (this.selectionFilterView) {
      this.selectionFilterView.caret.visible =
        this.selectionFilterFocused &&
        (!motionEnabled ||
          (elapsed - this.selectionFilterBlinkAt) % FILTER_CARET_PERIOD_MS <
            FILTER_CARET_PERIOD_MS / 2);
    }
    if (!motionEnabled && this.entranceTween) this.entranceTween.progress(1);
    if (!motionEnabled) this.phaseTabSweep?.progress(1);
    if (!motionEnabled && gsap.isTweening(this.phaseExpansion)) {
      gsap.killTweensOf(this.phaseExpansion);
      this.phaseExpansion.value = this.phaseControlsOpen ? 1 : 0;
      this.rebuild();
    }
    if (this.waitingTimeline && motionEnabled !== this.waitingAnimationActive) {
      this.waitingAnimationActive = motionEnabled;
      if (motionEnabled) this.waitingTimeline.restart();
      else this.waitingTimeline.pause(0);
    }
    if (motionEnabled) {
      const actionPulse = (1 - Math.cos((elapsed / 3600) * Math.PI * 2)) / 2;
      for (const { node, maxAlpha } of this.actionPulseNodes) {
        node.alpha = maxAlpha * (0.8 + actionPulse * 0.2);
      }
    } else {
      for (const { node, maxAlpha } of this.actionPulseNodes) node.alpha = maxAlpha;
    }

    if (this.autopassRemainingMs != null) {
      const canAutopass = isAutopassWindow(this.spec);
      if (!canAutopass) {
        this.autopassRemainingMs = null;
        this.autopassTotalMs = 0;
        this.rebuild();
      } else if (!this.callbacks.isAutopassHeld?.()) {
        this.autopassRemainingMs -= deltaMs;
        if (this.autopassRemainingMs <= 0) {
          this.autopassRemainingMs = null;
          this.spec!.action.onPassPriority();
        } else if (this.autopassFill && this.autopassTotalMs > 0) {
          this.autopassFill.scale.x = 1 - this.autopassRemainingMs / this.autopassTotalMs;
        }
      }
    }
    const input = this.spec?.currentPrompt?.input;
    const isRollResult = input?.type === "diceRolled";
    if (!this.modalOpen || !isRollResult || this.rollSettled) return;
    this.syncRollVisuals();
  }
}
