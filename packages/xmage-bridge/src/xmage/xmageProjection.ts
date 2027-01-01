import type {
  CardDto,
  CardView,
  GameViewDto,
  ManaColor,
  PlayerCounterKind,
  PlayerDto,
  StackObjectDto,
  StepKind,
  TargetRef,
  ZoneDto,
  ZoneKind,
} from "../../../../src/protocol/index.ts";

export interface XmageCard {
  id: string;
  name: string;
  expansionSetCode?: string;
  cardNumber?: string;
  rules?: string[];
  power?: string;
  toughness?: string;
  cardTypes?: string[];
  subTypes?: string[];
  superTypes?: string[];
  color?: { white?: boolean; blue?: boolean; black?: boolean; red?: boolean; green?: boolean };
  manaCostLeftStr?: string[];
  manaCostRightStr?: string[];
  manaValue?: number;
  isToken?: boolean;
  faceDown?: boolean;
  transformed?: boolean;
  isDoubleFacedCard?: boolean;
  controllerId?: string | null;
  counters?: Array<{ name: string; count: number }> | null;
  targets?: string[] | null;
  tapped?: boolean;
  summoningSickness?: boolean;
  damage?: number;
  phasedIn?: boolean;
  attachments?: string[] | null;
  attachedTo?: string | null;
  copy?: boolean;
  mutated?: boolean;
  mutateView?: { cards?: Record<string, unknown> } | null;
  sourceName?: string;
  sourceCard?: XmageCard | null;
  secondCardFace?: { id?: string } | null;
  displayName?: string;
}

export type ShownCard = Omit<XmageCard, "name"> & { name?: string };

export type ShownCards = Record<string, ShownCard>;

export interface XmageCardGroup {
  name: string;
  cards: ShownCards;
}

export interface XmagePlayer {
  playerId: string;
  name: string;
  controlled: boolean;
  isHuman: boolean;
  life: number;
  counters?: Array<{ name: string; count: number }>;
  libraryCount: number;
  handCount: number;
  isActive: boolean;
  hasPriority: boolean;
  hasLeft: boolean;
  manaPool?: {
    red: number;
    green: number;
    blue: number;
    white: number;
    black: number;
    colorless: number;
  };
  graveyard: Record<string, XmageCard>;
  exile: Record<string, XmageCard>;
  battlefield: Record<string, XmageCard>;
  commandList?: Array<XmageCard>;
  monarch?: boolean;
  initiative?: boolean;
  topCard?: ShownCard | null;
}

export interface XmageCombatGroup {
  attackers: Record<string, XmageCard>;
  blockers: Record<string, XmageCard>;
  defenderId?: string | null;
}

export interface XmageGameView {
  players: XmagePlayer[];
  myPlayerId: string | null;
  myHand: Record<string, XmageCard>;
  stack: Record<string, XmageCard>;
  combat: XmageCombatGroup[];
  canPlayObjects?: {
    objects?: Record<string, Record<string, Array<{ id?: string; value?: string }>>>;
  };
  phase: string | null;
  step: string | null;
  activePlayerId: string | null;
  turn: number;
  special?: boolean;
  revealed?: XmageCardGroup[];
  lookedAt?: XmageCardGroup[];
  opponentHands?: Record<string, ShownCards>;
  watchedHands?: Record<string, ShownCards>;
}

export const SPECIAL_CARD_ID = "xmage-special-action";
const OWN_TOP_CARD = "Top card of your library";

const STEPS: Record<string, StepKind> = {
  UNTAP: "untap",
  UPKEEP: "upkeep",
  DRAW: "draw",
  PRECOMBAT_MAIN: "main1",
  BEGIN_COMBAT: "combatBegin",
  DECLARE_ATTACKERS: "combatDeclareAttackers",
  DECLARE_BLOCKERS: "combatDeclareBlockers",
  FIRST_COMBAT_DAMAGE: "combatFirstStrikeDamage",
  COMBAT_DAMAGE: "combatDamage",
  END_COMBAT: "combatEnd",
  POSTCOMBAT_MAIN: "main2",
  END_TURN: "endOfTurn",
  CLEANUP: "cleanup",
};

const COLOR_LETTERS: Array<[keyof NonNullable<XmageCard["color"]>, string]> = [
  ["white", "W"],
  ["blue", "U"],
  ["black", "B"],
  ["red", "R"],
  ["green", "G"],
];

const POOL_COLORS: Array<[keyof NonNullable<XmagePlayer["manaPool"]>, ManaColor]> = [
  ["white", "W"],
  ["blue", "U"],
  ["black", "B"],
  ["red", "R"],
  ["green", "G"],
  ["colorless", "C"],
];

const PLAYER_COUNTERS: Record<string, PlayerCounterKind> = {
  poison: "poison",
  energy: "energy",
  experience: "experience",
  radiation: "radiation",
  ticket: "ticket",
};

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function counterMap(counters: XmageCard["counters"]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const counter of counters ?? []) out[counter.name] = counter.count;
  return out;
}

const EMPTY_ATTACKS = new Map<string, string | null>();

export function projectCardDto(card: XmageCard, ownerId: string, zone: ZoneKind = "hand"): CardDto {
  const source = card.sourceCard ?? null;
  const isAbility = Boolean(card.sourceName) || /^ability$/i.test(card.name ?? "");
  if (isAbility && source) {
    return toCard(
      {
        ...source,
        id: card.id,
        rules: card.rules?.length ? card.rules : source.rules,
        targets: card.targets ?? source.targets,
      },
      ownerId,
      zone,
      EMPTY_ATTACKS,
    );
  }
  return toCard(
    { ...card, name: card.displayName || card.sourceName || card.name || card.id },
    ownerId,
    zone,
    EMPTY_ATTACKS,
  );
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  mdash: "—",
  ndash: "–",
  minus: "−",
  bull: "•",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  ouml: "ö",
  acirc: "â",
  Aelig: "Æ",
  aelig: "æ",
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity] ?? NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function cleanXmageText(raw: string, cardName = ""): string {
  const broken = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<hintstart\s*\/?>/gi, "\n")
    .replace(/<\/(?:div|p|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  const decoded = decodeHtmlEntities(broken);
  const named = cardName ? decoded.replace(/\{this\}/gi, cardName) : decoded;
  return named
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function formatRulesText(rules: string[] | undefined, cardName: string): string {
  if (!rules || rules.length === 0) return "";
  return cleanXmageText(rules.join("\n"), cardName);
}

function cleanCardNumber(cardNumber: string | undefined): string {
  const trimmed = (cardNumber ?? "").trim();
  return trimmed === "0" ? "" : trimmed;
}

function toCard(
  card: XmageCard,
  ownerId: string,
  zone: ZoneKind,
  attacking: Map<string, string | null>,
): CardDto {
  const types = (card.cardTypes ?? []).map(titleCase);
  const isCreature = types.includes("Creature");
  const attackTarget = attacking.get(card.id);
  const name = cleanXmageText(card.name ?? "");
  return {
    id: card.id,
    identity: {
      name,
      setCode: (card.expansionSetCode ?? "").trim(),
      cardNumber: cleanCardNumber(card.cardNumber),
      isToken: card.isToken ?? false,
    },
    color: COLOR_LETTERS.filter(([key]) => card.color?.[key])
      .map(([, letter]) => letter)
      .join(""),
    manaCost: [...(card.manaCostLeftStr ?? []), ...(card.manaCostRightStr ?? [])].join(""),
    cmc: card.manaValue ?? 0,
    types,
    subtypes: (card.subTypes ?? []).map(titleCase),
    supertypes: (card.superTypes ?? []).map(titleCase),
    power: isCreature ? (card.power ?? null) : null,
    toughness: isCreature ? (card.toughness ?? null) : null,
    classLevels: [],
    sagaChapters: [],
    text: formatRulesText(card.rules, name),
    choices: [],
    controllerId: card.controllerId ?? ownerId,
    ownerId,
    tapped: card.tapped ?? false,
    isCrewed: false,
    isAttacking: attacking.has(card.id),
    attackTargetId: attackTarget ?? undefined,
    keywords: [],
    grantedKeywords: [],
    counters: counterMap(card.counters),
    damage: card.damage ?? 0,
    summoningSick: card.summoningSickness ?? false,
    isCopy: card.copy ?? false,
    isDoubleFaced: card.isDoubleFacedCard ?? false,
    isTransformed: card.transformed ?? false,
    isFaceDown: card.faceDown ?? false,
    isBestowed: false,
    phasedOut: card.phasedIn === false,
    exerted: false,
    isRingBearer: false,
    attachedTo: card.attachedTo ?? undefined,
    attachmentIds: card.attachments ?? [],
    mergedCardIds: card.mutated ? Object.keys(card.mutateView?.cards ?? {}) : [],
    isMadnessExiled: false,
    isPlotted: false,
    isWarpExiled: false,
    foil: false,
    wouldDieInCombat: false,
    zone,
  };
}

function toView(
  card: XmageCard,
  ownerId: string,
  zone: ZoneKind,
  viewerOwns: boolean,
  attacking: Map<string, string | null>,
): CardView {
  const secret = card.faceDown && !viewerOwns;
  const shown = secret ? { ...card, expansionSetCode: "", cardNumber: "" } : card;
  return { visibility: "visible", ...toCard(shown, ownerId, zone, attacking) };
}

function zoneOf(
  zone: ZoneKind,
  ownerId: string,
  cards: Record<string, XmageCard>,
  viewerOwns: boolean,
  count: number | undefined,
  attacking: Map<string, string | null>,
): ZoneDto {
  const views = Object.values(cards).map((card) =>
    toView(card, ownerId, zone, viewerOwns, attacking),
  );
  return { zone, ownerId, cards: views, count: count ?? views.length };
}

interface CommanderRecord {
  /** The id the commander was last seen under: a back face has its own. */
  cardId: string;
  owner: string;
  casts: number;
  damage: Map<string, number>;
}

const COMMANDER_RULE = /^<b>Commander<\/b>(?: (\d+) times? played from the command zone)?/;
const COMMANDER_DAMAGE =
  /<b>Commander<\/b> did (\d+) combat damage to player (.+?)\.(?= *(?:<b>|$))/g;

/**
 * XMage reports commander tax and damage only as rules text on the commander itself, so the totals
 * are kept for when it goes to a hidden zone.
 */
export class CommanderRecords {
  private readonly records = new Map<string, CommanderRecord>();

  read(view: XmageGameView): void {
    for (const player of view.players) {
      const visible = [
        ...(player.commandList ?? []),
        ...Object.values(player.battlefield),
        ...Object.values(player.graveyard),
        ...Object.values(player.exile),
        ...(player.controlled ? Object.values(view.myHand) : []),
      ];
      for (const card of visible) this.readCard(card, player.name);
    }
    for (const card of Object.values(view.stack)) this.readCard(card);
  }

  private readCard(card: XmageCard, zoneOwner?: string): void {
    const rules = (card?.rules ?? []).map((rule) => rule.replace(/<\/?font[^>]*>/gi, ""));
    const casts = rules.flatMap((rule) => {
      const match = COMMANDER_RULE.exec(rule);
      return match ? [Number(match[1] ?? 0)] : [];
    });
    if (casts.length === 0) return;
    const known =
      this.records.get(card.id) ?? this.records.get(card.secondCardFace?.id ?? "") ?? null;
    const owner = known?.owner ?? zoneOwner;
    if (!owner) return;
    const record = known ?? { cardId: card.id, owner, casts: 0, damage: new Map() };
    record.cardId = card.id;
    record.casts = Math.max(record.casts, ...casts);
    for (const rule of rules) {
      for (const [, amount, name] of rule.matchAll(COMMANDER_DAMAGE)) {
        record.damage.set(name, Number(amount));
      }
    }
    this.records.set(card.id, record);
  }

  castsOf(playerName: string): Record<string, number> {
    return this.collect((record) => (record.owner === playerName ? record.casts : 0));
  }

  damageTo(playerName: string): Record<string, number> {
    return this.collect((record) => record.damage.get(playerName) ?? 0);
  }

  private collect(amountOf: (record: CommanderRecord) => number): Record<string, number> {
    const entries = [...new Set(this.records.values())]
      .map((record) => [record.cardId, amountOf(record)] as const)
      .filter(([, amount]) => amount > 0);
    return Object.fromEntries(entries);
  }
}

function toPlayer(player: XmagePlayer, commanders: CommanderRecords): PlayerDto {
  const counters: PlayerDto["counters"] = {};
  for (const counter of player.counters ?? []) {
    const kind = PLAYER_COUNTERS[counter.name.toLowerCase()];
    if (kind) counters[kind] = counter.count;
  }
  const commanderDamage = commanders.damageTo(player.name);
  const hasLost =
    player.life <= 0 ||
    (counters.poison ?? 0) >= 10 ||
    Object.values(commanderDamage).some((damage) => damage >= 21);
  const manaPool: PlayerDto["manaPool"] = {};
  for (const [key, color] of POOL_COLORS) {
    const amount = player.manaPool?.[key] ?? 0;
    if (amount > 0) manaPool[color] = amount;
  }
  return {
    id: player.playerId,
    name: player.name,
    status: !player.hasLeft ? "playing" : hasLost ? "lost" : "conceded",
    isHuman: player.controlled,
    life: player.life,
    maxHandSize: 7,
    unlimitedHandSize: false,
    landsPlayedThisTurn: 0,
    maxLandPlaysPerTurn: 1,
    unlimitedLandPlays: false,
    cardsDrawnThisTurn: 0,
    damagePrevention: 0,
    isExtraTurn: false,
    extraTurnCount: 0,
    playerKeywords: [],
    commanderCasts: commanders.castsOf(player.name),
    counters,
    manaPool,
    commanderDamage,
    hasCityBlessing: false,
    hasEnduringStory: false,
    ringLevel: 0,
    speed: 0,
  };
}

function handGroupName(playerName: string): string {
  return `Cards in ${playerName}'s hand`;
}

function named(card: ShownCard): XmageCard {
  return { ...card, name: card.name || `${card.expansionSetCode} ${card.cardNumber}` };
}

export function projectShownCard(card: ShownCard, ownerId: string, zone: ZoneKind): CardDto {
  return projectCardDto(named(card), ownerId, zone);
}

function shownHand(view: XmageGameView, player: XmagePlayer): Record<string, XmageCard> {
  const revealed = (view.revealed ?? []).filter(({ name }) => name === handGroupName(player.name));
  const cards = [
    view.opponentHands?.[player.name],
    view.watchedHands?.[player.name],
    ...revealed.map((group) => group.cards),
  ].flatMap((shown) => Object.values(shown ?? {}));
  return Object.fromEntries(cards.map((card) => [card.id, named(card)]));
}

function shownTopCard(view: XmageGameView, player: XmagePlayer): Record<string, XmageCard> {
  const lookedAt = player.controlled
    ? view.lookedAt?.find(({ name }) => name === OWN_TOP_CARD)?.cards
    : undefined;
  const card = player.topCard ?? Object.values(lookedAt ?? {})[0];
  return card ? { [card.id]: named(card) } : {};
}

export function isShownInZone(view: XmageGameView, { name, cards }: XmageCardGroup): boolean {
  return (
    name === OWN_TOP_CARD ||
    view.players.some((player) => !player.controlled && name === handGroupName(player.name)) ||
    Object.keys(cards).every((id) => id in view.myHand)
  );
}

function commandZone(view: XmageGameView, player: XmagePlayer): Record<string, XmageCard> {
  const cards = (player.commandList ?? []).filter((entry) => entry?.id);
  if (view.special && player.controlled) {
    cards.push({
      id: SPECIAL_CARD_ID,
      name: "Special action",
      rules: ["Choose one of the special actions or payments XMage offers you."],
    });
  }
  return Object.fromEntries(cards.map((card) => [card.id, card]));
}

function toStackObject(card: XmageCard, view: XmageGameView): StackObjectDto {
  const source = card.sourceCard ?? null;
  const isAbility = Boolean(card.sourceName) || /^ability$/i.test(card.name ?? "");
  const identityCard = isAbility && source ? source : card;
  const controllerId = card.controllerId ?? view.activePlayerId ?? "";
  const types = (identityCard.cardTypes ?? []).map(titleCase);
  const targets: TargetRef[] = (card.targets ?? []).map((id) => ({
    kind: view.players.some((player) => player.playerId === id) ? "player" : "card",
    id,
  }));
  const stackName = cleanXmageText(
    identityCard.displayName || identityCard.name || card.sourceName || card.name || "",
  );
  return {
    id: card.id,
    sourceId: source?.id ?? card.id,
    controllerId,
    ownerId: controllerId,
    identity: {
      name: stackName,
      setCode: (identityCard.expansionSetCode ?? "").trim(),
      cardNumber: cleanCardNumber(identityCard.cardNumber),
      isToken: identityCard.isToken ?? false,
    },
    text: formatRulesText(card.rules, stackName),
    isPermanentSpell:
      !isAbility &&
      types.some((type) =>
        ["Creature", "Artifact", "Enchantment", "Land", "Planeswalker"].includes(type),
      ),
    isCasting: false,
    targets,
  };
}

export function projectGameView(
  view: XmageGameView,
  gameId: string,
  commanders = new CommanderRecords(),
): GameViewDto {
  commanders.read(view);
  const attacking = new Map<string, string | null>();
  const combatAssignments: GameViewDto["combatAssignments"] = [];
  for (const group of view.combat ?? []) {
    for (const attackerId of Object.keys(group.attackers ?? {}))
      attacking.set(attackerId, group.defenderId ?? null);
    for (const blockerId of Object.keys(group.blockers ?? {})) {
      for (const attackerId of Object.keys(group.attackers ?? {}))
        combatAssignments.push({ blockerId, attackerId });
    }
  }
  const priority =
    view.players.find((player) => player.hasPriority)?.playerId ?? view.activePlayerId ?? "";
  const monarch = view.players.find((player) => player.monarch)?.playerId ?? null;
  const initiative = view.players.find((player) => player.initiative)?.playerId ?? null;

  const zones: ZoneDto[] = [];
  for (const player of view.players) {
    const mine = player.controlled;
    zones.push(
      zoneOf("battlefield", player.playerId, player.battlefield, mine, undefined, attacking),
    );
    zones.push(zoneOf("graveyard", player.playerId, player.graveyard, true, undefined, attacking));
    zones.push(zoneOf("exile", player.playerId, player.exile, true, undefined, attacking));
    zones.push(
      zoneOf(
        "hand",
        player.playerId,
        mine ? view.myHand : shownHand(view, player),
        mine,
        player.handCount,
        attacking,
      ),
    );
    zones.push(
      zoneOf(
        "library",
        player.playerId,
        shownTopCard(view, player),
        mine,
        player.libraryCount,
        attacking,
      ),
    );
    const command = commandZone(view, player);
    if (Object.keys(command).length > 0) {
      zones.push(zoneOf("command", player.playerId, command, true, undefined, attacking));
    }
  }

  return {
    gameId,
    turn: view.turn,
    step: STEPS[view.step ?? ""] ?? "main1",
    combatAssignments,
    activePlayerId: view.activePlayerId ?? "",
    priorityPlayerId: priority,
    players: view.players.map((player) => toPlayer(player, commanders)),
    zones,
    stack: Object.values(view.stack ?? {}).map((card) => toStackObject(card, view)),
    gameOver: false,
    winnerId: null,
    monarchId: monarch,
    initiativeHolderId: initiative,
    dayTime: "neither",
    checkpoints: [],
    restoreVote: null,
    snapshotRecording: false,
  };
}
