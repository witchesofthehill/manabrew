// @refresh reset
import { topModal } from "@/lib/modalStack";
import { registerEscapeHandler } from "@/lib/escapeKey";
import type { PreviewFlipOptions } from "@/lib/cardPreview";
import { CARD_PREVIEW_EVENT_HANDLERS, isCardPreviewTarget } from "@/lib/cardPreviewEvents";
import { hasActiveVirtualTextInput, isEditableTarget } from "@/lib/keybindings";

import { useCallback, useEffect, useRef, useState } from "react";
import { Application, Graphics } from "pixi.js";
import { useLingui } from "@lingui/react";
import { destroyPixiApp, installPixiPatches } from "./pixiPatches";

installPixiPatches();

import { ArrowLayer } from "./ArrowLayer";
import { OverlayRenderScheduler, overlayResolution } from "./overlay/overlayRuntime";
import { installOverlayPointerRouting } from "./overlay/pointerRouting";
import { StackLayer } from "./stack/StackLayer";
import type { StackSpec } from "./stack/stack.types";
import { useTheme } from "@/hooks/useTheme";
import { GHOST_CLICK_ARM_MS } from "@/lib/responsive";
import type { TargetRef } from "@/protocol/prompts/common";
import { intentIsHostile } from "@/types/promptType";
import type { BoardScene } from "./board/BoardScene";
import type { ScreenBounds } from "./types";
import { useKeybindings } from "@/hooks/useKeybindings";
import type { PromptLayer } from "./prompts/PromptLayer";
import type { PromptLayerCallbacks, PromptOverlaySpec } from "./prompts/prompt.types";
import {
  RulesCardPreviewLayer,
  type RulesPreviewActionGlowBounds,
  type RulesCardPreviewSpec,
} from "./cardPreview/RulesCardPreviewLayer";
import {
  CommandZonePreviewLayer,
  type CommandZonePreviewLayerSpec,
} from "./cardPreview/CommandZonePreviewLayer";
import type { ClientCardDto } from "@/stores/gameStore.types";
import type { CardDto } from "@/protocol/game";
import type { HandActionOption } from "@/stores/useGameUIStore";
import { bindPreviewScroll } from "./cardPreview/previewScroll";
import {
  ACTIONABLE_CARD_GLOW_CLASS,
  actionableCardGlowStyle,
} from "@/components/game/cardPreviewStyles";
import { cn } from "@/lib/utils";
import { usePreferencesStore, type InGameCardPreviewStyle } from "@/stores/usePreferencesStore";
import { hexToNum } from "./colorUtils";
import { RulesPreviewAccessibility } from "@/components/game/RulesPreviewAccessibility";
import type { GamePreviewFlipBinding } from "@/hooks/useGamePreviewFlip";
import type { CardLightingMode, CardPose } from "@/lib/cardLighting";

export interface BoardOverlayPreviewSpec {
  card: CardDto;
  phase: "open" | "closing";
  sticky: boolean;
  placement: "auto" | "top-center" | "pinned";
  showBackFace: boolean;
  suppressed: boolean;
  skipEnterAnimation: boolean;
  actions: HandActionOption[];
  reserveSidePanel: boolean;
  mousePos: { x: number; y: number };
  anchorRect: DOMRect | null;
  viewportRight?: number;
  slotRect?: DOMRect | null;
  flip?: GamePreviewFlipBinding;
  lighting?: CardLightingMode;
  pose?: CardPose;
}

export interface BoardOverlayCommandPreviewSpec {
  cards: ClientCardDto[];
  castableCardIds: string[];
  style: InGameCardPreviewStyle;
  phase: "open" | "closing";
  suppressed: boolean;
  anchorRect: DOMRect;
  viewportRight?: number;
  showBackFace?: boolean;
  flip?: GamePreviewFlipBinding;
}
const PREVIEW_BACKDROP_ALPHA = 0.3;

function hasRulesPreviewBackdrop(
  spec: BoardOverlayPreviewSpec | null | undefined,
): spec is BoardOverlayPreviewSpec {
  return !!spec && spec.sticky && !spec.suppressed && spec.actions.length > 0;
}

function updateRulesPreviewBackdrop(
  backdrop: Graphics,
  spec: BoardOverlayPreviewSpec | null | undefined,
  width: number,
  height: number,
  color: string,
): void {
  backdrop.clear();
  backdrop.visible = hasRulesPreviewBackdrop(spec) && width > 0 && height > 0;
  if (backdrop.visible) {
    backdrop.rect(0, 0, width, height).fill({
      color: hexToNum(color),
      alpha: PREVIEW_BACKDROP_ALPHA,
    });
  }
}

export interface BoardOverlayCanvasProps {
  scene: BoardScene | null;
  stackSpec: StackSpec;
  onTargetSpell: (spellId: string) => void;
  onHoverStack: (stackObjectId: string | null) => void;
  onToggleStack: () => void;
  promptSpec: PromptOverlaySpec | null;
  promptViewportRight?: number;
  onPromptTopChange?: (top: number | null) => void;
  ambientColor?: number | null;
  className?: string;
  externalPreviewActive?: boolean;
  previewSpec?: BoardOverlayPreviewSpec | null;
  commandPreviewSpec?: BoardOverlayCommandPreviewSpec | null;
  onCastCommandCard?: (cardId: string) => void;
  onPreviewPointerEnter?: () => void;
  onPreviewPointerLeave?: () => void;
  onSelectPreviewAction?: (action: HandActionOption) => void;
  onDismissPreview?: () => void;
  onFlipPreview?: (options?: PreviewFlipOptions) => void;
  onTogglePreviewView?: () => void;
  onLongPressCard?: (card: CardDto, anchor: DOMRect) => void;
}
type PromptLayerFactory = (app: Application, callbacks: PromptLayerCallbacks) => PromptLayer;

interface BoardOverlayCanvasSurfaceProps extends Omit<
  BoardOverlayCanvasProps,
  "scene" | "stackSpec" | "onTargetSpell" | "onHoverStack" | "onToggleStack" | "promptSpec"
> {
  scene?: BoardScene | null;
  stackSpec?: StackSpec;
  onTargetSpell?: BoardOverlayCanvasProps["onTargetSpell"];
  onHoverStack?: BoardOverlayCanvasProps["onHoverStack"];
  onToggleStack?: BoardOverlayCanvasProps["onToggleStack"];
  promptSpec?: PromptOverlaySpec | null;
  createPromptLayer?: PromptLayerFactory;
  compactStack?: boolean;
}
function syncPromptViewport(
  prompt: PromptLayer,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  viewportRight: number | undefined,
): number {
  const rect = canvas.getBoundingClientRect();
  const visualViewport = window.visualViewport;
  const visibleHeight = visualViewport
    ? Math.max(1, Math.min(height, visualViewport.offsetTop + visualViewport.height - rect.top))
    : height;
  prompt.setViewport(
    width,
    visibleHeight,
    viewportRight == null ? null : viewportRight - rect.left,
  );
  return rect.top;
}

function toRulesPreviewSpec(
  spec: BoardOverlayPreviewSpec,
  canvasRect: DOMRect,
): RulesCardPreviewSpec {
  return {
    card: spec.card,
    phase: spec.phase,
    placement: spec.placement,
    sticky: spec.sticky,
    showBackFace: spec.showBackFace,
    suppressed: spec.suppressed,
    reserveSidePanel: spec.reserveSidePanel,
    skipEnterAnimation: spec.skipEnterAnimation,
    actions: spec.actions,
    flip: spec.flip,
    lighting: spec.lighting,
    pose: spec.pose,
    anchor: spec.anchorRect
      ? {
          x: spec.anchorRect.x - canvasRect.left,
          y: spec.anchorRect.y - canvasRect.top,
          width: spec.anchorRect.width,
          height: spec.anchorRect.height,
        }
      : null,
    slot: spec.slotRect
      ? {
          x: spec.slotRect.x - canvasRect.left,
          y: spec.slotRect.y - canvasRect.top,
          width: spec.slotRect.width,
          height: spec.slotRect.height,
        }
      : null,
    pointer: {
      x: spec.mousePos.x - canvasRect.left,
      y: spec.mousePos.y - canvasRect.top,
    },
  };
}

function toCommandPreviewSpec(
  spec: BoardOverlayCommandPreviewSpec,
  canvasRect: DOMRect,
): CommandZonePreviewLayerSpec {
  return {
    cards: spec.cards,
    castableCardIds: spec.castableCardIds,
    style: spec.style,
    phase: spec.phase,
    suppressed: spec.suppressed,
    flip: spec.flip,
    showBackFace: spec.showBackFace,
    anchor: {
      x: spec.anchorRect.x - canvasRect.left,
      y: spec.anchorRect.y - canvasRect.top,
      width: spec.anchorRect.width,
      height: spec.anchorRect.height,
    },
    viewportRight: spec.viewportRight == null ? undefined : spec.viewportRight - canvasRect.left,
  };
}

function updateRulesPreview(
  preview: RulesCardPreviewLayer,
  spec: BoardOverlayPreviewSpec | null | undefined,
  canvasRect: DOMRect,
  preserveHover = false,
  width = canvasRect.width,
  height = canvasRect.height,
): void {
  const previewWidth = Math.min(width, (spec?.viewportRight ?? canvasRect.right) - canvasRect.left);
  if (!(previewWidth > 0) || !(height > 0)) {
    preview.setSpec(null);
    return;
  }
  preview.setViewport(previewWidth, height);
  preview.setSpec(spec ? toRulesPreviewSpec(spec, canvasRect) : null, preserveHover);
}

interface RulesPreviewActionGlowSyncState extends RulesPreviewActionGlowBounds {
  visible: boolean;
}

function syncRulesPreviewActionGlow(
  element: HTMLDivElement | null,
  preview: RulesCardPreviewLayer,
  bounds: RulesPreviewActionGlowBounds,
  state: RulesPreviewActionGlowSyncState,
): void {
  if (!element) return;
  if (!preview.readActionGlowBounds(bounds)) {
    if (state.visible) element.style.visibility = "hidden";
    state.visible = false;
    return;
  }
  if (!state.visible) element.style.visibility = "visible";
  if (bounds.x !== state.x || bounds.y !== state.y) {
    element.style.transform = `translate3d(${bounds.x}px, ${bounds.y}px, 0)`;
  }
  if (bounds.width !== state.width) element.style.width = `${bounds.width}px`;
  if (bounds.height !== state.height) element.style.height = `${bounds.height}px`;
  if (bounds.radius !== state.radius) element.style.borderRadius = `${bounds.radius}px`;
  if (bounds.opacity !== state.opacity) element.style.opacity = String(bounds.opacity);
  state.x = bounds.x;
  state.y = bounds.y;
  state.width = bounds.width;
  state.height = bounds.height;
  state.radius = bounds.radius;
  state.opacity = bounds.opacity;
  state.visible = true;
}

export function BoardOverlayCanvasSurface({
  scene = null,
  stackSpec,
  onTargetSpell,
  onHoverStack,
  onToggleStack,
  promptSpec,
  promptViewportRight,
  onPromptTopChange,
  ambientColor = null,
  className,
  externalPreviewActive = false,
  previewSpec,
  commandPreviewSpec,
  onCastCommandCard,
  onPreviewPointerEnter,
  onPreviewPointerLeave,
  onSelectPreviewAction,
  onDismissPreview,
  onFlipPreview,
  onTogglePreviewView,
  onLongPressCard,
  createPromptLayer,
  compactStack = false,
}: BoardOverlayCanvasSurfaceProps) {
  const theme = useTheme();
  const { i18n } = useLingui();
  const locale = i18n.locale;
  const stackCardStyle = usePreferencesStore((state) => state.stackCardStyle);
  const themeRef = useRef(theme);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewGlowRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const arrowRef = useRef<ArrowLayer | null>(null);
  const stackRef = useRef<StackLayer | null>(null);
  const promptRef = useRef<PromptLayer | null>(null);
  const schedulerRef = useRef<OverlayRenderScheduler | null>(null);
  const sceneRef = useRef(scene);
  const previewRef = useRef<RulesCardPreviewLayer | null>(null);
  const commandPreviewRef = useRef<CommandZonePreviewLayer | null>(null);
  const previewBackdropRef = useRef<Graphics | null>(null);
  const syncPreviewPointerRef = useRef<(() => void) | null>(null);
  const previewSpecRef = useRef(previewSpec);
  const commandPreviewSpecRef = useRef(commandPreviewSpec);
  const stackSpecRef = useRef(stackSpec);
  const stackCardStyleRef = useRef(stackCardStyle);
  const stickyOpenedAtRef = useRef(0);
  const stickyPreviewKeyRef = useRef<string | null>(null);
  const [hoveredStackObjectId, setHoveredStackObjectId] = useState<string | null>(null);

  const cbRef = useRef({
    onTargetSpell,
    onHoverStack,
    onToggleStack,
    onPreviewPointerEnter,
    onCastCommandCard,
    onPreviewPointerLeave,
    onSelectPreviewAction,
    onDismissPreview,
    onFlipPreview,
    onTogglePreviewView,
    onLongPressCard,
  });
  const promptSpecRef = useRef(promptSpec);
  const promptViewportRightRef = useRef(promptViewportRight);
  const canvasTopRef = useRef(0);
  useEffect(() => {
    cbRef.current = {
      onTargetSpell,
      onHoverStack,
      onToggleStack,
      onPreviewPointerEnter,
      onCastCommandCard,
      onPreviewPointerLeave,
      onSelectPreviewAction,
      onDismissPreview,
      onFlipPreview,
      onTogglePreviewView,
      onLongPressCard,
    };
  }, [
    onCastCommandCard,
    onDismissPreview,
    onFlipPreview,
    onLongPressCard,
    onHoverStack,
    onPreviewPointerEnter,
    onPreviewPointerLeave,
    onSelectPreviewAction,
    onTargetSpell,
    onTogglePreviewView,
    onToggleStack,
  ]);
  useEffect(() => {
    promptSpecRef.current = promptSpec;
  }, [promptSpec]);

  useEffect(() => {
    promptViewportRightRef.current = promptViewportRight;
    const prompt = promptRef.current;
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!prompt || !canvas || !parent) return;
    canvasTopRef.current = syncPromptViewport(
      prompt,
      canvas,
      parent.clientWidth,
      parent.clientHeight,
      promptViewportRight,
    );
    schedulerRef.current?.request();
  }, [promptViewportRight]);

  useEffect(() => {
    previewSpecRef.current = previewSpec;
    const stickyPreviewKey =
      previewSpec?.sticky && previewSpec.phase === "open" ? previewSpec.card.id : null;
    if (stickyPreviewKey === stickyPreviewKeyRef.current) return;
    stickyPreviewKeyRef.current = stickyPreviewKey;
    stickyOpenedAtRef.current = stickyPreviewKey ? Date.now() : 0;
  }, [previewSpec]);
  useEffect(() => {
    commandPreviewSpecRef.current = commandPreviewSpec;
  }, [commandPreviewSpec]);

  useEffect(() => {
    sceneRef.current = scene;
    schedulerRef.current?.request();
  }, [scene]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let active = true;
    let initialized = false;
    let destroyed = false;
    let registeredScene: BoardScene | null = null;
    let arrow: ArrowLayer | null = null;
    let stack: StackLayer | null = null;
    let prompt: PromptLayer | null = null;
    let preview: RulesCardPreviewLayer | null = null;
    let commandPreview: CommandZonePreviewLayer | null = null;
    let previewBackdrop: Graphics | null = null;
    let scheduler: OverlayRenderScheduler | null = null;
    const glowBounds: RulesPreviewActionGlowBounds = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      radius: 0,
      opacity: 0,
    };
    const glowState: RulesPreviewActionGlowSyncState = {
      x: Number.NaN,
      y: Number.NaN,
      width: Number.NaN,
      height: Number.NaN,
      radius: Number.NaN,
      opacity: Number.NaN,
      visible: false,
    };
    const app = new Application();
    appRef.current = app;

    const teardown = (): void => {
      if (destroyed) return;
      destroyed = true;
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
      if (arrowRef.current === arrow) arrowRef.current = null;
      if (stackRef.current === stack) stackRef.current = null;
      if (promptRef.current === prompt) promptRef.current = null;
      if (previewRef.current === preview) previewRef.current = null;
      if (commandPreviewRef.current === commandPreview) commandPreviewRef.current = null;
      if (previewBackdropRef.current === previewBackdrop) previewBackdropRef.current = null;
      if (appRef.current === app) appRef.current = null;
      scheduler?.dispose();
      onPromptTopChange?.(null);
      registeredScene?.setStackAnchorProvider(null);
      registeredScene?.setOverlayInvalidation(null);
      registeredScene?.setOverlayHitTest(null);
      registeredScene?.setPromptReference(null);
      stack?.setPromptReference(null, null);
      arrow?.destroy();
      stack?.destroy();
      prompt?.destroy();
      preview?.destroy();
      commandPreview?.destroy();
      previewBackdrop?.destroy();
      destroyPixiApp(app);
    };

    const initialize = async (): Promise<void> => {
      try {
        const parent = canvas.parentElement;
        const width = Math.max(1, parent?.clientWidth ?? canvas.clientWidth);
        const height = Math.max(1, parent?.clientHeight ?? canvas.clientHeight);
        if (import.meta.env.DEV) Object.assign(window, { __mbOverlayApp: app });
        await app.init({
          canvas,
          gcActive: true,
          gcMaxUnusedTime: 120_000,
          gcFrequency: 30_000,
          backgroundAlpha: 0,
          antialias: true,
          autoDensity: true,
          autoStart: false,
          resolution: overlayResolution(width, height),
        });
        initialized = true;
        if (!active || !app.renderer) {
          teardown();
          return;
        }

        app.stage.eventMode = "static";
        app.stage.sortableChildren = true;
        app.stage.hitArea = {
          contains: (x, y) => {
            const modal = topModal();
            const target = app.renderer.events.pointer.nativeEvent?.target;
            return (
              app.screen.contains(x, y) &&
              (!modal || modal.contains(canvas)) &&
              (!isCardPreviewTarget(target) || target === canvas)
            );
          },
        };

        if (sceneRef.current) {
          arrow = new ArrowLayer();
          arrow.setTheme(themeRef.current);
          arrow.graphics.eventMode = "none";
          arrowRef.current = arrow;
        }

        const showLongPressCard = (card: CardDto, bounds: ScreenBounds) => {
          const canvasBounds = canvas.getBoundingClientRect();
          cbRef.current.onLongPressCard?.(
            card,
            new DOMRect(
              canvasBounds.left + bounds.x,
              canvasBounds.top + bounds.y,
              bounds.width,
              bounds.height,
            ),
          );
        };

        if (stackSpecRef.current) {
          stack = new StackLayer(
            themeRef.current,
            {
              onTargetSpell: (id) => cbRef.current.onTargetSpell?.(id),
              onHover: (id) => {
                setHoveredStackObjectId(id);
                cbRef.current.onHoverStack?.(id);
              },
              onToggleCollapsed: () => cbRef.current.onToggleStack?.(),
              onRenderRequested: () => scheduler?.request(),
              onLongPressCard: showLongPressCard,
              isCardOnBattlefield: (cardId) =>
                sceneRef.current?.hasBattlefieldCard(cardId) ?? false,
              getEntranceDelayMs: () => sceneRef.current?.drawShowcaseRemainingMs() ?? 0,
            },
            compactStack,
          );
          stackRef.current = stack;
          stack.setViewport(width, height);
          stack.setSpec(stackSpecRef.current);
          stack.setRulesViewDefault(stackCardStyleRef.current === "rules");
        }

        const promptLayer = createPromptLayer?.(app, {
          onReferenceChange: (target: TargetRef | null) => {
            const sceneTarget = target?.kind === "spell" ? null : target;
            sceneRef.current?.setPromptReference(sceneTarget);
            const color =
              target?.intent != null && intentIsHostile(target.intent)
                ? themeRef.current.gameTheme.targeting.hostile
                : themeRef.current.gameTheme.targeting.friendly;
            stackRef.current?.setPromptReference(
              target?.kind === "spell" ? target.id : null,
              target ? hexToNum(color) : null,
            );
          },
          getReferenceAnchor: (target) =>
            target.kind === "spell"
              ? (stackRef.current?.getAnchor(target.id) ?? null)
              : (sceneRef.current?.getPromptReferenceAnchor(target) ?? null),
          onRenderRequested: () => scheduler?.request(),
          onLongPressCard: showLongPressCard,
          isAutopassHeld: () =>
            stack?.hasPendingEntrances() === true ||
            (sceneRef.current?.drawShowcaseRemainingMs() ?? 0) > 0 ||
            (sceneRef.current?.combatStrikeRemainingMs() ?? 0) > 0,
        });
        prompt = promptLayer ?? null;
        promptRef.current = promptLayer ?? null;
        if (promptLayer) {
          canvasTopRef.current = syncPromptViewport(
            promptLayer,
            canvas,
            width,
            height,
            promptViewportRightRef.current,
          );
          promptLayer.setSpec(promptSpecRef.current ?? null);
        }

        const backdrop = new Graphics();
        backdrop.eventMode = "none";
        backdrop.zIndex = 9_999;
        previewBackdrop = backdrop;
        previewBackdropRef.current = backdrop;
        const previewLayer = new RulesCardPreviewLayer(themeRef.current, {
          onPointerEnter: () => cbRef.current.onPreviewPointerEnter?.(),
          onPointerLeave: () => cbRef.current.onPreviewPointerLeave?.(),
          onInteractionReady: () => {
            syncPreviewPointerRef.current?.();
            scheduler?.request();
          },
          onRenderRequested: () => scheduler?.request(),
          onSelectAction: (action) => cbRef.current.onSelectPreviewAction?.(action),
          onDismiss: () => cbRef.current.onDismissPreview?.(),
          onFlip: (options) => cbRef.current.onFlipPreview?.(options),
          onToggleView: () => cbRef.current.onTogglePreviewView?.(),
        });
        previewLayer.container.zIndex = 10_001;
        preview = previewLayer;
        previewRef.current = previewLayer;
        const commandPreviewLayer = new CommandZonePreviewLayer(themeRef.current, {
          onPointerEnter: () => cbRef.current.onPreviewPointerEnter?.(),
          onPointerLeave: () => cbRef.current.onPreviewPointerLeave?.(),
          onInteractionReady: () => {
            syncPreviewPointerRef.current?.();
            scheduler?.request();
          },
          onCastCard: (cardId) => {
            cbRef.current.onDismissPreview?.();
            cbRef.current.onCastCommandCard?.(cardId);
          },
          onRenderRequested: () => scheduler?.request(),
          onFlip: () => cbRef.current.onFlipPreview?.(),
          onToggleView: () => cbRef.current.onTogglePreviewView?.(),
        });
        commandPreviewLayer.container.zIndex = 10_001;
        commandPreview = commandPreviewLayer;
        commandPreviewRef.current = commandPreviewLayer;

        if (stack) app.stage.addChild(stack.container);
        if (arrow) app.stage.addChild(arrow.graphics);
        app.stage.addChild(backdrop);
        app.stage.addChild(previewLayer.container);
        app.stage.addChild(commandPreviewLayer.container);
        app.renderer.resize(width, height);
        if (promptLayer?.blocksBoard) canvas.style.pointerEvents = "auto";

        updateRulesPreviewBackdrop(
          backdrop,
          previewSpecRef.current,
          width,
          height,
          themeRef.current.gameTheme.canvas.shadow,
        );
        const currentSpec = previewSpecRef.current;
        const canvasRect = canvas.getBoundingClientRect();
        updateRulesPreview(previewLayer, currentSpec, canvasRect, false, width, height);
        commandPreviewLayer.setViewport(width, height);
        commandPreviewLayer.setSpec(
          commandPreviewSpecRef.current
            ? toCommandPreviewSpec(commandPreviewSpecRef.current, canvasRect)
            : null,
        );

        let lastPromptTop: number | undefined;
        scheduler = new OverlayRenderScheduler(app, (deltaMs) => {
          const currentScene = sceneRef.current;
          if (currentScene !== registeredScene) {
            registeredScene?.setStackAnchorProvider(null);
            registeredScene?.setOverlayInvalidation(null);
            registeredScene?.setOverlayHitTest(null);
            registeredScene?.setPromptReference(null);
            registeredScene = currentScene;
            if (currentScene && !arrow) {
              arrow = new ArrowLayer();
              arrow.setTheme(themeRef.current);
              arrow.graphics.eventMode = "none";
              arrowRef.current = arrow;
              app.stage.addChild(arrow.graphics);
            }
            registeredScene?.setStackAnchorProvider(stack);
            registeredScene?.setOverlayInvalidation(() => scheduler?.request());
            registeredScene?.setOverlayHitTest(
              (x, y) =>
                hasRulesPreviewBackdrop(previewSpecRef.current) ||
                previewLayer.hitTestHover(x, y) ||
                commandPreviewLayer.hitTest(x, y) ||
                promptLayer?.hitTest(x, y) === true ||
                stack?.hitTest(x, y) === true,
            );
          }

          promptLayer?.update(deltaMs);
          currentScene?.setActionPanelBounds(promptLayer?.getActionPanelBounds() ?? null);
          if (onPromptTopChange && promptLayer) {
            const top = Math.floor(canvasTopRef.current + promptLayer.getControlTop());
            if (top !== lastPromptTop) {
              lastPromptTop = top;
              onPromptTopChange(top);
            }
          }

          const definitions = currentScene?.getArrowDefs() ?? [];
          arrow?.update(definitions, deltaMs);
          syncRulesPreviewActionGlow(previewGlowRef.current, previewLayer, glowBounds, glowState);
          return (
            definitions.length > 0 ||
            stack?.isAnimating() === true ||
            previewLayer.isAnimating() ||
            commandPreviewLayer.isAnimating() ||
            promptLayer?.isAnimating() === true
          );
        });
        schedulerRef.current = scheduler;
        scheduler.request();
      } catch (error) {
        if (active) console.error("[pixi] BoardOverlayCanvas init failed:", error);
        teardown();
      }
    };

    void initialize();
    return () => {
      active = false;
      canvas.style.pointerEvents = "none";
      if (initialized) teardown();
      else if (appRef.current === app) appRef.current = null;
    };
  }, [createPromptLayer, compactStack, onPromptTopChange]);

  useEffect(() => {
    stackSpecRef.current = stackSpec;
    if (stackSpec) stackRef.current?.setSpec(stackSpec);
    schedulerRef.current?.request();
  }, [stackSpec]);
  useEffect(() => {
    stackCardStyleRef.current = stackCardStyle;
    stackRef.current?.setRulesViewDefault(stackCardStyle === "rules");
    schedulerRef.current?.request();
  }, [stackCardStyle]);
  useEffect(() => {
    const preview = previewRef.current;
    const commandPreview = commandPreviewRef.current;
    const canvas = canvasRef.current;
    if (!preview || !commandPreview || !canvas) return;
    const canvasRect = canvas.getBoundingClientRect();
    updateRulesPreview(preview, previewSpec, canvasRect, externalPreviewActive);
    commandPreview.setViewport(canvas.clientWidth, canvas.clientHeight);
    commandPreview.setSpec(
      commandPreviewSpec ? toCommandPreviewSpec(commandPreviewSpec, canvasRect) : null,
    );
    updateRulesPreviewBackdrop(
      previewBackdropRef.current!,
      previewSpec,
      canvas.clientWidth,
      canvas.clientHeight,
      themeRef.current.gameTheme.canvas.shadow,
    );
    const rulesOpen = !!previewSpec && previewSpec.phase === "open" && !previewSpec.suppressed;
    const commandOpen =
      !!commandPreviewSpec && commandPreviewSpec.phase === "open" && !commandPreviewSpec.suppressed;
    if (!rulesOpen && !commandOpen && !promptRef.current?.blocksBoard) {
      canvas.style.pointerEvents = "none";
    }
    syncPreviewPointerRef.current?.();
    schedulerRef.current?.request();
  }, [commandPreviewSpec, externalPreviewActive, previewSpec]);

  useEffect(() => {
    const prompt = promptRef.current;
    prompt?.setSpec(promptSpec ?? null);
    if (prompt?.blocksBoard) stackRef.current?.flushPendingEntrances();
    const canvas = canvasRef.current;
    if (canvas && prompt) {
      canvas.style.pointerEvents = prompt.blocksBoard ? "auto" : "none";
      if (!prompt.blocksBoard) syncPreviewPointerRef.current?.();
    }
    schedulerRef.current?.request();
  }, [promptSpec]);

  useEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        const renderer = appRef.current?.renderer;
        if (width <= 0 || height <= 0 || !renderer) continue;
        renderer.resolution = overlayResolution(width, height);
        renderer.resize(width, height);
        stackRef.current?.setViewport(width, height);
        if (promptRef.current && canvasRef.current) {
          canvasTopRef.current = syncPromptViewport(
            promptRef.current,
            canvasRef.current,
            width,
            height,
            promptViewportRightRef.current,
          );
        }
        const preview = previewRef.current;
        const canvasRect = canvasRef.current?.getBoundingClientRect();
        if (preview && canvasRect) {
          updateRulesPreview(preview, previewSpecRef.current, canvasRect, false, width, height);
          const backdrop = previewBackdropRef.current;
          if (backdrop) {
            updateRulesPreviewBackdrop(
              backdrop,
              previewSpecRef.current,
              width,
              height,
              themeRef.current.gameTheme.canvas.shadow,
            );
          }
        }
        const commandPreview = commandPreviewRef.current;
        if (commandPreview) {
          commandPreview.setViewport(width, height);
          commandPreview.setSpec(
            commandPreviewSpecRef.current && canvasRect
              ? toCommandPreviewSpec(commandPreviewSpecRef.current, canvasRect)
              : null,
          );
        }
        schedulerRef.current?.request();
      }
    });
    const onVisualViewportResize = () => {
      const prompt = promptRef.current;
      const canvas = canvasRef.current;
      if (!prompt || !canvas) return;
      canvasTopRef.current = syncPromptViewport(
        prompt,
        canvas,
        parent.clientWidth,
        parent.clientHeight,
        promptViewportRightRef.current,
      );
      schedulerRef.current?.request();
    };
    window.visualViewport?.addEventListener("resize", onVisualViewportResize);
    window.visualViewport?.addEventListener("scroll", onVisualViewportResize);
    observer.observe(parent);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", onVisualViewportResize);
      window.visualViewport?.removeEventListener("scroll", onVisualViewportResize);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cachedRect: DOMRect | null = null;
    const getCanvasRect = () => {
      if (!cachedRect) cachedRect = canvas.getBoundingClientRect();
      return cachedRect;
    };
    const invalidateRect = () => {
      cachedRect = null;
    };
    window.addEventListener("resize", invalidateRect);
    window.addEventListener("scroll", invalidateRect, true);
    window.visualViewport?.addEventListener("resize", invalidateRect);
    const setCanvasPointerEvents = (interactive: boolean) => {
      const next = interactive ? "auto" : "none";
      if (canvas.style.pointerEvents !== next) canvas.style.pointerEvents = next;
    };

    const hitAt = (clientX: number, clientY: number) => {
      const rect = getCanvasRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const rulesPreview = previewRef.current?.hitTest(x, y) ?? false;
      const commandPreview = commandPreviewRef.current?.hitTest(x, y) ?? false;
      return {
        stack: stackRef.current?.hitTest(x, y) ?? false,
        prompt: promptRef.current?.hitTest(x, y) ?? false,
        rulesPreview,
        preview: rulesPreview || commandPreview,
        previewHover: previewRef.current?.hitTestHover(x, y) ?? false,
      };
    };
    const unbindPreviewScroll = bindPreviewScroll(
      window,
      (clientX, clientY) => {
        const modal = topModal();
        if (
          (modal && !modal.contains(canvas)) ||
          document.elementFromPoint(clientX, clientY) !== canvas
        ) {
          return false;
        }
        const rect = canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        const prompt = promptRef.current;
        if (prompt?.hitTest(x, y)) return prompt.hitTestRules(x, y);
        return (
          (previewRef.current?.hitTest(x, y) ?? false) ||
          (commandPreviewRef.current?.hitTestRules(x, y) ?? false) ||
          (stackRef.current?.hitTestRules(x, y) ?? false)
        );
      },
      (delta, mode, clientX, clientY) => {
        const rect = canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        const prompt = promptRef.current;
        if (prompt?.hitTest(x, y)) {
          prompt.scrollRulesAt(x, y, delta, mode);
        } else if (previewRef.current?.hitTest(x, y)) {
          previewRef.current.scrollBy(delta, mode, x, y);
        } else if (commandPreviewRef.current?.hitTestRules(x, y)) {
          commandPreviewRef.current.scrollRulesAt(x, y, delta, mode);
        } else {
          stackRef.current?.scrollRulesAt(x, y, delta, mode);
        }
        schedulerRef.current?.request();
      },
    );
    let pointerX = 0;
    let pointerY = 0;
    let hasPointer = false;
    let pointerTarget: EventTarget | null = null;
    const syncPointer = (): boolean => {
      if (!hasPointer) return promptRef.current?.blocksBoard ?? false;
      const modal = topModal();
      if (
        (modal && !modal.contains(canvas)) ||
        (isCardPreviewTarget(pointerTarget) && pointerTarget !== canvas)
      ) {
        previewRef.current?.clearHover();
        commandPreviewRef.current?.clearHover();
        setCanvasPointerEvents(false);
        return false;
      }
      const rect = getCanvasRect();
      const x = pointerX - rect.left;
      const y = pointerY - rect.top;
      const rulesPreview = previewRef.current?.hitTestHover(x, y) ?? false;
      previewRef.current?.updateHover(x, y);
      const commandPreview = commandPreviewRef.current?.updateHover(x, y) ?? false;
      const prompt = promptRef.current;
      const interactive = !!(
        rulesPreview ||
        commandPreview ||
        prompt?.blocksBoard ||
        prompt?.hitTest(x, y) ||
        stackRef.current?.hitTest(x, y)
      );
      setCanvasPointerEvents(interactive);
      return interactive;
    };
    syncPreviewPointerRef.current = () => {
      const interactive = syncPointer();
      if (interactive) schedulerRef.current?.request();
    };
    const onMove = (event: PointerEvent): boolean => {
      hasPointer = event.pointerType !== "touch";
      if (!hasPointer) return promptRef.current?.blocksBoard ?? false;
      pointerX = event.clientX;
      pointerY = event.clientY;
      pointerTarget = event.target;
      return syncPointer();
    };
    const onOver = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.buttons !== 0) return;
      const modal = topModal();
      if (modal && !modal.contains(canvas)) return;
      const rect = getCanvasRect();
      if (!previewRef.current?.hitTestHover(event.clientX - rect.left, event.clientY - rect.top)) {
        return;
      }
      onMove(event);
      if (!event.composedPath().includes(canvas)) event.stopImmediatePropagation();
    };
    const onWindowLeave = (event: PointerEvent) => {
      if (event.relatedTarget !== null) return;
      hasPointer = false;
      previewRef.current?.clearHover();
      commandPreviewRef.current?.clearHover();
      setCanvasPointerEvents(Boolean(promptRef.current?.blocksBoard));
      schedulerRef.current?.request();
    };
    let dismissedPointerId: number | null = null;
    let dismissedClickPointerId: number | null = null;
    const onDown = (event: PointerEvent) => {
      if (!event.isTrusted) return;
      if (event.pointerType === "touch") hasPointer = false;
      dismissedClickPointerId = null;
      const hit = hitAt(event.clientX, event.clientY);
      const canvasOwnsDirectPointer =
        event.pointerType !== "touch" && event.composedPath().includes(canvas);
      if (canvasOwnsDirectPointer || hit.stack || hit.prompt || hit.preview) {
        sceneRef.current?.suppressPointerTap(event.pointerId);
      }
      const currentPreview = previewSpecRef.current;
      const stickyOpen =
        currentPreview?.sticky &&
        currentPreview.phase === "open" &&
        !currentPreview.suppressed &&
        Date.now() - stickyOpenedAtRef.current >= GHOST_CLICK_ARM_MS;

      if (!stickyOpen || hit.preview || (hit.prompt && event.pointerType !== "touch")) return;
      cbRef.current.onDismissPreview?.();
      schedulerRef.current?.request();
      if (
        !hasRulesPreviewBackdrop(currentPreview) &&
        (event.pointerType !== "touch" || hit.stack)
      ) {
        return;
      }
      dismissedPointerId = event.pointerId;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onUp = (event: PointerEvent) => {
      if (!event.isTrusted || event.pointerId !== dismissedPointerId) return;
      dismissedPointerId = null;
      dismissedClickPointerId = event.type === "pointerup" ? event.pointerId : null;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onClick = (event: MouseEvent) => {
      if (dismissedClickPointerId === null || event.detail === 0) return;
      if (
        event instanceof PointerEvent &&
        event.pointerId >= 0 &&
        event.pointerId !== dismissedClickPointerId
      ) {
        return;
      }
      dismissedClickPointerId = null;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("pointerover", onOver, true);
    window.addEventListener("pointerout", onWindowLeave, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("click", onClick, true);
    const uninstallPointerRouting = installOverlayPointerRouting({
      canvas,
      hitTest: (clientX, clientY) => {
        const hit = hitAt(clientX, clientY);
        return hit.stack || hit.prompt || hit.preview || hit.previewHover;
      },
      onMouseMove: onMove,
      onActivity: () => schedulerRef.current?.request(),
      onOverlayCancel: (pointerId) => stackRef.current?.cancelPointer(pointerId),
    });
    return () => {
      syncPreviewPointerRef.current = null;
      unbindPreviewScroll();
      uninstallPointerRouting();
      window.removeEventListener("resize", invalidateRect);
      window.removeEventListener("scroll", invalidateRect, true);
      window.visualViewport?.removeEventListener("resize", invalidateRect);
      window.removeEventListener("pointerover", onOver, true);
      window.removeEventListener("pointerout", onWindowLeave, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    promptRef.current?.setAmbientColor(ambientColor);
  }, [ambientColor]);

  useEffect(() => {
    themeRef.current = theme;
    arrowRef.current?.setTheme(theme);
    stackRef.current?.setTheme(theme);
    promptRef.current?.setTheme(theme);
    previewRef.current?.setTheme(theme);
    commandPreviewRef.current?.setTheme(theme);
    const backdrop = previewBackdropRef.current;
    const app = appRef.current;
    if (backdrop && app) {
      updateRulesPreviewBackdrop(
        backdrop,
        previewSpecRef.current,
        app.screen.width,
        app.screen.height,
        theme.gameTheme.canvas.shadow,
      );
    }
    schedulerRef.current?.request();
  }, [locale, theme]);

  const hoveredStackCard = stackSpec?.cards.find((card) => card.id === hoveredStackObjectId);
  const rulesPreviewOpen = previewSpec?.phase === "open" && !previewSpec.suppressed;
  const commandPreviewOpen = commandPreviewSpec?.phase === "open" && !commandPreviewSpec.suppressed;
  useEffect(() => {
    if (!rulesPreviewOpen && !commandPreviewOpen) return;
    return registerEscapeHandler({
      priority: "preview",
      scope: () => canvasRef.current,
      handle: (event) => {
        if (
          hasActiveVirtualTextInput() ||
          isEditableTarget(event.target) ||
          promptRef.current?.blocksBoard ||
          !cbRef.current.onDismissPreview
        )
          return false;
        cbRef.current.onDismissPreview();
        return true;
      },
    });
  }, [rulesPreviewOpen, commandPreviewOpen]);
  const rulesKeyboardTarget = useCallback(() => {
    if (promptRef.current?.blocksBoard) return null;
    const currentPreview = previewSpecRef.current;
    if (currentPreview?.phase === "open" && !currentPreview.suppressed) {
      return currentPreview.actions.length > 0 ? previewRef.current : null;
    }
    const commandPreview = commandPreviewSpecRef.current;
    if (externalPreviewActive || (commandPreview?.phase === "open" && !commandPreview.suppressed))
      return null;
    return sceneRef.current?.handRulesKeyboardTarget ?? null;
  }, [externalPreviewActive]);

  useKeybindings(
    {
      "preview-prev-action": () => {
        const target = rulesKeyboardTarget();
        if (!target) return false;
        target.focusAction(-1);
      },
      "preview-next-action": () => {
        const target = rulesKeyboardTarget();
        if (!target) return false;
        target.focusAction(1);
      },
      "preview-activate-action": () => {
        const target = rulesKeyboardTarget();
        if (!target) return false;
        target.activateFocusedAction();
      },
      ...(rulesPreviewOpen || commandPreviewOpen
        ? {
            "preview-dismiss": () => {
              if (promptRef.current?.blocksBoard) return false;
              cbRef.current.onDismissPreview?.();
            },
          }
        : {}),
      ...(rulesPreviewOpen || commandPreviewOpen
        ? {
            "flip-card": () => {
              if (promptRef.current?.blocksBoard) return false;
              if (rulesPreviewOpen) previewRef.current?.activatePrimaryTransform();
              else commandPreviewRef.current?.activatePrimaryTransform();
            },
          }
        : hoveredStackObjectId && hoveredStackCard?.card.isDoubleFaced
          ? {
              "flip-card": () => {
                if (promptRef.current?.blocksBoard) return false;
                stackRef.current?.toggleFace(hoveredStackObjectId);
                schedulerRef.current?.request();
              },
            }
          : {}),
      ...(!externalPreviewActive && hoveredStackObjectId
        ? {
            "toggle-card-view": () => {
              if (promptRef.current?.blocksBoard) return false;
              stackRef.current?.toggleRulesView(hoveredStackObjectId);
              schedulerRef.current?.request();
            },
          }
        : {}),
    },
    canvasRef,
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modal = topModal();
      if (
        (modal && !modal.contains(canvasRef.current)) ||
        event.defaultPrevented ||
        event.isComposing ||
        hasActiveVirtualTextInput()
      )
        return;
      if (isEditableTarget(event.target)) return;
      const preview = rulesKeyboardTarget();
      if (!preview) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const shortcut = Number.parseInt(event.key, 10);
      if (shortcut < 1 || shortcut > 9) return;
      if (preview.activateShortcut(shortcut)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [rulesKeyboardTarget]);

  const previewControlBounds = (index?: number) => {
    const canvas = canvasRef.current;
    const preview = previewRef.current;
    const app = appRef.current;
    const modal = topModal();
    if (
      !canvas ||
      !preview ||
      !app ||
      promptRef.current?.blocksBoard ||
      (modal && !modal.contains(canvas))
    )
      return null;
    if (index !== undefined) preview.focusActionAt(index);
    const bounds =
      index === undefined ? preview.getCardScreenBounds() : preview.getActionScreenBounds(index);
    if (!bounds) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / app.screen.width;
    const scaleY = rect.height / app.screen.height;
    return {
      x: rect.x + bounds.x * scaleX,
      y: rect.y + bounds.y * scaleY,
      width: bounds.width * scaleX,
      height: bounds.height * scaleY,
    };
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        {...CARD_PREVIEW_EVENT_HANDLERS}
        data-card-preview={rulesPreviewOpen || commandPreviewOpen ? "" : undefined}
        className={className}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          pointerEvents: "none",
          touchAction: "none",
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <div
        ref={previewGlowRef}
        className={cn("pointer-events-none absolute left-0 top-0 z-10", ACTIONABLE_CARD_GLOW_CLASS)}
        style={{
          ...actionableCardGlowStyle(theme.gameTheme.cardRing),
          visibility: "hidden",
          willChange: "transform, width, height, opacity",
        }}
      />
      {rulesPreviewOpen && (
        <RulesPreviewAccessibility
          key={`${previewSpec.card.id}-${previewSpec.showBackFace}`}
          card={previewSpec.card}
          showBackFace={previewSpec.showBackFace}
          actions={previewSpec.actions}
          onFocusAction={previewControlBounds}
          cardBounds={() => previewControlBounds()}
          onSelect={(action, index) => {
            if (previewRef.current?.ownsAction(index) && previewControlBounds())
              onSelectPreviewAction?.(action);
          }}
          onHold={() => onPreviewPointerEnter?.()}
          onRelease={() => onPreviewPointerLeave?.()}
          onOriginal={
            onTogglePreviewView
              ? () => {
                  if (previewControlBounds()) onTogglePreviewView();
                }
              : undefined
          }
          onFlip={
            onFlipPreview
              ? () => {
                  if (previewControlBounds()) onFlipPreview();
                }
              : undefined
          }
          onDismiss={
            onDismissPreview
              ? () => {
                  if (previewControlBounds()) onDismissPreview();
                }
              : undefined
          }
        />
      )}
    </>
  );
}
