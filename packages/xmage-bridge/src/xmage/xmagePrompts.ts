import type {
  AttackTargetDto,
  AvailableAction,
  CardDto,
  PaymentAction,
  PaymentResourceKind,
  GameViewDto,
  Prompt,
  PromptInput,
  PromptOutput,
  TargetingIntent,
  TargetRef,
} from "../../../../src/protocol/index.ts";
import { AttackRules } from "./attackRules.ts";
import {
  CommanderRecords,
  decodeHtmlEntities,
  isShownInZone,
  projectCardDto,
  projectGameView,
  projectShownCard,
  SPECIAL_CARD_ID,
  type XmageCard,
  type XmageCardGroup,
  type XmageGameView,
} from "./xmageProjection.ts";

export interface PromptSender {
  request(action: string, args?: object): Promise<unknown>;
}

export interface XmageCall {
  action: string;
  args: Record<string, unknown>;
}

export interface TranslatorEvent {
  method: string;
  data: unknown;
}

export interface TranslatorResult {
  state?: GameViewDto;
  prompt?: Prompt;
}

export interface ScriptStep {
  on:
    | "GAME_SELECT"
    | "GAME_TARGET"
    | "GAME_SELECT_CARDS"
    | "GAME_SELECT_TARGETS"
    | "GAME_CHOOSE_CARDS"
    | "GAME_CHOOSE_CARDS_ORDER"
    | "GAME_CHOOSE_ABILITY";
  call: XmageCall | ((data: Record<string, unknown>) => XmageCall | Detour | null);
  optional?: boolean;
  match?: (data: Record<string, unknown>) => boolean;
}

/** A call that replaces the rest of the script. */
interface Detour {
  call: XmageCall;
  script: ScriptStep[];
}

export interface MultiAmountItem {
  id: string;
  label: string;
  min: number;
  max: number;
  defaultValue: number;
}

interface MultiAmountState {
  title: string;
  items: MultiAmountItem[];
  values: number[];
  minTotal: number;
  maxTotal: number;
}

export type Answer =
  | XmageCall[]
  | { calls: XmageCall[]; script: ScriptStep[] }
  | { nextPrompt: BuiltPrompt };

export interface BuiltPrompt {
  input: PromptInput;
  answer: (output: PromptOutput) => Answer;
}

export interface BuildContext {
  gameId: string;
  view: XmageGameView | null;
  data: Record<string, unknown>;
}

interface GameContext extends BuildContext {
  rules: AttackRules;
  notify: (text: string) => void;
}

type PromptBuilder = (context: GameContext) => BuiltPrompt | null;

const STATE_ONLY = new Set([
  "GAME_INIT",
  "GAME_UPDATE",
  "GAME_UPDATE_AND_INFORM",
  "GAME_OVER",
  "END_GAME_INFO",
  "SIDEBOARD",
  "START_GAME",
  "WATCHGAME",
  "GAME_INFORM_PERSONAL",
  "GAME_REDRAW_GUI",
]);

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

export const PROMPT_METHODS = new Set([
  "GAME_SELECT",
  "GAME_ASK",
  "GAME_TARGET",
  "GAME_TARGET_PLAYER",
  "GAME_TARGET_AMOUNT",
  "GAME_PLAY_MANA",
  "GAME_PLAY_XMANA",
  "GAME_GET_AMOUNT",
  "GAME_GET_MULTI_AMOUNT",
  "GAME_SELECT_AMOUNT",
  "GAME_CHOOSE_ABILITY",
  "GAME_CHOOSE_ONE",
  "GAME_CHOOSE_MODE",
  "GAME_CHOOSE_COLOR",
  "GAME_CHOOSE_NUMBER",
  "GAME_CHOOSE_STRING",
  "GAME_CHOOSE_BETWEEN",
  "GAME_CHOOSE_PILE",
  "GAME_CHOOSE_CARDS",
  "GAME_CHOOSE_CARDS_ORDER",
  "GAME_SELECT_CARDS",
  "GAME_SELECT_TARGETS",
  "GAME_SELECT_PLAYER",
  "GAME_CHOOSE_CHOICE",
]);

export function plainText(value: unknown): string {
  return decodeHtmlEntities(
    String(value ?? "")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<hintstart\s*\/?>/gi, " ")
      .replace(/<\/(?:div|p|li)>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function messageOf(data: Record<string, unknown>): string {
  return plainText(data.message ?? data.question);
}

export const boolean = (gameId: string, value: boolean): XmageCall => ({
  action: "sendPlayerBoolean",
  args: { gameId, value },
});

export const uuid = (gameId: string, value: string): XmageCall => ({
  action: "sendPlayerUUID",
  args: { gameId, value },
});

export const stringCall = (gameId: string, value: string): XmageCall => ({
  action: "sendPlayerString",
  args: { gameId, value },
});

const specialCall = (gameId: string): XmageCall => stringCall(gameId, "special");

export function gameViewOf(data: Record<string, unknown>): XmageGameView | undefined {
  const view = data.gameView ?? (Array.isArray(data.players) ? data : undefined);
  return view as XmageGameView | undefined;
}

const METADATA_OPTION_KEYS = new Set([
  "queryType",
  "autoAnswerMessage",
  "secondMessage",
  "hintText",
  "originalId",
  "dialog",
  "specialButton",
  "canCancel",
  "targetZone",
]);

function isDefenderPick(data: Record<string, unknown>): boolean {
  const message = messageOf(data);
  return /player, planeswalker,? or battle to attack|jugador, planeswalker.*atacar/i.test(message);
}

function myPlayer(view: XmageGameView | null) {
  return view?.players.find((player) => player.controlled);
}

function cardNamed(view: XmageGameView, id: string): XmageCard | undefined {
  return view.myHand[id] ?? myPlayer(view)?.battlefield[id];
}

function buildPriority({ gameId, view }: BuildContext): BuiltPrompt {
  const actions: AvailableAction[] = [];
  const targets = new Map<string, string>();
  const objects = view?.canPlayObjects?.objects ?? {};
  for (const [cardId, kinds] of Object.entries(objects)) {
    const casts = [...(kinds.basicPlayAbilities ?? []), ...(kinds.basicCastAbilities ?? [])];
    const others = [...(kinds.other ?? [])];
    // XMage files the spells of a card with two faces or halves under the other abilities.
    if (casts.length === 0 && others[0]?.value?.startsWith("Cast ")) casts.push(others.shift()!);
    const card = view ? cardNamed(view, cardId) : undefined;
    if (casts.length > 0) {
      actions.push({
        id: cardId,
        type: "cast",
        cardId,
        mode: { type: "normal" },
        label: casts[0].value ?? card?.name ?? cardId,
      });
      targets.set(cardId, cardId);
      others.forEach((other, index) => {
        const actionId = `${cardId}:other:${other.id ?? index}`;
        actions.push({
          id: actionId,
          type: "activateAbility",
          cardId,
          abilityIndex: index,
          description: other.value ?? card?.name ?? cardId,
          isManaAbility: false,
        });
        targets.set(actionId, cardId);
      });
    } else if (others.length > 0) {
      actions.push({
        id: cardId,
        type: "activateAbility",
        cardId,
        abilityIndex: 0,
        description: others[0].value ?? card?.name ?? cardId,
        isManaAbility: false,
      });
      targets.set(cardId, cardId);
    }
    (kinds.basicManaAbilities ?? []).forEach((ability, index) => {
      const actionId = `${cardId}:mana:${ability.id ?? index}`;
      actions.push({
        id: actionId,
        type: "activateAbility",
        cardId,
        abilityIndex: casts.length + others.length + index,
        description: ability.value ?? "",
        isManaAbility: true,
      });
      targets.set(actionId, cardId);
    });
  }
  if (view?.special) {
    actions.push({
      id: SPECIAL_CARD_ID,
      type: "activateAbility",
      cardId: SPECIAL_CARD_ID,
      abilityIndex: 0,
      description: "Special action",
      isManaAbility: false,
    });
  }
  return {
    input: { type: "chooseAction", actions },
    answer: (output) => {
      if (output.type !== "chooseAction") return [];
      if (output.output.type === "pass") return [boolean(gameId, false)];
      const chosen = output.output.actionId;
      if (chosen === SPECIAL_CARD_ID) return [specialCall(gameId)];
      const targetId = targets.get(chosen);
      return targetId ? [uuid(gameId, targetId)] : [];
    },
  };
}

function attackableTargets(view: XmageGameView | null): AttackTargetDto[] {
  const result: AttackTargetDto[] = [];
  for (const player of view?.players ?? []) {
    if (player.hasLeft) continue;
    if (!player.controlled) {
      result.push({ id: player.playerId, label: player.name, kind: "player" });
    }
    for (const [cardId, card] of Object.entries(player.battlefield ?? {})) {
      if (card.phasedIn === false) continue;
      const types = (card.cardTypes ?? []).map((type) => type.toUpperCase());
      if (!player.controlled && types.includes("PLANESWALKER")) {
        result.push({ id: card.id || cardId, label: card.name, kind: "planeswalker" });
      } else if (types.includes("BATTLE")) {
        result.push({ id: card.id || cardId, label: card.name, kind: "battle" });
      }
    }
  }
  return result;
}

function defenderOf(view: XmageGameView | undefined, attackerId: string): string | undefined {
  const group = view?.combat?.find(({ attackers }) => attackers && attackerId in attackers);
  return group?.defenderId ?? undefined;
}

function buildAttackers({ gameId, view, data, rules, notify }: GameContext): BuiltPrompt {
  const options = (data.options ?? {}) as { possibleAttackers?: string[] };
  const attackTargets = attackableTargets(view);
  const targetIds = attackTargets.map((target) => target.id);
  const attackers = (options.possibleAttackers ?? []).map((attackerId) => ({
    attackerId,
    validTargetIds: rules.targetsOf(view, attackerId, targetIds),
    mustAttack: false,
  }));
  const offered = new Map<string, string[]>();
  /** XMage sends an attack elsewhere without asking when it allows only one target. */
  const redirected = (
    now: XmageGameView | undefined,
    { attackerId, targetId }: { attackerId: string; targetId?: string | null },
  ): boolean => {
    const defender = defenderOf(now, attackerId);
    if (!now || !defender || !targetId || defender === targetId) return false;
    const allowed = offered.get(attackerId) ?? [defender];
    rules.limit(now, attackerId, allowed);
    const labels = attackTargets.filter(({ id }) => allowed.includes(id)).map((t) => t.label);
    const creature = myPlayer(now)?.battlefield[attackerId]?.name ?? "That creature";
    notify(`${creature} can only attack ${labels.join(" or ")}. Choose your attackers again.`);
    return true;
  };
  return {
    input: {
      type: "chooseAttackers",
      attackers,
      attackTargets: attackTargets.filter(({ id }) =>
        attackers.some(({ validTargetIds }) => validTargetIds.includes(id)),
      ),
    },
    answer: (output) => {
      if (output.type !== "chooseAttackers") return [];
      const assignments = output.output.assignments;
      if (assignments.length === 0) return [boolean(gameId, false)];
      const script: ScriptStep[] = [];
      assignments.forEach((assignment, index) => {
        const { attackerId, targetId } = assignment;
        if (targetId) {
          script.push({
            on: "GAME_TARGET",
            call: (asked) => {
              const targets = Array.isArray(asked.targets) ? (asked.targets as string[]) : [];
              if (targets.length === 0 || targets.includes(targetId)) return uuid(gameId, targetId);
              offered.set(attackerId, targets);
              return uuid(gameId, targets[0]);
            },
            optional: true,
            match: isDefenderPick,
          });
        }
        const next = assignments[index + 1];
        script.push({
          on: "GAME_SELECT",
          call: (asked) => {
            const now = gameViewOf(asked);
            if (!redirected(now, assignment)) {
              return next ? uuid(gameId, next.attackerId) : boolean(gameId, false);
            }
            const [call, ...others] = assignments
              .slice(0, index + 1)
              .filter((declared) => defenderOf(now, declared.attackerId))
              .map((declared) => uuid(gameId, declared.attackerId));
            return { call, script: others.map((undo) => ({ on: "GAME_SELECT", call: undo })) };
          },
        });
      });
      return { calls: [uuid(gameId, assignments[0].attackerId)], script };
    },
  };
}

function buildBlockers({ gameId, view, data }: BuildContext): BuiltPrompt {
  const options = (data.options ?? {}) as { possibleBlockers?: string[] };
  const available = options.possibleBlockers ?? [];
  const attackerIds = (view?.combat ?? []).flatMap((group) => Object.keys(group.attackers ?? {}));
  return {
    input: {
      type: "chooseBlockers",
      attackers: attackerIds.map((attackerId) => ({
        attackerId,
        validBlockerIds: available,
        minBlockers: 0,
        mustBeBlocked: false,
      })),
      availableBlockerIds: available,
    },
    answer: (output) => {
      if (output.type !== "chooseBlockers") return [];
      const assignments = output.output.assignments;
      if (assignments.length === 0) return [boolean(gameId, false)];
      const script: ScriptStep[] = [];
      assignments.forEach((assignment, index) => {
        script.push({ on: "GAME_TARGET", call: uuid(gameId, assignment.attackerId) });
        const next = assignments[index + 1];
        script.push({
          on: "GAME_SELECT",
          call: next ? uuid(gameId, next.blockerId) : boolean(gameId, false),
        });
      });
      return { calls: [uuid(gameId, assignments[0].blockerId)], script };
    },
  };
}

function buildSelect(context: GameContext): BuiltPrompt | null {
  const options = (context.data.options ?? {}) as Record<string, unknown>;
  if ("possibleAttackers" in options) return buildAttackers(context);
  if ("possibleBlockers" in options) return buildBlockers(context);
  return buildPriority(context);
}

const POOL_TYPES = [
  ["C", "colorless"],
  ["W", "white"],
  ["U", "blue"],
  ["B", "black"],
  ["R", "red"],
  ["G", "green"],
] as const;

function spendableFromPool(view: XmageGameView | null, cost: string): string | null {
  const pool = myPlayer(view)?.manaPool;
  if (!pool) return null;
  const symbols = [...cost.matchAll(/\{([^}]+)\}/g)].flatMap((match) => match[1].split("/"));
  const floating = POOL_TYPES.filter(([, type]) => pool[type] > 0);
  const generic = symbols.some((symbol) => /^(\d+|X)$/.test(symbol));
  const chosen =
    floating.find(([symbol]) => symbols.includes(symbol)) ?? (generic ? floating[0] : undefined);
  return chosen ? chosen[1].toUpperCase() : null;
}

interface SpecialPayment {
  resource: PaymentResourceKind;
  picking: RegExp;
  sources: (view: XmageGameView) => XmageCard[];
}

const isUntapped = (type: string) => (card: XmageCard) =>
  !card.tapped && (card.cardTypes ?? []).includes(type);

const SPECIAL_PAYMENTS: SpecialPayment[] = [
  {
    resource: "convoke",
    picking: /for convoke/i,
    sources: (view) =>
      Object.values(myPlayer(view)?.battlefield ?? {}).filter(isUntapped("CREATURE")),
  },
  {
    resource: "improvise",
    picking: /improvise/i,
    sources: (view) =>
      Object.values(myPlayer(view)?.battlefield ?? {}).filter(isUntapped("ARTIFACT")),
  },
  {
    resource: "delve",
    picking: /from your graveyard/i,
    sources: (view) => Object.values(myPlayer(view)?.graveyard ?? {}),
  },
];
const MAX_DONE_CLICKS = 3;

function offeredPayments(view: XmageGameView | null, spellName: string): SpecialPayment[] {
  if (!view?.special) return [];
  const spells = Object.values(view.stack);
  const rules = (spells.find((spell) => spell.name === spellName) ?? spells[0])?.rules ?? [];
  return SPECIAL_PAYMENTS.filter(({ resource }) =>
    rules.some((rule) => plainText(rule).toLowerCase().startsWith(resource)),
  );
}

function specialPayments(
  { gameId, view }: BuildContext,
  offered: SpecialPayment[],
): Array<{ action: PaymentAction; answer: Answer }> {
  if (!view?.special) return [];
  const payments = offered.flatMap(({ resource, picking, sources }) =>
    sources(view).map((card) => {
      const id = `${resource}:${card.id}`;
      const action: PaymentAction =
        resource === "delve"
          ? { id, type: "useResource", cardId: card.id, resource }
          : {
              id,
              type: "activateManaAbility",
              cardId: card.id,
              abilityIndex: 0,
              description: resource === "convoke" ? "Convoke" : "Improvise",
              isManaAbility: true,
            };
      const isPicking = (data: Record<string, unknown>) => picking.test(messageOf(data));
      const done: ScriptStep = {
        on: "GAME_TARGET",
        call: boolean(gameId, false),
        optional: true,
        match: isPicking,
      };
      const script: ScriptStep[] = [
        {
          on: "GAME_CHOOSE_ABILITY",
          call: ({ choices }) => {
            const found = choiceEntries(choices).find(({ label }) =>
              label.toLowerCase().includes(resource),
            );
            return found ? uuid(gameId, found.id) : null;
          },
        },
        {
          on: "GAME_TARGET",
          match: isPicking,
          call: ({ targets }) =>
            Array.isArray(targets) && targets.includes(card.id)
              ? uuid(gameId, card.id)
              : boolean(gameId, false),
        },
        ...Array.from({ length: MAX_DONE_CLICKS }, () => done),
      ];
      return { action, answer: { calls: [specialCall(gameId)], script } };
    }),
  );
  const any: PaymentAction = {
    id: SPECIAL_CARD_ID,
    type: "activateManaAbility",
    cardId: SPECIAL_CARD_ID,
    abilityIndex: 0,
    description: "Special action",
    isManaAbility: true,
  };
  return [...payments, { action: any, answer: [specialCall(gameId)] }];
}

const colorsIn = (text: string): string[] => [...new Set(text.match(/[WUBRGC](?=[^{}]*\})/g))];

function autoPayment(actions: PaymentAction[], cost: string): PaymentAction | undefined {
  const needed = colorsIn(cost);
  const takesAnyMana = /\{(\d+|S)\}/.test(cost);
  const rank = (action: PaymentAction): number => {
    const adds = "description" in action ? action.description.split(/\badd\b/i)[1] : undefined;
    if (adds === undefined) return 30;
    const colors = colorsIn(adds);
    if (colors.length === 0) return 10;
    if (colors.some((color) => needed.includes(color))) return colors.length;
    return (takesAnyMana ? 20 : 40) + colors.length;
  };
  return [...actions].sort((a, b) => rank(a) - rank(b))[0];
}

function buildPayment(context: BuildContext): BuiltPrompt {
  const { gameId, view, data } = context;
  const raw = String(data.message ?? "");
  const cost = /Pay\s+(\{[^<]*)/.exec(raw)?.[1]?.trim() ?? "";
  const source = /object_id='([^']+)'[^>]*>([^<]*)</.exec(raw);
  const floating = spendableFromPool(view, cost);
  const actions: PaymentAction[] = [];
  for (const [cardId, kinds] of Object.entries(view?.canPlayObjects?.objects ?? {})) {
    const basic = kinds.basicManaAbilities ?? [];
    basic.forEach((ability, index) => {
      actions.push({
        id: index === 0 ? cardId : `${cardId}:mana:${ability.id ?? index}`,
        type: "activateManaAbility",
        cardId,
        abilityIndex: index,
        description: ability.value ?? "",
        isManaAbility: true,
      });
    });
    (kinds.other ?? []).forEach((ability, index) => {
      const abilityIndex = basic.length + index;
      actions.push({
        id: abilityIndex === 0 ? cardId : `${cardId}:other:${ability.id ?? index}`,
        type: "activateManaAbility",
        cardId,
        abilityIndex,
        description: ability.value ?? "",
        isManaAbility: true,
      });
    });
  }
  const cardName = plainText(source?.[2]);
  const offered = offeredPayments(view, cardName);
  const special = specialPayments(context, offered);
  const names = offered.map(({ resource }) => resource).join(" or ");
  const text = names
    ? `Tap your mana sources first. XMage takes no more after ${names}.`
    : undefined;
  actions.push(...special.map(({ action }) => action));
  const input: PromptInput = {
    type: "payManaCost",
    presentation: { title: plainText(raw), ...(text ? { text } : {}), targets: [] },
    cardId: source?.[1] ?? "",
    cardName,
    manaCost: cost,
    canConfirmFromPool: floating !== null,
    cancellable: true,
    actions,
  };
  return {
    input,
    answer: (output) => {
      if (output.type !== "payManaCost") return [];
      if (output.output.type === "cancel") return [boolean(gameId, false)];
      if (output.output.type === "pay" && floating) {
        const playerId = myPlayer(view)?.playerId;
        return [{ action: "sendPlayerManaType", args: { gameId, playerId, manaType: floating } }];
      }
      const chosen =
        output.output.type === "act"
          ? actions.find((action) => action.id === (output.output as { actionId: string }).actionId)
          : autoPayment(actions, cost);
      const payment = special.find(({ action }) => action === chosen);
      if (payment) return payment.answer;
      return chosen && "cardId" in chosen ? [uuid(gameId, chosen.cardId)] : [];
    },
  };
}

function buildAsk({ gameId, data }: BuildContext, view: XmageGameView | null): BuiltPrompt {
  const question = messageOf(data);
  const options = (data.options ?? {}) as Record<string, unknown>;
  const leftText =
    typeof options["UI.left.btn.text"] === "string" ? plainText(options["UI.left.btn.text"]) : "";
  const rightText =
    typeof options["UI.right.btn.text"] === "string" ? plainText(options["UI.right.btn.text"]) : "";
  if (/mulligan/i.test(question)) {
    const downTo = /down to\s+(\d+)\s+card/i.exec(question);
    const mulliganCount = downTo ? Math.max(0, 7 - Number(downTo[1])) : 0;
    return {
      input: {
        type: "mulligan",
        handCardIds: Object.keys(view?.myHand ?? {}),
        mulliganCount,
      },
      answer: (output) =>
        output.type === "mulligan" && output.output.type === "mulliganDecision"
          ? [boolean(gameId, !output.output.keep)]
          : [],
    };
  }
  return {
    input: {
      type: "chooseBoolean",
      presentation: { title: question, targets: [] },
      confirmLabel: leftText || "Yes",
      denyLabel: rightText || "No",
    },
    answer: (output) =>
      output.type === "chooseBoolean" && output.output.type === "decision"
        ? [boolean(gameId, output.output.value)]
        : [],
  };
}

function buildPlayXMana({ gameId, data }: BuildContext): BuiltPrompt {
  const message = messageOf(data)
    .replace(/\s*\(source:\s*.+?\)\s*$/i, "")
    .trim();
  return {
    input: {
      type: "chooseBoolean",
      presentation: { title: message || "Pay X mana", targets: [] },
      confirmLabel: "Confirm",
      denyLabel: "Cancel",
    },
    answer: (output) =>
      output.type === "chooseBoolean" && output.output.type === "decision"
        ? [boolean(gameId, output.output.value)]
        : [],
  };
}

const INTENTS: Array<[RegExp, TargetingIntent]> = [
  [/damage/i, "damage"],
  [/destroy/i, "destroy"],
  [/sacrifice/i, "sacrifice"],
  [/exile/i, "exile"],
  [/counter/i, "counter"],
  [/discard/i, "discard"],
  [/tap/i, "tap"],
  [/return|bounce/i, "bounce"],
];

function targetRef(view: XmageGameView | null, id: string): TargetRef {
  if (view?.players.some((player) => player.playerId === id)) return { kind: "player", id };
  if (view && id in (view.stack ?? {})) return { kind: "spell", id };
  return { kind: "card", id };
}

function isLondonBottoming(data: Record<string, unknown>): boolean {
  return /to put on the bottom of (?:your|the) library/i.test(messageOf(data));
}

function isStartingPlayer(data: Record<string, unknown>): boolean {
  return /who goes first|choose.*start|starting player|who will go first|empieza primero|quién empieza/i.test(
    messageOf(data),
  );
}

function isOffBoardZone(zone: unknown, message: string): boolean {
  const normalized = String(zone ?? "")
    .trim()
    .toUpperCase();
  if (
    normalized === "LIBRARY" ||
    normalized === "GRAVEYARD" ||
    normalized === "EXILED" ||
    normalized === "HAND"
  ) {
    return true;
  }
  return /discard|from your graveyard|from your library|from your hand|from exile/i.test(message);
}

function cardsFromGameView(view: XmageGameView | null, ids: string[]): CardDto[] {
  if (!view || ids.length === 0) return [];
  const ownerId = myPlayer(view)?.playerId ?? "";
  const byId = new Map<string, CardDto>();
  for (const [id, card] of Object.entries(view.myHand ?? {})) {
    byId.set(id, projectCardDto({ ...card, id: card.id ?? id }, ownerId, "hand"));
  }
  for (const player of view.players ?? []) {
    for (const [id, card] of Object.entries(player.graveyard ?? {})) {
      byId.set(id, projectCardDto({ ...card, id: card.id ?? id }, player.playerId, "graveyard"));
    }
    for (const [id, card] of Object.entries(player.exile ?? {})) {
      byId.set(id, projectCardDto({ ...card, id: card.id ?? id }, player.playerId, "exile"));
    }
    for (const entry of player.commandList ?? []) {
      if (entry?.id) {
        byId.set(entry.id, projectCardDto(entry, player.playerId, "command"));
      }
    }
  }
  return ids.map((id) => byId.get(id)).filter((card): card is CardDto => Boolean(card));
}

function buildStartingPlayerPrompt(
  gameId: string,
  view: XmageGameView | null,
  rawTargets: string[],
  title: string,
): BuiltPrompt {
  const entries = rawTargets.map((id) => ({
    id,
    label: view?.players.find((player) => player.playerId === id)?.name ?? id,
  }));
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title: title || "Choose who plays first", targets: [] },
      options: entries.map((entry) => ({ label: entry.label, weight: 1, canRepeat: false })),
      minTotal: 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision") {
        return [];
      }
      const chosen = entries[output.output.chosenIndices[0]];
      return chosen ? [uuid(gameId, chosen.id)] : [];
    },
  };
}

function buildTarget({ gameId, view, data }: BuildContext): BuiltPrompt {
  const message = messageOf(data);
  const options = (data.options ?? {}) as {
    chosenTargets?: unknown[];
    secondMessage?: unknown;
    possibleTargets?: unknown[];
    targetZone?: unknown;
    canCancel?: boolean;
  };
  const rawTargets = Array.isArray(data.targets)
    ? (data.targets as string[])
    : Array.isArray(options.possibleTargets)
      ? options.possibleTargets.map((entry) => String(entry))
      : [];
  const ownerId = myPlayer(view)?.playerId ?? "";
  if (isStartingPlayer(data) && rawTargets.length > 0) {
    return buildStartingPlayerPrompt(gameId, view, rawTargets, message);
  }
  if (isLondonBottoming(data)) {
    const handMap = view?.myHand ?? {};
    const targetIds = rawTargets.length > 0 ? rawTargets : Object.keys(handMap);
    const cards = targetIds
      .map((id) => handMap[id])
      .filter((card): card is XmageCard => Boolean(card))
      .map((card) => projectCardDto(card, ownerId, "hand"));
    const handCardIds = cards.length > 0 ? cards.map((card) => card.id) : targetIds;
    const moreMatch = /\((\d+)\s+more\)/i.exec(message);
    const count = moreMatch
      ? Math.max(1, Math.min(Number(moreMatch[1]), handCardIds.length || 1))
      : 1;
    return {
      input: {
        type: "mulliganPutBack",
        handCardIds,
        cards,
        count,
      },
      answer: (output) => {
        if (output.type !== "mulliganPutBack" || output.output.type !== "mulliganPutBackDecision") {
          return [];
        }
        const ids = output.output.cardIds;
        if (ids.length === 0) return [];
        if (ids.length === 1) return [uuid(gameId, ids[0])];
        return {
          calls: [uuid(gameId, ids[0])],
          script: ids.slice(1).map(
            (id): ScriptStep => ({
              on: "GAME_TARGET",
              call: uuid(gameId, id),
              match: isLondonBottoming,
            }),
          ),
        };
      },
    };
  }
  const viewedCards = cardsFromView(data.cardsView1, ownerId);
  const resolvedOffBoard =
    viewedCards.length === 0 && isOffBoardZone(options.targetZone, message)
      ? cardsFromGameView(view, rawTargets)
      : [];
  const modalSource = viewedCards.length > 0 ? viewedCards : resolvedOffBoard;
  if (modalSource.length > 0) {
    const legalIds = new Set(rawTargets);
    const cards =
      viewedCards.length > 0 && legalIds.size > 0
        ? modalSource.filter((card) => legalIds.has(card.id))
        : modalSource;
    if (cards.length > 0) {
      const parsedMax = toFiniteNumber(data.max);
      const hasExplicitMax = parsedMax !== null && parsedMax > 0;
      const parsedMin = toFiniteNumber(data.min);
      const min =
        data.flag === false ? 0 : hasExplicitMax && parsedMin !== null ? Math.max(0, parsedMin) : 1;
      const max = hasExplicitMax ? Math.min(cards.length, Math.max(min, parsedMax)) : 1;
      const detail = plainText(options.secondMessage);
      return {
        input: {
          type: "chooseCards",
          presentation: {
            title: message || "Choose a card",
            description: detail || undefined,
            targets: [],
          },
          cards,
          min,
          max,
        },
        answer: (output) => {
          if (output.type !== "chooseCards" || output.output.type !== "chooseCardsDecision") {
            return [];
          }
          const ids = output.output.chosenCardIds;
          if (ids.length === 0) return [boolean(gameId, false)];
          if (ids.length === 1) return [uuid(gameId, ids[0])];
          return {
            calls: [uuid(gameId, ids[0])],
            script: ids
              .slice(1)
              .map((id): ScriptStep => ({ on: "GAME_TARGET", call: uuid(gameId, id) })),
          };
        },
      };
    }
  }
  const candidates = rawTargets.map((id) => targetRef(view, id));
  const matched = INTENTS.find(([pattern]) => pattern.test(message));
  const detail = plainText(options.secondMessage);
  const parsedMin = toFiniteNumber(data.min);
  const parsedMax = toFiniteNumber(data.max);
  const hasExplicitMax = parsedMax !== null && parsedMax > 0;
  const minTargets = hasExplicitMax && parsedMin !== null ? Math.max(0, parsedMin) : 1;
  const maxTargets = hasExplicitMax ? Math.max(minTargets, parsedMax) : 1;
  return {
    input: {
      type: "chooseBoardTargets",
      presentation: { title: message, description: detail || undefined, targets: candidates },
      candidates,
      hostile: matched !== undefined,
      intent: matched ? matched[1] : "friendly",
      minTargets,
      maxTargets,
      chosenTargets: options.chosenTargets?.length ?? 0,
      cancellable: data.flag === false || options.canCancel === true,
    },
    answer: (output) => {
      if (output.type !== "chooseBoardTargets") return [];
      if (output.output.type === "cancel") return [boolean(gameId, false)];
      const ids = output.output.chosen.map((target) => target.id);
      if (ids.length === 0) return [boolean(gameId, false)];
      if (ids.length === 1) return [uuid(gameId, ids[0])];
      return {
        calls: [uuid(gameId, ids[0])],
        script: ids
          .slice(1)
          .map((id): ScriptStep => ({ on: "GAME_TARGET", call: uuid(gameId, id) })),
      };
    },
  };
}

function buildTargetPlayer({ gameId, view, data }: BuildContext): BuiltPrompt {
  const rawTargets = Array.isArray(data.targets)
    ? (data.targets as string[])
    : (view?.players ?? []).map((player) => player.playerId);
  if (isStartingPlayer(data) && rawTargets.length > 0) {
    return buildStartingPlayerPrompt(gameId, view, rawTargets, messageOf(data));
  }
  const candidates: TargetRef[] = rawTargets.map((id) => ({ kind: "player", id }));
  return {
    input: {
      type: "chooseBoardTargets",
      presentation: { title: messageOf(data) || "Choose a player", targets: candidates },
      candidates,
      hostile: false,
      intent: "friendly",
      minTargets: 1,
      maxTargets: 1,
      chosenTargets: 0,
      cancellable: data.flag === false,
    },
    answer: (output) => {
      if (output.type !== "chooseBoardTargets") return [];
      if (output.output.type === "cancel") return [boolean(gameId, false)];
      const first = output.output.chosen[0];
      return first ? [uuid(gameId, first.id)] : [];
    },
  };
}

function buildAmount({ gameId, data }: BuildContext): BuiltPrompt {
  const min = Number(data.min ?? 0);
  const max = Number(data.max ?? min);
  return {
    input: {
      type: "chooseNumber",
      presentation: { title: messageOf(data), targets: [] },
      min,
      max: max < min ? min : max,
    },
    answer: (output) => {
      if (output.type !== "chooseNumber" || output.output.type !== "numberDecision") return [];
      const value = output.output.chosenNumber ?? min;
      return [{ action: "sendPlayerInteger", args: { gameId, value } }];
    },
  };
}

function buildMultiAmountStep(gameId: string, state: MultiAmountState, index: number): BuiltPrompt {
  const item = state.items[index];
  const assignedBefore = state.values.slice(0, index).reduce((sum, v) => sum + v, 0);
  const remainingMin = state.items.slice(index + 1).reduce((sum, it) => sum + it.min, 0);
  const remainingMax = state.items.slice(index + 1).reduce((sum, it) => sum + it.max, 0);
  const min = Math.max(item.min, state.minTotal - assignedBefore - remainingMax);
  const max = Math.max(min, Math.min(item.max, state.maxTotal - assignedBefore - remainingMin));
  return {
    input: {
      type: "chooseNumber",
      presentation: {
        title: `${state.title} (${index + 1}/${state.items.length})`,
        description: item.label,
        targets: [],
      },
      min,
      max,
    },
    answer: (output) => {
      if (output.type !== "chooseNumber" || output.output.type !== "numberDecision") return [];
      const raw = output.output.chosenNumber ?? Math.max(min, Math.min(max, item.defaultValue));
      const clamped = Math.max(min, Math.min(max, raw));
      const nextValues = [...state.values];
      nextValues[index] = clamped;
      if (index + 1 < state.items.length) {
        return {
          nextPrompt: buildMultiAmountStep(gameId, { ...state, values: nextValues }, index + 1),
        };
      }
      return [stringCall(gameId, nextValues.join(" "))];
    },
  };
}

function buildMultiAmount({ gameId, data }: BuildContext): BuiltPrompt {
  const rawItems = Array.isArray(data.messages) ? data.messages : [];
  const items: MultiAmountItem[] = rawItems.map((entry, index) => {
    const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const min = toFiniteNumber(rec.min) ?? 0;
    const maxRaw = toFiniteNumber(rec.max);
    const max = maxRaw !== null ? maxRaw : Math.max(min, 999);
    const defaultValue = toFiniteNumber(rec.defaultValue) ?? min;
    return {
      id: String(rec.id ?? index),
      label: plainText(rec.message) || `Amount ${index + 1}`,
      min,
      max: max < min ? min : max,
      defaultValue,
    };
  });
  if (items.length === 0) return buildAmount({ gameId, view: null, data });
  const minTotal = toFiniteNumber(data.min) ?? items.reduce((sum, item) => sum + item.min, 0);
  const maxTotal = toFiniteNumber(data.max) ?? items.reduce((sum, item) => sum + item.max, 0);
  const state: MultiAmountState = {
    title: messageOf(data) || "Assign amounts",
    items,
    values: items.map((item) => item.defaultValue),
    minTotal,
    maxTotal: maxTotal < minTotal ? minTotal : maxTotal,
  };
  return buildMultiAmountStep(gameId, state, 0);
}

function cleanOptionsObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (!METADATA_OPTION_KEYS.has(k)) out[k] = v;
  }
  return out;
}

function choiceEntries(choices: unknown): Array<{ id: string; value: string; label: string }> {
  if (Array.isArray(choices)) {
    return choices.map((choice, index) => {
      if (choice && typeof choice === "object") {
        const rec = choice as { id?: unknown; value?: unknown; label?: unknown; name?: unknown };
        const id = String(rec.id ?? rec.value ?? index);
        const value = String(rec.value ?? rec.id ?? rec.name ?? rec.label ?? id);
        return { id, value, label: plainText(rec.label ?? rec.name ?? value) };
      }
      const text = String(choice);
      return { id: String(index), value: text, label: plainText(text) };
    });
  }
  if (choices && typeof choices === "object") {
    return Object.entries(choices as Record<string, unknown>).map(([id, raw]) => {
      if (raw && typeof raw === "object") {
        const rec = raw as { label?: unknown; name?: unknown; value?: unknown };
        const label = plainText(rec.label ?? rec.name ?? rec.value ?? id);
        return { id, value: String(rec.value ?? id), label };
      }
      return { id, value: id, label: plainText(raw) };
    });
  }
  return [];
}

function buildChooseAbility({ gameId, data }: BuildContext): BuiltPrompt {
  const rawChoices =
    data.choices ?? (Array.isArray(data.options) ? data.options : cleanOptionsObject(data.options));
  const entries = choiceEntries(rawChoices);
  const rawMessage = String(data.message ?? data.question ?? "");
  const parts = rawMessage.split(/<br\s*\/?>/i);
  const title = parts.length >= 2 ? plainText(parts.slice(0, -1).join(" ")) : plainText(rawMessage);
  const description = parts.length >= 2 ? plainText(parts[parts.length - 1]) : undefined;
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title, description: description || undefined, targets: [] },
      options: entries.map((entry) => ({ label: entry.label, weight: 1, canRepeat: false })),
      minTotal: 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision")
        return [];
      const chosen = entries[output.output.chosenIndices[0]];
      return chosen ? [uuid(gameId, chosen.id)] : [];
    },
  };
}

function buildChooseString({ gameId, data }: BuildContext): BuiltPrompt {
  const source =
    data.choices ?? (Array.isArray(data.options) ? data.options : cleanOptionsObject(data.options));
  const entries = choiceEntries(source);
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title: messageOf(data) || "Choose an option", targets: [] },
      options: entries.map((entry) => ({ label: entry.label, weight: 1, canRepeat: false })),
      minTotal: 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision")
        return [];
      const chosen = entries[output.output.chosenIndices[0]];
      return chosen ? [stringCall(gameId, chosen.value)] : [];
    },
  };
}

const COLOR_MAP: Record<string, string> = {
  W: "White",
  U: "Blue",
  B: "Black",
  R: "Red",
  G: "Green",
  WHITE: "White",
  BLUE: "Blue",
  BLACK: "Black",
  RED: "Red",
  GREEN: "Green",
};

function colorKeyOf(text: string): string | null {
  return COLOR_MAP[text.trim().toUpperCase()] ?? null;
}

function buildChooseColor({ gameId, data }: BuildContext): BuiltPrompt {
  const source =
    data.choices ??
    (Array.isArray(data.options)
      ? data.options
      : { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" });
  const entries = choiceEntries(source);
  const byColor = new Map<string, string>();
  const validColors: string[] = [];
  for (const entry of entries) {
    const normalized = colorKeyOf(entry.label) ?? colorKeyOf(entry.value) ?? colorKeyOf(entry.id);
    if (!normalized) continue;
    if (!byColor.has(normalized)) {
      byColor.set(normalized, entry.label || entry.value);
      validColors.push(normalized);
    }
  }
  if (validColors.length === 0) return buildChooseString({ gameId, view: null, data });
  return {
    input: {
      type: "chooseColor",
      presentation: { title: messageOf(data) || "Choose a color", targets: [] },
      validColors,
      amount: 1,
      repeatAllowed: false,
    },
    answer: (output) => {
      if (output.type !== "chooseColor" || output.output.type !== "colorDecision") return [];
      const picked = Object.entries(output.output.chosenColors).find(
        ([, count]) => (count ?? 0) > 0,
      )?.[0];
      if (!picked) return [];
      const mapped = byColor.get(colorKeyOf(picked) ?? picked) ?? picked;
      return [stringCall(gameId, mapped)];
    },
  };
}

function buildChooseChoice({ gameId, data }: BuildContext): BuiltPrompt {
  const choice = (data.choice && typeof data.choice === "object" ? data.choice : {}) as Record<
    string,
    unknown
  >;
  const keyChoices =
    choice.keyChoices && typeof choice.keyChoices === "object" && !Array.isArray(choice.keyChoices)
      ? (choice.keyChoices as Record<string, unknown>)
      : null;
  const listChoices = Array.isArray(choice.choices) ? choice.choices : [];
  let entries =
    keyChoices && Object.keys(keyChoices).length > 0
      ? Object.entries(keyChoices).map(([key, label]) => ({
          id: key,
          value: key,
          label: plainText(label),
        }))
      : listChoices.map((value, index) => ({
          id: String(index),
          value: String(value),
          label: plainText(value),
        }));
  const sortData =
    choice.sortData && typeof choice.sortData === "object"
      ? (choice.sortData as Record<string, unknown>)
      : null;
  if (sortData) {
    const rank = (entry: { id: string; value: string; label: string }) => {
      const candidate = sortData[entry.id] ?? sortData[entry.label] ?? sortData[entry.value];
      return typeof candidate === "number" ? candidate : Number.MAX_SAFE_INTEGER;
    };
    entries = [...entries].sort((a, b) => rank(a) - rank(b));
  }
  const title = plainText(choice.message) || messageOf(data) || "Choose an option";
  const description = plainText(choice.subMessage) || undefined;
  const allColors =
    entries.length > 0 &&
    entries.every((e) => colorKeyOf(e.label) !== null || colorKeyOf(e.value) !== null);
  if (allColors) {
    const byColor = new Map<string, string>();
    const validColors: string[] = [];
    for (const entry of entries) {
      const normalized = colorKeyOf(entry.label) ?? colorKeyOf(entry.value)!;
      if (!byColor.has(normalized)) {
        byColor.set(normalized, entry.value);
        validColors.push(normalized);
      }
    }
    return {
      input: {
        type: "chooseColor",
        presentation: { title, description, targets: [] },
        validColors,
        amount: 1,
        repeatAllowed: false,
      },
      answer: (output) => {
        if (output.type !== "chooseColor" || output.output.type !== "colorDecision") return [];
        const picked = Object.entries(output.output.chosenColors).find(
          ([, count]) => (count ?? 0) > 0,
        )?.[0];
        if (!picked) return [];
        return [stringCall(gameId, byColor.get(colorKeyOf(picked) ?? picked) ?? picked)];
      },
    };
  }
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title, description, targets: [] },
      options: entries.map((entry) => ({ label: entry.label, weight: 1, canRepeat: false })),
      minTotal: choice.required === false ? 0 : 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision")
        return [];
      const index = output.output.chosenIndices[0];
      if (index === undefined) return choice.required === false ? [boolean(gameId, false)] : [];
      const chosen = entries[index];
      return chosen ? [stringCall(gameId, chosen.value)] : [];
    },
  };
}

function pileSummary(view: unknown, fallback: string): string {
  if (!view || typeof view !== "object") return fallback;
  const entries = Object.values(view as Record<string, unknown>);
  if (entries.length === 0) return `${fallback} (0 cards)`;
  const names = entries
    .map((entry) => {
      const rec = entry as { displayName?: unknown; name?: unknown };
      return plainText(rec.displayName ?? rec.name);
    })
    .filter(Boolean);
  return names.length > 0
    ? `${fallback} (${entries.length}): ${names.join(", ")}`
    : `${fallback} (${entries.length} cards)`;
}

function buildChoosePile({ gameId, data }: BuildContext): BuiltPrompt {
  const label1 = pileSummary(data.cardsView1, "Pile 1");
  const label2 = pileSummary(data.cardsView2, "Pile 2");
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title: messageOf(data) || "Choose a pile", targets: [] },
      options: [
        { label: label1, weight: 1, canRepeat: false },
        { label: label2, weight: 1, canRepeat: false },
      ],
      minTotal: 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision")
        return [];
      const index = output.output.chosenIndices[0];
      if (index === 0) return [boolean(gameId, true)];
      if (index === 1) return [boolean(gameId, false)];
      return [];
    },
  };
}

function cardsFromView(view: unknown, ownerId: string): CardDto[] {
  if (!view || typeof view !== "object") return [];
  return Object.entries(view as Record<string, XmageCard>).map(([id, card]) =>
    projectCardDto({ ...card, id: card?.id ?? id }, ownerId),
  );
}

function cardsFromTargets(
  targets: unknown,
  view: XmageGameView | null,
  ownerId: string,
): CardDto[] {
  if (!targets) return [];
  if (Array.isArray(targets)) {
    const ids = targets.filter((entry): entry is string => typeof entry === "string");
    if (ids.length === 0) return [];
    const byId = new Map<string, CardDto>();
    for (const [id, card] of Object.entries(view?.myHand ?? {})) {
      byId.set(id, projectCardDto({ ...card, id: card.id ?? id }, ownerId, "hand"));
    }
    for (const [id, card] of Object.entries(view?.stack ?? {})) {
      byId.set(id, {
        ...projectCardDto({ ...card, id: card.id ?? id }, ownerId),
        zone: undefined,
      });
    }
    for (const player of view?.players ?? []) {
      for (const [id, card] of Object.entries(player.battlefield ?? {})) {
        byId.set(
          id,
          projectCardDto({ ...card, id: card.id ?? id }, player.playerId, "battlefield"),
        );
      }
      for (const [id, card] of Object.entries(player.graveyard ?? {})) {
        byId.set(id, projectCardDto({ ...card, id: card.id ?? id }, player.playerId, "graveyard"));
      }
      for (const [id, card] of Object.entries(player.exile ?? {})) {
        byId.set(id, projectCardDto({ ...card, id: card.id ?? id }, player.playerId, "exile"));
      }
    }
    return ids.map((id) => byId.get(id) ?? projectCardDto({ id, name: id }, ownerId));
  }
  return cardsFromView(targets, ownerId);
}

function buildChooseCards(
  method: ScriptStep["on"],
  { gameId, view, data }: BuildContext,
): BuiltPrompt {
  const ownerId = myPlayer(view)?.playerId ?? "";
  const fromView1 = cardsFromView(data.cardsView1, ownerId);
  const cards = fromView1.length > 0 ? fromView1 : cardsFromTargets(data.targets, view, ownerId);
  if (cards.length > 0) {
    const min = Math.max(0, toFiniteNumber(data.min) ?? 0);
    const max = Math.max(min, toFiniteNumber(data.max) ?? Math.max(min, 1));
    return {
      input: {
        type: "chooseCards",
        presentation: { title: messageOf(data) || "Choose cards", targets: [] },
        cards,
        min,
        max: Math.min(max, cards.length),
      },
      answer: (output) => {
        if (output.type !== "chooseCards" || output.output.type !== "chooseCardsDecision")
          return [];
        const ids = output.output.chosenCardIds;
        if (ids.length === 0) return [boolean(gameId, false)];
        if (ids.length === 1) return [uuid(gameId, ids[0])];
        return {
          calls: [uuid(gameId, ids[0])],
          script: ids.slice(1).map((id): ScriptStep => ({ on: method, call: uuid(gameId, id) })),
        };
      },
    };
  }
  const entries = choiceEntries(cleanOptionsObject(data.options));
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title: messageOf(data) || "Choose cards", targets: [] },
      options: entries.map((entry) => ({ label: entry.label, weight: 1, canRepeat: false })),
      minTotal: 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision")
        return [];
      const chosen = entries[output.output.chosenIndices[0]];
      return chosen ? [uuid(gameId, chosen.id)] : [];
    },
  };
}

function buildReorderCards({ gameId, view, data }: BuildContext): BuiltPrompt {
  const ownerId = myPlayer(view)?.playerId ?? "";
  const cards = cardsFromView(data.cardsView1, ownerId);
  if (cards.length === 0)
    return buildChooseCards("GAME_CHOOSE_CARDS_ORDER", { gameId, view, data });
  return {
    input: {
      type: "reorder",
      presentation: { title: messageOf(data) || "Order cards", targets: [] },
      items: cards.map((card) => ({ id: card.id, card })),
    },
    answer: (output) => {
      if (output.type !== "reorder" || output.output.type !== "reorderDecision") return [];
      const ids = output.output.orderedIds;
      if (ids.length === 0) return [boolean(gameId, false)];
      if (ids.length === 1) return [uuid(gameId, ids[0])];
      return {
        calls: [uuid(gameId, ids[0])],
        script: ids
          .slice(1)
          .map((id): ScriptStep => ({ on: "GAME_CHOOSE_CARDS_ORDER", call: uuid(gameId, id) })),
      };
    },
  };
}

function buildUnsupported(method: string, { gameId, data }: BuildContext): BuiltPrompt {
  return {
    input: {
      type: "chooseBoolean",
      presentation: {
        title: "Unsupported XMage prompt",
        description: `${method}: ${messageOf(data)}`.trim(),
        targets: [],
      },
      confirmLabel: "Decline",
      denyLabel: "Decline",
    },
    answer: (output) => (output.type === "chooseBoolean" ? [boolean(gameId, false)] : []),
  };
}

function isDeclaration(data: Record<string, unknown>): boolean {
  const options = (data.options ?? {}) as Record<string, unknown>;
  return "possibleAttackers" in options || "possibleBlockers" in options;
}

export function isRollbackDialog(data: Record<string, unknown>): boolean {
  return [data.button1Action, data.button2Action, data.button3Action].some(
    (action) => action === "ADD_PERMISSION_TO_ROLLBACK_TURN",
  );
}

export function parseRollbackTurns(message: string): number {
  const text = plainText(message);
  if (/current turn/i.test(text)) return 0;
  if (/previous turn/i.test(text)) return 1;
  const match = /rollback\s+(\d+)\s+turns?/i.exec(text);
  return match ? Number(match[1]) : 0;
}

function userRequestButtons(
  data: Record<string, unknown>,
): Array<{ text: string; action: string | null }> {
  const buttons: Array<{ text: string; action: string | null }> = [];
  for (const [textKey, actionKey] of [
    ["button1Text", "button1Action"],
    ["button2Text", "button2Action"],
    ["button3Text", "button3Action"],
  ] as const) {
    const text = typeof data[textKey] === "string" ? plainText(data[textKey]) : "";
    const action =
      typeof data[actionKey] === "string" && data[actionKey] ? String(data[actionKey]) : null;
    if (text) buttons.push({ text, action });
  }
  return buttons;
}

function buildUserRequest({ gameId, data }: BuildContext): BuiltPrompt | null {
  const buttons = userRequestButtons(data);
  if (buttons.length === 0) return null;
  const title = plainText(data.title) || "Server request";
  const description = messageOf(data) || undefined;
  const relatedUserId =
    typeof data.relatedUserId === "string" && data.relatedUserId !== "" ? data.relatedUserId : null;
  const callFor = (action: string | null): Answer =>
    action
      ? [{ action: "sendPlayerAction", args: { gameId, action, data: relatedUserId } }]
      : { calls: [], script: [] };
  if (buttons.length === 2) {
    return {
      input: {
        type: "chooseBoolean",
        presentation: { title, description, targets: [] },
        confirmLabel: buttons[0].text,
        denyLabel: buttons[1].text,
      },
      answer: (output) => {
        if (output.type !== "chooseBoolean" || output.output.type !== "decision") return [];
        const picked = output.output.value ? buttons[0] : buttons[1];
        return callFor(picked.action);
      },
    };
  }
  return {
    input: {
      type: "chooseFromSelection",
      presentation: { title, description, targets: [] },
      options: buttons.map((button) => ({ label: button.text, weight: 1, canRepeat: false })),
      minTotal: 1,
      maxTotal: 1,
    },
    answer: (output) => {
      if (output.type !== "chooseFromSelection" || output.output.type !== "selectionDecision") {
        return [];
      }
      const picked = buttons[output.output.chosenIndices[0]];
      return picked ? callFor(picked.action) : [];
    },
  };
}

const BUILDERS: Record<string, PromptBuilder> = {
  GAME_SELECT: buildSelect,
  GAME_TARGET: buildTarget,
  GAME_TARGET_PLAYER: buildTargetPlayer,
  GAME_SELECT_PLAYER: buildTargetPlayer,
  GAME_TARGET_AMOUNT: buildAmount,
  GAME_GET_AMOUNT: buildAmount,
  GAME_SELECT_AMOUNT: buildAmount,
  GAME_CHOOSE_NUMBER: buildAmount,
  GAME_GET_MULTI_AMOUNT: buildMultiAmount,
  GAME_PLAY_MANA: buildPayment,
  GAME_PLAY_XMANA: buildPlayXMana,
  GAME_CHOOSE_ABILITY: buildChooseAbility,
  GAME_CHOOSE_MODE: buildChooseAbility,
  GAME_CHOOSE_ONE: buildChooseString,
  GAME_CHOOSE_STRING: buildChooseString,
  GAME_CHOOSE_BETWEEN: buildChooseString,
  GAME_CHOOSE_COLOR: buildChooseColor,
  GAME_CHOOSE_CHOICE: buildChooseChoice,
  GAME_CHOOSE_PILE: buildChoosePile,
  GAME_SELECT_CARDS: (ctx) => buildChooseCards("GAME_SELECT_CARDS", ctx),
  GAME_SELECT_TARGETS: (ctx) => buildChooseCards("GAME_SELECT_TARGETS", ctx),
  GAME_CHOOSE_CARDS: (ctx) => buildChooseCards("GAME_CHOOSE_CARDS", ctx),
  GAME_CHOOSE_CARDS_ORDER: buildReorderCards,
};

function buildReveal(group: XmageCardGroup, description: string, view: XmageGameView): PromptInput {
  const ownerPlayerId = myPlayer(view)?.playerId ?? "";
  return {
    type: "revealCards",
    presentation: {
      title: plainText(group.name).replace(/\s*\[[0-9a-f]{3}\].*$/, ""),
      description,
      targets: [],
    },
    cards: Object.values(group.cards).map((card) =>
      projectShownCard(card, ownerPlayerId, "library"),
    ),
    zone: "library",
    ownerPlayerId,
  };
}

interface Current {
  prompt: Prompt;
  answer: BuiltPrompt["answer"];
}

export class PromptTranslator {
  private readonly sender: PromptSender;
  private readonly gameId: string;
  private view: XmageGameView | null = null;
  private nextPromptId = 0;
  private pending: Current | null = null;
  private savedPending: Current | null = null;
  private script: ScriptStep[] = [];
  private reveals: PromptInput[] = [];
  private revealing: Prompt | null = null;
  private readonly revealed = new Set<string>();
  private readonly commanders = new CommanderRecords();
  private readonly rules = new AttackRules();
  private onPrompt?: (prompt: Prompt) => void;
  private readonly notify: (text: string) => void;

  constructor(
    sender: PromptSender,
    gameId: string,
    onPrompt?: (prompt: Prompt) => void,
    notify: (text: string) => void = () => undefined,
  ) {
    this.notify = notify;
    this.sender = sender;
    this.gameId = gameId;
    this.onPrompt = onPrompt;
  }

  handleEvent(event: TranslatorEvent): TranslatorResult {
    const data = (event.data ?? {}) as Record<string, unknown>;
    const result: TranslatorResult = {};
    const view = gameViewOf(data);
    if (view) {
      this.view = view;
      result.state = projectGameView(view, this.gameId, this.commanders);
      this.rules.observe(view);
      this.queueReveals(view);
    }
    const asked = this.ask(event.method, data);
    const prompt = this.revealing ? undefined : (this.nextReveal() ?? asked);
    if (prompt) result.prompt = prompt;
    return result;
  }

  private ask(method: string, data: Record<string, unknown>): Prompt | undefined {
    const { gameId, view, rules, notify } = this;
    const context: GameContext = { gameId, view, data, rules, notify };
    if (method === "USER_REQUEST_DIALOG") {
      const built = buildUserRequest(context);
      if (!built) return undefined;
      if (this.pending && !this.savedPending) this.savedPending = this.pending;
      return this.setCurrent(built);
    }
    if (STATE_ONLY.has(method)) return undefined;
    if (!PROMPT_METHODS.has(method) && !method.startsWith("GAME_")) return undefined;
    if (this.advanceScript(method, context)) return undefined;
    const built = this.build(method, context);
    if (!built) return undefined;
    this.savedPending = null;
    return this.setCurrent(built);
  }

  private queueReveals(view: XmageGameView): void {
    for (const [groups, description] of [
      [view.lookedAt, "Cards you looked at"],
      [view.revealed, "Revealed cards"],
    ] as const) {
      for (const group of groups ?? []) {
        const ids = Object.keys(group.cards);
        const key = [view.turn, group.name, ...ids.sort()].join("|");
        if (this.revealed.has(key) || isShownInZone(view, group)) continue;
        this.revealed.add(key);
        this.reveals.push(buildReveal(group, description, view));
      }
    }
  }

  private nextReveal(): Prompt | undefined {
    const input = this.reveals.shift();
    this.revealing = input ? this.toPrompt(input) : null;
    return this.revealing ?? undefined;
  }

  private closeReveal(): void {
    const next = this.nextReveal();
    if (next) {
      this.onPrompt?.(next);
      return;
    }
    if (!this.pending) return;
    this.pending.prompt = this.toPrompt(this.pending.prompt.input);
    this.onPrompt?.(this.pending.prompt);
  }

  private publish(prompt: Prompt): void {
    if (!this.revealing) this.onPrompt?.(prompt);
  }

  current(): Prompt | null {
    return this.revealing ?? this.pending?.prompt ?? null;
  }

  async respond(promptId: number, output: PromptOutput): Promise<void> {
    if (this.revealing) {
      if (this.revealing.promptId === String(promptId)) this.closeReveal();
      return;
    }
    const pending = this.pending;
    if (!pending || pending.prompt.promptId !== String(promptId)) return;
    const answer = pending.answer(output);
    if ("nextPrompt" in answer) {
      const next = this.setCurrent(answer.nextPrompt);
      this.publish(next);
      return;
    }
    if (Array.isArray(answer) && answer.length === 0) {
      this.publish(pending.prompt);
      return;
    }
    const calls = Array.isArray(answer) ? answer : answer.calls;
    const restore = this.savedPending;
    this.savedPending = null;
    this.pending = restore;
    this.script = Array.isArray(answer) ? [] : answer.script;
    try {
      for (const call of calls) await this.sender.request(call.action, call.args);
    } catch {
      if (this.pending !== restore) return;
      this.savedPending = restore;
      this.pending = pending;
      this.script = [];
      this.publish(pending.prompt);
      return;
    }
    if (restore) this.publish(restore.prompt);
  }

  private setCurrent(built: BuiltPrompt): Prompt {
    const prompt = this.toPrompt(built.input);
    this.pending = { prompt, answer: built.answer };
    return prompt;
  }

  private toPrompt(input: PromptInput): Prompt {
    this.nextPromptId += 1;
    return {
      promptId: String(this.nextPromptId),
      decidingPlayerId: myPlayer(this.view)?.playerId,
      input,
    } as Prompt;
  }

  private advanceScript(method: string, context: GameContext): boolean {
    const { data } = context;
    while (this.script.length > 0) {
      const step = this.script[0];
      const matchesEvent = step.on === method && (!step.match || step.match(data));
      if (matchesEvent) {
        if (method === "GAME_SELECT" && !isDeclaration(data)) {
          this.script = [];
          return false;
        }
        const next = typeof step.call === "function" ? step.call(data) : step.call;
        if (!next) {
          this.script = [];
          return false;
        }
        const call = "script" in next ? next.call : next;
        this.script = "script" in next ? next.script : this.script.slice(1);
        this.pending = null;
        this.sender.request(call.action, call.args).catch(() => this.askInstead(method, context));
        return true;
      }
      if (step.optional) {
        this.script.shift();
        continue;
      }
      this.script = [];
      return false;
    }
    return false;
  }

  private askInstead(method: string, context: GameContext): void {
    if (this.pending) return;
    this.script = [];
    const built = this.build(method, context);
    if (built) this.publish(this.setCurrent(built));
  }

  private build(method: string, context: GameContext): BuiltPrompt | null {
    if (method === "GAME_ASK") return buildAsk(context, this.view);
    const builder = BUILDERS[method];
    return builder ? builder(context) : buildUnsupported(method, context);
  }
}
