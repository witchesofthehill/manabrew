import { Container } from "pixi.js";
import type { Theme } from "@/hooks/useTheme";
import { animationsEnabled } from "@/pixi/effects/enabled";
import { gsap } from "@/pixi/effects/gsap";
import { PlayerHudCapsule } from "./PlayerHudCapsule";
import { PlayerHudTooltip } from "./PlayerHudTooltip";
import type { PlayerHudSpec } from "./playerHud.types";
import type { ScreenBounds, ScreenPos } from "@/pixi/types";

export const SELF_PLAYER_HUD_HEIGHT_PX = 58;
export const OPPONENT_PLAYER_HUD_HEIGHT_PX = 58;
export const SELF_PLAYER_HUD_MIN_WIDTH_PX = 272;
export const MOBILE_PLAYER_HUD_MAX_WIDTH_PX = 96;
export const MOBILE_PLAYER_HUD_MIN_WIDTH_PX = 88;
export const PLAYER_HUD_HAND_GAP_PX = 8;
export const MOBILE_PLAYER_HUD_HEIGHT_PX = 36;
export const PLAYER_PANEL_WIDTH = 280;
export const PLAYER_PANEL_EDGE_GAP = 12;

// Above this y a capsule is a top-anchored opponent, so its tooltip drops below
// the badge instead of rising above it (off the top edge).
const ANCHOR_BELOW_Y = 200;

export class PlayerHudLayer {
  readonly container: Container;
  private theme: Theme;
  private onTarget: (playerId: string) => void;
  private onShowSheet: (playerId: string) => void;
  private capsules = new Map<string, PlayerHudCapsule>();
  private tooltip: PlayerHudTooltip;
  private compact = false;
  private boundsDebug = false;
  private squareAvatars = false;

  constructor(
    theme: Theme,
    onTarget: (playerId: string) => void,
    onShowSheet: (playerId: string) => void,
  ) {
    this.theme = theme;
    this.onTarget = onTarget;
    this.onShowSheet = onShowSheet;
    this.container = new Container();
    this.container.sortableChildren = true;
    this.tooltip = new PlayerHudTooltip(theme);
    this.tooltip.container.zIndex = 1000;
    this.container.addChild(this.tooltip.container);
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.tooltip.setTheme(theme);
    for (const capsule of this.capsules.values()) capsule.setTheme(theme);
  }

  setViewport(width: number, height: number): void {
    this.tooltip.setViewport(width, height);
  }

  setBars(specs: PlayerHudSpec[]): void {
    const seen = new Set<string>();
    for (const spec of specs) {
      seen.add(spec.playerId);
      let capsule = this.capsules.get(spec.playerId);
      if (!capsule) {
        capsule = new PlayerHudCapsule(
          this.theme,
          spec,
          () => this.onTarget(spec.playerId),
          () => this.onShowSheet(spec.playerId),
          (content, cx, top, bottom, color) => {
            if (!content) this.tooltip.hide();
            else this.tooltip.show(content, cx!, top!, bottom!, top! < ANCHOR_BELOW_Y, color!);
          },
        );
        this.container.addChild(capsule.container);
        this.capsules.set(spec.playerId, capsule);
        capsule.setCompact(this.compact);
        capsule.setBoundsDebug(this.boundsDebug);
        capsule.setSquareAvatar(this.squareAvatars);
      }
      capsule.setSpec(spec);
    }
    for (const [id, capsule] of [...this.capsules]) {
      if (seen.has(id)) continue;
      capsule.destroy();
      this.capsules.delete(id);
    }
  }

  setRect(
    playerId: string,
    x: number,
    y: number,
    width: number,
    height: number,
    column: boolean,
  ): void {
    this.capsules.get(playerId)?.setRect(x, y, width, height, column);
  }

  setCompact(compact: boolean): void {
    if (this.compact === compact) return;
    this.compact = compact;
    for (const capsule of this.capsules.values()) capsule.setCompact(compact);
  }
  setSquareAvatars(square: boolean): void {
    if (this.squareAvatars === square) return;
    this.squareAvatars = square;
    for (const capsule of this.capsules.values()) capsule.setSquareAvatar(square);
  }

  setBoundsDebug(on: boolean): void {
    if (this.boundsDebug === on) return;
    this.boundsDebug = on;
    for (const capsule of this.capsules.values()) capsule.setBoundsDebug(on);
  }

  getPlayerAnchor(playerId: string): ScreenPos | null {
    return this.capsules.get(playerId)?.getAvatarCenter() ?? null;
  }

  pulseImpact(playerId: string, power: number): void {
    if (!animationsEnabled()) return;
    const capsule = this.capsules.get(playerId);
    if (!capsule || capsule.container.destroyed) return;
    const ultra = power > 12;
    const massive = power > 6;
    const kick = ultra ? 20 : massive ? 15 : Math.min(11, 4 + power * 0.95);
    const duration = ultra ? 0.42 : massive ? 0.33 : 0.22;
    gsap.killTweensOf(capsule.container.pivot);
    gsap.fromTo(
      capsule.container.pivot,
      { y: kick },
      {
        y: 0,
        duration,
        ease: ultra
          ? "elastic.out(1.3, 0.34)"
          : massive
            ? "elastic.out(1.25, 0.38)"
            : "elastic.out(1.2, 0.42)",
      },
    );
  }

  setPromptReference(playerId: string | null, color: string | null): void {
    for (const [id, capsule] of this.capsules) {
      capsule.setPromptReference(id === playerId ? color : null);
    }
  }

  tick(): void {
    for (const capsule of this.capsules.values()) capsule.refreshMotion();
  }

  getZoneAnchor(playerId: string, zoneKey: string): ScreenPos | null {
    return this.capsules.get(playerId)?.getZoneAnchor(zoneKey) ?? null;
  }

  getCapsuleBounds(playerId: string): ScreenBounds | null {
    return this.capsules.get(playerId)?.getKeepOutBounds() ?? null;
  }

  destroy(): void {
    for (const capsule of this.capsules.values()) capsule.destroy();
    this.capsules.clear();
    this.container.destroy({ children: true });
  }
}
