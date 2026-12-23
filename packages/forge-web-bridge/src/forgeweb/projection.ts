import type {
  CardDto,
  CardView,
  GameViewDto,
  ManaColor,
  PlayerDto,
  StackObjectDto,
  StepKind,
  ZoneDto,
  ZoneKind,
} from "../../../../src/protocol/index.ts";
import type { TargetRef } from "../../../../src/protocol/prompts/index.ts";
import { type GameState, type Props, refKey, refKeys } from "./gameState.ts";

const STEPS: Record<string, StepKind> = {
  UNTAP: "untap",
  UPKEEP: "upkeep",
  DRAW: "draw",
  MAIN1: "main1",
  COMBAT_BEGIN: "combatBegin",
  COMBAT_DECLARE_ATTACKERS: "combatDeclareAttackers",
  COMBAT_DECLARE_BLOCKERS: "combatDeclareBlockers",
  COMBAT_FIRST_STRIKE_DAMAGE: "combatFirstStrikeDamage",
  COMBAT_DAMAGE: "combatDamage",
  COMBAT_END: "combatEnd",
  MAIN2: "main2",
  END_OF_TURN: "endOfTurn",
  CLEANUP: "cleanup",
};

const ZONES: Array<[string, ZoneKind]> = [
  ["Battlefield", "battlefield"],
  ["Hand", "hand"],
  ["Library", "library"],
  ["Graveyard", "graveyard"],
  ["Exile", "exile"],
  ["Command", "command"],
];

const ZONE_NAMES: Record<string, ZoneKind> = Object.fromEntries(ZONES);

const COLOR_BITS: Array<[number, string]> = [
  [1, "W"],
  [2, "U"],
  [4, "B"],
  [8, "R"],
  [16, "G"],
];

const MANA_KEYS: Record<string, ManaColor> = {
  "1": "W",
  "2": "U",
  "4": "B",
  "8": "R",
  "16": "G",
  "32": "C",
};

const SUPERTYPES = new Set(["Basic", "Legendary", "Snow", "World", "Ongoing", "Elite"]);

export class SeatIdMap {
  private readonly slots = new Map<number, string>();

  constructor(local: number, players: number[]) {
    this.slots.set(local, "player-0");
    let next = 1;
    for (const player of players) {
      if (player !== local) this.slots.set(player, `player-${next++}`);
    }
  }

  player(key: number | null): string {
    return key === null ? "" : (this.slots.get(key) ?? `player-${key}`);
  }

  playerKey(slot: string): number | null {
    for (const [key, value] of this.slots) if (value === slot) return key;
    return null;
  }
}

export function projectGame(state: GameState, ids: SeatIdMap, gameId: string): GameViewDto {
  const game = state.game() ?? {};
  const players = refKeys(game.Players);
  const zones: ZoneDto[] = [];
  for (const playerKey of players) {
    const player = state.get(playerKey) ?? {};
    for (const [prop, zone] of ZONES) {
      const keys = refKeys(player[prop]);
      if (keys.length === 0 && zone !== "battlefield" && zone !== "hand" && zone !== "library")
        continue;
      zones.push({
        zone,
        ownerId: ids.player(playerKey),
        cards: keys.map((key) => projectCardView(state, ids, key)),
        count: keys.length,
      });
    }
  }
  const priority = players.find((key) => state.get(key)?.HasPriority === true) ?? null;
  return {
    gameId,
    turn: Number(game.Turn ?? 0),
    step: STEPS[String(game.Phase ?? "")] ?? "untap",
    combatAssignments: combatAssignments(game),
    activePlayerId: ids.player(refKey(game.PlayerTurn)),
    priorityPlayerId: ids.player(priority),
    players: players.map((key) => projectPlayer(state, ids, key)),
    zones,
    stack: refKeys(game.Stack)
      .map((key) => projectStackItem(state, ids, key))
      .filter((item): item is StackObjectDto => item !== null),
    gameOver: game.GameOver === true,
    winnerId: null,
    monarchId: null,
    initiativeHolderId: null,
    dayTime: "neither",
    checkpoints: [],
    restoreVote: null,
    snapshotRecording: false,
  };
}

function combatAssignments(game: Props): GameViewDto["combatAssignments"] {
  const bands = Array.isArray(game.CombatView) ? (game.CombatView as Props[]) : [];
  const out: GameViewDto["combatAssignments"] = [];
  for (const band of bands) {
    for (const attacker of refKeys(band.attackers)) {
      for (const blocker of refKeys(band.blockers)) {
        out.push({ attackerId: String(attacker), blockerId: String(blocker) });
      }
    }
  }
  return out;
}

export function attackTargetOf(game: Props, cardKey: number): number | null {
  const bands = Array.isArray(game.CombatView) ? (game.CombatView as Props[]) : [];
  for (const band of bands) {
    if (refKeys(band.attackers).includes(cardKey)) return refKey(band.defender);
  }
  return null;
}

function projectPlayer(state: GameState, ids: SeatIdMap, key: number): PlayerDto {
  const player = state.get(key) ?? {};
  const manaPool: PlayerDto["manaPool"] = {};
  for (const [bit, amount] of Object.entries((player.Mana as Record<string, number>) ?? {})) {
    const color = MANA_KEYS[bit];
    if (color && amount > 0) manaPool[color] = amount;
  }
  const counters = (player.Counters as Record<string, number>) ?? {};
  return {
    id: ids.player(key),
    name: String(player.Name ?? player.LobbyPlayerName ?? ""),
    status: player.HasLost === true ? "lost" : "playing",
    isHuman: player.IsAI !== true,
    life: Number(player.Life ?? 0),
    maxHandSize: Number(player.MaxHandSize ?? 7),
    unlimitedHandSize: player.HasUnlimitedHandSize === true,
    landsPlayedThisTurn: Number(player.NumLandThisTurn ?? 0),
    maxLandPlaysPerTurn: Number(player.MaxLandPlay ?? 1),
    unlimitedLandPlays: player.HasUnlimitedLandPlay === true,
    cardsDrawnThisTurn: Number(player.NumDrawnThisTurn ?? 0),
    damagePrevention: Number(player.PreventNextDamage ?? 0),
    isExtraTurn: player.IsExtraTurn === true,
    extraTurnCount: Number(player.ExtraTurnCount ?? 0),
    playerKeywords: [],
    commanderCasts: {},
    counters: {
      ...(counters.POISON ? { poison: counters.POISON } : {}),
      ...(counters.ENERGY ? { energy: counters.ENERGY } : {}),
      ...(counters.EXPERIENCE ? { experience: counters.EXPERIENCE } : {}),
    },
    manaPool,
    commanderDamage: {},
    hasCityBlessing: false,
    hasEnduringStory: false,
    ringLevel: 0,
    speed: 0,
  };
}

export function projectCardView(state: GameState, ids: SeatIdMap, key: number): CardView {
  const card = state.get(key);
  if (!card || !state.visible.has(key) || !state.cardState(key))
    return { visibility: "hidden", id: String(key) };
  return { visibility: "visible", ...projectCard(state, ids, key) };
}

export function projectCard(state: GameState, ids: SeatIdMap, key: number): CardDto {
  const card = state.get(key) ?? {};
  const face = state.cardState(key) ?? {};
  const { types, subtypes, supertypes } = splitType(String(face.Type ?? ""));
  const power = face.Power;
  const toughness = face.Toughness;
  const attached = refKey(card.EntityAttachedTo);
  return {
    id: String(key),
    identity: {
      name: String(face.Name ?? card.Name ?? ""),
      setCode: String(face.SetCode ?? ""),
      cardNumber: "",
      isToken: card.Token === true,
    },
    color: colorLetters(Number(face.Colors ?? 0)),
    manaCost: String(face.ManaCost ?? ""),
    cmc: manaValue(String(face.ManaCost ?? "")),
    types,
    subtypes,
    supertypes,
    power: typeof power === "number" && types.includes("Creature") ? String(power) : null,
    toughness:
      typeof toughness === "number" && types.includes("Creature") ? String(toughness) : null,
    classLevels: [],
    sagaChapters: [],
    text: String(face.OracleText ?? face.AbilityText ?? ""),
    choices: [],
    controllerId: ids.player(refKey(card.Controller)),
    ownerId: ids.player(refKey(card.Owner)),
    tapped: card.Tapped === true,
    isCrewed: false,
    isAttacking: card.Attacking === true,
    keywords: Array.isArray(face.Keywords)
      ? (face.Keywords as Array<{ keyword: string }>).map((entry) => entry.keyword)
      : [],
    grantedKeywords: [],
    counters: (card.Counters as Record<string, number>) ?? {},
    damage: Number(card.Damage ?? 0),
    summoningSick: card.Sickness === true,
    isCopy: card.Cloned === true,
    isDoubleFaced: card.DoubleFaced === true,
    isTransformed: false,
    isFaceDown: card.Facedown === true,
    isBestowed: false,
    phasedOut: card.PhasedOut === true,
    exerted: card.ExertedThisTurn === true,
    isRingBearer: card.IsRingBearer === true,
    ...(attached !== null ? { attachedTo: String(attached) } : {}),
    attachmentIds: refKeys(card.AttachedCards).map(String),
    mergedCardIds: refKeys(card.MergedCardsCollection).map(String),
    isMadnessExiled: false,
    isPlotted: false,
    isWarpExiled: false,
    foil: false,
    wouldDieInCombat: false,
    ...(ZONE_NAMES[String(card.Zone ?? "")] ? { zone: ZONE_NAMES[String(card.Zone)] } : {}),
  };
}

function projectStackItem(state: GameState, ids: SeatIdMap, key: number): StackObjectDto | null {
  const item = state.get(key);
  if (!item) return null;
  const source = refKey(item.SourceCard);
  const sourceVisible = source !== null && state.cardState(source) !== undefined;
  const targets: TargetRef[] = [
    ...refKeys(item.TargetCards).map((id): TargetRef => ({ kind: "card", id: String(id) })),
    ...refKeys(item.TargetPlayers).map((id): TargetRef => ({ kind: "player", id: ids.player(id) })),
    ...refKeys(item.TargetStackItems).map((id): TargetRef => ({ kind: "spell", id: String(id) })),
  ];
  const card = sourceVisible ? projectCard(state, ids, source) : undefined;
  const controller = ids.player(refKey(item.ActivatingPlayer));
  return {
    id: String(key),
    sourceId: source === null ? "" : String(source),
    controllerId: controller,
    ownerId: card?.ownerId ?? controller,
    ...(card ? { identity: card.identity, sourceCard: card } : {}),
    text: String(item.Description ?? ""),
    isPermanentSpell:
      item.Ability !== true &&
      !!card &&
      !card.types.some((t) => t === "Instant" || t === "Sorcery"),
    isCasting: false,
    targets,
  };
}

function splitType(line: string): { types: string[]; subtypes: string[]; supertypes: string[] } {
  const [left, right = ""] = line.split(/\s+[—-]\s+/, 2);
  const words = left.split(/\s+/).filter(Boolean);
  return {
    supertypes: words.filter((word) => SUPERTYPES.has(word)),
    types: words.filter((word) => !SUPERTYPES.has(word)),
    subtypes: right.split(/\s+/).filter(Boolean),
  };
}

function colorLetters(mask: number): string {
  return COLOR_BITS.filter(([bit]) => (mask & bit) !== 0)
    .map(([, letter]) => letter)
    .join("");
}

export function manaValue(cost: string): number {
  let total = 0;
  for (const [, symbol] of cost.matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(symbol)) total += Number(symbol);
    else if (symbol !== "X" && symbol !== "Y" && symbol !== "Z") total += 1;
  }
  return total;
}
