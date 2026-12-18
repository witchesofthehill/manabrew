import { Container, Graphics, Sprite, type Texture } from "pixi.js";
import { CARD_H, CARD_W } from "@/components/game/game.constants";
import type { Theme } from "@/hooks/useTheme";
import type { CombatStrike, CombatStrikeWave } from "@/lib/combatStrikes";
import {
  playCombatDeathSound,
  playCombatImpactSound,
  preloadCombatImpactSounds,
  resetCombatImpactSoundTiming,
} from "@/lib/soundRuntime";
import type { CardSprite } from "@/pixi/CardSprite";
import { hexToNum, mixNum } from "@/pixi/colorUtils";
import { animationsEnabled } from "@/pixi/effects/enabled";
import { gsap } from "@/pixi/effects/gsap";

export interface CombatParticipantHandle {
  cardId: string;
  sprite: CardSprite;
  startX: number;
  startY: number;
  restScale: number;
  restRotation: number;
  getRestPos: () => { x: number; y: number; scale: number; rotation: number };
  release: (died: boolean) => void;
}

export interface CombatImpactPoint {
  x: number;
  y: number;
  ux: number;
  uy: number;
  stampedeLead?: boolean;
  stampedeAudioLead?: boolean;
  stampede?: boolean;
  massive?: boolean;
  ultraMassive?: boolean;
  stampedeTotalDamage?: number;
}

export interface CombatCardSnapshot {
  texture: Texture;
  width: number;
  height: number;
  release: () => void;
}

export interface CombatStrikeHost {
  getTheme(): Theme;
  getRoot(): Container;
  getGuestLayer(): Container;
  acquireParticipant(cardId: string): CombatParticipantHandle | null;
  getTargetCanvasPos(
    targetId: string,
    targetKind: "player" | "card",
  ): { x: number; y: number } | null;
  flashTargetCard(cardId: string): void;
  onPlayerImpact(playerId: string, intensity: number): void;
  onCombatImpact(strike: CombatStrike, impactPoint: CombatImpactPoint): void;
  onCombatWaveEnd(): void;
  snapshotSprite(sprite: CardSprite): CombatCardSnapshot | null;
}

export interface CombatStrikeTuning {
  unblocked?: {
    raiseMs?: number;
    raiseStaggerMs?: number;
    poiseHoldMs?: number;
    lungeMs?: number;
    hitStopMs?: number;
    returnMs?: number;
    strikeStaggerMs?: number;
    pullbackPx?: number;
    raiseScale?: number;
    lungeScale?: number;
  };
  blocked?: {
    windUpMs?: number;
    lungeMs?: number;
    returnMs?: number;
    staggerMs?: number;
  };
  shakeMultiplier?: number;
  onImpact?: (strike: CombatStrike, impactPoint: CombatImpactPoint) => void;
  onDeath?: (cardId: string) => void;
}

interface StrikePacing {
  windUp: number;
  lunge: number;
  returnDur: number;
  stagger: number;
  shakeScale: number;
}

interface UnblockedPacing {
  raiseDur: number;
  raiseStagger: number;
  poiseHold: number;
  lungeDur: number;
  hitStop: number;
  returnDur: number;
  strikeStagger: number;
  shakeScale: number;
}

function computeBlockedPacing(count: number): StrikePacing {
  if (count <= 1) {
    return { windUp: 0.125, lunge: 0.11, returnDur: 0.22, stagger: 0, shakeScale: 1 };
  }
  if (count <= 3) {
    return { windUp: 0.115, lunge: 0.105, returnDur: 0.2, stagger: 0.13, shakeScale: 0.92 };
  }
  if (count <= 5) {
    return { windUp: 0.11, lunge: 0.1, returnDur: 0.19, stagger: 0.11, shakeScale: 0.85 };
  }
  if (count <= 7) {
    return { windUp: 0.1, lunge: 0.095, returnDur: 0.18, stagger: 0.08, shakeScale: 0.78 };
  }
  return {
    windUp: 0.125,
    lunge: 0.11,
    returnDur: 0.22,
    stagger: 0,
    shakeScale: 1,
  };
}

function computeUnblockedPacing(count: number): UnblockedPacing {
  if (count <= 1) {
    return {
      raiseDur: 0.27,
      raiseStagger: 0,
      poiseHold: 0,
      lungeDur: 0.085,
      hitStop: 0.065,
      returnDur: 0.33,
      strikeStagger: 0,
      shakeScale: 1,
    };
  }
  if (count <= 3) {
    return {
      raiseDur: 0.27,
      raiseStagger: 0.065,
      poiseHold: 0,
      lungeDur: 0.085,
      hitStop: 0.065,
      returnDur: 0.33,
      strikeStagger: 0.145,
      shakeScale: 0.9,
    };
  }
  if (count <= 5) {
    return {
      raiseDur: 0.26,
      raiseStagger: 0.055,
      poiseHold: 0,
      lungeDur: 0.085,
      hitStop: 0.06,
      returnDur: 0.31,
      strikeStagger: 0.125,
      shakeScale: 0.82,
    };
  }
  if (count <= 7) {
    return {
      raiseDur: 0.245,
      raiseStagger: 0.04,
      poiseHold: 0,
      lungeDur: 0.08,
      hitStop: 0.055,
      returnDur: 0.29,
      strikeStagger: 0.085,
      shakeScale: 0.74,
    };
  }
  return {
    raiseDur: 0.27,
    raiseStagger: 0,
    poiseHold: 0,
    lungeDur: 0.085,
    hitStop: 0.065,
    returnDur: 0.33,
    strikeStagger: 0,
    shakeScale: 1,
  };
}

type ImpactTier = 0 | 1 | 2;

interface CameraShakeState {
  amp: number;
  dirX: number;
  dirY: number;
  elapsedMs: number;
  durationMs: number;
  tier: ImpactTier;
}

interface ActiveWave {
  timeline: gsap.core.Timeline;
  handles: CombatParticipantHandle[];
  diedIds: Set<string>;
  releasedIds: Set<string>;
  endAtMs: number;
}

const MAX_SHAKE_AMP_PX = 42;
const SPARK_COUNT = 6;
const MAX_ANIMATED_STAMPEDE_FLYERS = 16;
const DEATH_CRACK_FREEZE_SEC = 0.055;
const DEATH_SPLIT_DUR_SEC = 0.29;

interface CrackGeometry {
  strokePts: Array<{ x: number; y: number }>;
  maskPts: Array<{ x: number; y: number }>;
  hw: number;
  hh: number;
  pad: number;
}

function hashCardId(cardId: string): number {
  let h = 2166136261;
  for (let i = 0; i < cardId.length; i++) {
    h ^= cardId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildCrackGeometry(
  width: number,
  height: number,
  slopeSign: number,
  cardId: string,
): CrackGeometry {
  const hw = width / 2;
  const hh = height / 2;
  const pad = 4;
  const h = hashCardId(cardId);
  const yBias = ((h % 13) / 12 - 0.5) * hh * 0.16;
  const y0 = slopeSign * (-hh * 0.36) + yBias;
  const y4 = slopeSign * (hh * 0.4) - yBias * 0.6;
  const kinkA = ((h % 5) - 2) * 0.014;
  const kinkB = (((h >> 3) % 5) - 2) * 0.014;
  const lerpY = (t: number) => y0 + (y4 - y0) * t;
  const strokePts = [
    { x: -hw, y: y0 },
    { x: -hw * 0.46, y: lerpY(0.27) + hh * (0.075 + kinkA) * slopeSign },
    { x: hw * 0.04, y: lerpY(0.52) - hh * (0.068 + kinkB) * slopeSign },
    { x: hw * 0.52, y: lerpY(0.76) + hh * (0.06 - kinkA) * slopeSign },
    { x: hw, y: y4 },
  ];
  const maskPts = [{ x: -hw - pad, y: y0 }, ...strokePts.slice(1, -1), { x: hw + pad, y: y4 }];
  return { strokePts, maskPts, hw, hh, pad };
}

function strokePolyline(
  gfx: Graphics,
  pts: Array<{ x: number; y: number }>,
  color: number,
  width: number,
  alpha: number,
): void {
  if (pts.length < 2) return;
  gfx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    gfx.lineTo(pts[i]!.x, pts[i]!.y);
  }
  gfx.stroke({ color, width, alpha, cap: "round", join: "miter" });
}

function impactTierForPower(power: number): ImpactTier {
  if (power > 12) return 2;
  if (power > 6) return 1;
  return 0;
}

export class CombatStrikeController {
  private readonly host: CombatStrikeHost;
  private activeWaves = new Set<ActiveWave>();
  private transientEffects = new Set<Container>();
  private transientSnapshotReleases = new Set<() => void>();
  private transientTimelines = new Set<gsap.core.Timeline>();
  private shake: CameraShakeState | null = null;
  private lastWaveKey: string | null = null;

  constructor(host: CombatStrikeHost) {
    this.host = host;
  }

  remainingMs(): number {
    const now = performance.now();
    let maxRemaining = 0;
    for (const wave of this.activeWaves) {
      maxRemaining = Math.max(maxRemaining, wave.endAtMs - now);
    }
    return Math.min(2200, Math.max(0, maxRemaining));
  }

  playWave(wave: CombatStrikeWave, tuning?: CombatStrikeTuning): boolean {
    if (!animationsEnabled()) return false;
    if (wave.key && wave.key === this.lastWaveKey) return false;
    this.lastWaveKey = wave.key;

    const prepared: Array<{
      strike: CombatStrike;
      attacker: CombatParticipantHandle;
      blockers: CombatParticipantHandle[];
      target: { x: number; y: number };
    }> = [];

    const totalUnblockedStrikes = wave.strikes.filter((s) => s.blockerIds.length === 0);
    const totalUnblockedDamageByTarget = new Map<string, number>();
    for (const s of totalUnblockedStrikes) {
      totalUnblockedDamageByTarget.set(
        s.targetId,
        (totalUnblockedDamageByTarget.get(s.targetId) ?? 0) + s.power,
      );
    }
    let allowedUnblockedIds: Set<string> | null = null;
    if (totalUnblockedStrikes.length > MAX_ANIMATED_STAMPEDE_FLYERS) {
      allowedUnblockedIds = new Set<string>();
      for (const s of totalUnblockedStrikes) {
        if (s.power >= 6) allowedUnblockedIds.add(s.attackerId);
      }
      const stride = totalUnblockedStrikes.length / MAX_ANIMATED_STAMPEDE_FLYERS;
      for (
        let slot = 0;
        slot < MAX_ANIMATED_STAMPEDE_FLYERS &&
        allowedUnblockedIds.size < MAX_ANIMATED_STAMPEDE_FLYERS;
        slot++
      ) {
        const idx = Math.min(totalUnblockedStrikes.length - 1, Math.floor(slot * stride));
        allowedUnblockedIds.add(totalUnblockedStrikes[idx]!.attackerId);
      }
    }

    const claimed = new Set<string>();
    for (const strike of wave.strikes) {
      if (claimed.has(strike.attackerId)) continue;
      if (
        strike.blockerIds.length === 0 &&
        allowedUnblockedIds !== null &&
        !allowedUnblockedIds.has(strike.attackerId)
      ) {
        continue;
      }
      const attacker = this.host.acquireParticipant(strike.attackerId);
      if (!attacker) continue;

      const blockers: CombatParticipantHandle[] = [];
      for (const blockerId of strike.blockerIds) {
        if (claimed.has(blockerId)) continue;
        const handle = this.host.acquireParticipant(blockerId);
        if (handle) blockers.push(handle);
      }

      let target: { x: number; y: number } | null = null;
      if (blockers.length > 0) {
        const sum = blockers.reduce((acc, b) => ({ x: acc.x + b.startX, y: acc.y + b.startY }), {
          x: 0,
          y: 0,
        });
        target = { x: sum.x / blockers.length, y: sum.y / blockers.length };
      } else {
        target = this.host.getTargetCanvasPos(strike.targetId, strike.targetKind);
      }

      if (!target) {
        attacker.release(strike.attackerDied);
        for (const b of blockers) b.release(strike.diedBlockerIds.includes(b.cardId));
        continue;
      }

      claimed.add(attacker.cardId);
      for (const b of blockers) claimed.add(b.cardId);
      prepared.push({ strike, attacker, blockers, target });
    }

    if (prepared.length === 0) return false;
    preloadCombatImpactSounds();
    resetCombatImpactSoundTiming();
    prepared.sort((a, b) => {
      const aUnblocked = a.blockers.length === 0 ? 1 : 0;
      const bUnblocked = b.blockers.length === 0 ? 1 : 0;
      if (aUnblocked !== bUnblocked) return aUnblocked - bUnblocked;
      const aTier = impactTierForPower(Math.max(a.strike.power, a.strike.maxBlockerPower));
      const bTier = impactTierForPower(Math.max(b.strike.power, b.strike.maxBlockerPower));
      if (aTier !== bTier) return aTier - bTier;
      return a.attacker.startX - b.attacker.startX;
    });

    const blockedCount = prepared.filter((item) => item.blockers.length > 0).length;
    const unblockedCount = prepared.length - blockedCount;
    const rawUnblockedCount = totalUnblockedStrikes.length;
    const blockedStampede = blockedCount >= 8;
    const blockedMassive =
      blockedCount >= 12 ||
      (blockedStampede &&
        prepared.some(
          (item) =>
            item.blockers.length > 0 &&
            Math.max(item.strike.power, item.strike.maxBlockerPower) > 12,
        ));
    const unblockedStampede = rawUnblockedCount >= 8;
    const unblockedMassive =
      rawUnblockedCount >= 12 ||
      (unblockedStampede && totalUnblockedStrikes.some((s) => s.power > 12));
    const unblockedTotalPower = totalUnblockedStrikes.reduce((sum, s) => sum + s.power, 0);
    const blockedTotalPower = prepared.reduce(
      (sum, item) =>
        item.blockers.length > 0
          ? sum + Math.max(item.strike.power, item.strike.maxBlockerPower)
          : sum,
      0,
    );
    const baseBlocked = computeBlockedPacing(Math.max(1, blockedCount));
    const baseUnblocked = computeUnblockedPacing(Math.max(1, unblockedCount));
    const blockedSpeedScale = blockedStampede ? 1 : blockedCount > 5 ? 0.9 : 1;
    const unblockedSpeedScale = unblockedStampede ? 1 : unblockedCount > 5 ? 0.9 : 1;
    const blockedStaggerScale = blockedStampede ? 0 : blockedCount > 5 ? 0.65 : 1;
    const unblockedStaggerScale = unblockedStampede ? 0 : unblockedCount > 5 ? 0.6 : 1;
    const shakeMult = tuning?.shakeMultiplier ?? 1;
    const blockedPacing: StrikePacing = {
      windUp:
        tuning?.blocked?.windUpMs != null
          ? (tuning.blocked.windUpMs / 1000) * blockedSpeedScale
          : baseBlocked.windUp,
      lunge:
        tuning?.blocked?.lungeMs != null
          ? (tuning.blocked.lungeMs / 1000) * blockedSpeedScale
          : baseBlocked.lunge,
      returnDur:
        tuning?.blocked?.returnMs != null
          ? (tuning.blocked.returnMs / 1000) * blockedSpeedScale
          : baseBlocked.returnDur,
      stagger:
        tuning?.blocked?.staggerMs != null
          ? (tuning.blocked.staggerMs / 1000) * blockedStaggerScale
          : baseBlocked.stagger,
      shakeScale: baseBlocked.shakeScale * shakeMult,
    };
    const unblockedPacing: UnblockedPacing = {
      raiseDur:
        tuning?.unblocked?.raiseMs != null
          ? (tuning.unblocked.raiseMs / 1000) * unblockedSpeedScale
          : baseUnblocked.raiseDur,
      raiseStagger:
        tuning?.unblocked?.raiseStaggerMs != null
          ? (tuning.unblocked.raiseStaggerMs / 1000) * unblockedStaggerScale
          : baseUnblocked.raiseStagger,
      poiseHold:
        tuning?.unblocked?.poiseHoldMs != null
          ? (tuning.unblocked.poiseHoldMs / 1000) * unblockedSpeedScale
          : baseUnblocked.poiseHold,
      lungeDur:
        tuning?.unblocked?.lungeMs != null
          ? (tuning.unblocked.lungeMs / 1000) * unblockedSpeedScale
          : baseUnblocked.lungeDur,
      hitStop:
        tuning?.unblocked?.hitStopMs != null
          ? (tuning.unblocked.hitStopMs / 1000) * unblockedSpeedScale
          : baseUnblocked.hitStop,
      returnDur:
        tuning?.unblocked?.returnMs != null
          ? (tuning.unblocked.returnMs / 1000) * unblockedSpeedScale
          : baseUnblocked.returnDur,
      strikeStagger:
        tuning?.unblocked?.strikeStaggerMs != null
          ? (tuning.unblocked.strikeStaggerMs / 1000) * unblockedStaggerScale
          : baseUnblocked.strikeStagger,
      shakeScale: baseUnblocked.shakeScale * shakeMult,
    };
    const unblockedPullback = tuning?.unblocked?.pullbackPx ?? 22;
    const unblockedRaiseScaleMult = tuning?.unblocked?.raiseScale ?? 1.24;
    const unblockedLungeScaleMult = tuning?.unblocked?.lungeScale ?? 1.3;
    const guestLayer = this.host.getGuestLayer();
    const timeline = gsap.timeline();
    const allHandles: CombatParticipantHandle[] = [];
    const diedIds = new Set<string>();
    const releasedIds = new Set<string>();

    const releaseOnce = (handle: CombatParticipantHandle, died: boolean) => {
      if (releasedIds.has(handle.cardId)) return;
      releasedIds.add(handle.cardId);
      handle.release(died);
    };

    let blockedIdx = 0;
    let unblockedIdx = 0;
    const seenStampedeTargets = new Set<string>();
    let blockedStageEndSec = 0;
    let unblockedStageScheduled = false;
    let lastUnblockedLaunchAt: number | null = null;
    let lastUnblockedTier: ImpactTier = 0;
    let impactSoundIdx = 0;
    let maxEndSec = 0;

    const scheduleDeath = (
      handle: CombatParticipantHandle,
      deathAt: number,
      knockX: number,
      knockY: number,
      slopeSign: number,
    ) => {
      const sprite = handle.sprite;
      let crack: CrackGeometry | null = null;
      timeline.call(
        () => {
          if (sprite.destroyed) return;
          sprite.setDoomed(true);
          const w = sprite.pivot.x > 0 ? sprite.pivot.x * 2 : CARD_W;
          const h = sprite.pivot.y > 0 ? sprite.pivot.y * 2 : CARD_H;
          crack = buildCrackGeometry(w, h, slopeSign, handle.cardId);
          this.spawnCrackFlash(
            sprite.x,
            sprite.y,
            sprite.rotation,
            sprite.scale.x,
            sprite.scale.y,
            sprite.zIndex + 2,
            crack,
          );
        },
        [],
        deathAt,
      );
      const splitAt = deathAt + DEATH_CRACK_FREEZE_SEC;
      timeline.call(
        () => {
          if (sprite.destroyed) {
            releaseOnce(handle, true);
            return;
          }
          sprite.setDoomed(true);
          const snap = this.host.snapshotSprite(sprite);
          if (snap) {
            const x = sprite.x;
            const y = sprite.y;
            const rot = sprite.rotation;
            const sx = sprite.scale.x;
            const sy = sprite.scale.y;
            const zIndex = sprite.zIndex;
            const geom =
              crack &&
              Math.abs(crack.hw * 2 - snap.width) < 1 &&
              Math.abs(crack.hh * 2 - snap.height) < 1
                ? crack
                : buildCrackGeometry(snap.width, snap.height, slopeSign, handle.cardId);
            sprite.alpha = 0;
            sprite.setElevation(0);
            releaseOnce(handle, true);
            this.spawnDeathSplit(snap, x, y, rot, sx, sy, zIndex, knockX, knockY, slopeSign, geom);
            return;
          }
          this.spawnDeathShatter(sprite.x, sprite.y, knockX, knockY);
          const fallback = gsap.timeline({
            onComplete: () => {
              this.transientTimelines.delete(fallback);
              if (!sprite.destroyed) sprite.setElevation(0);
              releaseOnce(handle, true);
            },
          });
          this.transientTimelines.add(fallback);
          fallback.to(sprite, {
            x: sprite.x + knockX * 28,
            y: sprite.y + knockY * 28,
            rotation: handle.restRotation + slopeSign * 0.28,
            alpha: 0,
            pixi: { scaleX: handle.restScale * 0.72, scaleY: handle.restScale * 0.72 },
            duration: 0.24,
            ease: "power2.in",
          });
        },
        [],
        splitAt,
      );
      maxEndSec = Math.max(maxEndSec, splitAt + DEATH_SPLIT_DUR_SEC);
    };

    const triggerImpactSound = (
      strike: CombatStrike,
      impactPoint: CombatImpactPoint,
      soundPower: number,
    ) => {
      const hasDeath = strike.attackerDied || strike.diedBlockerIds.length > 0;
      if (tuning?.onImpact) {
        tuning.onImpact(strike, impactPoint);
        if (hasDeath) {
          if (tuning.onDeath) tuning.onDeath(strike.attackerId);
          else playCombatDeathSound();
        }
        return;
      }
      this.host.onCombatImpact(strike, impactPoint);
      if (hasDeath) {
        playCombatDeathSound();
        return;
      }
      if (!impactPoint.stampede || (impactPoint.stampedeAudioLead ?? impactPoint.stampedeLead)) {
        if (
          playCombatImpactSound(impactSoundIdx, {
            power: soundPower,
            massive: impactPoint.massive,
            ultraMassive: impactPoint.ultraMassive,
          })
        ) {
          impactSoundIdx += 1;
        }
      }
    };

    prepared.forEach(({ strike, attacker, blockers, target }, index) => {
      allHandles.push(attacker, ...blockers);
      if (strike.attackerDied) diedIds.add(attacker.cardId);
      for (const id of strike.diedBlockerIds) diedIds.add(id);

      const dx = target.x - attacker.startX;
      const dy = target.y - attacker.startY;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / dist;
      const uy = dy / dist;
      const bankDir = dx >= 0 ? 1 : -1;
      const isBlocked = blockers.length > 0;
      const hitPower = Math.max(strike.power, strike.maxBlockerPower);

      const attSprite = attacker.sprite;
      if (attSprite.parent !== guestLayer) guestLayer.addChild(attSprite);
      attSprite.position.set(attacker.startX, attacker.startY);
      attSprite.zIndex = !isBlocked && blockedCount > 0 ? 2000 + index : 2200 + index * 4;

      if (isBlocked) {
        const myBlockedIdx = blockedIdx++;
        const tier: ImpactTier =
          blockedMassive || hitPower > 12 ? 2 : blockedStampede || hitPower > 6 ? 1 : 0;
        const massive = tier >= 1;
        const ultra = tier >= 2;
        const isStampedeLead = blockedStampede && myBlockedIdx === 0;
        const startAt = blockedStampede
          ? myBlockedIdx * Math.min(0.004, 0.03 / Math.max(1, blockedCount - 1))
          : myBlockedIdx * blockedPacing.stagger;
        const windUpDur = blockedPacing.windUp * (ultra ? 1.54 : massive ? 1.34 : 1);
        const lungeDur = blockedPacing.lunge * (ultra ? 1.18 : massive ? 1.1 : 1);
        const clashHold = ultra ? 0.145 : massive ? 0.08 : 0.02;
        const returnDur = blockedPacing.returnDur * (ultra ? 1.38 : massive ? 1.22 : 1);
        const impactAt = startAt + windUpDur + lungeDur;
        const pullback = ultra ? 32 : massive ? 24 : 15;
        const windX = attacker.startX - ux * pullback;
        const windY = attacker.startY - uy * pullback;
        const windScale = attacker.restScale * (ultra ? 1.44 : massive ? 1.31 : 1.18);
        const lungeScale = attacker.restScale * (ultra ? 1.52 : massive ? 1.36 : 1.2);
        const clashRatio = 0.56;
        const clashMidX = attacker.startX + dx * clashRatio;
        const clashMidY = attacker.startY + dy * clashRatio;
        const standOff = Math.min(20, dist * 0.22);
        const contactX = clashMidX - ux * standOff;
        const contactY = clashMidY - uy * standOff;
        const impactPointX = clashMidX;
        const impactPointY = clashMidY;

        timeline.call(
          () => {
            if (!attSprite.destroyed) attSprite.setElevation(1);
          },
          [],
          startAt,
        );
        timeline.to(
          attSprite,
          {
            x: windX,
            y: windY,
            rotation: attacker.restRotation - bankDir * 0.09,
            pixi: { scaleX: windScale, scaleY: windScale },
            duration: windUpDur,
            ease: "power2.out",
          },
          startAt,
        );
        timeline.to(
          attSprite,
          {
            x: contactX,
            y: contactY,
            rotation: attacker.restRotation + bankDir * 0.07,
            pixi: { scaleX: lungeScale, scaleY: lungeScale },
            duration: lungeDur,
            ease: "power3.in",
          },
          startAt + windUpDur,
        );

        for (const blocker of blockers) {
          const bSprite = blocker.sprite;
          if (bSprite.parent !== guestLayer) guestLayer.addChild(bSprite);
          bSprite.position.set(blocker.startX, blocker.startY);
          bSprite.zIndex = 2198 + index * 4;
          const bdx = attacker.startX - blocker.startX;
          const bdy = attacker.startY - blocker.startY;
          const bDist = Math.max(1, Math.hypot(bdx, bdy));
          const bux = bdx / bDist;
          const buy = bdy / bDist;
          const bWindX = blocker.startX - bux * 10;
          const bWindY = blocker.startY - buy * 10;
          const bLungeX = blocker.startX + bdx * 0.34 - bux * Math.min(18, bDist * 0.18);
          const bLungeY = blocker.startY + bdy * 0.34 - buy * Math.min(18, bDist * 0.18);
          const bWindScale = blocker.restScale * 1.1;
          const bLungeScale = blocker.restScale * 1.16;

          timeline.call(
            () => {
              if (!bSprite.destroyed) bSprite.setElevation(1);
            },
            [],
            startAt,
          );
          timeline.to(
            bSprite,
            {
              x: bWindX,
              y: bWindY,
              rotation: blocker.restRotation + bankDir * 0.06,
              pixi: { scaleX: bWindScale, scaleY: bWindScale },
              duration: windUpDur,
              ease: "power2.out",
            },
            startAt,
          );
          timeline.to(
            bSprite,
            {
              x: bLungeX,
              y: bLungeY,
              rotation: blocker.restRotation - bankDir * 0.05,
              pixi: { scaleX: bLungeScale, scaleY: bLungeScale },
              duration: lungeDur,
              ease: "power3.in",
            },
            startAt + windUpDur,
          );

          const blockerDied = strike.diedBlockerIds.includes(blocker.cardId);
          if (blockerDied) {
            scheduleDeath(blocker, impactAt + clashHold, -bux, -buy, bankDir >= 0 ? 1 : -1);
            blockedStageEndSec = Math.max(
              blockedStageEndSec,
              impactAt + clashHold + DEATH_CRACK_FREEZE_SEC + DEATH_SPLIT_DUR_SEC * 0.82,
            );
          } else {
            timeline.to(
              bSprite,
              {
                x: () => blocker.getRestPos().x,
                y: () => blocker.getRestPos().y,
                rotation: () => blocker.getRestPos().rotation,
                pixi: { scaleX: blocker.restScale, scaleY: blocker.restScale },
                duration: returnDur,
                ease: "power2.out",
                onComplete: () => {
                  if (!bSprite.destroyed) bSprite.setElevation(0);
                  releaseOnce(blocker, false);
                },
              },
              impactAt + clashHold,
            );
            blockedStageEndSec = Math.max(
              blockedStageEndSec,
              impactAt + clashHold + returnDur * 0.85,
            );
          }
        }

        timeline.call(
          () => {
            const now = performance.now();
            const slamPower = blockedStampede ? (ultra ? 15 : 10) : hitPower;
            if (!blockedStampede || isStampedeLead) {
              this.triggerCameraShake(ux, uy, slamPower, blockedPacing.shakeScale, tier);
            }
            this.spawnImpactBurst(impactPointX, impactPointY, ux, uy, tier);
            if (strike.maxBlockerPower > 0 && !attSprite.destroyed) {
              attSprite.playDamageHit(now);
              if (strike.attackerDied) attSprite.setDoomed(true);
            }
            for (const blocker of blockers) {
              if (!blocker.sprite.destroyed && strike.power > 0) {
                blocker.sprite.playDamageHit(now);
                if (strike.diedBlockerIds.includes(blocker.cardId)) {
                  blocker.sprite.setDoomed(true);
                }
              }
            }
            triggerImpactSound(
              strike,
              {
                x: impactPointX,
                y: impactPointY,
                ux,
                uy,
                stampede: blockedStampede,
                stampedeLead: isStampedeLead,
                massive,
                ultraMassive: ultra,
                stampedeTotalDamage: blockedStampede ? blockedTotalPower : undefined,
              },
              slamPower,
            );
          },
          [],
          impactAt,
        );

        if (strike.attackerDied) {
          scheduleDeath(attacker, impactAt + clashHold, -ux, -uy, bankDir >= 0 ? -1 : 1);
          blockedStageEndSec = Math.max(
            blockedStageEndSec,
            impactAt + clashHold + DEATH_CRACK_FREEZE_SEC + DEATH_SPLIT_DUR_SEC * 0.82,
          );
        } else {
          timeline.to(
            attSprite,
            {
              x: () => attacker.getRestPos().x,
              y: () => attacker.getRestPos().y,
              rotation: () => attacker.getRestPos().rotation,
              pixi: { scaleX: attacker.restScale, scaleY: attacker.restScale },
              duration: returnDur,
              ease: "power2.out",
              onComplete: () => {
                if (!attSprite.destroyed) attSprite.setElevation(0);
                releaseOnce(attacker, false);
              },
            },
            impactAt + clashHold,
          );
          maxEndSec = Math.max(maxEndSec, impactAt + clashHold + returnDur);
          blockedStageEndSec = Math.max(
            blockedStageEndSec,
            impactAt + clashHold + returnDur * 0.85,
          );
        }
        return;
      }

      const unblockedBaseAt = blockedCount > 0 ? blockedStageEndSec : 0;
      if (blockedCount > 0 && !unblockedStageScheduled) {
        unblockedStageScheduled = true;
        timeline.call(
          () => {
            impactSoundIdx = 0;
            resetCombatImpactSoundTiming();
          },
          [],
          unblockedBaseAt,
        );
      }

      const myUnblockedIdx = unblockedIdx++;
      const tier: ImpactTier =
        unblockedMassive || strike.power > 12 ? 2 : unblockedStampede || strike.power > 6 ? 1 : 0;
      const massive = tier >= 1;
      const ultra = tier >= 2;
      const isStampedeAudioLead = unblockedStampede && myUnblockedIdx === 0;
      const isStampedeTargetLead = unblockedStampede && !seenStampedeTargets.has(strike.targetId);
      if (isStampedeTargetLead) seenStampedeTargets.add(strike.targetId);
      const raiseAt =
        unblockedBaseAt +
        (unblockedStampede
          ? myUnblockedIdx * Math.min(0.003, 0.025 / Math.max(1, unblockedCount - 1))
          : myUnblockedIdx * unblockedPacing.raiseStagger);
      const myRaiseDur = unblockedPacing.raiseDur * (ultra ? 1.52 : massive ? 1.34 : 1);
      const myPoiseHold = unblockedPacing.poiseHold + (ultra ? 0.1 : massive ? 0.055 : 0);
      const myLungeDur = unblockedPacing.lungeDur * (ultra ? 1.16 : massive ? 1.12 : 1);
      const myHitStop = unblockedPacing.hitStop + (ultra ? 0.125 : massive ? 0.075 : 0);
      const myReturnDur = unblockedPacing.returnDur * (ultra ? 1.36 : massive ? 1.24 : 1);
      const raisedAt = raiseAt + myRaiseDur + myPoiseHold;
      let launchAt: number;
      if (unblockedStampede) {
        launchAt = raisedAt;
      } else {
        const extraBeat =
          lastUnblockedLaunchAt !== null
            ? (ultra ? 0.13 : massive ? 0.07 : 0) +
              (lastUnblockedTier === 2 ? 0.12 : lastUnblockedTier === 1 ? 0.08 : 0)
            : 0;
        launchAt =
          lastUnblockedLaunchAt === null
            ? raisedAt
            : Math.max(raisedAt, lastUnblockedLaunchAt + unblockedPacing.strikeStagger + extraBeat);
        lastUnblockedLaunchAt = launchAt;
        lastUnblockedTier = tier;
      }
      const impactAt = launchAt + myLungeDur;
      const returnAt = impactAt + myHitStop;

      const myPullback = Math.max(0, unblockedPullback + (ultra ? 22 : massive ? 14 : 0));
      const raiseX = attacker.startX - ux * myPullback;
      const raiseY = attacker.startY - uy * (myPullback * 1.15);
      const poiseX = raiseX - ux * (ultra ? 12 : massive ? 8 : 5);
      const poiseY = raiseY - uy * (ultra ? 14 : massive ? 9 : 6);
      const raiseScale =
        attacker.restScale * (unblockedRaiseScaleMult + (ultra ? 0.28 : massive ? 0.16 : 0));
      const lungeScale =
        attacker.restScale * (unblockedLungeScaleMult + (ultra ? 0.36 : massive ? 0.2 : 0));
      const standOff = strike.targetKind === "player" ? 20 : 24;
      const contactX = target.x - ux * Math.min(standOff, dist * 0.3);
      const contactY = target.y - uy * Math.min(standOff, dist * 0.3);
      const impactPointX = target.x - ux * Math.min(10, dist * 0.15);
      const impactPointY = target.y - uy * Math.min(10, dist * 0.15);

      timeline.call(
        () => {
          if (!attSprite.destroyed) {
            attSprite.zIndex = 2200 + index * 4;
            attSprite.setElevation(1);
          }
        },
        [],
        raiseAt,
      );
      timeline.to(
        attSprite,
        {
          x: raiseX,
          y: raiseY,
          rotation: attacker.restRotation - bankDir * 0.08,
          pixi: { scaleX: raiseScale, scaleY: raiseScale },
          duration: myRaiseDur,
          ease: "power2.out",
        },
        raiseAt,
      );
      const hoverDur = launchAt - (raiseAt + myRaiseDur);
      if (hoverDur > 0.005) {
        timeline.to(
          attSprite,
          {
            x: poiseX,
            y: poiseY,
            rotation: attacker.restRotation - bankDir * 0.1,
            duration: hoverDur,
            ease: "sine.inOut",
          },
          raiseAt + myRaiseDur,
        );
      }
      timeline.to(
        attSprite,
        {
          x: contactX,
          y: contactY,
          rotation: attacker.restRotation + bankDir * 0.07,
          pixi: { scaleX: lungeScale, scaleY: lungeScale },
          duration: myLungeDur,
          ease: "power3.in",
        },
        launchAt,
      );
      timeline.call(
        () => {
          const slamPower = unblockedStampede ? (ultra ? 15 : 10) : hitPower;
          if (!unblockedStampede || isStampedeAudioLead) {
            this.triggerCameraShake(ux, uy, slamPower, unblockedPacing.shakeScale, tier);
          }
          if (!unblockedStampede || isStampedeTargetLead) {
            this.spawnImpactBurst(impactPointX, impactPointY, ux, uy, tier);
          }
          if (strike.targetKind === "card") {
            this.host.flashTargetCard(strike.targetId);
          } else if (!unblockedStampede || isStampedeTargetLead) {
            this.host.onPlayerImpact(strike.targetId, slamPower);
          }
          triggerImpactSound(
            strike,
            {
              x: impactPointX,
              y: impactPointY,
              ux,
              uy,
              stampede: unblockedStampede,
              stampedeLead: isStampedeTargetLead,
              stampedeAudioLead: isStampedeAudioLead,
              massive,
              ultraMassive: ultra,
              stampedeTotalDamage: unblockedStampede
                ? (totalUnblockedDamageByTarget.get(strike.targetId) ?? unblockedTotalPower)
                : undefined,
            },
            slamPower,
          );
        },
        [],
        impactAt,
      );

      if (strike.attackerDied) {
        scheduleDeath(attacker, returnAt, -ux, -uy, bankDir >= 0 ? -1 : 1);
      } else {
        timeline.to(
          attSprite,
          {
            x: () => attacker.getRestPos().x,
            y: () => attacker.getRestPos().y,
            rotation: () => attacker.getRestPos().rotation,
            pixi: { scaleX: attacker.restScale, scaleY: attacker.restScale },
            duration: myReturnDur,
            ease: "power2.out",
            onComplete: () => {
              if (!attSprite.destroyed) attSprite.setElevation(0);
              releaseOnce(attacker, false);
            },
          },
          returnAt,
        );
        maxEndSec = Math.max(maxEndSec, returnAt + myReturnDur);
      }
    });

    const waveRecord: ActiveWave = {
      timeline,
      handles: allHandles,
      diedIds,
      releasedIds,
      endAtMs: performance.now() + maxEndSec * 1000,
    };
    this.activeWaves.add(waveRecord);
    timeline.eventCallback("onComplete", () => {
      this.activeWaves.delete(waveRecord);
      for (const handle of waveRecord.handles) {
        releaseOnce(handle, waveRecord.diedIds.has(handle.cardId));
      }
      if (this.activeWaves.size === 0) this.host.onCombatWaveEnd();
    });
    return true;
  }

  private triggerCameraShake(
    ux: number,
    uy: number,
    power: number,
    scale: number,
    tier: ImpactTier = 0,
  ): void {
    const resolvedTier = Math.max(tier, impactTierForPower(power)) as ImpactTier;
    const baseAmp = resolvedTier === 2 ? 38 : resolvedTier === 1 ? 24 : power >= 3 ? 9.5 : 6.0;
    const durationMs = resolvedTier === 2 ? 550 : resolvedTier === 1 ? 380 : power >= 3 ? 215 : 170;
    const nextAmp = Math.min(MAX_SHAKE_AMP_PX, baseAmp * scale);
    if (!this.shake) {
      this.shake = {
        amp: nextAmp,
        dirX: ux,
        dirY: uy,
        elapsedMs: 0,
        durationMs,
        tier: resolvedTier,
      };
      return;
    }
    const remainingFrac = Math.max(0, 1 - this.shake.elapsedMs / this.shake.durationMs);
    this.shake = {
      amp: Math.min(
        MAX_SHAKE_AMP_PX,
        Math.max(this.shake.amp * remainingFrac * 0.6 + nextAmp * 0.75, nextAmp),
      ),
      dirX: ux,
      dirY: uy,
      elapsedMs: 0,
      durationMs: Math.max(durationMs, this.shake.durationMs - this.shake.elapsedMs),
      tier: Math.max(resolvedTier, this.shake.tier) as ImpactTier,
    };
  }

  private spawnImpactBurst(x: number, y: number, ux: number, uy: number, tier: ImpactTier): void {
    const theme = this.host.getTheme();
    const guestLayer = this.host.getGuestLayer();
    const accent = hexToNum(theme.gameTheme.targeting.hostile);
    const coreColor = mixNum(hexToNum(theme.appTheme.foreground), accent, 0.25);
    const massive = tier >= 1;
    const ultra = tier >= 2;

    const group = new Container();
    group.eventMode = "none";
    group.position.set(x, y);
    group.zIndex = 2600;

    const ring = new Graphics()
      .circle(0, 0, ultra ? 34 : massive ? 28 : 16)
      .stroke({ color: accent, width: ultra ? 6 : massive ? 4.5 : 2.5 });
    const core = new Graphics()
      .circle(0, 0, ultra ? 24 : massive ? 18 : 10)
      .fill({ color: coreColor });
    group.addChild(ring, core);

    let outerRing: Graphics | null = null;
    if (massive) {
      outerRing = new Graphics()
        .circle(0, 0, ultra ? 40 : 32)
        .stroke({ color: coreColor, width: ultra ? 4.2 : 3.2 });
      group.addChild(outerRing);
    }

    let massiveRing: Graphics | null = null;
    if (massive) {
      massiveRing = new Graphics()
        .circle(0, 0, ultra ? 36 : 30)
        .stroke({ color: accent, width: ultra ? 3.2 : 2.4 });
      group.addChild(massiveRing);
    }

    let ultraRing: Graphics | null = null;
    if (ultra) {
      ultraRing = new Graphics().circle(0, 0, 44).stroke({ color: coreColor, width: 2.8 });
      group.addChild(ultraRing);
    }

    const baseAngle = Math.atan2(uy, ux);
    const sparkCount = ultra ? SPARK_COUNT + 10 : massive ? SPARK_COUNT + 5 : SPARK_COUNT;
    const sparks: Array<{ gfx: Graphics; vx: number; vy: number }> = [];
    for (let i = 0; i < sparkCount; i++) {
      const spread = (i / sparkCount) * Math.PI * 2 + baseAngle * 0.35;
      const len = ultra ? 30 : massive ? 22 : 11;
      const spark = new Graphics()
        .moveTo(0, 0)
        .lineTo(len, 0)
        .stroke({
          color: i % 2 === 0 ? coreColor : accent,
          width: ultra ? 4 : massive ? 3.2 : 2,
        });
      spark.rotation = spread;
      const dist = (ultra ? 74 : massive ? 54 : 24) + (i % 3) * 11;
      group.addChild(spark);
      sparks.push({ gfx: spark, vx: Math.cos(spread) * dist, vy: Math.sin(spread) * dist });
    }

    guestLayer.addChild(group);
    this.transientEffects.add(group);

    const fx = gsap.timeline({
      onComplete: () => {
        this.transientTimelines.delete(fx);
        this.transientEffects.delete(group);
        group.parent?.removeChild(group);
        group.destroy({ children: true });
      },
    });
    this.transientTimelines.add(fx);
    fx.fromTo(
      ring,
      { alpha: 0.94, pixi: { scaleX: 0.45, scaleY: 0.45 } },
      {
        alpha: 0,
        pixi: {
          scaleX: ultra ? 4.2 : massive ? 3.3 : 2.1,
          scaleY: ultra ? 4.2 : massive ? 3.3 : 2.1,
        },
        duration: ultra ? 0.48 : massive ? 0.36 : 0.25,
        ease: "power2.out",
      },
      0,
    );
    if (outerRing) {
      fx.fromTo(
        outerRing,
        { alpha: 0.85, pixi: { scaleX: 0.55, scaleY: 0.55 } },
        {
          alpha: 0,
          pixi: {
            scaleX: ultra ? 4.8 : 3.7,
            scaleY: ultra ? 4.8 : 3.7,
          },
          duration: ultra ? 0.54 : 0.42,
          ease: "power2.out",
        },
        0.02,
      );
    }
    if (massiveRing) {
      fx.fromTo(
        massiveRing,
        { alpha: 0.68, pixi: { scaleX: 0.55, scaleY: 0.55 } },
        {
          alpha: 0,
          pixi: { scaleX: ultra ? 5.2 : 3.8, scaleY: ultra ? 5.2 : 3.8 },
          duration: ultra ? 0.56 : 0.44,
          ease: "power2.out",
        },
        0.04,
      );
    }
    if (ultraRing) {
      fx.fromTo(
        ultraRing,
        { alpha: 0.62, pixi: { scaleX: 0.5, scaleY: 0.5 } },
        {
          alpha: 0,
          pixi: { scaleX: 5.8, scaleY: 5.8 },
          duration: 0.62,
          ease: "power2.out",
        },
        0.07,
      );
    }
    fx.fromTo(
      core,
      { alpha: 0.98, pixi: { scaleX: 0.5, scaleY: 0.5 } },
      {
        alpha: 0,
        pixi: {
          scaleX: ultra ? 3.2 : massive ? 2.3 : 1.5,
          scaleY: ultra ? 3.2 : massive ? 2.3 : 1.5,
        },
        duration: ultra ? 0.32 : massive ? 0.24 : 0.16,
        ease: "power2.out",
      },
      0,
    );
    for (const { gfx, vx, vy } of sparks) {
      fx.fromTo(
        gfx,
        { x: 0, y: 0, alpha: 0.95 },
        {
          x: vx,
          y: vy,
          alpha: 0,
          duration: ultra ? 0.44 : massive ? 0.34 : 0.22,
          ease: "power2.out",
        },
        0,
      );
    }
  }

  private spawnCrackFlash(
    x: number,
    y: number,
    rotation: number,
    scaleX: number,
    scaleY: number,
    zIndex: number,
    crack: CrackGeometry,
  ): void {
    const theme = this.host.getTheme();
    const guestLayer = this.host.getGuestLayer();
    const lethal = hexToNum(theme.gameTheme.pt.lethal);
    const core = mixNum(hexToNum(theme.appTheme.foreground), lethal, 0.16);

    const group = new Container();
    group.eventMode = "none";
    group.position.set(x, y);
    group.rotation = rotation;
    group.scale.set(scaleX, scaleY);
    group.zIndex = zIndex;

    const gfx = new Graphics();
    strokePolyline(gfx, crack.strokePts, lethal, 9, 0.88);
    strokePolyline(gfx, crack.strokePts, core, 3, 1);
    group.addChild(gfx);

    guestLayer.addChild(group);
    this.transientEffects.add(group);

    const fx = gsap.timeline({
      onComplete: () => {
        this.transientTimelines.delete(fx);
        this.transientEffects.delete(group);
        group.parent?.removeChild(group);
        group.destroy({ children: true });
      },
    });
    this.transientTimelines.add(fx);
    fx.fromTo(
      gfx,
      { alpha: 0.95, pixi: { scaleX: 0.84, scaleY: 0.84 } },
      {
        alpha: 1,
        pixi: { scaleX: 1.05, scaleY: 1.05 },
        duration: DEATH_CRACK_FREEZE_SEC,
        ease: "power2.out",
      },
      0,
    );
    fx.to(
      gfx,
      {
        alpha: 0,
        duration: 0.085,
        ease: "power2.in",
      },
      DEATH_CRACK_FREEZE_SEC,
    );
  }

  private spawnDeathSplit(
    snap: CombatCardSnapshot,
    x: number,
    y: number,
    rotation: number,
    scaleX: number,
    scaleY: number,
    zIndex: number,
    knockX: number,
    knockY: number,
    slopeSign: number,
    crack: CrackGeometry,
  ): void {
    const theme = this.host.getTheme();
    const guestLayer = this.host.getGuestLayer();
    const lethal = hexToNum(theme.gameTheme.pt.lethal);
    const core = mixNum(hexToNum(theme.appTheme.foreground), lethal, 0.22);
    const maskColor = hexToNum(theme.appTheme.foreground);
    const { hw, hh, pad, maskPts, strokePts } = crack;

    const polyA: number[] = [-hw - pad, -hh - pad, hw + pad, -hh - pad];
    for (let i = maskPts.length - 1; i >= 0; i--) {
      polyA.push(maskPts[i]!.x, maskPts[i]!.y);
    }
    const polyB: number[] = [];
    for (let i = 0; i < maskPts.length; i++) {
      polyB.push(maskPts[i]!.x, maskPts[i]!.y);
    }
    polyB.push(hw + pad, hh + pad, -hw - pad, hh + pad);

    const buildHalf = (poly: number[]) => {
      const half = new Container();
      half.eventMode = "none";
      const mask = new Graphics().poly(poly).fill({ color: maskColor });
      const spr = new Sprite(snap.texture);
      spr.anchor.set(0.5, 0.5);
      spr.mask = mask;
      const seam = new Graphics();
      strokePolyline(seam, strokePts, lethal, 4.5, 0.85);
      strokePolyline(seam, strokePts, core, 2, 0.96);
      half.addChild(mask, spr, seam);
      return { half, spr, seam };
    };

    const group = new Container();
    group.eventMode = "none";
    group.position.set(x, y);
    group.rotation = rotation;
    group.scale.set(scaleX, scaleY);
    group.zIndex = zIndex + 1;

    const upper = buildHalf(polyA);
    const lower = buildHalf(polyB);
    group.addChild(lower.half, upper.half);

    const p0 = strokePts[0]!;
    const pLast = strokePts[strokePts.length - 1]!;
    const dx = pLast.x - p0.x;
    const dy = pLast.y - p0.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const tx = dx / len;
    const ty = dy / len;
    const nx = dy / len;
    const ny = -dx / len;
    const sep = Math.round(snap.height * 0.145);
    const shear = Math.round(snap.height * 0.055);

    guestLayer.addChild(group);
    this.transientEffects.add(group);
    this.transientSnapshotReleases.add(snap.release);
    this.spawnSeamShards(x, y, rotation, scaleX, scaleY, zIndex + 2, knockX, knockY, crack);

    const fx = gsap.timeline({
      onComplete: () => {
        this.transientTimelines.delete(fx);
        this.transientEffects.delete(group);
        this.transientSnapshotReleases.delete(snap.release);
        upper.spr.mask = null;
        lower.spr.mask = null;
        group.parent?.removeChild(group);
        group.destroy({ children: true });
        snap.release();
      },
    });
    this.transientTimelines.add(fx);

    fx.to(
      group,
      {
        x: x + knockX * 20,
        y: y + knockY * 20,
        duration: DEATH_SPLIT_DUR_SEC,
        ease: "power2.out",
      },
      0,
    );
    fx.to(
      upper.half,
      {
        x: nx * sep + tx * shear,
        y: ny * sep + ty * shear,
        rotation: slopeSign * 0.22,
        pixi: { scaleX: 0.88, scaleY: 0.88 },
        duration: DEATH_SPLIT_DUR_SEC,
        ease: "power2.out",
      },
      0,
    );
    fx.to(
      lower.half,
      {
        x: -nx * sep - tx * shear,
        y: -ny * sep - ty * shear,
        rotation: -slopeSign * 0.24,
        pixi: { scaleX: 0.88, scaleY: 0.88 },
        duration: DEATH_SPLIT_DUR_SEC,
        ease: "power2.out",
      },
      0,
    );
    fx.to(
      [upper.seam, lower.seam],
      {
        alpha: 0,
        duration: 0.14,
        ease: "power2.out",
      },
      0,
    );
    fx.to(
      [upper.half, lower.half],
      {
        alpha: 0,
        duration: DEATH_SPLIT_DUR_SEC - 0.08,
        ease: "power2.in",
      },
      0.08,
    );
  }

  private spawnSeamShards(
    x: number,
    y: number,
    rotation: number,
    scaleX: number,
    scaleY: number,
    zIndex: number,
    knockX: number,
    knockY: number,
    crack: CrackGeometry,
  ): void {
    const theme = this.host.getTheme();
    const guestLayer = this.host.getGuestLayer();
    const lethal = hexToNum(theme.gameTheme.pt.lethal);
    const ember = mixNum(hexToNum(theme.appTheme.foreground), lethal, 0.45);
    const shadow = hexToNum(theme.gameTheme.canvas.shadow);

    const group = new Container();
    group.eventMode = "none";
    group.position.set(x, y);
    group.rotation = rotation;
    group.scale.set(scaleX, scaleY);
    group.zIndex = zIndex;

    const p0 = crack.strokePts[0]!;
    const pLast = crack.strokePts[crack.strokePts.length - 1]!;
    const len = Math.max(1, Math.hypot(pLast.x - p0.x, pLast.y - p0.y));
    const nx = (pLast.y - p0.y) / len;
    const ny = -(pLast.x - p0.x) / len;
    const cosR = Math.cos(-rotation);
    const sinR = Math.sin(-rotation);
    const localKnockX = knockX * cosR - knockY * sinR;
    const localKnockY = knockX * sinR + knockY * cosR;

    const shardCount = 10;
    const shards: Array<{
      gfx: Graphics;
      sx: number;
      sy: number;
      vx: number;
      vy: number;
      rot: number;
    }> = [];
    for (let i = 0; i < shardCount; i++) {
      const segIdx = Math.min(
        crack.strokePts.length - 2,
        Math.floor((i / shardCount) * (crack.strokePts.length - 1)),
      );
      const a = crack.strokePts[segIdx]!;
      const b = crack.strokePts[segIdx + 1]!;
      const t = ((i * 0.37) % 1) * 0.8 + 0.1;
      const sx = a.x + (b.x - a.x) * t;
      const sy = a.y + (b.y - a.y) * t;
      const side = i % 2 === 0 ? 1 : -1;
      const w = 6 + (i % 3) * 3.5;
      const h = 4 + ((i + 1) % 3) * 2.5;
      const color = i % 3 === 0 ? ember : i % 3 === 1 ? lethal : shadow;
      const shard = new Graphics()
        .moveTo(-w / 2, -h / 2)
        .lineTo(w / 2, -h * 0.2)
        .lineTo(w * 0.25, h / 2)
        .lineTo(-w * 0.4, h * 0.3)
        .closePath()
        .fill({ color });
      const speed = 34 + (i % 3) * 18 + Math.random() * 18;
      const jitterAngle = (Math.random() - 0.5) * 0.9;
      const baseAngle = Math.atan2(ny * side, nx * side) + jitterAngle;
      group.addChild(shard);
      shards.push({
        gfx: shard,
        sx,
        sy,
        vx: Math.cos(baseAngle) * speed + localKnockX * 22,
        vy: Math.sin(baseAngle) * speed + localKnockY * 22,
        rot: (Math.random() - 0.5) * 5.2,
      });
    }

    guestLayer.addChild(group);
    this.transientEffects.add(group);

    const fx = gsap.timeline({
      onComplete: () => {
        this.transientTimelines.delete(fx);
        this.transientEffects.delete(group);
        group.parent?.removeChild(group);
        group.destroy({ children: true });
      },
    });
    this.transientTimelines.add(fx);
    for (const { gfx, sx, sy, vx, vy, rot } of shards) {
      fx.fromTo(
        gfx,
        { x: sx, y: sy, alpha: 0.95, rotation: 0, pixi: { scaleX: 1, scaleY: 1 } },
        {
          x: sx + vx,
          y: sy + vy,
          alpha: 0,
          rotation: rot,
          pixi: { scaleX: 0.3, scaleY: 0.3 },
          duration: 0.3,
          ease: "power2.out",
        },
        0,
      );
    }
  }

  private spawnDeathShatter(x: number, y: number, dirX: number, dirY: number): void {
    const theme = this.host.getTheme();
    const guestLayer = this.host.getGuestLayer();
    const lethal = hexToNum(theme.gameTheme.pt.lethal);
    const ember = mixNum(hexToNum(theme.appTheme.foreground), lethal, 0.55);
    const shadow = hexToNum(theme.gameTheme.canvas.shadow);

    const group = new Container();
    group.eventMode = "none";
    group.position.set(x, y);
    group.zIndex = 2590;

    const shardCount = 9;
    const shards: Array<{ gfx: Graphics; vx: number; vy: number; rot: number }> = [];
    for (let i = 0; i < shardCount; i++) {
      const angle = (i / shardCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const w = 5 + (i % 3) * 3;
      const h = 4 + ((i + 1) % 3) * 2.5;
      const color = i % 3 === 0 ? ember : i % 3 === 1 ? lethal : shadow;
      const shard = new Graphics()
        .moveTo(-w / 2, -h / 2)
        .lineTo(w / 2, -h * 0.2)
        .lineTo(w * 0.2, h / 2)
        .lineTo(-w * 0.4, h * 0.3)
        .closePath()
        .fill({ color });
      const speed = 26 + (i % 3) * 14 + Math.random() * 14;
      group.addChild(shard);
      shards.push({
        gfx: shard,
        vx: Math.cos(angle) * speed + dirX * 20,
        vy: Math.sin(angle) * speed + dirY * 20,
        rot: (Math.random() - 0.5) * 4.5,
      });
    }

    guestLayer.addChild(group);
    this.transientEffects.add(group);

    const fx = gsap.timeline({
      onComplete: () => {
        this.transientTimelines.delete(fx);
        this.transientEffects.delete(group);
        group.parent?.removeChild(group);
        group.destroy({ children: true });
      },
    });
    this.transientTimelines.add(fx);
    for (const { gfx, vx, vy, rot } of shards) {
      fx.fromTo(
        gfx,
        { x: 0, y: 0, alpha: 0.92, rotation: 0, pixi: { scaleX: 1, scaleY: 1 } },
        {
          x: vx,
          y: vy,
          alpha: 0,
          rotation: rot,
          pixi: { scaleX: 0.35, scaleY: 0.35 },
          duration: 0.32,
          ease: "power2.out",
        },
        0,
      );
    }
  }

  tick(deltaMs: number): void {
    const root = this.host.getRoot();
    if (!this.shake) return;
    if (!animationsEnabled()) {
      this.shake = null;
      root.position.set(0, 0);
      return;
    }
    this.shake.elapsedMs += deltaMs;
    const progress = this.shake.elapsedMs / this.shake.durationMs;
    if (progress >= 1) {
      this.shake = null;
      root.position.set(0, 0);
      return;
    }
    const decayRate = this.shake.tier === 2 ? 2.6 : this.shake.tier === 1 ? 3.4 : 4.4;
    const waveFreq = this.shake.tier === 2 ? 5.6 : this.shake.tier === 1 ? 6.2 : 5;
    const perpFreq = this.shake.tier === 2 ? 7.4 : this.shake.tier === 1 ? 8.2 : 7;
    const perpScale = this.shake.tier === 2 ? 0.62 : this.shake.tier === 1 ? 0.48 : 0.35;
    const decay = Math.exp(-progress * decayRate);
    const wave = Math.cos(progress * Math.PI * waveFreq);
    const perpWave = Math.sin(progress * Math.PI * perpFreq) * perpScale;
    const mag = this.shake.amp * decay;
    const ox = (this.shake.dirX * wave - this.shake.dirY * perpWave) * mag;
    const oy = (this.shake.dirY * wave + this.shake.dirX * perpWave) * mag;
    root.position.set(Math.round(ox * 10) / 10, Math.round(oy * 10) / 10);
  }

  clear(): void {
    for (const wave of this.activeWaves) {
      wave.timeline.kill();
      for (const handle of wave.handles) {
        if (!wave.releasedIds.has(handle.cardId)) {
          wave.releasedIds.add(handle.cardId);
          handle.release(wave.diedIds.has(handle.cardId));
        }
      }
    }
    this.activeWaves.clear();
    for (const tl of this.transientTimelines) {
      tl.kill();
    }
    this.transientTimelines.clear();
    for (const fx of this.transientEffects) {
      gsap.killTweensOf(fx);
      for (const child of fx.children) gsap.killTweensOf(child);
      fx.parent?.removeChild(fx);
      fx.destroy({ children: true });
    }
    this.transientEffects.clear();
    for (const release of this.transientSnapshotReleases) {
      release();
    }
    this.transientSnapshotReleases.clear();
    this.shake = null;
    this.host.onCombatWaveEnd();
    this.host.getRoot().position.set(0, 0);
  }
}
