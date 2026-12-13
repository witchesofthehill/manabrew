import {
  Container,
  Point,
  type DestroyOptions,
  type FederatedPointerEvent,
  type Texture,
  type Sprite,
} from "pixi.js";
import type { Theme } from "@/hooks/useTheme";
import { hasCardFinishEffects, resolveCardFinish, type CardFoilRegion } from "@/lib/cardFinish";
import type { CardCosmetics } from "@/protocol/deck";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { useCardFinishPreview } from "@/stores/useCardFinishPreview";
import { createCardFoilShader, type CardFoilShader } from "./cardFoilShader";
import { animationsEnabled } from "./enabled";
import { gsap } from "./gsap";
import { CardFoilMesh } from "./cardFoilBatch";
import {
  DEFAULT_CARD_POSE,
  writeCardPoseNormal,
  type CardLightingMode,
  type CardPose,
} from "@/lib/cardLighting";

const FOIL_SWEEP_PERIOD_S = 6.4;
const liveFoils = new Set<CardFoil>();
const animatedFoils = new Set<CardFoil>();
let sharedListenersInstalled = false;
let sharedUnsubscribePrefs: (() => void) | null = null;
let sharedUnsubscribeFinish: (() => void) | null = null;
let sharedReducedMotion: MediaQueryList | null = null;
let sharedSweepTickerInstalled = false;

const onSharedAnimationChange = (): void => {
  for (const foil of liveFoils) foil.syncAnimationFromHost();
};

const onSharedFinishChange = (): void => {
  for (const foil of liveFoils) foil.syncFinishFromHost();
};

const onSharedSweepTick = (): void => {
  if (animatedFoils.size === 0) {
    gsap.ticker.remove(onSharedSweepTick);
    sharedSweepTickerInstalled = false;
    return;
  }
  const phase = ((performance.now() / 1000) * Math.PI * 2) / FOIL_SWEEP_PERIOD_S;
  const px = 0.5 + Math.sin(phase) * 0.18;
  const py = 0.5 + Math.sin(phase * 2) * 0.12;
  for (const foil of animatedFoils) foil.applySharedShimmer(px, py);
};

function registerFoil(foil: CardFoil): void {
  liveFoils.add(foil);
  if (sharedListenersInstalled) return;
  sharedListenersInstalled = true;
  sharedUnsubscribePrefs = usePreferencesStore.subscribe((state, previous) => {
    if (state.inGameAnimations !== previous.inGameAnimations) onSharedAnimationChange();
  });
  sharedUnsubscribeFinish = useCardFinishPreview.subscribe((state, previous) => {
    if (state.mode !== previous.mode) onSharedFinishChange();
  });
  sharedReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  sharedReducedMotion.addEventListener("change", onSharedAnimationChange);
  document.addEventListener("visibilitychange", onSharedAnimationChange);
}

function unregisterFoil(foil: CardFoil): void {
  liveFoils.delete(foil);
  animatedFoils.delete(foil);
  if (animatedFoils.size === 0 && sharedSweepTickerInstalled) {
    gsap.ticker.remove(onSharedSweepTick);
    sharedSweepTickerInstalled = false;
  }
  if (liveFoils.size > 0 || !sharedListenersInstalled) return;
  sharedListenersInstalled = false;
  sharedUnsubscribePrefs?.();
  sharedUnsubscribePrefs = null;
  sharedUnsubscribeFinish?.();
  sharedUnsubscribeFinish = null;
  sharedReducedMotion?.removeEventListener("change", onSharedAnimationChange);
  sharedReducedMotion = null;
  document.removeEventListener("visibilitychange", onSharedAnimationChange);
}

function setFoilAnimated(foil: CardFoil, active: boolean): void {
  if (active) {
    animatedFoils.add(foil);
    if (!sharedSweepTickerInstalled) {
      sharedSweepTickerInstalled = true;
      gsap.ticker.add(onSharedSweepTick);
    }
  } else {
    animatedFoils.delete(foil);
    if (animatedFoils.size === 0 && sharedSweepTickerInstalled) {
      gsap.ticker.remove(onSharedSweepTick);
      sharedSweepTickerInstalled = false;
    }
  }
}

export class CardFoil extends Container {
  private finish: CardFoilShader | null = null;
  private sheen: CardFoilMesh | null = null;
  private readonly localPointer = new Point();
  private pointerParent: Container | null = null;
  private hovered = false;
  private enabled = false;
  private hasTexture = false;
  private texture: Texture | null = null;
  private textureUvs?: Float32Array;
  private sourceSprite: Sprite | null = null;
  private sourceRenderable = true;
  private physicalFoil = false;
  private cosmetics?: CardCosmetics;
  private etched = false;
  private surfaceW = -1;
  private surfaceH = -1;
  private surfaceRadius = -1;
  private readonly requestRender: () => void;
  private lighting: CardLightingMode = "pointer";
  private readonly cardNormal = new Float32Array([0, 0, 1]);

  constructor(requestRender: () => void) {
    super();
    this.requestRender = requestRender;
    this.eventMode = "none";
    this.interactiveChildren = false;
    this.visible = false;
    registerFoil(this);
    this.on("added", this.bindPointer);
    this.on("removed", this.bindPointer);
    this.onRender = () => {
      if (!this.finish) return;
      this.syncAnimation();
      this.finish.update(this.canAnimate() ? performance.now() / 1000 : 0, this.hovered);
    };
  }

  syncAnimationFromHost(): void {
    this.syncAnimation();
  }

  syncFinishFromHost(): void {
    this.syncFinish();
  }

  applySharedShimmer(px: number, py: number): void {
    if (!this.finish || !this.canAnimate()) {
      this.syncAnimation();
      return;
    }
    if (!this.hovered) {
      const pointer = this.finish.uniforms.pointer;
      pointer[0] = px;
      pointer[1] = py;
    }
    this.requestRender();
  }

  private readonly bindPointer = (): void => {
    this.pointerParent?.off("pointermove", this.movePointer);
    this.pointerParent?.off("pointerleave", this.leavePointer);
    this.pointerParent = this.parent;
    this.pointerParent?.on("pointermove", this.movePointer);
    this.pointerParent?.on("pointerleave", this.leavePointer);
    this.hovered = false;
    this.syncAnimation();
  };

  private readonly movePointer = (event: FederatedPointerEvent): void => {
    if (!this.finish || !this.canAnimate()) return;
    event.getLocalPosition(this, this.localPointer);
    const { uSize, pointer } = this.finish.uniforms;
    this.hovered =
      this.localPointer.x >= 0 &&
      this.localPointer.y >= 0 &&
      this.localPointer.x <= uSize[0] &&
      this.localPointer.y <= uSize[1];
    if (!this.hovered) {
      this.syncAnimation();
      return;
    }
    pointer[0] = this.localPointer.x / uSize[0];
    pointer[1] = this.localPointer.y / uSize[1];
    this.requestRender();
  };

  private readonly leavePointer = (): void => {
    this.hovered = false;
    this.syncAnimation();
  };

  private surfaceVisible(): boolean {
    if (!this.visible || !this.parent || document.hidden) return false;
    if (!this.renderable || this.alpha <= 0) return false;
    for (let ancestor: Container | null = this.parent; ancestor; ancestor = ancestor.parent) {
      if (!ancestor.visible || !ancestor.renderable || ancestor.alpha <= 0) return false;
    }
    return true;
  }

  private canAnimate(): boolean {
    return (
      this.surfaceVisible() &&
      animationsEnabled() &&
      usePreferencesStore.getState().inGameAnimations
    );
  }

  private readonly syncAnimation = (): void => {
    if (!this.finish) return;
    const visible = this.surfaceVisible();
    this.finish.setTexture(visible ? this.texture : null, this.textureUvs);
    if (this.sourceSprite)
      this.sourceSprite.renderable =
        this.sourceRenderable &&
        !(this.visible && this.sheen?.rendered && this.finish.uniforms.heatDeformation > 0);
    const animate =
      visible && animationsEnabled() && usePreferencesStore.getState().inGameAnimations;
    if (!animate) {
      setFoilAnimated(this, false);
      if (
        (!animationsEnabled() || !usePreferencesStore.getState().inGameAnimations) &&
        (this.finish.uniforms.pointer[0] !== 0.5 || this.finish.uniforms.pointer[1] !== 0.5)
      ) {
        this.finish.uniforms.pointer.fill(0.5);
        this.requestRender();
      }
      return;
    }
    setFoilAnimated(this, true);
  };

  setSurface(width: number, height: number, radius: number, _theme: Theme): void {
    if (
      this.finish &&
      this.surfaceW === width &&
      this.surfaceH === height &&
      this.surfaceRadius === radius
    ) {
      return;
    }
    this.surfaceW = width;
    this.surfaceH = height;
    this.surfaceRadius = radius;
    if (!this.finish) {
      this.finish = createCardFoilShader(this.requestRender);
      this.sheen = new CardFoilMesh(this.finish);
      this.finish.setLighting(this.lighting, this.cardNormal);
      this.addChild(this.sheen);
    }
    this.sheen!.scale.set(width, height);
    this.finish.uniforms.uSize[0] = width;
    this.finish.uniforms.uSize[1] = height;
    this.finish.uniforms.uRadius = radius;
    this.syncFinish();
  }

  setTexture(texture: Texture | null, uvs?: Float32Array, sourceSprite?: Sprite): void {
    if (this.sourceSprite !== (sourceSprite ?? null)) {
      if (this.sourceSprite) this.sourceSprite.renderable = this.sourceRenderable;
      this.sourceSprite = sourceSprite ?? null;
      this.sourceRenderable = sourceSprite?.renderable ?? true;
    }
    if (this.sheen && texture !== this.texture) this.sheen.rendered = false;
    this.hasTexture = !!texture && !texture.destroyed;
    this.texture = this.hasTexture ? texture : null;
    this.textureUvs = uvs;
    this.syncFinish();
  }

  setArtWindows(regions: readonly CardFoilRegion[]): void {
    this.finish?.setArtWindows(regions);
  }

  setExclusions(regions: readonly CardFoilRegion[]): void {
    this.finish?.setExclusions(regions);
  }
  setLighting(mode: CardLightingMode, pose?: CardPose): void {
    this.lighting = mode;
    writeCardPoseNormal(this.cardNormal, pose ?? DEFAULT_CARD_POSE);
    this.finish?.setLighting(mode, this.cardNormal);
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.syncFinish();
  }

  setAppearance(foil: boolean, cosmetics?: CardCosmetics, etched = false): void {
    if (this.physicalFoil === foil && this.cosmetics === cosmetics && this.etched === etched)
      return;
    this.physicalFoil = foil;
    this.cosmetics = cosmetics;
    this.etched = etched;
    this.syncFinish();
  }

  private syncFinish(): void {
    const mode =
      useCardFinishPreview.getState().mode ??
      resolveCardFinish(this.physicalFoil, this.cosmetics, this.etched);
    const program = this.finish?.shader.glProgram;
    this.finish?.setMode(mode, this.cosmetics);
    if (this.sheen && program !== this.finish?.shader.glProgram) this.sheen.rendered = false;
    this.visible = this.enabled && this.hasTexture && hasCardFinishEffects(mode, this.cosmetics);
    this.syncAnimation();
    this.requestRender();
  }

  override destroy(_options?: DestroyOptions): void {
    if (this.sourceSprite) this.sourceSprite.renderable = this.sourceRenderable;
    this.onRender = null;
    unregisterFoil(this);
    this.pointerParent?.off("pointermove", this.movePointer);
    this.pointerParent?.off("pointerleave", this.leavePointer);
    this.off("added", this.bindPointer);
    this.off("removed", this.bindPointer);
    super.destroy({ children: true });
    this.finish?.destroy();
    this.finish = null;
  }
}
