import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Deck, GameViewDto, Prompt, PromptOutput } from "../../../src/protocol/index.ts";
import type { GameOutcomeReport } from "./relay/messages.ts";
import { SeatLimit } from "./seatLimit.ts";
import { SeatSlots } from "./seatIds.ts";
import { SeatSession } from "./seatSession.ts";
import type { OpenTable } from "./tables.ts";
import { loadEvents } from "./xmage/testFixtures.ts";
import {
  type XmageConnection,
  XmageError,
  type XmageEvent,
  type XmageLobbyFrame,
  type XmageLogin,
} from "./xmage/xmageConnection.ts";

const TABLE: OpenTable = {
  tableId: "t1",
  name: "Bob's table",
  owner: "Bob",
  size: 2,
  seats: [{ seat_index: 0, name: "Bob" }],
  gameType: "Two Player Duel",
  deckType: "Constructed - Modern",
  format: "Modern",
};
const DECK = {
  name: "Elves",
  cards: [{ identity: { name: "Forest", setCode: "M21", cardNumber: "274" } }],
  sideboard: [],
} as unknown as Deck;

class FakeXmage {
  logins: XmageLogin[] = [];
  calls: Array<{ action: string; args: Record<string, unknown> }> = [];
  refuseLogin: XmageError | null = null;
  attached = false;
  refuse: Record<string, XmageError> = {};
  reports: object[] = [];
  closed = false;
  private events = new Set<(event: XmageEvent) => void>();
  private lobby = new Set<(frame: XmageLobbyFrame) => void>();
  private links = new Set<(state: string, reason?: string) => void>();
  private disconnects = new Set<() => void>();

  async connect(login: XmageLogin) {
    this.logins.push(login);
    if (this.refuseLogin) throw this.refuseLogin;
    return { attached: this.attached };
  }
  async request(action: string, args: Record<string, unknown> = {}) {
    this.calls.push({ action, args });
    if (this.refuse[action]) throw this.refuse[action];
    return action === "validateDeck" ? (this.reports.shift() ?? {}) : {};
  }
  onEvent(handler: (event: XmageEvent) => void) {
    this.events.add(handler);
    return () => this.events.delete(handler);
  }
  onLobby(handler: (frame: XmageLobbyFrame) => void) {
    this.lobby.add(handler);
    return () => this.lobby.delete(handler);
  }
  onLink(handler: (state: string, reason?: string) => void) {
    this.links.add(handler);
    return () => this.links.delete(handler);
  }
  onDisconnect(handler: () => void) {
    this.disconnects.add(handler);
    return () => this.disconnects.delete(handler);
  }
  close() {
    this.closed = true;
  }
  emit(method: string, data: Record<string, unknown>, objectId = "g1") {
    for (const handler of this.events) handler({ method, data, objectId } as XmageEvent);
  }
  showLobby(tableIds: string[]) {
    for (const handler of this.lobby) handler({ tables: tableIds.map((tableId) => ({ tableId })) });
  }
  link(state: string) {
    for (const handler of this.links) handler(state);
  }
  surviveDrops() {}
  dropSocket() {
    for (const handler of this.disconnects) handler();
  }
  actions() {
    return this.calls.map((call) => call.action);
  }
  argsOf(action: string) {
    return this.calls.filter((call) => call.action === action).map((call) => call.args);
  }
}

const recorded = loadEvents("priority");
const priority = recorded.filter(
  (event) => event.method === "GAME_SELECT" && event.data.gameView,
)[0];
const players = priority.data.gameView?.players ?? [];
for (const player of players) player.name = player.controlled ? "Ana_mb" : "Bob";
const me = players.find((player) => player.controlled)?.playerId as string;
const rival = players.find((player) => !player.controlled)?.playerId as string;

function setup(connections: FakeXmage[] = [new FakeXmage()], limit = new SeatLimit(1)) {
  const seen = {
    states: [] as GameViewDto[],
    prompts: [] as Prompt[],
    ended: [] as GameOutcomeReport[],
    failed: [] as string[],
    faults: [] as string[],
    notices: [] as string[],
  };
  const queue = [...connections];
  const session = new SeatSession({
    proxyUrl: "ws://proxy",
    host: "beta.xmage.today",
    port: 17171,
    username: "Ana",
    slot: 0,
    slots: new SeatSlots(1, ["Bob"]),
    table: TABLE,
    deck: DECK,
    startTimeoutMs: 300_000,
    limit,
    events: {
      state: (view) => seen.states.push(view),
      prompt: (prompt) => seen.prompts.push(prompt),
      ended: (outcome) => seen.ended.push(outcome),
      failed: (reason, expected) => {
        seen.failed.push(reason);
        if (!expected) seen.faults.push(reason);
      },
      notice: (text) => seen.notices.push(text),
    },
    connect: () => queue.shift() as unknown as XmageConnection,
  });
  return { session, seen, xmage: connections[connections.length - 1] };
}

async function playing(limit?: SeatLimit) {
  const context = setup([new FakeXmage()], limit);
  await context.session.start();
  context.xmage.emit("START_GAME", { gameId: "g1" });
  await vi.advanceTimersByTimeAsync(0);
  return context;
}

const matchOver = (won: boolean, gameInfo: string) => ({
  won,
  gameInfo,
  matchInfo: won ? "You won the match!" : "Bob won the match!",
  matchView: { endTime: 1797900257635 },
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("SeatSession: sitting down", () => {
  it("logs in under an alias with a secret and joins with the deck", async () => {
    const { session, xmage } = setup();
    await session.start();
    expect(xmage.logins[0]).toMatchObject({
      host: "beta.xmage.today",
      port: 17171,
      username: "Ana_mb",
      password: "",
    });
    expect(xmage.logins[0].sessionSecret?.length).toBeGreaterThanOrEqual(32);
    expect(xmage.argsOf("joinTable")).toEqual([
      {
        tableId: "t1",
        playerName: "Ana_mb",
        playerType: "HUMAN",
        skill: 1,
        deck: expect.objectContaining({ cards: expect.any(Array) }),
        deckType: "Constructed - Modern",
        gameType: "Two Player Duel",
        password: "",
      },
    ]);
  });

  it.each([
    [
      "another password holds it",
      (fake: FakeXmage) => (fake.refuseLogin = new XmageError("PASSWORD")),
    ],
    [
      "XMage has it in use",
      (fake: FakeXmage) =>
        (fake.refuseLogin = new XmageError("FAILED", "User Ana already connected")),
    ],
    ["the proxy attached us to it", (fake: FakeXmage) => (fake.attached = true)],
  ])("takes another alias when %s", async (_reason, spoil) => {
    const taken = new FakeXmage();
    spoil(taken);
    const free = new FakeXmage();
    const { session, seen } = setup([taken, free]);
    await session.start();
    expect(taken.closed).toBe(true);
    expect(taken.actions()).toEqual([]);
    expect(free.argsOf("joinTable")[0].playerName).toBe("Ana_mb1");
    expect(seen.failed).toEqual([]);
  });

  it("gives up after five taken aliases", async () => {
    const taken = Array.from({ length: 5 }, () => {
      const fake = new FakeXmage();
      fake.refuseLogin = new XmageError("PASSWORD");
      return fake;
    });
    const { session, seen } = setup(taken);
    await session.start();
    expect(seen.failed).toHaveLength(1);
    expect(seen.faults).toEqual(seen.failed);
  });

  it("tells the player what XMage said about a refused deck", async () => {
    const { session, seen, xmage } = setup();
    xmage.refuse.joinTable = new XmageError("INVALID_DECK", "Must contain at least 60 cards");
    await session.start();
    expect(seen.failed).toEqual(["Must contain at least 60 cards"]);
    expect(seen.faults).toEqual([]);
    await session.leave();
    expect(xmage.actions()).toEqual(["validateDeck", "joinTable", "disconnect"]);
    expect(xmage.closed).toBe(true);
  });

  it("turns a player away without a login when every seat is taken", async () => {
    const limit = new SeatLimit(1);
    const giveBack = limit.take();
    const { session, seen, xmage } = setup([new FakeXmage()], limit);
    await session.start();
    expect(seen.failed).toEqual(["The XMage bridge is full. Try again in a few minutes"]);
    expect(seen.faults).toEqual([]);
    expect(xmage.logins).toEqual([]);
    await session.leave();
    expect(limit.full).toBe(true);
    giveBack?.();
    expect(limit.full).toBe(false);
  });

  it.each([
    ["the player leaves", ({ session }: Awaited<ReturnType<typeof playing>>) => session.leave()],
    [
      "the match ends",
      ({ xmage }: Awaited<ReturnType<typeof playing>>) =>
        xmage.emit("END_GAME_INFO", matchOver(true, "You won the game")),
    ],
    [
      "the connection is lost",
      ({ xmage }: Awaited<ReturnType<typeof playing>>) => xmage.dropSocket(),
    ],
  ])("holds its seat until it logged out after %s", async (_reason, finish) => {
    const limit = new SeatLimit(1);
    const context = await playing(limit);
    expect(limit.full).toBe(true);
    let loggedOut = () => {};
    const request = context.xmage.request.bind(context.xmage);
    context.xmage.request = async (action, args) => {
      if (action === "disconnect") await new Promise<void>((resolve) => (loggedOut = resolve));
      return request(action, args);
    };
    void finish(context);
    await vi.advanceTimersByTimeAsync(0);
    expect(limit.full).toBe(true);
    loggedOut();
    await vi.advanceTimersByTimeAsync(0);
    expect(limit.full).toBe(false);
  });

  it("joins with printings XMage has", async () => {
    const { session, seen, xmage } = setup();
    xmage.reports = [{ ready: true, missing: [{ cardName: "Forest" }] }, { ready: true }];
    await session.start();
    expect(seen.failed).toEqual([]);
    expect(xmage.argsOf("joinTable")[0].deck).toMatchObject({
      cards: [{ cardName: "Forest", setCode: "", cardNumber: "", amount: 1 }],
    });
  });

  it("tells the player which card XMage lacks and does not join", async () => {
    const { session, seen, xmage } = setup();
    const report = { ready: true, missing: [{ cardName: "Forest" }] };
    xmage.reports = [report, report];
    await session.start();
    expect(seen.failed).toEqual(["XMage does not have these cards from your deck: Forest"]);
    expect(seen.faults).toEqual([]);
    expect(xmage.actions()).not.toContain("joinTable");
  });

  it("does not show a bare error code to the player", async () => {
    const { session, seen, xmage } = setup();
    xmage.refuse.joinTable = new XmageError("FAILED");
    await session.start();
    expect(seen.failed).toEqual(["XMage did not let you join this table"]);
    expect(seen.faults).toEqual(seen.failed);
  });

  it("stops waiting when the owner does not start", async () => {
    const { session, seen, xmage } = setup();
    await session.start();
    await vi.advanceTimersByTimeAsync(299_999);
    expect(seen.failed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.failed).toHaveLength(1);
    expect(seen.faults).toEqual([]);
    expect(xmage.actions()).toEqual(["validateDeck", "joinTable", "leaveTable", "disconnect"]);
  });

  it("stops waiting when the table disappears", async () => {
    const { session, seen, xmage } = setup();
    await session.start();
    xmage.showLobby(["t0", "t1"]);
    expect(seen.failed).toEqual([]);
    xmage.showLobby(["t0"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.failed).toHaveLength(1);
    expect(seen.faults).toEqual([]);
    expect(xmage.actions()).toContain("leaveTable");
  });

  it("frees the seat when the player leaves while logging in", async () => {
    const { session, seen, xmage } = setup();
    const starting = session.start();
    const leaving = session.leave();
    await Promise.all([starting, leaving]);
    expect(xmage.actions()).not.toContain("joinTable");
    expect(xmage.closed).toBe(true);
    expect(seen.failed).toEqual([]);
  });

  it("frees the seat when the player leaves while the join is in flight", async () => {
    const { session, xmage } = setup();
    let answer: () => void = () => undefined;
    const original = xmage.request.bind(xmage);
    xmage.request = async (action, args) => {
      if (action === "joinTable") await new Promise<void>((resolve) => (answer = resolve));
      return original(action, args);
    };
    const starting = session.start();
    await vi.advanceTimersByTimeAsync(0);
    const leaving = session.leave();
    answer();
    await Promise.all([starting, leaving]);
    expect(xmage.actions()).toEqual(["validateDeck", "joinTable", "leaveTable", "disconnect"]);
  });
});

describe("SeatSession: playing", () => {
  it("joins the game when the owner starts and no longer times out", async () => {
    const { seen, xmage } = await playing();
    expect(xmage.argsOf("joinGame")).toEqual([{ gameId: "g1" }]);
    xmage.showLobby([]);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(seen.failed).toEqual([]);
  });

  it("tells the player when the owner removes the table during the game", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("GAME_OVER", {});
    await vi.advanceTimersByTimeAsync(9_999);
    expect(seen.failed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.failed).toEqual(["Bob closed the table"]);
    expect(seen.faults).toEqual([]);
  });

  it("waits for the next game once a finished game has its result", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("GAME_OVER", {});
    xmage.emit("END_GAME_INFO", { won: true, gameInfo: "You won the game", matchView: {} });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen.failed).toEqual([]);
  });

  it("names players by seat in views and prompts, with the owner second", async () => {
    const { seen, xmage } = await playing();
    xmage.emit(priority.method, priority.data);
    expect(seen.states).toHaveLength(1);
    expect(seen.prompts[0].decidingPlayerId).toBe("player-0");
    expect(seen.states[0].players.find((player) => player.isHuman)?.id).toBe("player-0");
    const sent = JSON.stringify([seen.states, seen.prompts]);
    expect(sent).toContain("player-1");
    expect(sent).not.toContain(me);
    expect(sent).not.toContain(rival);
  });

  it("answers XMage in its own terms", async () => {
    const { session, seen, xmage } = await playing();
    xmage.emit("GAME_TARGET", {
      gameView: priority.data.gameView,
      message: "Select a player",
      targets: [me, rival],
      flag: true,
    });
    const input = seen.prompts[0].input;
    expect(input.type).toBe("chooseBoardTargets");
    await session.respond(1, {
      type: "chooseBoardTargets",
      output: { type: "boardTargets", chosen: [{ kind: "player", id: "player-1" }] },
    } as unknown as PromptOutput);
    expect(JSON.stringify(xmage.calls[xmage.calls.length - 1])).toContain(rival);
  });

  it("asks again when the answer does not fit the question", async () => {
    const { session, seen, xmage } = await playing();
    xmage.emit(priority.method, priority.data);
    const sent = xmage.calls.length;
    await session.respond(1, {
      type: "chooseBoolean",
      output: { type: "decision", value: true },
    } as unknown as PromptOutput);
    expect(xmage.calls).toHaveLength(sent);
    expect(seen.prompts).toHaveLength(2);
    expect(seen.prompts[1]).toEqual(seen.prompts[0]);
  });

  it("concedes in the current game", async () => {
    const { session, xmage } = await playing();
    await session.concede();
    expect(xmage.argsOf("sendPlayerAction")).toEqual([{ gameId: "g1", action: "CONCEDE" }]);
  });

  it("turns down a rollback request so the rival is not left waiting", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("USER_REQUEST_DIALOG", {
      message: "Allow rollback 1 turn?",
      relatedUserId: "u9",
      button1Text: "Accept",
      button1Action: "ADD_PERMISSION_TO_ROLLBACK_TURN",
      button2Text: "Deny",
      button2Action: "DENY_PERMISSION_TO_ROLLBACK_TURN",
    });
    expect(xmage.argsOf("sendPlayerAction")).toEqual([
      { gameId: "g1", action: "DENY_PERMISSION_TO_ROLLBACK_TURN", data: "u9" },
    ]);
    expect(seen.prompts).toEqual([]);
  });

  it("keeps the deck and goes on after a game of a longer match", async () => {
    const { seen, xmage } = await playing();
    xmage.emit(priority.method, priority.data);
    xmage.emit("GAME_OVER", { message: "Player Bob is the winner" });
    xmage.emit("END_GAME_INFO", {
      won: false,
      gameInfo: "You lost the game on turn 4.",
      matchInfo: "You need 2 more wins to win the match.",
      matchView: { endTime: null },
    });
    xmage.emit("SIDEBOARD", { currentTableId: "t1", time: 179 });
    expect(xmage.argsOf("submitDeck")).toEqual([
      { tableId: "t1", deck: xmage.argsOf("joinTable")[0].deck },
    ]);
    xmage.emit("START_GAME", { gameId: "g2" }, "g2");
    xmage.emit(priority.method, priority.data, "g2");
    expect(xmage.argsOf("joinGame")).toEqual([{ gameId: "g1" }, { gameId: "g2" }]);
    expect(seen.ended).toEqual([]);
    expect(seen.prompts.map((prompt) => prompt.promptId)).toEqual(["1", "2"]);
  });

  const nextGamePending = {
    won: false,
    gameInfo: "You lost the game on turn 4.",
    matchInfo: "You need 2 more wins to win the match.",
    matchView: { endTime: null },
  };
  const rivalQuit = ["Match info", "Match [Friday] is over. Your opponent has quit the match."];

  it("wins the match when the opponent quits between games", async () => {
    const { seen, xmage } = await playing();
    xmage.emit(priority.method, priority.data);
    xmage.emit("END_GAME_INFO", nextGamePending);
    xmage.emit("SHOW_USERMESSAGE", rivalQuit as unknown as Record<string, unknown>);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.ended).toEqual([expect.objectContaining({ winner_slot: "player-0" })]);
    expect(seen.states[seen.states.length - 1].winnerId).toBe("player-0");
    expect(xmage.closed).toBe(true);
  });

  it("does not take that message for the end while a game is on", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("SHOW_USERMESSAGE", rivalQuit as unknown as Record<string, unknown>);
    expect(seen.ended).toEqual([]);
  });

  it("stops waiting for a next game that never starts", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("END_GAME_INFO", nextGamePending);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(seen.failed).toEqual(["The next game of the match did not start"]);
    expect(seen.faults).toEqual(seen.failed);
  });

  it("does not stop a next game that started", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("END_GAME_INFO", nextGamePending);
    xmage.emit("START_GAME", { gameId: "g2" }, "g2");
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(seen.failed).toEqual([]);
  });

  it("does not count a conceded game as conceding the match", async () => {
    const { session, seen, xmage } = await playing();
    await session.concede();
    xmage.emit("END_GAME_INFO", nextGamePending);
    xmage.emit("START_GAME", { gameId: "g2" }, "g2");
    xmage.emit("END_GAME_INFO", matchOver(true, "You won the game on turn 9."));
    expect(seen.ended[0]).not.toHaveProperty("conceded_slots");
  });

  it("does not report a concession when the opponent then quits", async () => {
    const { session, seen, xmage } = await playing();
    await session.concede();
    xmage.emit("END_GAME_INFO", nextGamePending);
    xmage.emit("SHOW_USERMESSAGE", rivalQuit as unknown as Record<string, unknown>);
    expect(seen.ended[0]).not.toHaveProperty("conceded_slots");
  });

  it("passes on what XMage tells the player", async () => {
    const { seen, xmage } = await playing();
    xmage.emit("GAME_INFORM_PERSONAL", { message: "You can't <b>block</b> this creature" });
    expect(seen.notices).toEqual(["You can't block this creature"]);
    expect(seen.prompts).toEqual([]);
  });

  it("ends only this game when an event cannot be understood", async () => {
    const { seen, xmage } = await playing();
    expect(() => xmage.emit("GAME_UPDATE", { gameView: { players: null } })).not.toThrow();
    expect(seen.failed).toHaveLength(1);
  });

  it.each([
    [true, "You won the game on turn 9.", "player-0"],
    [false, "You lost the game on turn 9.", "player-1"],
    [false, "Game is a draw on Turn 9.", undefined],
  ])("reports the end of the match (won: %s, %s)", async (won, gameInfo, winner) => {
    const { session, seen, xmage } = await playing();
    xmage.emit(priority.method, priority.data);
    xmage.emit("END_GAME_INFO", matchOver(won, gameInfo));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.ended).toHaveLength(1);
    expect(seen.ended[0]).toMatchObject({ game_over: true });
    expect(seen.ended[0].winner_slot).toBe(winner);
    const last = seen.states[seen.states.length - 1];
    expect(last.gameOver).toBe(true);
    expect(last.winnerId ?? undefined).toBe(winner);
    await session.leave();
    expect(xmage.actions()).not.toContain("quitMatch");
    expect(xmage.actions().filter((action) => action === "disconnect")).toHaveLength(1);
  });

  it("quits the match when the player leaves mid-game, once", async () => {
    const { session, seen, xmage } = await playing();
    await Promise.all([session.leave(), session.leave()]);
    expect(xmage.actions().slice(-2)).toEqual(["quitMatch", "disconnect"]);
    expect(xmage.argsOf("quitMatch")).toEqual([{ gameId: "g1" }]);
    expect(xmage.closed).toBe(true);
    expect(seen.ended).toEqual([]);
    expect(seen.failed).toEqual([]);
  });

  it("closes even when XMage does not answer", async () => {
    const { session, xmage } = await playing();
    xmage.request = () => new Promise(() => undefined);
    const leaving = session.leave();
    await vi.advanceTimersByTimeAsync(20_000);
    await leaving;
    expect(xmage.closed).toBe(true);
  });

  it.each([
    ["the server link fails", (xmage: FakeXmage) => xmage.link("failed")],
    ["the proxy socket drops", (xmage: FakeXmage) => xmage.dropSocket()],
    [
      "XMage reports a game error",
      (xmage: FakeXmage) => xmage.emit("GAME_ERROR", { message: "boom" }),
    ],
  ])("fails once when %s", async (_reason, breakIt) => {
    const { seen, xmage } = await playing();
    breakIt(xmage);
    breakIt(xmage);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen.failed).toHaveLength(1);
    expect(seen.faults).toEqual(seen.failed);
    expect(seen.ended).toEqual([]);
  });

  it("survives a link that is lost for a moment", async () => {
    const { seen, xmage } = await playing();
    xmage.link("lost");
    expect(seen.failed).toEqual([]);
  });
});

describe("SeatSession: after a dropped relay connection", () => {
  it("repeats the open prompt under its own number, and nothing once it is answered", async () => {
    const { session, seen, xmage } = await playing();
    xmage.emit("GAME_ASK", { message: "Pay 2 life?", options: {} });
    const [prompt] = seen.prompts;
    session.resend();
    expect(seen.prompts).toEqual([prompt, prompt]);
    await session.respond(Number(prompt.promptId), {
      type: "chooseBoolean",
      output: { type: "decision", value: false },
    });
    session.resend();
    expect(prompt.input.type).toBe("chooseBoolean");
    expect(seen.prompts).toHaveLength(2);
  });
});
