import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, RotateCcw, SlidersHorizontal, Swords, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/hooks/useTheme";
import {
  playCombatDeathSound,
  playCombatImpactSound,
  preloadCombatImpactSounds,
} from "@/lib/soundRuntime";
import { hexToNum } from "@/pixi/colorUtils";
import { DesktopBoardCanvas } from "@/pixi/DesktopBoardCanvas";
import type { BoardScene } from "@/pixi/board/BoardScene";
import type { CombatStrike } from "@/lib/combatStrikes";
import type { CombatStrikeTuning } from "@/pixi/effects/combatStrike";
import {
  LOCAL_PLAYER_ID,
  PLAYGROUND_CREATURES,
  PLAYGROUND_LANDS,
  PLAYGROUND_PLAYERS,
  createPlaygroundTable,
  makePlaygroundCard,
  type PlaygroundTable,
} from "@/components/dev/boardPlayground.data";
import { buildPlaygroundSpecs } from "@/components/dev/boardPlayground.specs";

const OPPONENT_ID = PLAYGROUND_PLAYERS[1]!.id;
const OPPONENT_2_ID = PLAYGROUND_PLAYERS[2]!.id;
const OPPONENT_3_ID = PLAYGROUND_PLAYERS[3]!.id;
const ALL_OPPONENT_IDS = [OPPONENT_ID, OPPONENT_2_ID, OPPONENT_3_ID] as const;

interface LabKnobs {
  raiseMs: number;
  poiseHoldMs: number;
  lungeMs: number;
  hitStopMs: number;
  returnMs: number;
  raiseStaggerMs: number;
  strikeStaggerMs: number;
  pullbackPx: number;
  raiseScale: number;
  lungeScale: number;
  blockedWindUpMs: number;
  blockedLungeMs: number;
  blockedReturnMs: number;
  blockedStaggerMs: number;
  shakeMultiplier: number;
  damageVol: number;
  attackVol: number;
  pitchStep: number;
  pitchJitter: number;
  minSoundGapMs: number;
}

const DEFAULT_KNOBS: LabKnobs = {
  raiseMs: 270,
  poiseHoldMs: 0,
  lungeMs: 85,
  hitStopMs: 65,
  returnMs: 330,
  raiseStaggerMs: 65,
  strikeStaggerMs: 140,
  pullbackPx: 22,
  raiseScale: 1.24,
  lungeScale: 1.3,
  blockedWindUpMs: 115,
  blockedLungeMs: 105,
  blockedReturnMs: 200,
  blockedStaggerMs: 125,
  shakeMultiplier: 1,
  damageVol: 0.32,
  attackVol: 0.48,
  pitchStep: 0.065,
  pitchJitter: 0.015,
  minSoundGapMs: 0,
};

const HEAVY_YOU_ID = "combat-you-heavy";
const MASSIVE_YOU_ID = "combat-you-massive";
const ULTRA_YOU_ID = "combat-you-ultra";
const HEAVY_OPP_ID = "combat-opp-heavy";

function buildCombatLabTable(fourPlayer: boolean): PlaygroundTable {
  const base = createPlaygroundTable(fourPlayer ? "combat" : "sparse");
  const heavyYou = makePlaygroundCard(
    {
      name: "Avacyn, Angel of Hope",
      types: ["Creature"],
      color: "W",
      manaCost: "{5}{W}{W}{W}",
      power: "8",
      toughness: "8",
      keywords: ["Flying", "Vigilance", "Indestructible"],
    },
    HEAVY_YOU_ID,
    LOCAL_PLAYER_ID,
  );
  const massiveYou = makePlaygroundCard(
    {
      name: "Ghalta, Primal Hunger",
      types: ["Creature"],
      color: "G",
      manaCost: "{10}{G}{G}",
      power: "12",
      toughness: "12",
      keywords: ["Trample"],
    },
    MASSIVE_YOU_ID,
    LOCAL_PLAYER_ID,
  );
  const ultraYou = makePlaygroundCard(
    {
      name: "Emrakul, the Aeons Torn",
      types: ["Creature"],
      color: "C",
      manaCost: "{15}",
      power: "15",
      toughness: "15",
      keywords: ["Flying", "Annihilator 6"],
    },
    ULTRA_YOU_ID,
    LOCAL_PLAYER_ID,
  );
  const heavyOpp = makePlaygroundCard(
    {
      name: "Avacyn, Angel of Hope",
      types: ["Creature"],
      color: "W",
      manaCost: "{5}{W}{W}{W}",
      power: "8",
      toughness: "8",
      keywords: ["Flying", "Vigilance", "Indestructible"],
    },
    HEAVY_OPP_ID,
    OPPONENT_ID,
  );
  const opponentSeats = fourPlayer ? ALL_OPPONENT_IDS : [OPPONENT_ID];
  const opponentCards = opponentSeats.flatMap((oppId, seatIdx) => [
    ...(seatIdx === 0 ? [heavyOpp] : []),
    ...Array.from({ length: seatIdx === 0 ? 5 : 4 }, (_, i) => {
      const card = makePlaygroundCard(
        PLAYGROUND_CREATURES[(i + seatIdx * 3 + 2) % PLAYGROUND_CREATURES.length]!,
        `combat-opp-${seatIdx}-${i}`,
        oppId,
      );
      card.identity = { ...card.identity, cardNumber: String(seatIdx * 10 + i + 1) };
      return card;
    }),
    ...Array.from({ length: fourPlayer ? 3 : 4 }, (_, i) =>
      makePlaygroundCard(
        PLAYGROUND_LANDS[(i + seatIdx) % PLAYGROUND_LANDS.length]!,
        `combat-opp-${seatIdx}-land-${i}`,
        oppId,
      ),
    ),
  ]);
  const cards = [
    heavyYou,
    massiveYou,
    ultraYou,
    ...Array.from({ length: 12 }, (_, i) => {
      const card = makePlaygroundCard(
        PLAYGROUND_CREATURES[i % PLAYGROUND_CREATURES.length]!,
        `combat-you-${i}`,
        LOCAL_PLAYER_ID,
      );
      card.identity = { ...card.identity, cardNumber: String(i + 1) };
      return card;
    }),
    ...Array.from({ length: 4 }, (_, i) =>
      makePlaygroundCard(
        PLAYGROUND_LANDS[i % PLAYGROUND_LANDS.length]!,
        `combat-you-land-${i}`,
        LOCAL_PLAYER_ID,
      ),
    ),
    ...opponentCards,
  ];
  return {
    ...base,
    scenario: fourPlayer ? "combat" : "sparse",
    cards,
    step: "combatDamage",
    turn: 5,
    blocks: [],
  };
}

function Knob({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-1">
      <span className="flex items-center justify-between text-ui-meta">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium tabular-nums text-foreground">
          {step < 0.01 ? value.toFixed(3) : step < 1 ? value.toFixed(2) : Math.round(value)}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-primary"
      />
    </label>
  );
}

export function CombatLab({ onBack }: { onBack: () => void }) {
  const { gameTheme } = useTheme();
  const [fourPlayer, setFourPlayer] = useState(false);
  const [opponentLayout, setOpponentLayout] = useState<"focused" | "overview">("overview");
  const [focusedOppId, setFocusedOppId] = useState(OPPONENT_ID);
  const [table, setTable] = useState(() => buildCombatLabTable(false));
  const [knobs, setKnobs] = useState<LabKnobs>(DEFAULT_KNOBS);
  const [knobsOpen, setKnobsOpen] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [copied, setCopied] = useState(false);
  const sceneRef = useRef<BoardScene | null>(null);
  const waveSeqRef = useRef(0);
  const waveHitIndexRef = useRef(0);
  const waveVisualIndexRef = useRef(0);
  const respawnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deadIdsRef = useRef<Set<string>>(new Set());

  const switchMode = (nextFourPlayer: boolean) => {
    if (respawnTimerRef.current) {
      clearTimeout(respawnTimerRef.current);
      respawnTimerRef.current = null;
    }
    deadIdsRef.current.clear();
    setFourPlayer(nextFourPlayer);
    setFocusedOppId(OPPONENT_ID);
    setTable(buildCombatLabTable(nextFourPlayer));
  };

  useEffect(() => {
    preloadCombatImpactSounds();
    return () => {
      if (respawnTimerRef.current) clearTimeout(respawnTimerRef.current);
    };
  }, []);

  const specs = useMemo(
    () => buildPlaygroundSpecs(table, gameTheme, false, () => {}),
    [table, gameTheme],
  );

  const myCreatures = useMemo(
    () =>
      table.cards.filter(
        (c) =>
          c.controllerId === LOCAL_PLAYER_ID &&
          c.types.includes("Creature") &&
          c.id !== HEAVY_YOU_ID &&
          c.id !== MASSIVE_YOU_ID &&
          c.id !== ULTRA_YOU_ID,
      ),
    [table.cards],
  );
  const oppCreatures = useMemo(
    () =>
      table.cards.filter(
        (c) =>
          c.controllerId === OPPONENT_ID && c.types.includes("Creature") && c.id !== HEAVY_OPP_ID,
      ),
    [table.cards],
  );
  const creaturesOf = (playerId: string) =>
    table.cards.filter(
      (c) =>
        c.controllerId === playerId &&
        c.types.includes("Creature") &&
        c.id !== HEAVY_YOU_ID &&
        c.id !== MASSIVE_YOU_ID &&
        c.id !== ULTRA_YOU_ID &&
        c.id !== HEAVY_OPP_ID,
    );

  const setKnob = <K extends keyof LabKnobs>(key: K, value: LabKnobs[K]) =>
    setKnobs((prev) => ({ ...prev, [key]: value }));

  const currentTuning = (): CombatStrikeTuning => ({
    unblocked: {
      raiseMs: knobs.raiseMs,
      poiseHoldMs: knobs.poiseHoldMs,
      lungeMs: knobs.lungeMs,
      hitStopMs: knobs.hitStopMs,
      returnMs: knobs.returnMs,
      raiseStaggerMs: knobs.raiseStaggerMs,
      strikeStaggerMs: knobs.strikeStaggerMs,
      pullbackPx: knobs.pullbackPx,
      raiseScale: knobs.raiseScale,
      lungeScale: knobs.lungeScale,
    },
    blocked: {
      windUpMs: knobs.blockedWindUpMs,
      lungeMs: knobs.blockedLungeMs,
      returnMs: knobs.blockedReturnMs,
      staggerMs: knobs.blockedStaggerMs,
    },
    shakeMultiplier: knobs.shakeMultiplier,
    onImpact: (strike, impactPoint) => {
      const scene = sceneRef.current;
      const lethal = hexToNum(gameTheme.pt.lethal);
      const hitIdx = waveVisualIndexRef.current++;
      if (scene) {
        if (strike.blockerIds.length > 0) {
          if (strike.power > 0) {
            scene.spawnFloatingText(
              impactPoint.x + 12,
              impactPoint.y - 16,
              `-${strike.power}`,
              lethal,
              {
                vx: impactPoint.ux * 2 + 2.4 + Math.random() * 1.6,
                vy: -(4.0 + Math.random() * 1.2),
                scale: strike.power >= 8 ? 1.68 : strike.power >= 5 ? 1.42 : 1.26,
              },
            );
          }
          if (strike.maxBlockerPower > 0) {
            scene.spawnFloatingText(
              impactPoint.x - 12,
              impactPoint.y + 4,
              `-${strike.maxBlockerPower}`,
              lethal,
              {
                vx: -impactPoint.ux * 2 - (2.4 + Math.random() * 1.6),
                vy: -(3.2 + Math.random() * 1.2),
                scale:
                  strike.maxBlockerPower >= 8 ? 1.68 : strike.maxBlockerPower >= 5 ? 1.42 : 1.26,
              },
            );
          }
          const damagedIds = new Map<string, number>();
          if (!strike.attackerDied && strike.maxBlockerPower > 0) {
            damagedIds.set(strike.attackerId, strike.maxBlockerPower);
          }
          for (const blockerId of strike.blockerIds) {
            if (!strike.diedBlockerIds.includes(blockerId) && strike.power > 0) {
              damagedIds.set(blockerId, strike.power);
            }
          }
          if (damagedIds.size > 0) {
            setTable((prev) => ({
              ...prev,
              cards: prev.cards.map((c) => {
                const add = damagedIds.get(c.id);
                if (!add) return c;
                const tough = Number.parseInt(c.toughness ?? "0", 10);
                const capped = tough > 1 ? Math.min(tough - 1, (c.damage ?? 0) + add) : add;
                return { ...c, damage: capped };
              }),
            }));
          }
        } else if (strike.power > 0) {
          if (impactPoint.stampede && !impactPoint.stampedeLead) {
            return;
          }
          const dmg = impactPoint.stampede
            ? (impactPoint.stampedeTotalDamage ?? strike.power)
            : strike.power;
          const fanDir = impactPoint.stampede ? 0 : hitIdx % 2 === 0 ? 1 : -1;
          const speedX = impactPoint.stampede
            ? (Math.random() - 0.5) * 2.2
            : fanDir * (2.6 + Math.random() * 2.6) + impactPoint.ux * 1.4;
          const nearTop = impactPoint.y < 96;
          scene.spawnFloatingText(
            impactPoint.x + fanDir * 8,
            impactPoint.y + (nearTop ? 10 : -12),
            `-${dmg}`,
            lethal,
            {
              vx: speedX,
              vy: nearTop ? -(0.9 + Math.random() * 0.7) : -(4.4 + Math.random() * 1.4),
              scale: impactPoint.ultraMassive
                ? 2.05
                : impactPoint.massive || dmg > 6
                  ? 1.72
                  : dmg >= 5
                    ? 1.44
                    : 1.28,
            },
          );
          if (strike.targetKind === "player") {
            setTable((prev) => ({
              ...prev,
              life: {
                ...prev.life,
                [strike.targetId]: (prev.life[strike.targetId] ?? 40) - dmg,
              },
            }));
          }
        }
      }
      if (!soundEnabled) return;
      if (strike.attackerDied || strike.diedBlockerIds.length > 0) return;
      if (impactPoint.stampede && !(impactPoint.stampedeAudioLead ?? impactPoint.stampedeLead)) {
        return;
      }
      if (
        playCombatImpactSound(waveHitIndexRef.current, {
          damageVol: knobs.damageVol,
          attackVol: knobs.attackVol,
          pitchStep: knobs.pitchStep,
          pitchJitter: knobs.pitchJitter,
          minGapMs: knobs.minSoundGapMs,
          power: impactPoint.stampede
            ? impactPoint.ultraMassive
              ? 15
              : 10
            : Math.max(strike.power, strike.maxBlockerPower),
          massive: impactPoint.massive,
          ultraMassive: impactPoint.ultraMassive,
        })
      ) {
        waveHitIndexRef.current += 1;
      }
    },
    onDeath: soundEnabled ? () => playCombatDeathSound() : () => {},
  });

  const respawnDeadCards = () => {
    if (respawnTimerRef.current) {
      clearTimeout(respawnTimerRef.current);
      respawnTimerRef.current = null;
    }
    if (deadIdsRef.current.size === 0) return;
    const dead = new Set(deadIdsRef.current);
    deadIdsRef.current.clear();
    setTable((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (dead.has(c.id) ? { ...c } : c)),
    }));
  };

  const fire = (strikes: CombatStrike[]) => {
    const scene = sceneRef.current;
    if (!scene || strikes.length === 0) return;
    if (deadIdsRef.current.size > 0) respawnDeadCards();
    if (table.cards.some((c) => (c.damage ?? 0) > 0)) {
      setTable((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => ((c.damage ?? 0) > 0 ? { ...c, damage: 0 } : c)),
      }));
    }
    if (Object.values(table.life).some((life) => life <= 0)) {
      setTable((prev) => ({
        ...prev,
        life: Object.fromEntries(
          Object.entries(prev.life).map(([id, life]) => [id, life <= 0 ? 40 : life]),
        ),
      }));
    }
    waveHitIndexRef.current = 0;
    waveVisualIndexRef.current = 0;
    scene.playCombatWave(
      {
        key: `combat-lab:${++waveSeqRef.current}`,
        firstStrike: false,
        strikes,
      },
      currentTuning(),
    );
    const newlyDead: string[] = [];
    for (const s of strikes) {
      if (s.attackerDied) newlyDead.push(s.attackerId);
      newlyDead.push(...s.diedBlockerIds);
    }
    if (newlyDead.length > 0) {
      for (const id of newlyDead) deadIdsRef.current.add(id);
      if (respawnTimerRef.current) clearTimeout(respawnTimerRef.current);
      const respawnDelayMs = Math.max(1050, Math.ceil(scene.combatStrikeRemainingMs() + 300));
      respawnTimerRef.current = setTimeout(() => {
        respawnTimerRef.current = null;
        respawnDeadCards();
      }, respawnDelayMs);
    }
  };

  const numericPower = (power: string | null) => {
    const parsed = Number.parseInt(power ?? "", 10);
    return Number.isFinite(parsed) ? Math.max(1, parsed) : 3;
  };

  const fireUnblocked = (count: number) => {
    fire(
      myCreatures.slice(0, count).map((c) => ({
        attackerId: c.id,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: numericPower(c.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      })),
    );
  };

  const fireClash = (count: number) => {
    fire(
      myCreatures.slice(0, count).map((c, i) => {
        const blocker = oppCreatures[i % oppCreatures.length]!;
        return {
          attackerId: c.id,
          blockerIds: [blocker.id],
          targetId: OPPONENT_ID,
          targetKind: "player",
          power: numericPower(c.power),
          maxBlockerPower: numericPower(blocker.power),
          attackerDied: false,
          diedBlockerIds: [],
        };
      }),
    );
  };

  const fireMixed = () => {
    fire(
      myCreatures.slice(0, 4).map((c, i) => {
        const blocker = i < 2 ? oppCreatures[i] : undefined;
        return {
          attackerId: c.id,
          blockerIds: blocker ? [blocker.id] : [],
          targetId: OPPONENT_ID,
          targetKind: "player",
          power: numericPower(c.power),
          maxBlockerPower: blocker ? numericPower(blocker.power) : 0,
          attackerDied: false,
          diedBlockerIds: [],
        };
      }),
    );
  };

  const fireMixedWithDeaths = () => {
    fire(
      myCreatures.slice(0, 5).map((c, i) => {
        const blocker = i < 2 ? oppCreatures[i] : undefined;
        return {
          attackerId: c.id,
          blockerIds: blocker ? [blocker.id] : [],
          targetId: OPPONENT_ID,
          targetKind: "player",
          power: numericPower(c.power),
          maxBlockerPower: blocker ? numericPower(blocker.power) : 0,
          attackerDied: i === 0,
          diedBlockerIds: blocker ? [blocker.id] : [],
        };
      }),
    );
  };

  const fireMixedMassive = () => {
    const blocked = myCreatures.slice(0, 2).map((c, i) => {
      const blocker = oppCreatures[i]!;
      return {
        attackerId: c.id,
        blockerIds: [blocker.id],
        targetId: OPPONENT_ID,
        targetKind: "player" as const,
        power: numericPower(c.power),
        maxBlockerPower: numericPower(blocker.power),
        attackerDied: false,
        diedBlockerIds: i === 0 ? [blocker.id] : [],
      };
    });
    const unblocked = myCreatures.slice(2, 4).map((c) => ({
      attackerId: c.id,
      blockerIds: [],
      targetId: OPPONENT_ID,
      targetKind: "player" as const,
      power: numericPower(c.power),
      maxBlockerPower: 0,
      attackerDied: false,
      diedBlockerIds: [],
    }));
    fire([
      ...blocked,
      ...unblocked,
      {
        attackerId: MASSIVE_YOU_ID,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: 12,
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      },
    ]);
  };

  const fireMixedStampede = () => {
    const blocked = myCreatures.slice(0, 2).map((c, i) => {
      const blocker = oppCreatures[i]!;
      return {
        attackerId: c.id,
        blockerIds: [blocker.id],
        targetId: OPPONENT_ID,
        targetKind: "player" as const,
        power: numericPower(c.power),
        maxBlockerPower: numericPower(blocker.power),
        attackerDied: i === 1,
        diedBlockerIds: [blocker.id],
      };
    });
    const stampede = myCreatures.slice(2, 10).map((c) => ({
      attackerId: c.id,
      blockerIds: [],
      targetId: OPPONENT_ID,
      targetKind: "player" as const,
      power: numericPower(c.power),
      maxBlockerPower: 0,
      attackerDied: false,
      diedBlockerIds: [],
    }));
    fire([...blocked, ...stampede]);
  };

  const fireHeavyUnblocked = () => {
    fire([
      {
        attackerId: HEAVY_YOU_ID,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: 8,
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      },
    ]);
  };

  const fireMassiveUnblocked = () => {
    fire([
      {
        attackerId: MASSIVE_YOU_ID,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: 12,
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      },
    ]);
  };

  const fireUltraUnblocked = () => {
    fire([
      {
        attackerId: ULTRA_YOU_ID,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: 15,
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      },
    ]);
  };

  const fireHeavyClash = () => {
    fire([
      {
        attackerId: MASSIVE_YOU_ID,
        blockerIds: [HEAVY_OPP_ID],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: 12,
        maxBlockerPower: 8,
        attackerDied: false,
        diedBlockerIds: [],
      },
    ]);
  };

  const fireHeavyInMix = () => {
    fire([
      {
        attackerId: MASSIVE_YOU_ID,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: 12,
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      },
      ...myCreatures.slice(0, 3).map((c) => ({
        attackerId: c.id,
        blockerIds: [],
        targetId: OPPONENT_ID,
        targetKind: "player" as const,
        power: numericPower(c.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      })),
    ]);
  };

  const fireClashWithDeaths = (mode: "kill" | "trade" | "triple") => {
    if (mode === "triple") {
      fire(
        myCreatures.slice(0, 3).map((c, i) => {
          const blocker = oppCreatures[i % oppCreatures.length]!;
          return {
            attackerId: c.id,
            blockerIds: [blocker.id],
            targetId: OPPONENT_ID,
            targetKind: "player",
            power: numericPower(c.power),
            maxBlockerPower: numericPower(blocker.power),
            attackerDied: i === 0 || i === 2,
            diedBlockerIds: i === 0 || i === 1 ? [blocker.id] : [],
          };
        }),
      );
      return;
    }
    const attacker = myCreatures[0];
    const blocker = oppCreatures[0];
    if (!attacker || !blocker) return;
    fire([
      {
        attackerId: attacker.id,
        blockerIds: [blocker.id],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: numericPower(blocker.power),
        attackerDied: mode === "trade",
        diedBlockerIds: [blocker.id],
      },
    ]);
  };

  const fireEnemyHit = () => {
    const attacker = oppCreatures[0];
    if (!attacker) return;
    fire([
      {
        attackerId: attacker.id,
        blockerIds: [],
        targetId: LOCAL_PLAYER_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      },
    ]);
  };

  const firePodYouAll3Unblocked = () => {
    fire(
      myCreatures.slice(0, 6).map((c, i) => ({
        attackerId: c.id,
        blockerIds: [],
        targetId: ALL_OPPONENT_IDS[i % 3]!,
        targetKind: "player",
        power: numericPower(c.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      })),
    );
  };

  const firePodYouAll3Mixed = () => {
    const opp1 = creaturesOf(OPPONENT_ID);
    const strikes: CombatStrike[] = [];
    for (let i = 0; i < 2; i++) {
      const attacker = myCreatures[i];
      const blocker = opp1[i];
      if (!attacker || !blocker) continue;
      strikes.push({
        attackerId: attacker.id,
        blockerIds: [blocker.id],
        targetId: OPPONENT_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: numericPower(blocker.power),
        attackerDied: i === 1,
        diedBlockerIds: [blocker.id],
      });
    }
    for (let i = 2; i < 4; i++) {
      const attacker = myCreatures[i];
      if (!attacker) continue;
      strikes.push({
        attackerId: attacker.id,
        blockerIds: [],
        targetId: OPPONENT_2_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      });
    }
    if (myCreatures[4]) {
      strikes.push({
        attackerId: myCreatures[4].id,
        blockerIds: [],
        targetId: OPPONENT_3_ID,
        targetKind: "player",
        power: numericPower(myCreatures[4].power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      });
    }
    strikes.push({
      attackerId: MASSIVE_YOU_ID,
      blockerIds: [],
      targetId: OPPONENT_3_ID,
      targetKind: "player",
      power: 12,
      maxBlockerPower: 0,
      attackerDied: false,
      diedBlockerIds: [],
    });
    fire(strikes);
  };

  const firePodYouAll3Stampede = () => {
    fire(
      myCreatures.slice(0, 12).map((c, i) => ({
        attackerId: c.id,
        blockerIds: [],
        targetId: ALL_OPPONENT_IDS[i % 3]!,
        targetKind: "player",
        power: numericPower(c.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      })),
    );
  };

  const firePodOppMultiTarget = () => {
    const opp1 = creaturesOf(OPPONENT_ID);
    const opp3 = creaturesOf(OPPONENT_3_ID);
    const strikes: CombatStrike[] = [];
    if (opp1[0] && myCreatures[0]) {
      strikes.push({
        attackerId: opp1[0].id,
        blockerIds: [myCreatures[0].id],
        targetId: LOCAL_PLAYER_ID,
        targetKind: "player",
        power: numericPower(opp1[0].power),
        maxBlockerPower: numericPower(myCreatures[0].power),
        attackerDied: false,
        diedBlockerIds: [myCreatures[0].id],
      });
    }
    if (opp1[1]) {
      strikes.push({
        attackerId: opp1[1].id,
        blockerIds: [],
        targetId: LOCAL_PLAYER_ID,
        targetKind: "player",
        power: numericPower(opp1[1].power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      });
    }
    strikes.push({
      attackerId: HEAVY_OPP_ID,
      blockerIds: [],
      targetId: LOCAL_PLAYER_ID,
      targetKind: "player",
      power: 8,
      maxBlockerPower: 0,
      attackerDied: false,
      diedBlockerIds: [],
    });
    if (opp1[2]) {
      strikes.push({
        attackerId: opp1[2].id,
        blockerIds: [],
        targetId: OPPONENT_2_ID,
        targetKind: "player",
        power: numericPower(opp1[2].power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      });
    }
    if (opp1[3] && opp3[0]) {
      strikes.push({
        attackerId: opp1[3].id,
        blockerIds: [opp3[0].id],
        targetId: OPPONENT_3_ID,
        targetKind: "player",
        power: numericPower(opp1[3].power),
        maxBlockerPower: numericPower(opp3[0].power),
        attackerDied: true,
        diedBlockerIds: [opp3[0].id],
      });
    }
    fire(strikes);
  };

  const firePodOppHitsYouMixed = () => {
    const opp1 = creaturesOf(OPPONENT_ID);
    const strikes: CombatStrike[] = [];
    for (let i = 0; i < 2; i++) {
      const attacker = opp1[i];
      const blocker = myCreatures[i];
      if (!attacker || !blocker) continue;
      strikes.push({
        attackerId: attacker.id,
        blockerIds: [blocker.id],
        targetId: LOCAL_PLAYER_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: numericPower(blocker.power),
        attackerDied: i === 0,
        diedBlockerIds: i === 1 ? [blocker.id] : [],
      });
    }
    if (opp1[2]) {
      strikes.push({
        attackerId: opp1[2].id,
        blockerIds: [],
        targetId: LOCAL_PLAYER_ID,
        targetKind: "player",
        power: numericPower(opp1[2].power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      });
    }
    strikes.push({
      attackerId: HEAVY_OPP_ID,
      blockerIds: [],
      targetId: LOCAL_PLAYER_ID,
      targetKind: "player",
      power: 8,
      maxBlockerPower: 0,
      attackerDied: false,
      diedBlockerIds: [],
    });
    fire(strikes);
  };

  const firePodOppVsOpp = () => {
    const opp2 = creaturesOf(OPPONENT_2_ID);
    const opp3 = creaturesOf(OPPONENT_3_ID);
    const strikes: CombatStrike[] = [];
    for (let i = 0; i < 2; i++) {
      const attacker = opp2[i];
      const blocker = opp3[i];
      if (!attacker || !blocker) continue;
      strikes.push({
        attackerId: attacker.id,
        blockerIds: [blocker.id],
        targetId: OPPONENT_3_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: numericPower(blocker.power),
        attackerDied: i === 0,
        diedBlockerIds: [blocker.id],
      });
    }
    for (let i = 2; i < 4; i++) {
      const attacker = opp2[i];
      if (!attacker) continue;
      strikes.push({
        attackerId: attacker.id,
        blockerIds: [],
        targetId: OPPONENT_3_ID,
        targetKind: "player",
        power: numericPower(attacker.power),
        maxBlockerPower: 0,
        attackerDied: false,
        diedBlockerIds: [],
      });
    }
    fire(strikes);
  };

  const copyKnobs = () => {
    void navigator.clipboard?.writeText(JSON.stringify(knobs, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-ui-label font-semibold text-foreground">
          <Swords className="h-4 w-4" />
          Combat lab
        </span>
        <div className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5">
          <Button
            size="sm"
            variant={!fourPlayer ? "selected" : "ghost"}
            onClick={() => switchMode(false)}
          >
            2P
          </Button>
          <Button
            size="sm"
            variant={fourPlayer ? "selected" : "ghost"}
            onClick={() => switchMode(true)}
          >
            4P
          </Button>
        </div>
        {fourPlayer && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOpponentLayout((l) => (l === "overview" ? "focused" : "overview"))}
          >
            {opponentLayout === "overview" ? "Overview" : "Focused"}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => fireUnblocked(1)}>
          1 unblocked
        </Button>
        <Button size="sm" variant="outline" onClick={fireHeavyUnblocked}>
          Massive (8/8)
        </Button>
        <Button size="sm" variant="outline" onClick={fireMassiveUnblocked}>
          Massive (12/12)
        </Button>
        <Button size="sm" variant="outline" onClick={fireUltraUnblocked}>
          Ultra (15/15)
        </Button>
        <Button size="sm" variant="outline" onClick={fireHeavyInMix}>
          3 + Massive
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireUnblocked(3)}>
          3 linear
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireUnblocked(5)}>
          5 linear
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireUnblocked(8)}>
          8 stampede
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireUnblocked(12)}>
          12 ultra
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireClash(1)}>
          1v1 clash
        </Button>
        <Button size="sm" variant="outline" onClick={fireHeavyClash}>
          Heavy clash
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireClash(3)}>
          3v3 clash
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireClashWithDeaths("kill")}>
          Clash (kill)
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireClashWithDeaths("trade")}>
          Clash (trade)
        </Button>
        <Button size="sm" variant="outline" onClick={() => fireClashWithDeaths("triple")}>
          3v3 (deaths)
        </Button>
        <Button size="sm" variant="outline" onClick={fireMixed}>
          Mixed (2+2)
        </Button>
        <Button size="sm" variant="outline" onClick={fireMixedWithDeaths}>
          Mixed (deaths)
        </Button>
        <Button size="sm" variant="outline" onClick={fireMixedMassive}>
          Mixed + Massive
        </Button>
        <Button size="sm" variant="outline" onClick={fireMixedStampede}>
          Mixed + Stampede
        </Button>
        <Button size="sm" variant="outline" onClick={fireEnemyHit}>
          Enemy hits you
        </Button>
        {fourPlayer && (
          <>
            <Button size="sm" variant="outline" onClick={firePodYouAll3Unblocked}>
              You → all 3 (6)
            </Button>
            <Button size="sm" variant="outline" onClick={firePodYouAll3Mixed}>
              You → all 3 (mixed)
            </Button>
            <Button size="sm" variant="outline" onClick={firePodYouAll3Stampede}>
              You → all 3 (12)
            </Button>
            <Button size="sm" variant="outline" onClick={firePodOppMultiTarget}>
              Opp → you + 2 opps
            </Button>
            <Button size="sm" variant="outline" onClick={firePodOppHitsYouMixed}>
              Opp → you (mixed)
            </Button>
            <Button size="sm" variant="outline" onClick={firePodOppVsOpp}>
              Opp → opp (mixed)
            </Button>
          </>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            size="sm"
            variant={soundEnabled ? "selected" : "outline"}
            onClick={() => setSoundEnabled((on) => !on)}
          >
            {soundEnabled ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            Sound
          </Button>
          <Button
            size="sm"
            variant={knobsOpen ? "selected" : "outline"}
            onClick={() => setKnobsOpen((open) => !open)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Knobs
          </Button>
          <Button size="sm" variant="ghost" onClick={onBack}>
            Back to lab
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <DesktopBoardCanvas
            regions={specs.regions}
            hand={{ cards: [] }}
            arrowSpecs={[]}
            sceneRef={sceneRef}
            combatBlocks={[]}
            combatFocusIds={[]}
            opponentLayout={fourPlayer ? opponentLayout : "focused"}
            focusedOpponentId={focusedOppId}
            manualFocusId={fourPlayer && opponentLayout === "overview" ? null : focusedOppId}
            playerBars={specs.playerBars}
            showPlayerBars
            zoneTiles={specs.zoneTiles}
            callbacks={{
              onTargetPlayer: (id) => {
                if (fourPlayer && id !== LOCAL_PLAYER_ID) setFocusedOppId(id);
              },
            }}
          />
        </div>
        {knobsOpen && (
          <aside className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-ui-label font-semibold text-foreground">Timing &amp; Feel</span>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="outline" onClick={copyKnobs}>
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setKnobs(DEFAULT_KNOBS)}
                  aria-label="Reset knobs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-border pt-2.5">
              <p className="text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
                Unblocked (2-stage)
              </p>
              <Knob
                label="Raise duration"
                value={knobs.raiseMs}
                min={60}
                max={450}
                step={10}
                unit="ms"
                onChange={(v) => setKnob("raiseMs", v)}
              />
              <Knob
                label="Poise hold"
                value={knobs.poiseHoldMs}
                min={0}
                max={350}
                step={10}
                unit="ms"
                onChange={(v) => setKnob("poiseHoldMs", v)}
              />
              <Knob
                label="Lunge duration"
                value={knobs.lungeMs}
                min={50}
                max={350}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("lungeMs", v)}
              />
              <Knob
                label="Hit-stop"
                value={knobs.hitStopMs}
                min={0}
                max={160}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("hitStopMs", v)}
              />
              <Knob
                label="Return duration"
                value={knobs.returnMs}
                min={80}
                max={450}
                step={10}
                unit="ms"
                onChange={(v) => setKnob("returnMs", v)}
              />
              <Knob
                label="Raise spread"
                value={knobs.raiseStaggerMs}
                min={0}
                max={200}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("raiseStaggerMs", v)}
              />
              <Knob
                label="Strike spread"
                value={knobs.strikeStaggerMs}
                min={0}
                max={320}
                step={10}
                unit="ms"
                onChange={(v) => setKnob("strikeStaggerMs", v)}
              />
              <Knob
                label="Pullback"
                value={knobs.pullbackPx}
                min={0}
                max={60}
                step={2}
                unit="px"
                onChange={(v) => setKnob("pullbackPx", v)}
              />
              <Knob
                label="Raise scale"
                value={knobs.raiseScale}
                min={1}
                max={1.5}
                step={0.02}
                unit="x"
                onChange={(v) => setKnob("raiseScale", v)}
              />
              <Knob
                label="Lunge scale"
                value={knobs.lungeScale}
                min={1}
                max={1.6}
                step={0.02}
                unit="x"
                onChange={(v) => setKnob("lungeScale", v)}
              />
            </div>

            <div className="space-y-2.5 border-t border-border pt-2.5">
              <p className="text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
                Blocked clash
              </p>
              <Knob
                label="Wind-up"
                value={knobs.blockedWindUpMs}
                min={40}
                max={300}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("blockedWindUpMs", v)}
              />
              <Knob
                label="Clash lunge"
                value={knobs.blockedLungeMs}
                min={50}
                max={260}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("blockedLungeMs", v)}
              />
              <Knob
                label="Clash return"
                value={knobs.blockedReturnMs}
                min={80}
                max={400}
                step={10}
                unit="ms"
                onChange={(v) => setKnob("blockedReturnMs", v)}
              />
              <Knob
                label="Clash spread"
                value={knobs.blockedStaggerMs}
                min={0}
                max={250}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("blockedStaggerMs", v)}
              />
            </div>

            <div className="space-y-2.5 border-t border-border pt-2.5">
              <p className="text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
                Impact
              </p>
              <Knob
                label="Camera shake"
                value={knobs.shakeMultiplier}
                min={0}
                max={2.5}
                step={0.1}
                unit="x"
                onChange={(v) => setKnob("shakeMultiplier", v)}
              />
            </div>

            <div className="space-y-2.5 border-t border-border pt-2.5">
              <p className="text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
                Sound (preview)
              </p>
              <Knob
                label="Attack2 vol"
                value={knobs.attackVol}
                min={0}
                max={1}
                step={0.05}
                unit=""
                onChange={(v) => setKnob("attackVol", v)}
              />
              <Knob
                label="Damage vol"
                value={knobs.damageVol}
                min={0}
                max={1}
                step={0.05}
                unit=""
                onChange={(v) => setKnob("damageVol", v)}
              />
              <Knob
                label="Pitch step"
                value={knobs.pitchStep}
                min={0}
                max={0.18}
                step={0.005}
                unit="x"
                onChange={(v) => setKnob("pitchStep", v)}
              />
              <Knob
                label="Pitch jitter"
                value={knobs.pitchJitter}
                min={0}
                max={0.06}
                step={0.005}
                unit="x"
                onChange={(v) => setKnob("pitchJitter", v)}
              />
              <Knob
                label="Min sound gap"
                value={knobs.minSoundGapMs}
                min={0}
                max={200}
                step={5}
                unit="ms"
                onChange={(v) => setKnob("minSoundGapMs", v)}
              />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
