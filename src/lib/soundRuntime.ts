import { sound, type Sound } from "@pixi/sound";
import { Assets } from "pixi.js";

import { usePreferencesStore } from "@/stores/usePreferencesStore";

interface SoundDefinition {
  alias: string;
  src: string;
  volume: number;
  cooldownMs: number;
}

function soundDefinition(
  name: string,
  volume: number,
  cooldownMs = 0,
  ext = "wav",
): SoundDefinition {
  return { alias: `sound.${name}`, src: `/sounds/${name}.${ext}`, volume, cooldownMs };
}

const SOUNDS = {
  chatMessage: soundDefinition("chat", 0.55, 250),
  buttonClick: soundDefinition("button-click2", 0.3, 50),
  roomInvite: soundDefinition("invite", 0.75, 1_000),
  matchFound: soundDefinition("game-found", 0.75, 1_000, "mp3"),
  cardPlay: soundDefinition("card-play", 0.6),
  cardEnter: soundDefinition("card-etb", 0.5),
  cardDraw: soundDefinition("draw", 0.48),
  cardTap: soundDefinition("", 0),
  cardUntap: soundDefinition("", 0),
  cardAttach: soundDefinition("", 0),
  cardTransform: soundDefinition("", 0),
  tokenCreate: soundDefinition("", 0),
  cardDiscard: soundDefinition("discard", 0.4),
  cardDestroy: soundDefinition("grave", 0.2),
  cardExile: soundDefinition("exile", 0.4),
  cardCounterAdd: soundDefinition("", 0),
  cardCounterRemove: soundDefinition("", 0),
  cardDamage: soundDefinition("resolvespell", 0.4),
  combatAttack: soundDefinition("attack2", 0.45),
  combatAttackHeavy: soundDefinition("attack3", 0.42),
  instantResolve: soundDefinition("", 0),
  sorceryResolve: soundDefinition("", 0),
  lifeGain: soundDefinition("", 0),
  lifeLoss: soundDefinition("resolvespell", 0.4),
  combatBlock: soundDefinition("", 0),
  outcomeWin: soundDefinition("", 0),
  outcomeLoss: soundDefinition("", 0),
  priority: soundDefinition("", 0),
};

export type SoundName = keyof typeof SOUNDS;

const loadedAssets = new Map<string, Sound>();
const assetLoads = new Map<string, Promise<Sound | null>>();
const lastPlayedAt = new Map<SoundName, number>();
const SOUND_WINDOW_MS = 30;
let pendingSoundTimer: ReturnType<typeof setTimeout> | undefined;
let playbackGeneration = 0;

function loadSoundAsset(asset: SoundDefinition): Promise<Sound | null> {
  const loaded = loadedAssets.get(asset.alias);
  if (loaded) return Promise.resolve(loaded);

  const pending = assetLoads.get(asset.alias);
  if (pending) return pending;

  const load = Assets.load<Sound>({ alias: asset.alias, src: asset.src })
    .then((soundAsset) => {
      loadedAssets.set(asset.alias, soundAsset);
      return soundAsset;
    })
    .catch(() => {
      assetLoads.delete(asset.alias);
      return null;
    });
  assetLoads.set(asset.alias, load);
  return load;
}

function logSoundPlayback(src: string, reason: string): void {
  if (!import.meta.env.DEV) return;
  console.info(`[sound] ${reason} — played ${src.slice(src.lastIndexOf("/") + 1)}`);
}

export function applySoundPreferences(soundMuted: boolean, soundVolume: number): void {
  sound.volumeAll = soundVolume;
  if (sound.supported) sound.disableAutoPause = true;
  if (!soundMuted) {
    sound.unmuteAll();
    sound.resumeAll();
    return;
  }

  playbackGeneration += 1;
  clearTimeout(pendingSoundTimer);
  pendingSoundTimer = undefined;
  lastPlayedAt.clear();
  sound.muteAll();
  sound.stopAll();
}

export interface CombatImpactSoundOptions {
  damageVol?: number;
  attackVol?: number;
  pitchStep?: number;
  pitchJitter?: number;
  minGapMs?: number;
  power?: number;
  massive?: boolean;
  ultraMassive?: boolean;
}

const COMBAT_IMPACT_DEFAULTS = {
  damageVol: 0.32,
  attackVol: 0.48,
  pitchStep: 0.065,
  pitchJitter: 0.015,
  minGapMs: 0,
};

let lastCombatAttackAt = 0;
let lastCombatDamageAt = 0;
let lastCombatDeathAt = 0;

export function resetCombatImpactSoundTiming(): void {
  lastCombatAttackAt = 0;
  lastCombatDamageAt = 0;
  lastCombatDeathAt = 0;
}

export function preloadCombatImpactSounds(): void {
  void loadSoundAsset(SOUNDS.cardDamage);
  void loadSoundAsset(SOUNDS.combatAttack);
  void loadSoundAsset(SOUNDS.combatAttackHeavy);
  void loadSoundAsset(SOUNDS.cardDestroy);
}

export function preloadCardDrawSound(): void {
  void loadSoundAsset(SOUNDS.cardDraw);
}

export function playCardDrawSound(): void {
  if (usePreferencesStore.getState().soundMuted) return;
  const definition = SOUNDS.cardDraw;
  const playLoaded = (soundAsset: Sound | null) => {
    if (!soundAsset || usePreferencesStore.getState().soundMuted) return;
    try {
      const playback = soundAsset.play({ volume: definition.volume });
      void Promise.resolve(playback)
        .then(() => logSoundPlayback(definition.src, "cardDraw"))
        .catch(() => undefined);
    } catch {
      return;
    }
  };
  const loaded = loadedAssets.get(definition.alias);
  if (loaded) playLoaded(loaded);
  else void loadSoundAsset(definition).then(playLoaded);
}

export function playCombatDeathSound(): void {
  if (usePreferencesStore.getState().soundMuted) return;
  const now = performance.now();
  if (now - lastCombatDeathAt < 65) return;
  lastCombatDeathAt = now;
  const definition = SOUNDS.cardDestroy;
  const playLoaded = (soundAsset: Sound | null) => {
    if (!soundAsset || usePreferencesStore.getState().soundMuted) return;
    try {
      const playback = soundAsset.play({ volume: 0.55 });
      void Promise.resolve(playback)
        .then(() => logSoundPlayback(definition.src, "combatDeath"))
        .catch(() => undefined);
    } catch {
      return;
    }
  };
  const loaded = loadedAssets.get(definition.alias);
  if (loaded) playLoaded(loaded);
  else void loadSoundAsset(definition).then(playLoaded);
}

export function playCombatImpactSound(
  hitIndex: number,
  options?: CombatImpactSoundOptions,
): boolean {
  if (usePreferencesStore.getState().soundMuted) return false;

  const damageVol = options?.damageVol ?? COMBAT_IMPACT_DEFAULTS.damageVol;
  const attackVol = options?.attackVol ?? COMBAT_IMPACT_DEFAULTS.attackVol;
  const pitchStep = options?.pitchStep ?? COMBAT_IMPACT_DEFAULTS.pitchStep;
  const pitchJitter = options?.pitchJitter ?? COMBAT_IMPACT_DEFAULTS.pitchJitter;
  const minGapMs = options?.minGapMs ?? COMBAT_IMPACT_DEFAULTS.minGapMs;
  const power = options?.power ?? 0;
  const ultra = options?.ultraMassive ?? power > 12;
  const massive = ultra || (options?.massive ?? power > 6);

  const now = performance.now();
  const playAttack = attackVol > 0 && (minGapMs <= 0 || now - lastCombatAttackAt >= minGapMs);
  const damageGapMs = Math.max(200, minGapMs * 2.5);
  const playDamage = damageVol > 0 && (ultra || massive || now - lastCombatDamageAt >= damageGapMs);
  if (!playAttack && !playDamage) return false;

  if (playAttack) lastCombatAttackAt = now;
  if (playDamage) lastCombatDamageAt = now;

  const jitter = (Math.random() - 0.5) * 2 * pitchJitter;
  const basePitch = ultra ? 0.68 : massive ? 0.82 : 1.07;
  const climbScale = ultra ? 0.08 : massive ? 0.16 : 1;
  const speed = Math.max(
    0.62,
    Math.min(1.85, basePitch + hitIndex * pitchStep * climbScale + jitter),
  );
  const gainScale = Math.max(0.65, 1 - hitIndex * 0.03);
  const attackScale = attackVol / COMBAT_IMPACT_DEFAULTS.attackVol;

  const layers: Array<{
    definition: SoundDefinition;
    volume: number;
    speed: number;
    delayMs: number;
    reason: string;
  }> = [];
  if (playDamage) {
    const mult = ultra ? 2.0 : massive ? 1.5 : 0.55;
    layers.push({
      definition: SOUNDS.cardDamage,
      volume: Math.min(1, damageVol * mult),
      speed: ultra ? 0.68 : massive ? 0.82 : speed,
      delayMs: 0,
      reason: "combatDamage",
    });
  }
  if (playAttack) {
    if (ultra) {
      layers.push({
        definition: SOUNDS.combatAttackHeavy,
        volume: Math.min(1, 0.88 * attackScale),
        speed: 0.7,
        delayMs: 0,
        reason: "combatAttackUltra",
      });
      layers.push({
        definition: SOUNDS.combatAttack,
        volume: Math.min(1, attackVol * 1.02),
        speed: 0.68,
        delayMs: 0,
        reason: "combatAttack",
      });
      layers.push({
        definition: SOUNDS.combatAttackHeavy,
        volume: Math.min(1, 0.6 * attackScale),
        speed: 0.58,
        delayMs: 34,
        reason: "combatAttackUltraSub",
      });
      layers.push({
        definition: SOUNDS.combatAttackHeavy,
        volume: Math.min(1, 0.34 * attackScale),
        speed: 0.52,
        delayMs: 74,
        reason: "combatAttackUltraTail",
      });
    } else if (massive) {
      layers.push({
        definition: SOUNDS.combatAttackHeavy,
        volume: Math.min(1, 0.68 * attackScale),
        speed: 0.83,
        delayMs: 0,
        reason: "combatAttackMassive",
      });
      layers.push({
        definition: SOUNDS.combatAttack,
        volume: Math.min(1, attackVol * 0.98),
        speed: 0.82,
        delayMs: 0,
        reason: "combatAttack",
      });
      layers.push({
        definition: SOUNDS.combatAttackHeavy,
        volume: Math.min(1, 0.38 * attackScale),
        speed: 0.73,
        delayMs: 24,
        reason: "combatAttackMassiveSub",
      });
    } else {
      layers.push({
        definition: SOUNDS.combatAttack,
        volume: Math.min(1, attackVol * 0.95),
        speed,
        delayMs: 0,
        reason: "combatAttack",
      });
    }
  }

  for (const layer of layers) {
    const trigger = () => {
      if (usePreferencesStore.getState().soundMuted) return;
      const playLoaded = (soundAsset: Sound | null) => {
        if (!soundAsset || usePreferencesStore.getState().soundMuted) return;
        try {
          const playback = soundAsset.play({
            volume: layer.volume * gainScale,
            speed: layer.speed,
          });
          void Promise.resolve(playback)
            .then(() => logSoundPlayback(layer.definition.src, layer.reason))
            .catch(() => undefined);
        } catch {
          return;
        }
      };
      const loaded = loadedAssets.get(layer.definition.alias);
      if (loaded) playLoaded(loaded);
      else void loadSoundAsset(layer.definition).then(playLoaded);
    };
    if (layer.delayMs > 0) setTimeout(trigger, layer.delayMs);
    else trigger();
  }
  return true;
}

export function playSound(...names: SoundName[]): void {
  if (usePreferencesStore.getState().soundMuted) return;

  const now = performance.now();
  let name: SoundName | undefined;
  for (let index = names.length - 1; index >= 0; index -= 1) {
    const candidate = names[index];
    const definition = SOUNDS[candidate];
    if (definition.volume <= 0) continue;
    const previousPlay = lastPlayedAt.get(candidate);
    if (previousPlay !== undefined && now - previousPlay < definition.cooldownMs) continue;
    name = candidate;
    break;
  }
  if (!name) return;

  const definition = SOUNDS[name];
  lastPlayedAt.set(name, now);

  clearTimeout(pendingSoundTimer);
  const generation = ++playbackGeneration;
  pendingSoundTimer = setTimeout(() => {
    pendingSoundTimer = undefined;
    if (usePreferencesStore.getState().soundMuted) return;

    void loadSoundAsset(definition).then((soundAsset) => {
      if (
        !soundAsset ||
        generation !== playbackGeneration ||
        usePreferencesStore.getState().soundMuted
      ) {
        return;
      }

      try {
        const playback = soundAsset.play({ volume: definition.volume });
        void Promise.resolve(playback)
          .then(() => logSoundPlayback(definition.src, name))
          .catch(() => undefined);
      } catch {
        return;
      }
    });
  }, SOUND_WINDOW_MS);
}
