import { Container, Graphics } from "pixi.js";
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
  onImpact?: (
    strike: CombatStrike,
    impactPoint: {
      x: number;
      y: number;
      ux: number;
      uy: number;
      stampedeLead?: boolean;
      stampede?: boolean;
      massive?: boolean;
      stampedeTotalDamage?: number;
    },
  ) => void;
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

interface CameraShakeState {
  amp: number;
  dirX: number;
  dirY: number;
  elapsedMs: number;
  durationMs: number;
  massive: boolean;
}

interface ActiveWave {
  timeline: gsap.core.Timeline;
  handles: CombatParticipantHandle[];
  diedIds: Set<string>;
  releasedIds: Set<string>;
  endAtMs: number;
}

const MAX_SHAKE_AMP_PX = 36;
const SPARK_COUNT = 6;
const MAX_ANIMATED_STAMPEDE_FLYERS = 16;

function heavyWeight(power: number): number {
  return Math.max(0, Math.min(1, (power - 5) / 6));
}

function isMassivePower(power: number): boolean {
  return power >= 12;
}

export class CombatStrikeController {
  private readonly host: CombatStrikeHost;
  private activeWaves = new Set<ActiveWave>();
  private transientEffects = new Set<Container>();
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
    return Math.min(1400, Math.max(0, maxRemaining));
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
      const aHeavy = heavyWeight(Math.max(a.strike.power, a.strike.maxBlockerPower)) > 0 ? 1 : 0;
      const bHeavy = heavyWeight(Math.max(b.strike.power, b.strike.maxBlockerPower)) > 0 ? 1 : 0;
      if (aHeavy !== bHeavy) return aHeavy - bHeavy;
      return a.attacker.startX - b.attacker.startX;
    });

    const blockedCount = prepared.filter((item) => item.blockers.length > 0).length;
    const unblockedCount = prepared.length - blockedCount;
    const rawUnblockedCount = totalUnblockedStrikes.length;
    const blockedStampede = blockedCount >= 8;
    const blockedMassive = blockedCount >= 12;
    const unblockedStampede = rawUnblockedCount >= 8;
    const unblockedMassive = rawUnblockedCount >= 12;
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
    let lastUnblockedLaunchAt: number | null = null;
    let lastUnblockedHeavy = 0;
    let impactSoundIdx = 0;
    let maxEndSec = 0;

    const triggerImpactSound = (
      strike: CombatStrike,
      impactPoint: {
        x: number;
        y: number;
        ux: number;
        uy: number;
        stampede?: boolean;
        stampedeLead?: boolean;
        massive?: boolean;
        stampedeTotalDamage?: number;
      },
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
      if (hasDeath) {
        playCombatDeathSound();
        return;
      }
      if (!impactPoint.stampede || impactPoint.stampedeLead) {
        if (
          playCombatImpactSound(impactSoundIdx, {
            power: soundPower,
            massive: impactPoint.massive,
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
      attSprite.zIndex = 2200 + index * 4;

      if (isBlocked) {
        const myBlockedIdx = blockedIdx++;
        const massive = blockedMassive || isMassivePower(hitPower);
        const heavy = massive || blockedStampede ? 1 : heavyWeight(hitPower);
        const isStampedeLead = blockedStampede && myBlockedIdx === 0;
        const startAt = blockedStampede
          ? myBlockedIdx * Math.min(0.004, 0.03 / Math.max(1, blockedCount - 1))
          : myBlockedIdx * blockedPacing.stagger;
        const windUpDur = blockedPacing.windUp * (1 + heavy * 0.32 + (massive ? 0.18 : 0));
        const lungeDur = blockedPacing.lunge * (1 + heavy * 0.1 + (massive ? 0.06 : 0));
        const clashHold = 0.02 + heavy * 0.055 + (massive ? 0.055 : 0);
        const returnDur = blockedPacing.returnDur * (1 + heavy * 0.2 + (massive ? 0.14 : 0));
        const impactAt = startAt + windUpDur + lungeDur;
        const pullback = 15 + heavy * 9 + (massive ? 7 : 0);
        const windX = attacker.startX - ux * pullback;
        const windY = attacker.startY - uy * pullback;
        const windScale = attacker.restScale * (1.18 + heavy * 0.12 + (massive ? 0.1 : 0));
        const lungeScale = attacker.restScale * (1.2 + heavy * 0.15 + (massive ? 0.12 : 0));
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
            const deathAt = impactAt + clashHold;
            const spinDir = bankDir >= 0 ? 1 : -1;
            timeline.call(
              () => {
                if (!bSprite.destroyed) {
                  bSprite.setDoomed(true);
                  this.spawnDeathShatter(bSprite.x, bSprite.y, -bux, -buy);
                }
              },
              [],
              deathAt,
            );
            timeline.to(
              bSprite,
              {
                x: bLungeX - bux * 28,
                y: bLungeY - buy * 28,
                rotation: blocker.restRotation + spinDir * 0.28,
                alpha: 0,
                pixi: { scaleX: blocker.restScale * 0.72, scaleY: blocker.restScale * 0.72 },
                duration: 0.24,
                ease: "power2.in",
                onComplete: () => {
                  if (!bSprite.destroyed) bSprite.setElevation(0);
                  releaseOnce(blocker, true);
                },
              },
              deathAt,
            );
            maxEndSec = Math.max(maxEndSec, deathAt + 0.24);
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
          }
        }

        timeline.call(
          () => {
            const now = performance.now();
            const slamPower = blockedStampede ? Math.max(10, blockedTotalPower) : hitPower;
            if (!blockedStampede || isStampedeLead) {
              this.triggerCameraShake(ux, uy, slamPower, blockedPacing.shakeScale, massive);
            }
            this.spawnImpactBurst(impactPointX, impactPointY, ux, uy, heavy, massive);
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
                stampedeTotalDamage: blockedStampede ? blockedTotalPower : undefined,
              },
              slamPower,
            );
          },
          [],
          impactAt,
        );

        if (strike.attackerDied) {
          const deathAt = impactAt + clashHold;
          const spinDir = bankDir >= 0 ? -1 : 1;
          timeline.call(
            () => {
              if (!attSprite.destroyed) {
                attSprite.setDoomed(true);
                this.spawnDeathShatter(attSprite.x, attSprite.y, -ux, -uy);
              }
            },
            [],
            deathAt,
          );
          timeline.to(
            attSprite,
            {
              x: contactX - ux * 28,
              y: contactY - uy * 28,
              rotation: attacker.restRotation + spinDir * 0.28,
              alpha: 0,
              pixi: { scaleX: attacker.restScale * 0.72, scaleY: attacker.restScale * 0.72 },
              duration: 0.24,
              ease: "power2.in",
              onComplete: () => {
                if (!attSprite.destroyed) attSprite.setElevation(0);
                releaseOnce(attacker, true);
              },
            },
            deathAt,
          );
          maxEndSec = Math.max(maxEndSec, deathAt + 0.24);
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
        }
        return;
      }

      const myUnblockedIdx = unblockedIdx++;
      const massive = unblockedMassive || isMassivePower(strike.power);
      const heavy = massive || unblockedStampede ? 1 : heavyWeight(strike.power);
      const isStampedeLead = unblockedStampede && myUnblockedIdx === 0;
      const raiseAt = unblockedStampede
        ? myUnblockedIdx * Math.min(0.003, 0.025 / Math.max(1, unblockedCount - 1))
        : myUnblockedIdx * unblockedPacing.raiseStagger;
      const myRaiseDur = unblockedPacing.raiseDur * (1 + heavy * 0.3 + (massive ? 0.14 : 0));
      const myPoiseHold = unblockedPacing.poiseHold + heavy * 0.045 + (massive ? 0.03 : 0);
      const myLungeDur = unblockedPacing.lungeDur * (1 + heavy * 0.1 + (massive ? 0.04 : 0));
      const myHitStop = unblockedPacing.hitStop + heavy * 0.06 + (massive ? 0.035 : 0);
      const myReturnDur = unblockedPacing.returnDur * (1 + heavy * 0.2 + (massive ? 0.1 : 0));
      const raisedAt = raiseAt + myRaiseDur + myPoiseHold;
      let launchAt: number;
      if (unblockedStampede) {
        launchAt = raisedAt;
      } else {
        const extraBeat =
          lastUnblockedLaunchAt !== null
            ? (heavy > 0 ? 0.06 * heavy : 0) + (massive ? 0.04 : 0) + lastUnblockedHeavy * 0.09
            : 0;
        launchAt =
          lastUnblockedLaunchAt === null
            ? raisedAt
            : Math.max(raisedAt, lastUnblockedLaunchAt + unblockedPacing.strikeStagger + extraBeat);
        lastUnblockedLaunchAt = launchAt;
        lastUnblockedHeavy = heavy;
      }
      const impactAt = launchAt + myLungeDur;
      const returnAt = impactAt + myHitStop;

      const myPullback = Math.max(0, unblockedPullback + heavy * 12 + (massive ? 5 : 0));
      const raiseX = attacker.startX - ux * myPullback;
      const raiseY = attacker.startY - uy * (myPullback * 1.15);
      const poiseX = raiseX - ux * (5 + heavy * 3 + (massive ? 2 : 0));
      const poiseY = raiseY - uy * (6 + heavy * 3 + (massive ? 2 : 0));
      const raiseScale =
        attacker.restScale * (unblockedRaiseScaleMult + heavy * 0.14 + (massive ? 0.07 : 0));
      const lungeScale =
        attacker.restScale * (unblockedLungeScaleMult + heavy * 0.18 + (massive ? 0.08 : 0));
      const standOff = strike.targetKind === "player" ? 20 : 24;
      const contactX = target.x - ux * Math.min(standOff, dist * 0.3);
      const contactY = target.y - uy * Math.min(standOff, dist * 0.3);
      const impactPointX = target.x - ux * Math.min(10, dist * 0.15);
      const impactPointY = target.y - uy * Math.min(10, dist * 0.15);

      timeline.call(
        () => {
          if (!attSprite.destroyed) attSprite.setElevation(1);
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
          const slamPower = unblockedStampede
            ? Math.max(unblockedMassive ? 14 : 10, unblockedTotalPower)
            : hitPower;
          if (!unblockedStampede || isStampedeLead) {
            this.triggerCameraShake(ux, uy, slamPower, unblockedPacing.shakeScale, massive);
            this.spawnImpactBurst(impactPointX, impactPointY, ux, uy, heavy, massive);
          }
          if (strike.targetKind === "card") {
            this.host.flashTargetCard(strike.targetId);
          } else if (!unblockedStampede || isStampedeLead) {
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
              stampedeLead: isStampedeLead,
              massive,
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
        const spinDir = bankDir >= 0 ? -1 : 1;
        timeline.call(
          () => {
            if (!attSprite.destroyed) {
              attSprite.setDoomed(true);
              this.spawnDeathShatter(attSprite.x, attSprite.y, -ux, -uy);
            }
          },
          [],
          returnAt,
        );
        timeline.to(
          attSprite,
          {
            x: contactX - ux * 28,
            y: contactY - uy * 28,
            rotation: attacker.restRotation + spinDir * 0.28,
            alpha: 0,
            pixi: { scaleX: attacker.restScale * 0.72, scaleY: attacker.restScale * 0.72 },
            duration: 0.24,
            ease: "power2.in",
            onComplete: () => {
              if (!attSprite.destroyed) attSprite.setElevation(0);
              releaseOnce(attacker, true);
            },
          },
          returnAt,
        );
        maxEndSec = Math.max(maxEndSec, returnAt + 0.24);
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
    });
    return true;
  }

  private triggerCameraShake(
    ux: number,
    uy: number,
    power: number,
    scale: number,
    massive = false,
  ): void {
    const heavy = massive ? 1 : heavyWeight(power);
    const baseAmp = massive ? 32 : heavy > 0 ? 12.5 + heavy * 6 : power >= 3 ? 9.2 : 5.8;
    const durationMs = massive ? 480 : heavy > 0 ? 250 + heavy * 90 : power >= 3 ? 215 : 165;
    const nextAmp = Math.min(MAX_SHAKE_AMP_PX, baseAmp * scale);
    if (!this.shake) {
      this.shake = { amp: nextAmp, dirX: ux, dirY: uy, elapsedMs: 0, durationMs, massive };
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
      massive: massive || this.shake.massive,
    };
  }

  private spawnImpactBurst(
    x: number,
    y: number,
    ux: number,
    uy: number,
    heavyFactor: number,
    massive = false,
  ): void {
    const theme = this.host.getTheme();
    const guestLayer = this.host.getGuestLayer();
    const accent = hexToNum(theme.gameTheme.targeting.hostile);
    const coreColor = mixNum(hexToNum(theme.appTheme.foreground), accent, 0.25);
    const heavy = massive || heavyFactor > 0.25;

    const group = new Container();
    group.eventMode = "none";
    group.position.set(x, y);
    group.zIndex = 2600;

    const ring = new Graphics()
      .circle(0, 0, 16 + heavyFactor * 12 + (massive ? 5 : 0))
      .stroke({ color: accent, width: 2.5 + heavyFactor * 2 + (massive ? 1 : 0) });
    const core = new Graphics()
      .circle(0, 0, 10 + heavyFactor * 8 + (massive ? 4 : 0))
      .fill({ color: coreColor });
    group.addChild(ring, core);

    let outerRing: Graphics | null = null;
    if (heavy) {
      outerRing = new Graphics()
        .circle(0, 0, 22 + heavyFactor * 10 + (massive ? 6 : 0))
        .stroke({ color: coreColor, width: 2 + heavyFactor * 1.5 + (massive ? 0.6 : 0) });
      group.addChild(outerRing);
    }

    let massiveRing: Graphics | null = null;
    if (massive) {
      massiveRing = new Graphics().circle(0, 0, 30).stroke({ color: accent, width: 2.5 });
      group.addChild(massiveRing);
    }

    const baseAngle = Math.atan2(uy, ux);
    const sparkCount = massive ? SPARK_COUNT + 6 : heavy ? SPARK_COUNT + 4 : SPARK_COUNT;
    const sparks: Array<{ gfx: Graphics; vx: number; vy: number }> = [];
    for (let i = 0; i < sparkCount; i++) {
      const spread = (i / sparkCount) * Math.PI * 2 + baseAngle * 0.35;
      const len = 11 + heavyFactor * 11 + (massive ? 5 : 0);
      const spark = new Graphics()
        .moveTo(0, 0)
        .lineTo(len, 0)
        .stroke({
          color: i % 2 === 0 ? coreColor : accent,
          width: 2 + heavyFactor * 1.2 + (massive ? 0.6 : 0),
        });
      spark.rotation = spread;
      const dist = 24 + heavyFactor * 28 + (massive ? 14 : 0) + (i % 3) * 9;
      group.addChild(spark);
      sparks.push({ gfx: spark, vx: Math.cos(spread) * dist, vy: Math.sin(spread) * dist });
    }

    guestLayer.addChild(group);
    this.transientEffects.add(group);

    const fx = gsap.timeline({
      onComplete: () => {
        this.transientEffects.delete(group);
        group.parent?.removeChild(group);
        group.destroy({ children: true });
      },
    });
    fx.fromTo(
      ring,
      { alpha: 0.94, pixi: { scaleX: 0.45, scaleY: 0.45 } },
      {
        alpha: 0,
        pixi: {
          scaleX: 2.1 + heavyFactor * 1.1 + (massive ? 0.8 : 0),
          scaleY: 2.1 + heavyFactor * 1.1 + (massive ? 0.8 : 0),
        },
        duration: 0.25 + heavyFactor * 0.1 + (massive ? 0.1 : 0),
        ease: "power2.out",
      },
      0,
    );
    if (outerRing) {
      fx.fromTo(
        outerRing,
        { alpha: 0.82, pixi: { scaleX: 0.55, scaleY: 0.55 } },
        {
          alpha: 0,
          pixi: {
            scaleX: 2.9 + heavyFactor * 0.9 + (massive ? 0.8 : 0),
            scaleY: 2.9 + heavyFactor * 0.9 + (massive ? 0.8 : 0),
          },
          duration: massive ? 0.46 : 0.36,
          ease: "power2.out",
        },
        0.02,
      );
    }
    if (massiveRing) {
      fx.fromTo(
        massiveRing,
        { alpha: 0.65, pixi: { scaleX: 0.55, scaleY: 0.55 } },
        {
          alpha: 0,
          pixi: { scaleX: 3.6, scaleY: 3.6 },
          duration: 0.46,
          ease: "power2.out",
        },
        0.04,
      );
    }
    fx.fromTo(
      core,
      { alpha: 0.96, pixi: { scaleX: 0.5, scaleY: 0.5 } },
      {
        alpha: 0,
        pixi: {
          scaleX: 1.5 + heavyFactor * 0.6 + (massive ? 0.7 : 0),
          scaleY: 1.5 + heavyFactor * 0.6 + (massive ? 0.7 : 0),
        },
        duration: 0.16 + heavyFactor * 0.06 + (massive ? 0.08 : 0),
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
          duration: 0.22 + heavyFactor * 0.08 + (massive ? 0.1 : 0),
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
        this.transientEffects.delete(group);
        group.parent?.removeChild(group);
        group.destroy({ children: true });
      },
    });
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
    const decay = Math.exp(-progress * (this.shake.massive ? 3.1 : 4.4));
    const wave = Math.cos(progress * Math.PI * (this.shake.massive ? 6.5 : 5));
    const perpWave =
      Math.sin(progress * Math.PI * (this.shake.massive ? 8.5 : 7)) *
      (this.shake.massive ? 0.55 : 0.35);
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
    for (const fx of this.transientEffects) {
      gsap.killTweensOf(fx);
      for (const child of fx.children) gsap.killTweensOf(child);
      fx.parent?.removeChild(fx);
      fx.destroy({ children: true });
    }
    this.transientEffects.clear();
    this.shake = null;
    this.host.getRoot().position.set(0, 0);
  }
}
