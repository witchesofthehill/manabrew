import { describe, expect, it, vi } from "vitest";
import type { Prompt, PromptOutput } from "../../../../src/protocol/index.ts";
import { lastViewOf, loadEvents, type RecordedEvent } from "./testFixtures.ts";
import { SPECIAL_CARD_ID, type XmagePlayer } from "./xmageProjection.ts";
import { PromptTranslator } from "./xmagePrompts.ts";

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
  const event = loadEvents("priority").find(
    (e) =>
      e.method === "GAME_SELECT" &&
      Object.keys(e.data.gameView?.canPlayObjects?.objects ?? {}).length > 0,
  );
  if (!event) throw new Error("no priority event with playable objects");
  return event;
}

function mulliganEvent() {
  const event = loadEvents("priority").find((e) => e.method === "GAME_ASK");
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
  return loadEvents(name).filter((e) => e.method === method);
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

describe("PromptTranslator cards with two faces", () => {
  it("offers the front as a cast and the back as another ability", () => {
    const { translator } = setup();
    const event = priorityEvent();
    const other = ["Cast Esika, God of the Tree", "Cast The Prismatic Bridge"].map((value, i) => ({
      id: `s${i}`,
      value,
    }));
    const objects = {
      esika: { other },
      bear: { other: [{ id: "x", value: "{T}: Draw a card." }] },
    };
    const gameView = { ...event.data.gameView!, canPlayObjects: { objects } };
    const { prompt } = feed(translator, { ...event, data: { ...event.data, gameView } });
    if (prompt?.input.type !== "chooseAction") throw new Error("not a priority prompt");
    expect(prompt.input.actions.map(({ type }) => type)).toEqual([
      "cast",
      "activateAbility",
      "activateAbility",
    ]);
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

  it.each([
    ["without asking", false],
    ["after offering other targets", true],
  ])("takes attacks back when XMage redirects one %s, and asks again", async (_how, asks) => {
    const notices: string[] = [];
    const request = vi.fn().mockResolvedValue(undefined);
    const translator = new PromptTranslator({ request }, GAME_ID, undefined, (text) =>
      notices.push(text),
    );
    const event = selectEvent("attackers", "Select attackers");
    const view = event.data.gameView!;
    const [me, rival] = [true, false].map(
      (mine) => view.players.find((player) => player.controlled === mine)!,
    );
    const third = { ...rival, playerId: "third", name: "Cat", battlefield: {} };
    const fourth = { ...third, playerId: "fourth", name: "Dan" };
    const players = [me, rival, third, fourth];
    const select = (attacks: Record<string, string>) => ({
      method: "GAME_SELECT",
      data: {
        ...event.data,
        options: { possibleAttackers: ["a1", "a2"] },
        gameView: {
          ...view,
          players,
          activePlayerId: me.playerId,
          combat: Object.entries(attacks).map(([id, defenderId]) => ({
            attackers: { [id]: { id, name: id } },
            blockers: {},
            defenderId,
          })),
        },
      },
    });
    const sent = () => request.mock.lastCall;
    const click = (value: string) => ["sendPlayerUUID", { gameId: GAME_ID, value }];
    const first = feed(translator, select({})).prompt!;
    await translator.respond(Number(first.promptId), {
      type: "chooseAttackers",
      output: {
        type: "declareAttackers",
        assignments: [
          { attackerId: "a1", targetId: rival.playerId },
          { attackerId: "a2", targetId: "third" },
        ],
      },
    });
    expect(feed(translator, select({ a1: rival.playerId })).prompt).toBeUndefined();
    expect(sent()).toEqual(click("a2"));
    if (asks) {
      const message = "Select player, planeswalker, or battle to attack";
      feed(translator, {
        method: "GAME_TARGET",
        data: { message, targets: [rival.playerId, "battle"], options: {} },
      });
      expect(sent()).toEqual(click(rival.playerId));
    }
    const both = { a1: rival.playerId, a2: rival.playerId };
    expect(feed(translator, select(both)).prompt).toBeUndefined();
    expect(sent()).toEqual(click("a1"));
    expect(feed(translator, select({ a2: rival.playerId })).prompt).toBeUndefined();
    expect(sent()).toEqual(click("a2"));
    const calls = request.mock.calls.length;
    const again = feed(translator, select({})).prompt;
    expect(request).toHaveBeenCalledTimes(calls);
    if (again?.input.type !== "chooseAttackers") throw new Error("not asked again");
    expect(again.input.attackTargets.map(({ id }) => id)).toEqual([rival.playerId]);
    expect(again.input.attackers.map(({ validTargetIds }) => validTargetIds)).toEqual([
      [rival.playerId],
      [rival.playerId],
    ]);
    expect(notices).toEqual([
      `That creature can only attack ${rival.name}. Choose your attackers again.`,
    ]);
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

describe("PromptTranslator floating mana", () => {
  const baseView = lastViewOf("priority", "GAME_SELECT")!;
  const me = baseView.players.find((player) => player.controlled)!;
  const none = { red: 0, green: 0, blue: 0, white: 0, black: 0, colorless: 0 };
  const payment = (cost: string, pool: Partial<typeof none>) => ({
    method: "GAME_PLAY_MANA",
    data: {
      message: `Pay ${cost}`,
      gameView: {
        ...baseView,
        canPlayObjects: { objects: {} },
        players: baseView.players.map((player) =>
          player.controlled ? { ...player, manaPool: { ...none, ...pool } } : player,
        ),
      },
    },
  });

  it.each([
    ["{B}", { black: 3 }, "BLACK"],
    ["{1}{G}", { red: 1, green: 1 }, "GREEN"],
    ["{2}", { red: 1 }, "RED"],
    ["{B/R}", { red: 1 }, "RED"],
    ["{2/W}", { blue: 1 }, "BLUE"],
    ["{C}", { colorless: 1, red: 1 }, "COLORLESS"],
  ])("pays %s with the mana already in the pool", async (cost, pool, manaType) => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, payment(cost, pool));
    expect(prompt?.input).toMatchObject({ type: "payManaCost", canConfirmFromPool: true });
    await translator.respond(Number(prompt!.promptId), {
      type: "payManaCost",
      output: { type: "pay", auto: false },
    });
    expect(request.mock.calls).toEqual([
      ["sendPlayerManaType", { gameId: GAME_ID, playerId: me.playerId, manaType }],
    ]);
  });

  it("does not offer mana that cannot pay the cost", () => {
    const { translator } = setup();
    const { prompt } = feed(translator, payment("{B}", { red: 2 }));
    expect(prompt?.input).toMatchObject({ canConfirmFromPool: false });
  });
});

describe("PromptTranslator keeps the player's turn to answer", () => {
  it.each(["GAME_INFORM_PERSONAL", "GAME_REDRAW_GUI"])("%s is not a question", async (method) => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, priorityEvent());
    expect(feed(translator, { method, data: { message: "You can't block" } }).prompt).toBe(
      undefined,
    );
    await translator.respond(Number(prompt!.promptId), pass);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("asks again when XMage refuses the answer", async () => {
    const prompts: string[] = [];
    const request = vi.fn().mockRejectedValue(new Error("FAILED"));
    const translator = new PromptTranslator({ request }, GAME_ID, (prompt) =>
      prompts.push(String(prompt.promptId)),
    );
    const { prompt } = feed(translator, priorityEvent());
    await translator.respond(Number(prompt!.promptId), pass);
    expect(prompts).toEqual([prompt!.promptId]);
  });

  it("asks the player when a scripted attack step is refused", async () => {
    const prompts: string[] = [];
    const request = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error("FAILED"));
    const translator = new PromptTranslator({ request }, GAME_ID, (prompt) =>
      prompts.push(prompt.input.type),
    );
    const event = selectEvent("attackers", "Select attackers");
    const { prompt } = feed(translator, event);
    if (prompt?.input.type !== "chooseAttackers") throw new Error("not an attack");
    const { attackers, attackTargets } = prompt.input;
    await translator.respond(Number(prompt.promptId), {
      type: "chooseAttackers",
      output: {
        type: "declareAttackers",
        assignments: [{ attackerId: attackers[0].attackerId, targetId: attackTargets[0].id }],
      },
    } as PromptOutput);
    expect(feed(translator, event).prompt).toBe(undefined);
    await vi.waitFor(() => expect(prompts).toEqual(["chooseAttackers"]));
  });
});

function act(type: "chooseAction" | "payManaCost", actionId: string): PromptOutput {
  return { type, output: { type: "act", actionId } } as PromptOutput;
}

describe("PromptTranslator mana and special actions at priority", () => {
  const base = lastViewOf("priority", "GAME_SELECT");
  const select = (view: object) => ({
    method: "GAME_SELECT",
    data: { message: "Play spells and abilities", gameView: { ...base, ...view } },
  });

  it("lands can be tapped for mana", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(
      translator,
      select({
        canPlayObjects: {
          objects: { forest: { basicManaAbilities: [{ id: "m1", value: "{T}: Add {G}." }] } },
        },
      }),
    );
    if (prompt?.input.type !== "chooseAction") throw new Error("not a choose-action prompt");
    expect(prompt.input.actions).toEqual([
      {
        id: "forest:mana:m1",
        type: "activateAbility",
        cardId: "forest",
        abilityIndex: 0,
        description: "{T}: Add {G}.",
        isManaAbility: true,
      },
    ]);
    await translator.respond(Number(prompt.promptId), act("chooseAction", "forest:mana:m1"));
    expect(request.mock.calls).toEqual([["sendPlayerUUID", { gameId: GAME_ID, value: "forest" }]]);
  });

  it("offers XMage's special actions and then its list of them", async () => {
    const { translator, request } = setup();
    const { prompt } = feed(translator, select({ canPlayObjects: { objects: {} }, special: true }));
    expect(prompt?.input).toMatchObject({
      type: "chooseAction",
      actions: [{ id: SPECIAL_CARD_ID, cardId: SPECIAL_CARD_ID, isManaAbility: false }],
    });
    await translator.respond(Number(prompt!.promptId), act("chooseAction", SPECIAL_CARD_ID));
    expect(request.mock.calls).toEqual([
      ["sendPlayerString", { gameId: GAME_ID, value: "special" }],
    ]);
    const list = feed(translator, {
      method: "GAME_CHOOSE_ABILITY",
      data: { message: "Ana_mb", choices: { a1: "1. Pay 1 life: Add {C}." } },
    });
    expect(list.prompt?.input).toMatchObject({
      type: "chooseFromSelection",
      options: [{ label: "1. Pay 1 life: Add {C}." }],
    });
  });
});

describe("PromptTranslator special payments", () => {
  const [payment, abilities, firstPick, secondPick] = loadEvents("convoke");
  const creatures = firstPick.data.targets as string[];

  async function convoke(creatureId: string) {
    const { translator, request } = setup();
    const { prompt } = feed(translator, payment);
    await translator.respond(Number(prompt!.promptId), act("payManaCost", `convoke:${creatureId}`));
    return { translator, request };
  }

  it("a payment can be cancelled", () => {
    const { prompt } = feed(setup().translator, payment);
    expect(prompt?.input).toMatchObject({ type: "payManaCost", cancellable: true });
  });

  it("each untapped creature can pay for a convoke spell, after the lands", () => {
    const { prompt } = feed(setup().translator, payment);
    if (prompt?.input.type !== "payManaCost") throw new Error("not a payment");
    const offered = prompt.input.actions.map((a) => ("cardId" in a ? a.cardId : ""));
    expect(offered.slice(2).sort()).toEqual([...creatures, SPECIAL_CARD_ID].sort());
    expect(offered[offered.length - 1]).toBe(SPECIAL_CARD_ID);
    expect(prompt.input.actions.every((a) => a.type === "activateManaAbility")).toBe(true);
  });

  it("says that mana has to be paid before the special payment", () => {
    const paid = feed(setup().translator, payment).prompt?.input;
    expect(paid).toMatchObject({
      presentation: { text: "Tap your mana sources first. XMage takes no more after convoke." },
    });
    const plain = feed(setup().translator, paying("Haste", {})).prompt?.input;
    expect(plain).not.toHaveProperty("presentation.text");
  });

  it("tapping a creature for convoke walks through XMage's questions", async () => {
    const { translator, request } = await convoke(creatures[1]);
    for (const step of [abilities, firstPick, secondPick, secondPick]) {
      expect(feed(translator, step).prompt).toBeUndefined();
    }
    const [ability] = Object.keys(abilities.data.choices as object);
    expect(request.mock.calls).toEqual([
      ["sendPlayerString", { gameId: GAME_ID, value: "special" }],
      ["sendPlayerUUID", { gameId: GAME_ID, value: ability }],
      ["sendPlayerUUID", { gameId: GAME_ID, value: creatures[1] }],
      ["sendPlayerBoolean", { gameId: GAME_ID, value: false }],
      ["sendPlayerBoolean", { gameId: GAME_ID, value: false }],
    ]);
    expect(feed(translator, payment).prompt?.input.type).toBe("payManaCost");
  });

  it("gives up on a creature XMage does not accept", async () => {
    const { translator, request } = await convoke(creatures[1]);
    feed(translator, abilities);
    feed(translator, { ...firstPick, data: { ...firstPick.data, targets: [creatures[0]] } });
    expect(request.mock.calls[2]).toEqual(["sendPlayerBoolean", { gameId: GAME_ID, value: false }]);
  });

  it("asks which special action when the expected one is missing", async () => {
    const { translator } = await convoke(creatures[0]);
    const choices = { x: "1. Assist", y: "2. Something else" };
    const next = feed(translator, { method: "GAME_CHOOSE_ABILITY", data: { choices } });
    expect(next.prompt?.input.type).toBe("chooseFromSelection");
  });

  function paying(rule: string, change: Partial<XmagePlayer>) {
    const view = payment.data.gameView!;
    const [spellId] = Object.keys(view.stack);
    return {
      ...payment,
      data: {
        ...payment.data,
        gameView: {
          ...view,
          stack: { [spellId]: { ...view.stack[spellId], rules: [rule] } },
          players: view.players.map((p) => (p.controlled ? { ...p, ...change } : p)),
        },
      },
    };
  }

  it("graveyard cards can be exiled for delve", async () => {
    const { translator, request } = setup();
    const graveyard = { g1: { id: "g1", name: "Shock" }, g2: { id: "g2", name: "Island" } };
    const event = paying("Delve <i>(Each card you exile...)</i>", { graveyard });
    const { prompt } = feed(translator, event);
    if (prompt?.input.type !== "payManaCost") throw new Error("not a payment");
    expect(prompt.input.actions.filter((a) => a.type === "useResource")).toEqual([
      { id: "delve:g1", type: "useResource", cardId: "g1", resource: "delve" },
      { id: "delve:g2", type: "useResource", cardId: "g2", resource: "delve" },
    ]);
    await translator.respond(Number(prompt.promptId), act("payManaCost", "delve:g2"));
    feed(translator, {
      method: "GAME_CHOOSE_ABILITY",
      data: { choices: { d1: "1. Exile up to six cards from your graveyard: Delve (...)" } },
    });
    const message = "Select cards from your graveyard (selected 0 of 6)";
    feed(translator, { method: "GAME_TARGET", data: { message, targets: ["g1", "g2"] } });
    expect(request.mock.calls.slice(1)).toEqual([
      ["sendPlayerUUID", { gameId: GAME_ID, value: "d1" }],
      ["sendPlayerUUID", { gameId: GAME_ID, value: "g2" }],
    ]);
  });

  it("only untapped artifacts can improvise", () => {
    const battlefield = {
      a1: { id: "a1", name: "Ornithopter", cardTypes: ["ARTIFACT", "CREATURE"] },
      a2: { id: "a2", name: "Sol Ring", cardTypes: ["ARTIFACT"], tapped: true },
      c1: { id: "c1", name: "Bear", cardTypes: ["CREATURE"] },
    };
    const { prompt } = feed(setup().translator, paying("Improvise <i>(...)</i>", { battlefield }));
    if (prompt?.input.type !== "payManaCost") throw new Error("not a payment");
    const ids = prompt.input.actions.map((a) => a.id);
    expect(ids.filter((id) => id.startsWith("improvise"))).toEqual(["improvise:a1"]);
  });

  it.each([
    ["{G}{G}", ["{U}", "{G}"], 1],
    ["{1}{G}", ["{U}", "{G}"], 1],
    ["{1}", ["{U}", "{G}"], 0],
    ["{G}", ["{G} or {U}", "{G}"], 1],
    ["{G}", ["{U}", "one mana of any color"], 1],
    ["{G/U}", ["{R}", "{U}"], 1],
  ])("Auto pays %s from sources that add %j with number %i", async (cost, adds, expected) => {
    const { translator, request } = setup();
    const event = paying("Haste", {});
    event.data.message = `Pay ${cost}`;
    event.data.gameView.canPlayObjects = {
      objects: Object.fromEntries(
        adds.map((mana, index) => [
          `land${index}`,
          { basicManaAbilities: [{ id: `m${index}`, value: `{T}: Add ${mana}.` }] },
        ]),
      ),
    };
    const { prompt } = feed(translator, event);
    await translator.respond(Number(prompt!.promptId), {
      type: "payManaCost",
      output: { type: "pay", auto: true },
    });
    expect(request.mock.calls).toEqual([
      ["sendPlayerUUID", { gameId: GAME_ID, value: `land${expected}` }],
    ]);
  });

  it("Auto uses a special payment only when no mana source is left", async () => {
    const { translator, request } = setup();
    const event = paying("Convoke <i>(...)</i>", {});
    event.data.gameView.canPlayObjects = { objects: {} };
    const { prompt } = feed(translator, event);
    await translator.respond(Number(prompt!.promptId), {
      type: "payManaCost",
      output: { type: "pay", auto: true },
    });
    expect(request.mock.calls).toEqual([
      ["sendPlayerString", { gameId: GAME_ID, value: "special" }],
    ]);
  });
});

describe("PromptTranslator shown cards", () => {
  const base = lastViewOf("priority", "GAME_SELECT");
  const me = base.players.find((player) => player.controlled)!;
  const bolt = { id: "bolt", name: "Lightning Bolt", expansionSetCode: "M11", cardNumber: "149" };
  const probe = [{ name: "Gitaxian Probe [c65]", cards: { bolt } }];
  const update = (view: object) => ({ method: "GAME_UPDATE", data: { ...base, ...view } });
  const seen: PromptOutput = { type: "revealCards", output: { type: "revealCardsAcknowledged" } };

  function showing() {
    const request = vi.fn().mockResolvedValue(undefined);
    const prompts: Prompt[] = [];
    const translator = new PromptTranslator({ request }, GAME_ID, (p) => prompts.push(p));
    return { request, prompts, translator };
  }

  it("follows updates that carry the board itself", () => {
    const { state } = feed(setup().translator, update({ turn: 9 }));
    expect(state?.turn).toBe(9);
  });

  it.each([
    ["looks at", { lookedAt: probe }, "Cards you looked at"],
    ["sees revealed", { revealed: probe }, "Revealed cards"],
  ])("shows the cards the player %s", (_how, view, description) => {
    const { prompt } = feed(setup().translator, update(view));
    expect(prompt?.input).toMatchObject({
      type: "revealCards",
      presentation: { title: "Gitaxian Probe", description },
      cards: [{ id: "bolt", identity: { name: "Lightning Bolt" } }],
    });
  });

  it("holds XMage's next question until the cards have been seen", async () => {
    const { translator, prompts, request } = showing();
    const shown = feed(translator, update({ lookedAt: probe })).prompt!;
    expect(feed(translator, priorityEvent()).prompt).toBeUndefined();
    await translator.respond(Number(shown.promptId), seen);
    expect(prompts.map((p) => p.input.type)).toEqual(["chooseAction"]);
    expect(Number(prompts[0].promptId)).toBeGreaterThan(Number(shown.promptId));
    await translator.respond(Number(prompts[0].promptId), pass);
    expect(request.mock.calls).toEqual([["sendPlayerBoolean", { gameId: GAME_ID, value: false }]]);
  });

  it("shows cards that arrive with a question before the question", async () => {
    const { translator, prompts } = showing();
    const event = priorityEvent();
    const gameView = { ...event.data.gameView!, revealed: probe };
    const { prompt } = feed(translator, { ...event, data: { ...event.data, gameView } });
    expect(prompt?.input.type).toBe("revealCards");
    await translator.respond(Number(prompt!.promptId), seen);
    expect(prompts.map((p) => p.input.type)).toEqual(["chooseAction"]);
  });

  it("shows several groups one after another and each only once", async () => {
    const { translator, prompts } = showing();
    const other = { name: "Duress [02d] (2)", cards: { b2: { ...bolt, id: "b2" } } };
    const event = update({ lookedAt: probe, revealed: [other] });
    const first = feed(translator, event).prompt!;
    expect(feed(translator, event).prompt).toBeUndefined();
    await translator.respond(Number(first.promptId), seen);
    expect(prompts).toHaveLength(1);
    await translator.respond(Number(prompts[0].promptId), seen);
    expect(prompts).toHaveLength(1);
    expect(feed(translator, event).prompt).toBeUndefined();
  });

  it("does not interrupt for what the board already shows", () => {
    const { translator } = setup();
    const hand = Object.values(base.myHand)[0];
    const rival = base.players.find((player) => !player.controlled)!;
    const { prompt } = feed(
      translator,
      update({
        lookedAt: [{ name: "Top card of your library", cards: { bolt } }],
        revealed: [
          { name: `Cards in ${rival.name}'s hand`, cards: { bolt } },
          { name: `Cards in ${me.name}'s hand`, cards: { [hand.id]: hand } },
          { name: "Empty", cards: {} },
        ],
      }),
    );
    expect(prompt).toBeUndefined();
  });
});
