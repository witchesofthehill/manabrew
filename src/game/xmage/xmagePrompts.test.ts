import { describe, expect, it, vi } from "vitest";
import type { PromptOutput } from "@/protocol";
import { loadCallbacks, lastViewOf, type RecordedEvent } from "./testFixtures";
import { PromptTranslator } from "./xmagePrompts";

const GAME_ID = "game-1";

function setup() {
  const request = vi.fn().mockResolvedValue(undefined);
  const translator = new PromptTranslator({ request }, GAME_ID);
  return { request, translator };
}

function feed(translator: PromptTranslator, event: Pick<RecordedEvent, "method" | "data">) {
  return translator.handleEvent({ method: event.method, data: event.data });
}

function seed(translator: PromptTranslator, name: string) {
  feed(translator, { method: "GAME_UPDATE", data: { gameView: lastViewOf(name, "GAME_SELECT") } });
}

function priorityEvent() {
  const fixture = loadCallbacks("priority");
  const event = [...fixture.opening, ...fixture.events].find(
    (e) =>
      e.method === "GAME_SELECT" &&
      Object.keys(e.data.gameView?.canPlayObjects?.objects ?? {}).length > 0,
  );
  if (!event) throw new Error("no priority event with playable objects");
  return event;
}

function mulliganEvent() {
  const event = loadCallbacks("ask-mulligan").opening.find((e) => e.method === "GAME_ASK");
  if (!event) throw new Error("no mulligan ask");
  return event;
}

const pass: PromptOutput = { type: "chooseAction", output: { type: "pass", exhaustStack: false } };

describe("PromptTranslator priority", () => {
  it("GAME_SELECT becomes a choose-action prompt listing each playable object", () => {
    const { translator } = setup();
    const event = priorityEvent();
    const { prompt, state } = feed(translator, event);

    expect(state?.gameId).toBe(GAME_ID);
    expect(prompt?.input.type).toBe("chooseAction");
    if (prompt?.input.type !== "chooseAction") return;
    const view = event.data.gameView!;
    const castable = Object.entries(view.canPlayObjects!.objects!).filter(
      ([, kinds]) =>
        (kinds.basicCastAbilities?.length ?? 0) + (kinds.basicPlayAbilities?.length ?? 0) > 0,
    );
    expect(castable.length).toBeGreaterThan(0);
    for (const [id] of castable) {
      expect(prompt.input.actions.some((a) => a.type === "cast" && a.cardId === id)).toBe(true);
    }
    expect(
      prompt.input.actions.every((a) => !(a.type === "activateAbility" && a.isManaAbility)),
    ).toBe(true);
    expect(prompt.decidingPlayerId).toBe(view.myPlayerId);
  });

  it("passing sends the same request the recorder sent", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, priorityEvent());
    await translator.respond(Number(prompt!.promptId), pass);
    expect(request).toHaveBeenCalledWith("sendPlayerBoolean", { gameId: GAME_ID, value: false });
  });

  it("acting on an action sends that card's id", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, priorityEvent());
    if (prompt?.input.type !== "chooseAction") throw new Error("not a choose-action prompt");
    const action = prompt.input.actions.find((a) => a.type === "cast")!;
    await translator.respond(Number(prompt.promptId), {
      type: "chooseAction",
      output: { type: "act", actionId: action.id },
    });
    const cardId = (action as { cardId: string }).cardId;
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: cardId });
  });

  it("a response for a superseded prompt id sends nothing", async () => {
    const { translator, request } = setup();
    const first = feed(translator, priorityEvent()).prompt!;
    feed(translator, priorityEvent());
    await translator.respond(Number(first.promptId), pass);
    expect(request).not.toHaveBeenCalled();
  });

  it("a response is sent once", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, priorityEvent());
    await translator.respond(Number(prompt!.promptId), pass);
    await translator.respond(Number(prompt!.promptId), pass);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("PromptTranslator mulligan and questions", () => {
  it("GAME_ASK mulligan becomes a mulligan prompt over the current hand", () => {
    const { translator } = setup();
    seed(translator, "priority");
    const { prompt } = feed(translator, mulliganEvent());
    expect(prompt?.input.type).toBe("mulligan");
    if (prompt?.input.type !== "mulligan") return;
    expect(prompt.input.handCardIds).toEqual(
      Object.keys(lastViewOf("priority", "GAME_SELECT").myHand),
    );
  });

  it("keep sends false and mulligan sends true", async () => {
    const keep = setup();
    seed(keep.translator, "priority");
    const first = feed(keep.translator, mulliganEvent()).prompt!;
    await keep.translator.respond(Number(first.promptId), {
      type: "mulligan",
      output: { type: "mulliganDecision", keep: true },
    });
    expect(keep.request).toHaveBeenCalledWith("sendPlayerBoolean", {
      gameId: GAME_ID,
      value: false,
    });

    const take = setup();
    seed(take.translator, "priority");
    const second = feed(take.translator, mulliganEvent()).prompt!;
    await take.translator.respond(Number(second.promptId), {
      type: "mulligan",
      output: { type: "mulliganDecision", keep: false },
    });
    expect(take.request).toHaveBeenCalledWith("sendPlayerBoolean", {
      gameId: GAME_ID,
      value: true,
    });
  });

  it("another GAME_ASK becomes a boolean prompt that answers with the chosen value", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, {
      method: "GAME_ASK",
      data: { question: "Pay <b>{2}</b> to keep it?", options: {} },
    });
    expect(prompt?.input.type).toBe("chooseBoolean");
    if (prompt?.input.type !== "chooseBoolean") return;
    expect(prompt.input.presentation.title).toBe("Pay {2} to keep it?");
    await translator.respond(Number(prompt.promptId), {
      type: "chooseBoolean",
      output: { type: "decision", value: true },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerBoolean", { gameId: GAME_ID, value: true });
  });
});

describe("PromptTranslator unsupported callbacks", () => {
  it("an unmapped callback yields an unsupported prompt naming the callback", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, {
      method: "GAME_UNMAPPED_FUTURE",
      data: { message: "Custom prompt" },
    });
    expect(prompt?.input.type).toBe("chooseBoolean");
    if (prompt?.input.type !== "chooseBoolean") return;
    expect(prompt.input.presentation.title).toContain("Unsupported");
    expect(prompt.input.presentation.description).toContain("GAME_UNMAPPED_FUTURE");
    await translator.respond(Number(prompt.promptId), {
      type: "chooseBoolean",
      output: { type: "decision", value: true },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerBoolean", { gameId: GAME_ID, value: false });
  });

  it("state-only callbacks produce a state and no prompt", () => {
    const { translator } = setup();
    const result = feed(translator, {
      method: "GAME_UPDATE",
      data: { gameView: lastViewOf("priority", "GAME_SELECT") },
    });
    expect(result.state).toBeDefined();
    expect(result.prompt).toBeUndefined();
    expect(translator.current()).toBeNull();
  });
});

function eventsOf(name: string, method: string): RecordedEvent[] {
  const fixture = loadCallbacks(name);
  return [...fixture.opening, ...fixture.events].filter((e) => e.method === method);
}

describe("PromptTranslator targets", () => {
  it("GAME_TARGET becomes an incremental board-target prompt over the offered ids", () => {
    const { translator } = setup();
    seed(translator, "target");
    const event = eventsOf("target", "GAME_TARGET")[0];
    const { prompt } = feed(translator, event);
    expect(prompt?.input.type).toBe("chooseBoardTargets");
    if (prompt?.input.type !== "chooseBoardTargets") return;
    expect(prompt.input.candidates.map((c) => c.id)).toEqual(event.data.targets);
    expect(prompt.input.chosenTargets).toBe(0);
    expect(prompt.input.minTargets).toBe(1);
    expect(prompt.input.maxTargets).toBe(1);
    expect(prompt.input.presentation.title).toContain("Select any target");
    const view = lastViewOf("target", "GAME_SELECT");
    const playerIds = new Set(view.players.map((p) => p.playerId));
    for (const candidate of prompt.input.candidates) {
      expect(candidate.kind).toBe(playerIds.has(candidate.id) ? "player" : "card");
    }
  });

  it("each pick sends one request and the next prompt counts the picks so far", async () => {
    const { translator, request } = setup();
    seed(translator, "target");
    const [first, second] = eventsOf("target", "GAME_TARGET");
    const prompt = feed(translator, first).prompt!;
    const pick = (first.data.targets as string[])[0];
    await translator.respond(Number(prompt.promptId), {
      type: "chooseBoardTargets",
      output: { type: "boardTargets", chosen: [{ kind: "card", id: pick }] },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: pick });

    const next = feed(translator, second).prompt!;
    if (next.input.type !== "chooseBoardTargets") throw new Error("not a board-target prompt");
    expect(next.input.chosenTargets).toBe(
      ((second.data.options as { chosenTargets: unknown[] }).chosenTargets ?? []).length,
    );
  });

  it("cancel maps to the proxy's decline", async () => {
    const { translator, request } = setup();
    seed(translator, "target");
    const prompt = feed(translator, eventsOf("target", "GAME_TARGET")[0]).prompt!;
    await translator.respond(Number(prompt.promptId), {
      type: "chooseBoardTargets",
      output: { type: "cancel" },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerBoolean", { gameId: GAME_ID, value: false });
  });

  it("an optional target prompt is cancellable and a required one is not", () => {
    const { translator } = setup();
    const optional = feed(translator, {
      method: "GAME_TARGET",
      data: { message: "Select up to one", flag: false, targets: ["a"], options: {} },
    });
    const required = feed(translator, {
      method: "GAME_TARGET",
      data: { message: "Select one", flag: true, targets: ["a"], options: {} },
    });
    if (
      optional.prompt?.input.type !== "chooseBoardTargets" ||
      required.prompt?.input.type !== "chooseBoardTargets"
    ) {
      throw new Error("not board-target prompts");
    }
    expect(optional.prompt.input.cancellable).toBe(true);
    expect(required.prompt.input.cancellable).toBe(false);
  });
});

describe("PromptTranslator numbers and choices", () => {
  it("GAME_GET_AMOUNT copies the bounds and answers with an integer", async () => {
    const { translator, request } = setup();
    const event = eventsOf("choose-number", "GAME_GET_AMOUNT")[0];
    const { prompt } = feed(translator, event);
    expect(prompt?.input.type).toBe("chooseNumber");
    if (prompt?.input.type !== "chooseNumber") return;
    expect(prompt.input.min).toBe(event.data.min);
    expect(prompt.input.max).toBe(event.data.max);
    expect(prompt.input.presentation.title).toContain("Announce the value for {X}{X}");
    await translator.respond(Number(prompt.promptId), {
      type: "chooseNumber",
      output: { type: "numberDecision", chosenNumber: 3 },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerInteger", { gameId: GAME_ID, value: 3 });
  });

  it("a declined number answers with the minimum", async () => {
    const { translator, request } = setup();
    const event = eventsOf("choose-number", "GAME_GET_AMOUNT")[0];
    const { prompt } = feed(translator, event);
    await translator.respond(Number(prompt!.promptId), {
      type: "chooseNumber",
      output: { type: "numberDecision", chosenNumber: null },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerInteger", {
      gameId: GAME_ID,
      value: event.data.min,
    });
  });

  it("GAME_CHOOSE_ABILITY lists each choice and sends the chosen id", async () => {
    const { translator, request } = setup();
    const event = eventsOf("choose-mode", "GAME_CHOOSE_ABILITY")[0];
    const choices = event.data.choices as Record<string, string>;
    const { prompt } = feed(translator, event);
    expect(prompt?.input.type).toBe("chooseFromSelection");
    if (prompt?.input.type !== "chooseFromSelection") return;
    expect(prompt.input.options.map((o) => o.label)).toEqual(Object.values(choices));
    expect(prompt.input.minTotal).toBe(1);
    expect(prompt.input.maxTotal).toBe(1);
    await translator.respond(Number(prompt.promptId), {
      type: "chooseFromSelection",
      output: { type: "selectionDecision", chosenIndices: [1] },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", {
      gameId: GAME_ID,
      value: Object.keys(choices)[1],
    });
  });
});

function selectEvent(name: string, message: string): RecordedEvent {
  const event = eventsOf(name, "GAME_SELECT").find(
    (e) => String(e.data.message).includes(message) && e.data.gameView,
  );
  if (!event) throw new Error(`no ${message} event in ${name}`);
  return event;
}

describe("PromptTranslator mana payment", () => {
  it("GAME_PLAY_MANA becomes a payment prompt with one action per untapped source", async () => {
    const { translator, request } = setup();
    const event = eventsOf("mana-payment", "GAME_PLAY_MANA")
      .filter((e) => e.data.gameView)
      .pop()!;
    const { prompt } = feed(translator, event);
    expect(prompt?.input.type).toBe("payManaCost");
    if (prompt?.input.type !== "payManaCost") return;
    const message = String(event.data.message);
    expect(prompt.input.manaCost).toBe(/Pay\s+(\{[^<]*)/.exec(message)![1]);
    expect(prompt.input.cardId).toBe(/object_id='([^']+)'/.exec(message)![1]);
    expect(prompt.input.cardName).toBe("Supreme Verdict");
    const sources = Object.entries(event.data.gameView!.canPlayObjects!.objects!).filter(
      ([, kinds]) => (kinds.basicManaAbilities?.length ?? 0) > 0,
    );
    expect(prompt.input.actions).toHaveLength(sources.length);
    expect(sources.length).toBeGreaterThan(0);
    const action = prompt.input.actions[0];
    if (action.type !== "activateManaAbility") throw new Error("not a mana action");
    await translator.respond(Number(prompt.promptId), {
      type: "payManaCost",
      output: { type: "act", actionId: action.id },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", {
      gameId: GAME_ID,
      value: action.cardId,
    });
  });

  it("cancel declines the payment", async () => {
    const { translator, request } = setup();
    const event = eventsOf("mana-payment", "GAME_PLAY_MANA")
      .filter((e) => e.data.gameView)
      .pop()!;
    const { prompt } = feed(translator, event);
    await translator.respond(Number(prompt!.promptId), {
      type: "payManaCost",
      output: { type: "cancel" },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerBoolean", { gameId: GAME_ID, value: false });
  });

  it("includes all basicManaAbilities and other mana abilities, keeping canConfirmFromPool false", async () => {
    const { translator, request } = setup();
    const baseView = lastViewOf("priority", "GAME_SELECT");
    const { prompt } = feed(translator, {
      method: "GAME_PLAY_MANA",
      data: {
        message: "Pay {U}{W}",
        gameView: {
          ...baseView,
          canPlayObjects: {
            objects: {
              "dual-1": {
                basicManaAbilities: [
                  { id: "m1", value: "{T}: Add {W}." },
                  { id: "m2", value: "{T}: Add {U}." },
                ],
                other: [{ id: "o1", value: "{T}, Sacrifice: Add {C}{C}." }],
              },
            },
          },
        },
      },
    });
    expect(prompt?.input.type).toBe("payManaCost");
    if (prompt?.input.type !== "payManaCost") return;
    expect(prompt.input.cardId).toBe("");
    expect(prompt.input.cardName).toBe("");
    expect(prompt.input.canConfirmFromPool).toBe(false);
    expect(prompt.input.actions).toHaveLength(3);
    expect(prompt.input.actions.map((a) => a.id)).toEqual([
      "dual-1",
      "dual-1:mana:m2",
      "dual-1:other:o1",
    ]);
    await translator.respond(Number(prompt.promptId), {
      type: "payManaCost",
      output: { type: "act", actionId: "dual-1:mana:m2" },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: "dual-1" });
  });
});

describe("PromptTranslator combat declarations", () => {
  it("Select attackers lists the creatures the server allows and the defending players", () => {
    const { translator } = setup();
    const event = selectEvent("attackers", "Select attackers");
    const { prompt } = feed(translator, event);
    expect(prompt?.input.type).toBe("chooseAttackers");
    if (prompt?.input.type !== "chooseAttackers") return;
    const options = event.data.options as { possibleAttackers: string[] };
    expect(prompt.input.attackers.map((a) => a.attackerId)).toEqual(options.possibleAttackers);
    const rival = event.data.gameView!.players.find((p) => !p.controlled)!;
    expect(prompt.input.attackTargets).toEqual([
      { id: rival.playerId, label: rival.name, kind: "player" },
    ]);
    expect(prompt.input.attackers[0].validTargetIds).toEqual([rival.playerId]);
  });

  it("Select attackers includes attackable planeswalkers and battles in attackTargets", () => {
    const { translator } = setup();
    const event = selectEvent("attackers", "Select attackers");
    const view = event.data.gameView!;
    const rival = view.players.find((p) => !p.controlled)!;
    const me = view.players.find((p) => p.controlled)!;
    const customView = {
      ...view,
      players: view.players.map((p) =>
        p.playerId === rival.playerId
          ? {
              ...p,
              battlefield: {
                ...p.battlefield,
                pw1: { id: "pw1", name: "Jace, the Mind Sculptor", cardTypes: ["PLANESWALKER"] },
              },
            }
          : p.playerId === me.playerId
            ? {
                ...p,
                battlefield: {
                  ...p.battlefield,
                  bat1: { id: "bat1", name: "Invasion of Ikoria", cardTypes: ["BATTLE"] },
                },
              }
            : p,
      ),
    };
    const { prompt } = feed(translator, {
      method: "GAME_SELECT",
      data: { ...event.data, gameView: customView },
    });
    expect(prompt?.input.type).toBe("chooseAttackers");
    if (prompt?.input.type !== "chooseAttackers") return;
    expect(prompt.input.attackTargets).toEqual([
      { id: "bat1", label: "Invasion of Ikoria", kind: "battle" },
      { id: rival.playerId, label: rival.name, kind: "player" },
      { id: "pw1", label: "Jace, the Mind Sculptor", kind: "planeswalker" },
    ]);
  });

  it("declared attackers are clicked one per re-sent select and confirmed with a false boolean", async () => {
    const { translator, request } = setup();
    const event = selectEvent("attackers", "Select attackers");
    const view = event.data.gameView!;
    const rival = view.players.find((p) => !p.controlled)!;
    const options = { possibleAttackers: ["a1", "a2"], specialButton: "All attack" };
    const first = feed(translator, {
      method: "GAME_SELECT",
      data: { ...event.data, options },
    }).prompt!;

    await translator.respond(Number(first.promptId), {
      type: "chooseAttackers",
      output: {
        type: "declareAttackers",
        assignments: [
          { attackerId: "a1", targetId: rival.playerId },
          { attackerId: "a2", targetId: rival.playerId },
        ],
      },
    });
    expect(request.mock.calls).toEqual([["sendPlayerUUID", { gameId: GAME_ID, value: "a1" }]]);

    const second = feed(translator, { method: "GAME_SELECT", data: { ...event.data, options } });
    expect(second.prompt).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: "a2" });

    const third = feed(translator, { method: "GAME_SELECT", data: { ...event.data, options } });
    expect(third.prompt).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("sendPlayerBoolean", {
      gameId: GAME_ID,
      value: false,
    });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("declaring no attackers confirms immediately", async () => {
    const { translator, request } = setup();
    const prompt = feed(translator, selectEvent("attackers", "Select attackers")).prompt!;
    await translator.respond(Number(prompt.promptId), {
      type: "chooseAttackers",
      output: { type: "declareAttackers", assignments: [] },
    });
    expect(request.mock.calls).toEqual([["sendPlayerBoolean", { gameId: GAME_ID, value: false }]]);
  });

  it("Select blockers lists each attacker with the blockers the server allows", () => {
    const { translator } = setup();
    const event = selectEvent("blockers", "Select blockers");
    const { prompt } = feed(translator, event);
    expect(prompt?.input.type).toBe("chooseBlockers");
    if (prompt?.input.type !== "chooseBlockers") return;
    const options = event.data.options as { possibleBlockers: string[] };
    expect(prompt.input.availableBlockerIds).toEqual(options.possibleBlockers);
    const attackers = event.data.gameView!.combat.flatMap((g) => Object.keys(g.attackers));
    expect(prompt.input.attackers.map((a) => a.attackerId)).toEqual(attackers);
    expect(prompt.input.attackers[0].validBlockerIds).toEqual(options.possibleBlockers);
  });

  it("a block clicks the blocker, answers the attacker prompt, then confirms", async () => {
    const { translator, request } = setup();
    const event = selectEvent("blockers", "Select blockers");
    const shown = feed(translator, event).prompt!;
    if (shown.input.type !== "chooseBlockers") throw new Error("not a blockers prompt");
    const blockerId = shown.input.availableBlockerIds[0];
    const attackerId = shown.input.attackers[0].attackerId;

    await translator.respond(Number(shown.promptId), {
      type: "chooseBlockers",
      output: { type: "declareBlockers", assignments: [{ blockerId, attackerId }] },
    });
    expect(request.mock.calls).toEqual([["sendPlayerUUID", { gameId: GAME_ID, value: blockerId }]]);

    const target = feed(translator, {
      method: "GAME_TARGET",
      data: { message: "Select creature to block", targets: [attackerId], options: {} },
    });
    expect(target.prompt).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("sendPlayerUUID", {
      gameId: GAME_ID,
      value: attackerId,
    });

    const again = feed(translator, event);
    expect(again.prompt).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("sendPlayerBoolean", {
      gameId: GAME_ID,
      value: false,
    });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("declaring no blockers confirms immediately and a later priority select is a prompt again", async () => {
    const { translator, request } = setup();
    const shown = feed(translator, selectEvent("blockers", "Select blockers")).prompt!;
    await translator.respond(Number(shown.promptId), {
      type: "chooseBlockers",
      output: { type: "declareBlockers", assignments: [] },
    });
    expect(request.mock.calls).toEqual([["sendPlayerBoolean", { gameId: GAME_ID, value: false }]]);
    const next = feed(translator, priorityEvent());
    expect(next.prompt?.input.type).toBe("chooseAction");
  });
});

describe("PromptTranslator London mulligan and extended callbacks", () => {
  it("parses mulliganCount from GAME_ASK down-to wording", () => {
    const { translator } = setup();
    const view = lastViewOf("priority", "GAME_SELECT");
    feed(translator, { method: "GAME_INIT", data: { gameView: view } });
    const { prompt } = feed(translator, {
      method: "GAME_ASK",
      data: { message: "Mulligan <font color=#ffff00>down to 5 cards</font>?" },
    });
    expect(prompt?.input.type).toBe("mulligan");
    if (prompt?.input.type !== "mulligan") return;
    expect(prompt.input.mulliganCount).toBe(2);
    expect(prompt.input.handCardIds.length).toBe(Object.keys(view.myHand).length);
  });

  it("maps London mulligan bottoming GAME_TARGET to mulliganPutBack and sequences multiple cards", async () => {
    const { translator, request } = setup();
    const view = lastViewOf("priority", "GAME_SELECT");
    const handIds = Object.keys(view.myHand);
    feed(translator, { method: "GAME_INIT", data: { gameView: view } });
    const first = feed(translator, {
      method: "GAME_TARGET",
      data: {
        message:
          "Select a card <font color=#ffff00>(2 more)</font> to put on the bottom of your library",
        targets: handIds,
        flag: true,
        options: { targetZone: "HAND" },
      },
    });
    expect(first.prompt?.input.type).toBe("mulliganPutBack");
    if (first.prompt?.input.type !== "mulliganPutBack") return;
    expect(first.prompt.input.count).toBe(2);
    expect(first.prompt.input.handCardIds).toEqual(handIds);
    expect(first.prompt.input.cards.length).toBe(handIds.length);

    await translator.respond(Number(first.prompt.promptId), {
      type: "mulliganPutBack",
      output: { type: "mulliganPutBackDecision", cardIds: [handIds[0], handIds[1]] },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: handIds[0] });

    const second = feed(translator, {
      method: "GAME_TARGET",
      data: {
        message: "Select a card (1 more) to put on the bottom of your library",
        targets: handIds.slice(1),
        flag: true,
        options: { targetZone: "HAND" },
      },
    });
    expect(second.prompt).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("sendPlayerUUID", {
      gameId: GAME_ID,
      value: handIds[1],
    });
  });

  it("honors UI button labels on GAME_ASK and maps GAME_PLAY_XMANA to chooseBoolean", async () => {
    const { translator, request } = setup();
    const ask = feed(translator, {
      method: "GAME_ASK",
      data: {
        message: "Keep<br/>hand?",
        options: { "UI.left.btn.text": "Accept", "UI.right.btn.text": "Decline" },
      },
    }).prompt!;
    expect(ask.input.type).toBe("chooseBoolean");
    if (ask.input.type !== "chooseBoolean") return;
    expect(ask.input.presentation.title).toBe("Keep hand?");
    expect(ask.input.confirmLabel).toBe("Accept");
    expect(ask.input.denyLabel).toBe("Decline");

    const xmana = feed(translator, {
      method: "GAME_PLAY_XMANA",
      data: { message: "Pay X mana? (source: Ballista)" },
    }).prompt!;
    expect(xmana.input.type).toBe("chooseBoolean");
    await translator.respond(Number(xmana.promptId), {
      type: "chooseBoolean",
      output: { type: "decision", value: true },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerBoolean", { gameId: GAME_ID, value: true });
  });

  it("chains GAME_GET_MULTI_AMOUNT into chooseNumber steps and sends a space-separated string", async () => {
    const emitted: Array<{ promptId: string; input: { type: string } }> = [];
    const request = vi.fn(async () => undefined);
    const translator = new PromptTranslator({ request }, GAME_ID, (prompt) => {
      emitted.push(prompt as unknown as { promptId: string; input: { type: string } });
    });
    const first = feed(translator, {
      method: "GAME_GET_MULTI_AMOUNT",
      data: {
        message: "Assign damage",
        min: 3,
        max: 3,
        messages: [
          { id: "a", message: "Bear", min: 0, max: 3, defaultValue: 0 },
          { id: "b", message: "Player", min: 0, max: 3, defaultValue: 0 },
        ],
      },
    }).prompt!;
    expect(first.input.type).toBe("chooseNumber");
    await translator.respond(Number(first.promptId), {
      type: "chooseNumber",
      output: { type: "numberDecision", chosenNumber: 2 },
    });
    expect(request).not.toHaveBeenCalled();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].input.type).toBe("chooseNumber");
    await translator.respond(Number(emitted[0].promptId), {
      type: "chooseNumber",
      output: { type: "numberDecision", chosenNumber: 1 },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerString", { gameId: GAME_ID, value: "2 1" });
  });

  it("maps GAME_CHOOSE_PILE, GAME_CHOOSE_COLOR, GAME_CHOOSE_CHOICE, and GAME_CHOOSE_MODE", async () => {
    const { translator, request } = setup();
    const pile = feed(translator, {
      method: "GAME_CHOOSE_PILE",
      data: {
        message: "Choose a pile",
        cardsView1: { c1: { id: "c1", name: "Bolt" } },
        cardsView2: { c2: { id: "c2", name: "Land" }, c3: { id: "c3", name: "Bear" } },
      },
    }).prompt!;
    expect(pile.input.type).toBe("chooseFromSelection");
    await translator.respond(Number(pile.promptId), {
      type: "chooseFromSelection",
      output: { type: "selectionDecision", chosenIndices: [1] },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerBoolean", {
      gameId: GAME_ID,
      value: false,
    });

    const color = feed(translator, {
      method: "GAME_CHOOSE_COLOR",
      data: { message: "Choose a color", choices: { U: "Blue", R: "Red" } },
    }).prompt!;
    expect(color.input.type).toBe("chooseColor");
    await translator.respond(Number(color.promptId), {
      type: "chooseColor",
      output: { type: "colorDecision", chosenColors: { Red: 1 } },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerString", { gameId: GAME_ID, value: "Red" });

    const choice = feed(translator, {
      method: "GAME_CHOOSE_CHOICE",
      data: {
        choice: {
          message: "Choose a creature type",
          keyChoices: { b: "Elf", a: "Goblin" },
          sortData: { a: 1, b: 2 },
        },
      },
    }).prompt!;
    expect(choice.input.type).toBe("chooseFromSelection");
    if (choice.input.type === "chooseFromSelection") {
      expect(choice.input.options.map((o) => o.label)).toEqual(["Goblin", "Elf"]);
    }
    await translator.respond(Number(choice.promptId), {
      type: "chooseFromSelection",
      output: { type: "selectionDecision", chosenIndices: [0] },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerString", { gameId: GAME_ID, value: "a" });

    const mode = feed(translator, {
      method: "GAME_CHOOSE_MODE",
      data: {
        message: "Choose mode<br>Charm",
        choices: { m1: "Draw", m2: "Deal 2" },
      },
    }).prompt!;
    expect(mode.input.type).toBe("chooseFromSelection");
    if (mode.input.type === "chooseFromSelection") {
      expect(mode.input.presentation.title).toBe("Choose mode");
      expect(mode.input.presentation.description).toBe("Charm");
    }
  });

  it("maps GAME_SELECT_CARDS, GAME_CHOOSE_CARDS_ORDER, and GAME_TARGET_PLAYER", async () => {
    const { translator, request } = setup();
    const cardsPrompt = feed(translator, {
      method: "GAME_SELECT_CARDS",
      data: {
        message: "Pick a card",
        min: 1,
        max: 1,
        cardsView1: { c1: { id: "c1", name: "Forest", cardTypes: ["LAND"] } },
      },
    }).prompt!;
    expect(cardsPrompt.input.type).toBe("chooseCards");
    await translator.respond(Number(cardsPrompt.promptId), {
      type: "chooseCards",
      output: { type: "chooseCardsDecision", chosenCardIds: ["c1"] },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: "c1" });

    const orderPrompt = feed(translator, {
      method: "GAME_CHOOSE_CARDS_ORDER",
      data: {
        message: "Order",
        cardsView1: {
          c1: { id: "c1", name: "A" },
          c2: { id: "c2", name: "B" },
        },
      },
    }).prompt!;
    expect(orderPrompt.input.type).toBe("reorder");

    const playerPrompt = feed(translator, {
      method: "GAME_TARGET_PLAYER",
      data: { message: "Target player", targets: ["p1", "p2"] },
    }).prompt!;
    expect(playerPrompt.input.type).toBe("chooseBoardTargets");
    if (playerPrompt.input.type === "chooseBoardTargets") {
      expect(playerPrompt.input.candidates).toEqual([
        { kind: "player", id: "p1" },
        { kind: "player", id: "p2" },
      ]);
    }
  });

  it("maps off-battlefield GAME_TARGET with cardsView1 (e.g. fetchland library search) to chooseCards", async () => {
    const { translator, request } = setup();
    const view = lastViewOf("priority", "GAME_SELECT");
    feed(translator, { method: "GAME_INIT", data: { gameView: view } });
    const search = feed(translator, {
      method: "GAME_TARGET",
      data: {
        message: "Select a basic land card",
        flag: false,
        min: 0,
        max: 0,
        targets: null,
        options: {
          targetZone: "LIBRARY",
          possibleTargets: ["lib-1"],
          secondMessage: "Evolving Wilds",
        },
        cardsView1: {
          "lib-1": {
            id: "lib-1",
            name: "Forest",
            expansionSetCode: "MDD",
            cardNumber: "301",
            cardTypes: ["LAND"],
          },
          "lib-2": {
            id: "lib-2",
            name: "Island",
            expansionSetCode: "MDD",
            cardNumber: "295",
            cardTypes: ["LAND"],
          },
        },
      },
    }).prompt!;
    expect(search.input.type).toBe("chooseCards");
    if (search.input.type !== "chooseCards") return;
    expect(search.input.min).toBe(0);
    expect(search.input.max).toBe(1);
    expect(search.input.cards.map((c) => c.id)).toEqual(["lib-1"]);
    await translator.respond(Number(search.promptId), {
      type: "chooseCards",
      output: { type: "chooseCardsDecision", chosenCardIds: ["lib-1"] },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: "lib-1" });

    const failToFind = feed(translator, {
      method: "GAME_TARGET",
      data: {
        message: "Select a basic land card",
        flag: false,
        min: 0,
        max: 0,
        targets: null,
        options: { targetZone: "LIBRARY", possibleTargets: ["lib-1"] },
        cardsView1: {
          "lib-1": {
            id: "lib-1",
            name: "Forest",
            expansionSetCode: "MDD",
            cardNumber: "301",
            cardTypes: ["LAND"],
          },
        },
      },
    }).prompt!;
    await translator.respond(Number(failToFind.promptId), {
      type: "chooseCards",
      output: { type: "chooseCardsDecision", chosenCardIds: [] },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerBoolean", {
      gameId: GAME_ID,
      value: false,
    });
  });

  it("opens chooseFromSelection for starting player and chooseCards for off-board targets without cardsView1", async () => {
    const { translator, request } = setup();
    const view = lastViewOf("priority", "GAME_SELECT");
    const handIds = Object.keys(view.myHand);
    feed(translator, { method: "GAME_INIT", data: { gameView: view } });

    const starter = feed(translator, {
      method: "GAME_TARGET",
      data: {
        message: "Select the starting player",
        targets: view.players.map((p) => p.playerId),
        flag: true,
      },
    }).prompt!;
    expect(starter.input.type).toBe("chooseFromSelection");
    if (starter.input.type === "chooseFromSelection") {
      expect(starter.input.options.map((o) => o.label)).toEqual(view.players.map((p) => p.name));
    }
    await translator.respond(Number(starter.promptId), {
      type: "chooseFromSelection",
      output: { type: "selectionDecision", chosenIndices: [1] },
    });
    expect(request).toHaveBeenLastCalledWith("sendPlayerUUID", {
      gameId: GAME_ID,
      value: view.players[1].playerId,
    });

    const discard = feed(translator, {
      method: "GAME_TARGET",
      data: {
        message: "Select a card to discard",
        targets: handIds,
        flag: true,
        options: { targetZone: "HAND" },
      },
    }).prompt!;
    expect(discard.input.type).toBe("chooseCards");
    if (discard.input.type === "chooseCards") {
      expect(discard.input.cards.map((c) => c.id)).toEqual(handIds);
    }
  });

  it("maps generic USER_REQUEST_DIALOG to chooseBoolean, sends the button action, and restores prior prompt", async () => {
    const emitted: Array<{ promptId: string; input: { type: string } }> = [];
    const request = vi.fn(async () => undefined);
    const translator = new PromptTranslator({ request }, GAME_ID, (prompt) => {
      emitted.push(prompt as unknown as { promptId: string; input: { type: string } });
    });
    const priority = feed(translator, priorityEvent()).prompt!;
    expect(priority.input.type).toBe("chooseAction");

    const req = feed(translator, {
      method: "USER_REQUEST_DIALOG",
      data: {
        title: "Hand view request",
        message: "Allow opponent to see your hand?",
        relatedUserId: "u-opp",
        button1Text: "Allow",
        button1Action: "ADD_PERMISSION_TO_SEE_HAND_CARDS",
        button2Text: "Deny",
        button2Action: "DENY_PERMISSION_TO_SEE_HAND_CARDS",
      },
    }).prompt!;
    expect(req.input.type).toBe("chooseBoolean");
    await translator.respond(Number(req.promptId), {
      type: "chooseBoolean",
      output: { type: "decision", value: true },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerAction", {
      gameId: GAME_ID,
      action: "ADD_PERMISSION_TO_SEE_HAND_CARDS",
      data: "u-opp",
    });
    expect(translator.current()?.promptId).toBe(priority.promptId);
    expect(emitted.at(-1)?.promptId).toBe(priority.promptId);
  });

  it("clears stale script steps when interrupted by an unexpected callback", async () => {
    const { translator, request } = setup();
    const event = selectEvent("attackers", "Select attackers");
    const view = event.data.gameView!;
    const rival = view.players.find((p) => !p.controlled)!;
    const options = { possibleAttackers: ["a1", "a2"] };
    const first = feed(translator, {
      method: "GAME_SELECT",
      data: { ...event.data, options },
    }).prompt!;

    await translator.respond(Number(first.promptId), {
      type: "chooseAttackers",
      output: {
        type: "declareAttackers",
        assignments: [
          { attackerId: "a1", targetId: rival.playerId },
          { attackerId: "a2", targetId: rival.playerId },
        ],
      },
    });
    expect(request).toHaveBeenCalledTimes(1);

    const interrupted = feed(translator, {
      method: "GAME_ASK",
      data: { message: "Unexpected question?" },
    });
    expect(interrupted.prompt?.input.type).toBe("chooseBoolean");

    const later = feed(translator, {
      method: "GAME_SELECT",
      data: { ...event.data, options },
    });
    expect(later.prompt?.input.type).toBe("chooseAttackers");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("GAME_SELECT_TARGETS falls back to data.targets when cardsView1 is absent", async () => {
    const { translator, request } = setup();
    const baseView = lastViewOf("priority", "GAME_SELECT");
    const handId = Object.keys(baseView.myHand)[0];
    const { prompt } = feed(translator, {
      method: "GAME_SELECT_TARGETS",
      data: {
        message: "Select targets",
        targets: [handId],
        min: 1,
        max: 1,
        gameView: baseView,
      },
    });
    expect(prompt?.input.type).toBe("chooseCards");
    if (prompt?.input.type !== "chooseCards") return;
    expect(prompt.input.cards.map((c) => c.id)).toEqual([handId]);
    await translator.respond(Number(prompt.promptId), {
      type: "chooseCards",
      output: { type: "chooseCardsDecision", chosenCardIds: [handId] },
    });
    expect(request).toHaveBeenCalledWith("sendPlayerUUID", { gameId: GAME_ID, value: handId });
  });
});
