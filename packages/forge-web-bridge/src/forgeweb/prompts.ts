import type { Prompt, PromptInput, PromptOutput } from "../../../../src/protocol/index.ts";
import type {
  AttackerOptionDto,
  AvailableAction,
  BlockableAttackerDto,
  PaymentAction,
  TargetRef,
} from "../../../../src/protocol/prompts/index.ts";
import { CARD, type GameState, PLAYER, refKey, refKeys, typeOf } from "./gameState.ts";
import type {
  FromBrowser,
  PlayableMessage,
  PromptMessage,
  RequestMessage,
  RequestOption,
  ToBrowser,
} from "./messages.ts";
import { attackTargetOf, manaValue, projectCard, type SeatIdMap } from "./projection.ts";

const SETTLE_MS = 120;

type Decision = PromptOutput["output"];
const STEP_MS = 60;
const NO_EFFECT_MS = 1_500;

type Pending =
  | { kind: "request"; request: RequestMessage }
  | { kind: "prompt"; prompt: PromptMessage; playable: PlayableMessage | null };

export interface TranslatorDeps {
  state: GameState;
  ids: () => SeatIdMap;
  send: (command: FromBrowser) => void;
  emit: (prompt: Prompt) => void;
  unsupported: (what: string) => void;
  notice: (text: string) => void;
}

export class PromptTranslator {
  private readonly deps: TranslatorDeps;
  private prompt: PromptMessage | null = null;
  private playable: PlayableMessage | null = null;
  private readonly requests = new Map<number, RequestMessage>();
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;
  private current: { id: number; pending: Pending; signature: string } | null = null;
  private finishWhenSettled: string | null = null;
  private steps: FromBrowser[] = [];
  private stepTimer: ReturnType<typeof setTimeout> | undefined;
  private playableSeen = false;
  private noEffectTimer: ReturnType<typeof setTimeout> | undefined;
  private stateSinceAnswer = false;

  constructor(deps: TranslatorDeps) {
    this.deps = deps;
  }

  handle(message: ToBrowser): void {
    switch (message.t) {
      case "prompt":
        clearTimeout(this.noEffectTimer);
        this.prompt = message;
        break;
      case "playable":
        this.playableSeen = true;
        this.playable = message;
        break;
      case "request":
        this.requests.set(message.id, message);
        break;
      case "state":
        this.stateSinceAnswer = true;
        break;
      default:
        return;
    }
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.settle(), SETTLE_MS);
  }

  stop(): void {
    clearTimeout(this.settleTimer);
    clearTimeout(this.stepTimer);
    clearTimeout(this.noEffectTimer);
    this.steps = [];
  }

  respond(promptId: number, output: PromptOutput): void {
    const current = this.current;
    if (!current || current.id !== promptId) return;
    this.current = null;
    if (current.pending.kind === "request") {
      this.requests.delete(current.pending.request.id);
      this.deps.send({
        t: "reply",
        id: current.pending.request.id,
        value: replyFor(current.pending.request, output),
      });
      return;
    }
    const answered = current.pending.prompt;
    this.prompt = null;
    const plan = this.planFor(answered, output);
    if (output.output.type === "act") {
      this.stateSinceAnswer = false;
      this.noEffectTimer = setTimeout(() => {
        this.prompt = answered;
        if (!this.stateSinceAnswer) this.deps.notice("Forge did not accept that action.");
        this.settle();
      }, NO_EFFECT_MS);
    }
    if (plan.finish) this.finishWhenSettled = current.pending.prompt.message;
    this.run(plan.steps);
  }

  private run(steps: FromBrowser[]): void {
    this.steps.push(...steps);
    if (this.stepTimer === undefined) this.nextStep();
  }

  private nextStep(): void {
    const step = this.steps.shift();
    if (!step) {
      this.stepTimer = undefined;
      return;
    }
    this.deps.send(step);
    this.stepTimer = setTimeout(() => this.nextStep(), STEP_MS);
  }

  private settle(): void {
    if (this.steps.length > 0) {
      this.settleTimer = setTimeout(() => this.settle(), SETTLE_MS);
      return;
    }
    const pending = this.pending();
    if (!pending) return;
    const signature = signatureOf(pending);
    if (this.finishWhenSettled !== null) {
      const finish = pending.kind === "prompt" && pending.prompt.message === this.finishWhenSettled;
      this.finishWhenSettled = null;
      if (finish && pending.prompt.ok.enabled) {
        this.run([{ t: "ok" }]);
        return;
      }
    }
    if (this.current && this.current.signature === signature) return;
    const input = this.translate(pending);
    if (!input) {
      this.current = null;
      return;
    }
    const id = this.nextId++;
    this.current = { id, pending, signature };
    this.deps.emit({ promptId: String(id), input } as Prompt);
  }

  private pending(): Pending | null {
    const [first] = this.requests.values();
    if (first) return { kind: "request", request: first };
    const prompt = this.prompt;
    if (!prompt || !needsAnswer(prompt)) return null;
    return { kind: "prompt", prompt, playable: this.playable };
  }

  private translate(pending: Pending): PromptInput | null {
    if (pending.kind === "request") return this.translateRequest(pending.request);
    return this.translatePrompt(pending.prompt, pending.playable);
  }

  private translatePrompt(
    prompt: PromptMessage,
    playable: PlayableMessage | null,
  ): PromptInput | null {
    const { state } = this.deps;
    const ids = this.deps.ids();
    const hand = this.localZone("Hand");
    const presentation = { title: firstLine(prompt.message), text: prompt.message, targets: [] };
    if (prompt.opening === "keep") {
      return { type: "mulligan", handCardIds: hand.map(String), mulliganCount: 0 };
    }
    if (prompt.opening === "bottom") {
      return {
        type: "mulliganPutBack",
        handCardIds: hand.map(String),
        cards: hand.map((key) => projectCard(state, ids, key)),
        count: Number(/(\d+)/.exec(prompt.message)?.[1] ?? 1),
      };
    }
    if (prompt.starterChoice) {
      return {
        type: "chooseBoolean",
        presentation: { ...presentation, title: "Play or draw?" },
        confirmLabel: prompt.ok.label,
        denyLabel: prompt.cancel.label,
      };
    }
    if (prompt.paying) {
      const cardKey = refKey(prompt.card);
      const face = cardKey === null ? undefined : state.cardState(cardKey);
      const sources = this.playableSeen
        ? (playable?.cards.map((ref) => ref.ref) ?? [])
        : this.untappedLands();
      return {
        type: "payManaCost",
        presentation,
        cardId: cardKey === null ? "" : String(cardKey),
        cardName: String(face?.Name ?? ""),
        manaCost:
          /Pay Mana Cost:\s*(.*)$/m.exec(prompt.message)?.[1]?.trim() ??
          String(face?.ManaCost ?? ""),
        canConfirmFromPool: false,
        cancellable: prompt.cancel.enabled,
        actions: sources.map(
          (key): PaymentAction => ({
            id: String(key),
            type: "activateManaAbility",
            cardId: String(key),
            abilityIndex: 0,
            description: String(state.cardState(key)?.AbilityText ?? "Tap for mana"),
            isManaAbility: true,
          }),
        ),
      };
    }
    if (prompt.priority) {
      const cards = this.playableSeen
        ? (playable?.cards.map((ref) => ref.ref) ?? [])
        : this.fallbackActionable();
      return { type: "chooseAction", actions: cards.map((key) => this.actionFor(key)) };
    }
    if (prompt.cancel.kind === "alphaStrike" || prompt.ok.kind === "alphaStrike") {
      return this.attackersInput(prompt);
    }
    if (this.isBlocking(prompt)) return this.blockersInput();
    const cards = prompt.selectable.map((ref) => ref.ref);
    const players = prompt.selectablePlayers.map((ref) => ref.ref);
    const max = selectionMax(prompt, cards.length + players.length + prompt.selectableStack.length);
    if (players.length > 0 || prompt.selectableStack.length > 0) {
      const candidates: TargetRef[] = [
        ...cards.map((key): TargetRef => ({ kind: "card", id: String(key) })),
        ...players.map((key): TargetRef => ({ kind: "player", id: ids.player(key) })),
        ...prompt.selectableStack.map((key): TargetRef => ({ kind: "spell", id: String(key) })),
      ];
      return {
        type: "chooseBoardTargets",
        presentation,
        candidates,
        hostile: false,
        intent: "hostile",
        minTargets: prompt.selectableMin,
        maxTargets: max,
        chosenTargets: prompt.highlighted.length,
        cancellable: prompt.cancel.enabled,
      };
    }
    if (cards.length > 0) {
      return {
        type: "chooseCards",
        presentation,
        cards: cards.map((key) => projectCard(state, ids, key)),
        min: prompt.selectableMin,
        max,
      };
    }
    if (prompt.ok.enabled || prompt.cancel.enabled) {
      return {
        type: "chooseBoolean",
        presentation,
        confirmLabel: prompt.ok.enabled ? prompt.ok.label : prompt.cancel.label,
        denyLabel: prompt.cancel.enabled ? prompt.cancel.label : prompt.ok.label,
      };
    }
    this.deps.unsupported(firstLine(prompt.message) || "a prompt with no buttons");
    return null;
  }

  private actionFor(key: number): AvailableAction {
    const { state } = this.deps;
    const card = state.get(key) ?? {};
    const face = state.cardState(key) ?? {};
    const name = String(face.Name ?? "");
    if (card.Zone === "Battlefield") {
      return {
        id: String(key),
        type: "activateAbility",
        cardId: String(key),
        abilityIndex: 0,
        description: String(face.AbilityText ?? name),
        isManaAbility: false,
      };
    }
    const isLand = String(face.Type ?? "").includes("Land");
    return {
      id: String(key),
      type: "cast",
      cardId: String(key),
      mode: { type: "normal" },
      label: isLand ? `Play ${name}` : `Cast ${name}`,
    };
  }

  private attackersInput(prompt: PromptMessage): PromptInput {
    const ids = this.deps.ids();
    const defenders =
      prompt.selectablePlayers.length > 0
        ? prompt.selectablePlayers.map((ref) => ref.ref)
        : this.opponents();
    const attackTargets = defenders.map((key) => ({
      id: ids.player(key),
      label: String(this.deps.state.get(key)?.Name ?? ""),
      kind: "player" as const,
    }));
    const attackers: AttackerOptionDto[] = this.possibleAttackers().map((key) => ({
      attackerId: String(key),
      validTargetIds: attackTargets.map((target) => target.id),
      mustAttack: false,
    }));
    return { type: "chooseAttackers", attackers, attackTargets };
  }

  private untappedLands(): number[] {
    const { state } = this.deps;
    return this.localZone("Battlefield").filter(
      (key) =>
        state.get(key)?.Tapped !== true &&
        String(state.cardState(key)?.Type ?? "").includes("Land"),
    );
  }

  private fallbackActionable(): number[] {
    const { state } = this.deps;
    const permanents = this.localZone("Battlefield").filter((key) => {
      const face = state.cardState(key) ?? {};
      return (
        !String(face.Type ?? "").includes("Land") && String(face.AbilityText ?? "").includes(":")
      );
    });
    return [...this.localZone("Hand").filter((key) => this.mayCast(key)), ...permanents];
  }

  // Forge Web drops some playable lists (upstream race), so a fallback must at least respect timing and mana
  private mayCast(key: number): boolean {
    const { state } = this.deps;
    const game = state.game() ?? {};
    const local = state.localPlayers[0] ?? null;
    const face = state.cardState(key) ?? {};
    const type = String(face.Type ?? "");
    const mainPhase = game.Phase === "MAIN1" || game.Phase === "MAIN2";
    const sorcerySpeed =
      refKey(game.PlayerTurn) === local && mainPhase && refKeys(game.Stack).length === 0;
    if (type.includes("Land")) {
      const player = local === null ? {} : (state.get(local) ?? {});
      return sorcerySpeed && Number(player.NumLandThisTurn ?? 0) === 0;
    }
    const keywords = Array.isArray(face.Keywords)
      ? (face.Keywords as Array<{ keyword: string }>)
      : [];
    const instantSpeed = type.includes("Instant") || keywords.some((k) => k.keyword === "Flash");
    if (!instantSpeed && !sorcerySpeed) return false;
    const text = String(face.OracleText ?? "");
    if (/rather than pay|without paying/i.test(text)) return true;
    return manaValue(String(face.ManaCost ?? "")) <= this.manaSources();
  }

  private manaSources(): number {
    const { state } = this.deps;
    return this.localZone("Battlefield").filter((key) => {
      const card = state.get(key) ?? {};
      const face = state.cardState(key) ?? {};
      if (card.Tapped === true) return false;
      if (String(face.Type ?? "").includes("Land")) return true;
      return /\badd\b/i.test(String(face.OracleText ?? face.AbilityText ?? ""));
    }).length;
  }

  private possibleBlockers(): number[] {
    const { state } = this.deps;
    const local = state.localPlayers[0] ?? null;
    return this.localZone("Battlefield").filter((key) => {
      const card = state.get(key) ?? {};
      return (
        refKey(card.Controller) === local &&
        card.Tapped !== true &&
        card.PhasedOut !== true &&
        String(state.cardState(key)?.Type ?? "").includes("Creature")
      );
    });
  }

  private possibleAttackers(): number[] {
    const { state } = this.deps;
    const local = state.localPlayers[0] ?? null;
    return this.localZone("Battlefield").filter((key) => {
      const card = state.get(key) ?? {};
      const face = state.cardState(key) ?? {};
      if (refKey(card.Controller) !== local || card.Tapped === true || card.PhasedOut === true)
        return false;
      if (!String(face.Type ?? "").includes("Creature")) return false;
      const keywords = Array.isArray(face.Keywords)
        ? (face.Keywords as Array<{ keyword: string }>)
        : [];
      if (keywords.some((entry) => entry.keyword === "DEFENDER")) return false;
      return card.Sickness !== true || keywords.some((entry) => entry.keyword === "HASTE");
    });
  }

  private isBlocking(prompt: PromptMessage): boolean {
    const game = this.deps.state.game() ?? {};
    const local = this.deps.state.localPlayers[0];
    return (
      game.Phase === "COMBAT_DECLARE_BLOCKERS" &&
      refKey(game.PlayerTurn) !== local &&
      !prompt.priority &&
      prompt.ok.enabled
    );
  }

  private blockersInput(): PromptInput {
    const game = this.deps.state.game() ?? {};
    const bands = Array.isArray(game.CombatView)
      ? (game.CombatView as Array<Record<string, unknown>>)
      : [];
    const attackerKeys = bands.flatMap((band) => refKeys(band.attackers));
    const blockers = this.possibleBlockers();
    const attackers: BlockableAttackerDto[] = attackerKeys.map((key) => ({
      attackerId: String(key),
      validBlockerIds: blockers.map(String),
      minBlockers: 0,
      mustBeBlocked: false,
    }));
    return { type: "chooseBlockers", attackers, availableBlockerIds: blockers.map(String) };
  }

  private translateRequest(request: RequestMessage): PromptInput | null {
    const { state } = this.deps;
    const ids = this.deps.ids();
    switch (request.kind) {
      case "reveal":
        this.deps.notice(`Revealed: ${request.options.map(optionLabel).join(", ")}`);
        this.requests.delete(request.id);
        this.deps.send({ t: "reply", id: request.id, value: request.default ?? [] });
        return null;
      case "choices":
      case "costs": {
        const presentation = { title: request.message ?? "Choose", targets: [] };
        const cardKeys = request.options.map((option) => refKey(option.card));
        if (
          request.options.length > 0 &&
          cardKeys.every((key) => key !== null && state.cardState(key))
        ) {
          return {
            type: "chooseCards",
            presentation,
            cards: cardKeys.map((key) => projectCard(state, ids, key as number)),
            min: request.min,
            max: request.max,
          };
        }
        return {
          type: "chooseFromSelection",
          presentation,
          options: request.options.map((option) => ({
            label: optionLabel(option),
            weight: 1,
            canRepeat: false,
          })),
          minTotal: request.min,
          maxTotal: request.max,
        };
      }
      case "option":
        return {
          type: "chooseFromSelection",
          presentation: {
            title: request.title ?? request.message ?? "Choose",
            text: request.message ?? undefined,
            targets: [],
          },
          options: request.labels.map((label) => ({ label, weight: 1, canRepeat: false })),
          minTotal: 1,
          maxTotal: 1,
        };
      case "number":
        return {
          type: "chooseNumber",
          presentation: { title: request.message ?? "Choose a number", targets: [] },
          min: request.min,
          max: request.max ?? Math.max(request.min, 99),
        };
      case "order": {
        const cards = request.options.map((option) => refKey(option.card));
        if (!cards.every((key) => key !== null && state.cardState(key))) break;
        return {
          type: "reorder",
          presentation: { title: request.title ?? "Order", targets: [] },
          items: cards.map((key) => ({
            id: String(key),
            card: projectCard(state, ids, key as number),
          })),
        };
      }
    }
    this.deps.unsupported(`the ${request.kind} question`);
    return null;
  }

  private planFor(
    prompt: PromptMessage,
    answer: PromptOutput,
  ): { steps: FromBrowser[]; finish: boolean } {
    const ids = this.deps.ids();
    const output: Decision = answer.output;
    const click = (key: number): FromBrowser =>
      typeOf(key) === PLAYER
        ? { t: "selectPlayer", key }
        : { t: "selectCard", key, menu: false, x: 0, y: 0 };
    switch (output.type) {
      case "mulliganDecision":
        return { steps: [{ t: output.keep ? "ok" : "cancel" }], finish: false };
      case "mulliganPutBackDecision":
        return { steps: output.cardIds.map((id) => click(Number(id))), finish: true };
      case "decision":
        return {
          steps: [{ t: output.value === prompt.ok.enabled ? "ok" : "cancel" }],
          finish: false,
        };
      case "pass":
        return { steps: [{ t: "ok" }], finish: false };
      case "act":
        return { steps: [click(Number(output.actionId))], finish: false };
      case "pay":
        if (!prompt.ok.enabled) {
          this.deps.notice("Forge cannot pay this cost automatically.");
          return { steps: [{ t: "cancel" }], finish: false };
        }
        return { steps: [{ t: "ok" }], finish: false };
      case "cancel":
        return { steps: [{ t: "cancel" }], finish: false };
      case "declareAttackers": {
        const current = new Set(prompt.highlighted.filter((key) => typeOf(key) === CARD));
        const wanted = new Set(
          output.assignments.map((assignment) => Number(assignment.attackerId)),
        );
        const toggles = [...new Set([...current, ...wanted])].filter(
          (key) => current.has(key) !== wanted.has(key),
        );
        const defender = output.assignments[0]
          ? ids.playerKey(output.assignments[0].targetId)
          : null;
        const pick =
          defender !== null &&
          !prompt.highlighted.includes(defender) &&
          prompt.selectablePlayers.some((ref) => ref.ref === defender)
            ? [click(defender)]
            : [];
        return { steps: [...pick, ...toggles.map(click), { t: "ok" }], finish: false };
      }
      case "declareBlockers":
        return {
          steps: [
            ...output.assignments.flatMap((assignment) => [
              click(Number(assignment.blockerId)),
              click(Number(assignment.attackerId)),
            ]),
            { t: "ok" },
          ],
          finish: false,
        };
      case "chooseCardsDecision":
        return { steps: output.chosenCardIds.map((id) => click(Number(id))), finish: true };
      case "boardTargets":
        return {
          steps: output.chosen.map((target) =>
            click(target.kind === "player" ? (ids.playerKey(target.id) ?? -1) : Number(target.id)),
          ),
          finish: true,
        };
      default:
        return { steps: [], finish: false };
    }
  }

  private localZone(zone: string): number[] {
    const local = this.deps.state.localPlayers[0];
    return refKeys(this.deps.state.get(local ?? null)?.[zone]);
  }

  private opponents(): number[] {
    const local = this.deps.state.localPlayers[0];
    return refKeys(this.deps.state.get(local ?? null)?.Opponents);
  }
}

export function attackerTarget(state: GameState, key: number): number | null {
  return attackTargetOf(state.game() ?? {}, key);
}

function needsAnswer(prompt: PromptMessage): boolean {
  if (prompt.ok.enabled || prompt.cancel.enabled) return true;
  return (
    prompt.selectable.length > 0 ||
    prompt.selectablePlayers.length > 0 ||
    prompt.selectableStack.length > 0
  );
}

function selectionMax(prompt: PromptMessage, available: number): number {
  const stated = /select (?:up to )?(\d+)/i.exec(prompt.message);
  if (stated) return Number(stated[1]);
  return Math.max(prompt.selectableMin, Math.min(available, 1));
}

function signatureOf(pending: Pending): string {
  if (pending.kind === "request") return `request:${pending.request.id}`;
  const { prompt, playable } = pending;
  return JSON.stringify([
    prompt.message,
    prompt.priority,
    prompt.paying,
    prompt.ok,
    prompt.cancel,
    prompt.selectable,
    prompt.selectablePlayers,
    prompt.selectableStack,
    prompt.highlighted,
    prompt.opening,
    prompt.starterChoice,
    prompt.priority || prompt.paying ? playable?.cards : null,
  ]);
}

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .find((line) => line.trim().length > 0)
      ?.trim() ?? ""
  );
}

function optionLabel(option: RequestOption): string {
  return option.label || option.name || "";
}

function replyFor(request: RequestMessage, answer: PromptOutput): unknown {
  const output: Decision = answer.output;
  switch (output.type) {
    case "selectionDecision":
      return request.kind === "option"
        ? (output.chosenIndices[0] ?? request.default ?? 0)
        : output.chosenIndices;
    case "chooseCardsDecision": {
      if (request.kind !== "choices" && request.kind !== "costs") return request.default ?? null;
      const keys = request.options.map((option) => String(refKey(option.card)));
      return output.chosenCardIds.map((id) => keys.indexOf(id)).filter((index) => index >= 0);
    }
    case "numberDecision":
      return output.chosenNumber;
    case "reorderDecision": {
      if (request.kind !== "order") return request.default ?? null;
      const keys = request.options.map((option) => String(refKey(option.card)));
      return { indices: output.orderedIds.map((id) => keys.indexOf(id)), remember: false };
    }
    default:
      return request.default ?? null;
  }
}
