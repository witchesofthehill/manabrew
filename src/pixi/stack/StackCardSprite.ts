import { Container, Graphics, Rectangle, type FederatedPointerEvent } from "pixi.js";
import { gsap } from "../effects/gsap";
import { CARD_W, CARD_H, CARD_RADIUS } from "@/components/game/game.constants";
import type { Theme } from "@/hooks/useTheme";
import { CardSprite } from "../CardSprite";
import { hexToNum } from "../colorUtils";
import { LongPressGesture } from "../LongPressGesture";
import { animationsEnabled } from "../effects/enabled";
import { rulesCardRadius } from "../cardPreview/rulesPreviewFrame";
import type { StackCardSpec } from "./stack.types";
import { getRectBorderAnchor } from "./stackLayout";
import type { ScreenBounds } from "../types";
import { gameCardFaceIndex } from "@/lib/gameCard";

const ENTER_MS = 0.42;
const FLASH_MS = 0.56;
const MOVE_MS = 0.56;
const MOVE_EASE = "cubic-bezier(0.23,0.63,0.32,1)";
const CASTING_PULSE_MS = 1;
export const HOVER_SCALE = 1.12;
const HOVER_LIFT_PX = 2;
const GLOW_PAD = 6;

export class StackCardSprite {
  readonly container: Container;
  readonly sourceId: string;
  private theme: Theme;
  private spec: StackCardSpec;
  private previewFace: 0 | 1 | undefined;
  private width: number;
  private height: number;
  private readonly faceScale: number;
  private glow = new Graphics();
  private promptReference = new Graphics();
  private ring = new Graphics();
  private face: CardSprite;
  private hovered = false;
  private entered = false;
  private lastTargetKey = "";
  private moveTween: gsap.core.Tween | null = null;
  private enterTimeline: gsap.core.Timeline | null = null;
  private enterDelayPending = false;
  private pendingEnter: {
    x: number;
    y: number;
    ty: number;
    flashed: boolean;
  } | null = null;
  private castingTween: gsap.core.Tween | null = null;
  private hoverTween: gsap.core.Tween | null = null;
  private promptReferenceTween: gsap.core.Tween | null = null;
  private promptReferenceColor: number | null = null;
  private longPress = new LongPressGesture();
  private touchPointerId: number | null = null;
  private readonly onRenderRequested?: () => void;
  private readonly onToggleRules: (id: string) => void;
  private readonly onFlip: (id: string) => void;

  constructor(
    theme: Theme,
    spec: StackCardSpec,
    cardWidth: number,
    rulesView: boolean,
    onRenderRequested: (() => void) | undefined,
    onTarget: (id: string) => void,
    onHover: (id: string | null) => void,
    onToggleRules: (id: string) => void,
    onFlip: (id: string) => void,
    onLongPressCard?: (card: StackCardSpec["card"], bounds: ScreenBounds) => void,
    faceIndex?: 0 | 1,
    onGeometryChange?: () => void,
    onFaceReady?: () => void,
  ) {
    this.theme = theme;
    this.spec = spec;
    this.previewFace = faceIndex;
    this.sourceId = spec.sourceId;
    this.onRenderRequested = onRenderRequested;
    this.onToggleRules = onToggleRules;
    this.onFlip = onFlip;
    this.faceScale = cardWidth / CARD_W;

    this.container = new Container();
    this.glow.eventMode = "none";
    this.ring.eventMode = "none";
    this.promptReference.eventMode = "none";
    this.face = new CardSprite(spec.card, "hand", {
      previewFace: faceIndex ?? null,
      handRulesView: rulesView,
      handRulesScale: this.faceScale,
      onVisualChange: () => {
        if (this.enterDelayPending && this.face.previewPresentationReady) onFaceReady?.();
        onRenderRequested?.();
      },
    });
    this.face.scale.set(this.faceScale);
    this.face.setHandRulesInteractive(!spec.isValidTarget);
    this.face.setHandRulesHighlight(spec.sourceAbilityText ?? "");
    this.face.on("pointerdown", (event: FederatedPointerEvent) => {
      if (this.face.usesHandRulesView && !this.spec.isValidTarget && event.pointerType !== "touch")
        event.stopPropagation();
    });
    this.face.on("pointertap", (event: FederatedPointerEvent) => {
      if (this.face.usesHandRulesView && !this.spec.isValidTarget) event.stopPropagation();
    });
    this.face.position.set(0, 0);

    const horiz = this.face.horizontalFrame;
    this.width = (horiz ? CARD_H : CARD_W) * this.faceScale;
    this.height = (horiz ? CARD_W : CARD_H) * this.faceScale;

    this.container.eventMode = "static";
    this.container.cursor = spec.isValidTarget ? "pointer" : "default";
    this.container.hitArea = new Rectangle(
      -this.width / 2,
      -this.height / 2,
      this.width,
      this.height,
    );
    this.container.on("pointertap", () => {
      if (this.longPress.consumeTap(this.spec.id)) return;
      if (this.spec.isValidTarget) onTarget(this.spec.id);
    });
    this.container.on("pointerdown", (event: FederatedPointerEvent) => {
      if (event.pointerType === "touch") this.touchPointerId = event.pointerId;
      this.longPress.start(event, this.spec.id, () => {
        if (onLongPressCard) {
          const bounds = this.face.getBounds();
          onLongPressCard(this.spec.card, {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
          });
          return;
        }
        this.hovered = true;
        this.syncControls();
        this.applyHover();
        onHover(this.spec.id);
      });
    });
    this.container.on("globalpointermove", (event: FederatedPointerEvent) => {
      if (event.pointerId === this.touchPointerId) {
        this.longPress.move(event.global.x, event.global.y);
      }
    });
    const endTouch = (event: FederatedPointerEvent) => {
      if (event.pointerId !== this.touchPointerId) return;
      this.touchPointerId = null;
      this.longPress.cancel();
      this.longPress.releaseFired();
    };
    this.container.on("pointerup", endTouch);
    this.container.on("pointerupoutside", endTouch);
    this.container.on("pointercancel", endTouch);
    this.container.on("pointerenter", (event: FederatedPointerEvent) => {
      if (event.pointerType === "touch") return;
      this.hovered = true;
      this.syncControls();
      this.applyHover();
      onHover(this.spec.id);
    });
    this.container.on("pointerleave", () => {
      this.hovered = false;
      this.syncControls();
      this.applyHover();
      onHover(null);
    });

    this.container.addChild(this.glow, this.face, this.ring, this.promptReference);
    this.syncControls();
    this.redraw();
    this.face.onReorient = () => {
      if (!this.syncGeometry()) return;
      this.syncControls();
      this.redraw();
      onGeometryChange?.();
      onRenderRequested?.();
    };
  }

  scrollRules(delta: number, mode: number, x: number, y: number): boolean {
    return this.face.scrollHandRules(delta, mode, x, y);
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.syncControls();
    this.redraw();
  }

  setSpec(spec: StackCardSpec, faceIndex?: 0 | 1): void {
    const faceChanged = faceIndex !== this.previewFace;
    const ringChanged =
      spec.seatColor !== this.spec.seatColor ||
      spec.isCasting !== this.spec.isCasting ||
      spec.isTopOfStack !== this.spec.isTopOfStack ||
      spec.isValidTarget !== this.spec.isValidTarget;
    const controlsChanged =
      faceChanged ||
      spec.id !== this.spec.id ||
      spec.card.isDoubleFaced !== this.spec.card.isDoubleFaced ||
      gameCardFaceIndex(spec.card) !== gameCardFaceIndex(this.spec.card);
    const dimChanged = spec.isDimmed !== this.spec.isDimmed;
    this.spec = spec;
    this.previewFace = faceIndex;
    this.container.cursor = spec.isValidTarget ? "pointer" : "default";
    this.face.setHandRulesInteractive(!spec.isValidTarget);
    this.face.updateCardContent(spec.card);
    if (faceChanged) this.face.setPreviewFace(faceIndex ?? null);
    const resized = this.syncGeometry();
    this.face.setHandRulesHighlight(spec.sourceAbilityText ?? "");
    if (controlsChanged || resized) this.syncControls();
    if (dimChanged) this.container.alpha = spec.isDimmed ? 0.6 : 1;
    if (ringChanged || resized) this.redraw();
  }

  private syncGeometry(): boolean {
    const horizontal = this.face.horizontalFrame;
    const width = (horizontal ? CARD_H : CARD_W) * this.faceScale;
    const height = (horizontal ? CARD_W : CARD_H) * this.faceScale;
    if (width === this.width && height === this.height) return false;
    this.width = width;
    this.height = height;
    this.container.hitArea = new Rectangle(-width / 2, -height / 2, width, height);
    if (this.promptReferenceColor != null) this.setPromptReference(this.promptReferenceColor);
    return true;
  }

  setPromptReference(color: number | null): void {
    if (this.promptReferenceColor === color) return;
    this.promptReferenceColor = color;
    this.promptReferenceTween?.kill();
    this.promptReferenceTween = null;
    this.promptReference.clear();
    this.promptReference.alpha = 1;
    if (color == null) return;
    const radius = this.cardRadius();
    const halfWidth = this.width / 2;
    const halfHeight = this.height / 2;
    this.promptReference
      .roundRect(
        -halfWidth - GLOW_PAD,
        -halfHeight - GLOW_PAD,
        this.width + GLOW_PAD * 2,
        this.height + GLOW_PAD * 2,
        radius + GLOW_PAD,
      )
      .stroke({ color, width: 8, alpha: 0.2 });
    this.promptReference
      .roundRect(-halfWidth - 2, -halfHeight - 2, this.width + 4, this.height + 4, radius + 2)
      .stroke({ color, width: 3, alpha: 0.95 });
    if (animationsEnabled()) {
      this.promptReferenceTween = gsap.fromTo(
        this.promptReference,
        { alpha: 0.62 },
        { alpha: 1, duration: 0.65, ease: "sine.inOut", repeat: -1, yoyo: true },
      );
    }
  }

  get hasEntered(): boolean {
    return this.entered;
  }

  get isFaceReady(): boolean {
    return this.face.previewPresentationReady;
  }

  get isWaitingToEnter(): boolean {
    return this.enterDelayPending;
  }

  reflashHighlight(): void {
    this.face.triggerHandRulesHighlightFlash();
  }

  revealEntrance(): void {
    const pending = this.pendingEnter;
    this.pendingEnter = null;
    this.enterDelayPending = false;
    this.container.visible = true;
    this.face.triggerHandRulesHighlightFlash();
    if (!pending) return;
    const targetAlpha = this.spec.isDimmed ? 0.6 : 1;
    if (!animationsEnabled()) {
      this.container.position.set(pending.x, pending.ty);
      this.container.alpha = targetAlpha;
      this.face.scale.set(this.faceScale);
      this.onRenderRequested?.();
      return;
    }
    this.container.position.set(pending.x, pending.flashed ? pending.y : pending.y + 8);
    this.container.alpha = 0;
    const duration = pending.flashed ? FLASH_MS : ENTER_MS;
    this.enterTimeline?.kill();
    this.enterTimeline = gsap
      .timeline({
        onComplete: () => {
          this.enterTimeline = null;
          this.onRenderRequested?.();
        },
      })
      .fromTo(
        this.face.scale,
        {
          x: this.faceScale * (pending.flashed ? 0.84 : 0.88),
          y: this.faceScale * (pending.flashed ? 0.84 : 0.88),
        },
        {
          x: this.faceScale,
          y: this.faceScale,
          duration,
          ease: "back.out(1.6)",
        },
        0,
      )
      .to(
        this.container,
        {
          alpha: targetAlpha,
          duration,
          ease: "power2.out",
        },
        0,
      )
      .to(this.container.position, { y: pending.ty, duration: ENTER_MS, ease: "power2.out" }, 0);
    this.onRenderRequested?.();
  }

  place(
    x: number,
    y: number,
    zIndex: number,
    flashed: boolean,
    durationS = MOVE_MS,
    ease: string = MOVE_EASE,
    hold = false,
  ): void {
    this.container.zIndex = zIndex;
    const ty = y - (this.hovered ? HOVER_LIFT_PX : 0);
    const key = `${x},${ty},${zIndex}`;
    if (this.entered && key === this.lastTargetKey) return;
    this.lastTargetKey = key;
    if (!this.entered) {
      this.entered = true;
      this.pendingEnter = { x, y, ty, flashed };
      if (hold) {
        this.enterDelayPending = true;
        this.container.visible = false;
        this.container.position.set(x, flashed ? y : y + 8);
        this.container.alpha = 0;
        return;
      }
      this.revealEntrance();
      return;
    }
    if (this.enterDelayPending && this.pendingEnter) {
      this.pendingEnter.x = x;
      this.pendingEnter.y = y;
      this.pendingEnter.ty = ty;
      this.container.position.set(x, ty);
      return;
    }
    this.moveTween?.kill();
    this.moveTween = gsap.to(this.container.position, {
      x,
      y: ty,
      duration: durationS,
      ease,
    });
  }

  getCenter(): { x: number; y: number } {
    return { x: this.container.position.x, y: this.container.position.y };
  }

  getAnchorTowards(toward: { x: number; y: number }): { x: number; y: number } {
    return getRectBorderAnchor(
      this.getCenter(),
      this.width * Math.abs(this.container.scale.x),
      this.height * Math.abs(this.container.scale.y),
      toward,
    );
  }

  getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  cancelPointer(pointerId: number): void {
    if (pointerId !== this.touchPointerId) return;
    this.touchPointerId = null;
    this.longPress.cancel();
    this.longPress.releaseFired();
  }

  isAnimating(): boolean {
    if (this.enterDelayPending) return false;
    return (
      !this.face.previewPresentationReady ||
      this.enterTimeline?.isActive() === true ||
      gsap.isTweening(this.face.scale) ||
      gsap.isTweening(this.container) ||
      gsap.isTweening(this.container.position) ||
      gsap.isTweening(this.container.scale) ||
      gsap.isTweening(this.ring) ||
      this.promptReferenceTween?.isActive() === true ||
      this.castingTween?.isActive() === true ||
      this.face.isHandRulesAnimating
    );
  }

  get usesRulesView(): boolean {
    return this.face.usesHandRulesView;
  }

  setRulesView(active: boolean): void {
    this.face.setHandRulesView(active, true);
    this.syncControls();
    this.redraw();
    if (this.promptReferenceColor != null) this.setPromptReference(this.promptReferenceColor);
  }

  destroy(): void {
    this.longPress.cancel();
    this.touchPointerId = null;
    this.pendingEnter = null;
    this.enterTimeline?.kill();
    this.enterTimeline = null;
    this.enterDelayPending = false;
    this.moveTween?.kill();
    this.castingTween?.kill();
    this.hoverTween?.kill();
    this.promptReferenceTween?.kill();
    this.container.destroy({ children: true });
  }

  private applyHover(): void {
    this.hoverTween?.kill();
    const s = this.hovered ? HOVER_SCALE : 1;
    this.hoverTween = gsap.to(this.container.scale, {
      x: s,
      y: s,
      duration: 0.16,
      ease: "power2.out",
    });
  }

  private cardRadius(): number {
    return this.face.usesHandRulesView
      ? rulesCardRadius(this.width, this.height)
      : CARD_RADIUS * this.faceScale;
  }

  private redraw(): void {
    const r = this.cardRadius();
    const hw = this.width / 2;
    const hh = this.height / 2;
    this.glow.clear();
    this.ring.clear();
    this.castingTween?.kill();
    this.castingTween = null;

    const seat = this.spec.seatColor ? hexToNum(this.spec.seatColor) : null;
    if (seat !== null) {
      this.glow
        .roundRect(
          -hw - GLOW_PAD,
          -hh - GLOW_PAD,
          this.width + GLOW_PAD * 2,
          this.height + GLOW_PAD * 2,
          r + GLOW_PAD,
        )
        .fill({ color: seat, alpha: 0.28 });
      this.ring
        .roundRect(-hw, -hh, this.width, this.height, r)
        .stroke({ color: seat, width: 2, alpha: 0.7 });
    }

    if (this.spec.isValidTarget) {
      const ring = hexToNum(this.theme.gameTheme.cardRing);
      this.ring
        .roundRect(-hw, -hh, this.width, this.height, r)
        .stroke({ color: ring, width: 4, alpha: 0.95 });
    } else if (this.spec.isCasting) {
      const c = seat ?? hexToNum(this.theme.gameTheme.targeting.friendly);
      this.ring
        .roundRect(-hw, -hh, this.width, this.height, r)
        .stroke({ color: c, width: 3, alpha: 0.9 });
      if (animationsEnabled()) {
        this.castingTween = gsap.to(this.ring, {
          alpha: 0.45,
          duration: CASTING_PULSE_MS,
          ease: "sine.inOut",
          yoyo: true,
          repeat: -1,
        });
      }
    } else if (this.spec.isTopOfStack) {
      const c = hexToNum(this.theme.gameTheme.activeAction.active);
      this.ring
        .roundRect(-hw, -hh, this.width, this.height, r)
        .stroke({ color: c, width: 2, alpha: 0.85 });
    }
  }

  private syncControls(): void {
    this.face.setHandControls(
      this.hovered
        ? {
            rulesView: this.face.usesHandRulesView,
            horizontal: false,
            alternateFace: (this.previewFace ?? gameCardFaceIndex(this.spec.card)) === 1,
            showFaceControl: this.spec.card.isDoubleFaced,
            onToggleRules: () => this.onToggleRules(this.spec.id),
            onToggleFace: () => this.onFlip(this.spec.id),
          }
        : null,
    );
  }
}
