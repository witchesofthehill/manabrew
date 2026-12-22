import { describe, expect, it, vi } from "vitest";
import type { Deck } from "@/protocol/deck";
import type { PromptOutput } from "@/protocol";
import { XmageError, type XmageEvent, type XmageLinkState } from "./xmageConnection";
import { XmageGameApi, type XmageApiConnection } from "./XmageGameApi";
import { lastViewOf, loadCallbacks } from "./testFixtures";

class FakeConnection {
  readonly calls: Array<[string, Record<string, unknown>]> = [];
  private readonly handlers = new Set<(event: XmageEvent) => void>();
  replies: Record<string, (args: Record<string, unknown>) => unknown> = {};

  request = vi.fn(async (action: string, args: Record<string, unknown> = {}) => {
    this.calls.push([action, args]);
    const reply = this.replies[action];
    if (reply) return reply(args);
    return undefined;
  });

  onEvent(handler: (event: XmageEvent) => void) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  private readonly linkHandlers = new Set<(state: XmageLinkState) => void>();
  private readonly lobbyHandlers = new Set<(frame: { tables?: unknown[] }) => void>();

  onLink(handler: (state: XmageLinkState) => void) {
    this.linkHandlers.add(handler);
    return () => this.linkHandlers.delete(handler);
  }

  onLobby(handler: (frame: { tables?: unknown[] }) => void) {
    this.lobbyHandlers.add(handler);
    return () => this.lobbyHandlers.delete(handler);
  }

  emitLink(state: XmageLinkState) {
    for (const handler of this.linkHandlers) handler(state);
  }

  emitLobby(frame: { tables?: unknown[] }) {
    for (const handler of this.lobbyHandlers) handler(frame);
  }

  emit(event: XmageEvent) {
    for (const handler of this.handlers) handler(event);
  }

  actions() {
    return this.calls.map(([action]) => action);
  }
}

function fakeBus() {
  const emitted: Array<{ event: string; payload: unknown }> = [];
  return {
    emitted,
    on: vi.fn(() => () => undefined),
    emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
  };
}

const deck = {
  name: "Mine",
  cards: [{ identity: { id: "a", name: "Forest", setCode: "IKO", cardNumber: "272" } }],
  sideboard: [],
} as unknown as Deck;

function params() {
  return { deck, startingLife: 20, commanderName: null, opponentDecks: null };
}

function setup() {
  const conn = new FakeConnection();
  const bus = fakeBus();
  conn.replies.getPlayerTypes = () => ["HUMAN", "COMPUTER_MAD"];
  conn.replies.createTable = () => ({ tableId: "table-1" });
  conn.replies.startMatch = () => {
    queueMicrotask(() =>
      conn.emit({
        method: "START_GAME",
        objectId: "game-9",
        data: { gameId: "game-9", tableName: "t" },
      }),
    );
  };
  const api = new XmageGameApi({
    connection: conn as unknown as XmageApiConnection,
    username: "player1",
    events: bus,
  });
  return { conn, bus, api };
}

describe("XmageGameApi", () => {
  it("startGame creates the table, joins the bot and the player, starts, then joins the game, in that order", async () => {
    const { conn, api } = setup();
    await expect(api.startGame(params())).resolves.toBe("game-9");

    expect(conn.actions()).toEqual([
      "getPlayerTypes",
      "createTable",
      "joinTable",
      "joinTable",
      "startMatch",
      "joinGame",
    ]);
    expect(conn.calls[1][1]).toMatchObject({
      winsNeeded: 1,
      playerTypes: ["HUMAN", "COMPUTER_MAD"],
    });
    expect(conn.calls[2][1]).toMatchObject({ tableId: "table-1", playerType: "COMPUTER_MAD" });
    expect(conn.calls[3][1]).toMatchObject({
      tableId: "table-1",
      playerName: "player1",
      playerType: "HUMAN",
    });
    expect(conn.calls[5][1]).toEqual({ gameId: "game-9" });
  });

  it("a deck the server rejects reaches the UI as the proxy's error and removes the table", async () => {
    const { conn, api } = setup();
    conn.replies.joinTable = (args) => {
      if (args.playerType === "HUMAN")
        throw new XmageError("DECK_INVALID", "Deck has too many cards");
      return undefined;
    };
    await expect(api.startGame(params())).rejects.toMatchObject({ code: "DECK_INVALID" });
    expect(conn.actions()).toContain("removeTable");
    expect(conn.actions()).not.toContain("startMatch");
  });

  it("publishes state and prompts from game callbacks and routes the response back", async () => {
    const { conn, bus, api } = setup();
    await api.startGame(params());
    const selects = loadCallbacks("priority").opening.filter(
      (e) => e.method === "GAME_SELECT" && e.data.gameView,
    );
    conn.emit({ method: "GAME_SELECT", data: selects[0].data });

    const state = bus.emitted.find((e) => e.event === "game:state");
    const prompt = bus.emitted.find((e) => e.event === "game:prompt")?.payload as {
      promptId: string;
    };
    expect(state).toBeDefined();
    expect(prompt).toBeDefined();
    await expect(api.getPrompt()).resolves.toMatchObject({ promptId: prompt.promptId });

    const output: PromptOutput = {
      type: "chooseAction",
      output: { type: "pass", exhaustStack: false },
    };
    await api.respond({ action: output, playerSlot: null, promptId: Number(prompt.promptId) });
    expect(conn.calls.at(-1)).toEqual(["sendPlayerBoolean", { gameId: "game-9", value: false }]);
  });

  it("a GAME_OVER event publishes the outcome and stops forwarding", async () => {
    const { conn, bus, api } = setup();
    await api.startGame(params());
    const view = lastViewOf("priority", "GAME_SELECT");
    const winner = view.players[1];
    conn.emit({ method: "GAME_UPDATE", data: { gameView: view } });
    conn.emit({
      method: "GAME_OVER",
      data: { gameId: "game-9", winnerName: winner.name, message: "won" },
    });

    const states = bus.emitted
      .filter((e) => e.event === "game:state")
      .map((e) => e.payload as { gameView: { gameOver: boolean; winnerId: string | null } });
    expect(states.at(-1)?.gameView).toMatchObject({ gameOver: true, winnerId: winner.playerId });
    const prompts = bus.emitted
      .filter((e) => e.event === "game:prompt")
      .map((e) => e.payload as { input: { type: string } });
    expect(prompts.at(-1)?.input.type).toBe("gameOver");

    const before = bus.emitted.length;
    conn.emit({ method: "GAME_UPDATE", data: { gameView: view } });
    expect(bus.emitted.length).toBe(before);
  });

  it("concede sends the CONCEDE action for the running game", async () => {
    const { conn, api } = setup();
    await api.startGame(params());
    await api.sendDirective({ playerSlot: "p", directive: { type: "concede" } });
    expect(conn.calls.at(-1)).toEqual([
      "sendPlayerAction",
      { gameId: "game-9", action: "CONCEDE" },
    ]);
  });

  it("multiplayer start is not supported", async () => {
    const { api } = setup();
    await expect(
      api.startMultiplayerGame({
        playerNames: [],
        decks: [],
        commanderNames: [],
        enginePlayerIndex: 0,
        localIsHost: true,
        startingLife: 20,
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });

  it("a link that drops and comes back publishes nothing and keeps the board", async () => {
    const { conn, bus, api } = setup();
    await api.startGame(params());
    const before = bus.emitted.length;
    conn.emitLink("lost");
    conn.emitLink("retrying");
    conn.emitLink("restored");
    expect(bus.emitted.length).toBe(before);
  });

  it("a link that fails for good ends the game with a visible fatal error", async () => {
    const { conn, bus, api } = setup();
    await api.startGame(params());
    conn.emitLink("failed");
    const fatal = bus.emitted.find((e) => e.event === "game:fatal");
    expect(fatal?.payload).toEqual({
      message: expect.stringMatching(/connection to the XMage server/i),
    });
  });

  it("a GAME_ERROR event surfaces a visible fatal error", async () => {
    const { conn, bus, api } = setup();
    await api.startGame(params());
    conn.emit({ method: "GAME_ERROR", data: { message: "NullPointerException in rule engine" } });
    const fatal = bus.emitted.find((e) => e.event === "game:fatal");
    expect(fatal?.payload).toEqual({
      message: "NullPointerException in rule engine",
    });
  });

  it("START_GAME for a new match game clears lastState before new updates arrive", async () => {
    const { conn, bus, api } = setup();
    await api.startGame(params());
    const view = lastViewOf("priority", "GAME_SELECT");
    conn.emit({ method: "GAME_UPDATE", data: { gameView: view } });
    bus.emitted.length = 0;

    conn.emit({ method: "START_GAME", objectId: "game-10", data: { gameId: "game-10" } });
    conn.emit({ method: "GAME_OVER", data: { gameId: "game-10", winnerName: "" } });

    const states = bus.emitted.filter((e) => e.event === "game:state");
    expect(states).toEqual([]);
  });

  it("a server that offers no AI opponent fails before creating any table, naming the cause", async () => {
    const { conn, api } = setup();
    conn.replies.getPlayerTypes = () => ["HUMAN"];
    await expect(api.startGame(params())).rejects.toMatchObject({
      code: "NO_AI_AVAILABLE",
      message: expect.stringMatching(/no AI opponents/i),
    });
    expect(conn.actions()).toEqual(["getPlayerTypes"]);
  });

  describe("joining an open table", () => {
    const table = {
      tableId: "t-77",
      gameType: "Two Player Duel",
      deckType: "Constructed - Modern",
    };

    function joining(joinWaitMs?: number) {
      const conn = new FakeConnection();
      const bus = fakeBus();
      conn.replies.joinTable = () => {
        queueMicrotask(() =>
          conn.emit({ method: "START_GAME", objectId: "game-5", data: { gameId: "game-5" } }),
        );
      };
      const api = new XmageGameApi({
        connection: conn as unknown as XmageApiConnection,
        username: "player1",
        events: bus,
        joinWaitMs,
      });
      api.setSeating({ kind: "join", ...table });
      return { conn, bus, api };
    }

    it("sends the table password and defaults to none", async () => {
      const withPassword = joining();
      withPassword.api.setSeating({ kind: "join", ...table, password: "s3cret" });
      await withPassword.api.startGame(params());
      expect(withPassword.conn.calls[0][1]).toMatchObject({ password: "s3cret" });
      const without = joining();
      await without.api.startGame(params());
      expect(without.conn.calls[0][1]).toMatchObject({ password: "" });
    });

    it("joins the chosen table as a human and waits for its owner to start", async () => {
      const { conn, api } = joining();
      await expect(api.startGame(params())).resolves.toBe("game-5");
      expect(conn.actions()).toEqual(["joinTable", "joinGame"]);
      expect(conn.calls[0][1]).toMatchObject({
        tableId: "t-77",
        playerName: "player1",
        playerType: "HUMAN",
        deckType: "Constructed - Modern",
        gameType: "Two Player Duel",
      });
    });

    it("a rejected join (illegal deck) reaches the UI and leaves nothing to clean up", async () => {
      const { conn, api } = joining();
      conn.replies.joinTable = () => {
        throw new XmageError("DECK_INVALID", "Deck has too many cards");
      };
      await expect(api.startGame(params())).rejects.toMatchObject({ code: "DECK_INVALID" });
      expect(conn.actions()).toEqual(["joinTable"]);
    });

    it("leaves the table when the owner never starts it", async () => {
      const { conn, api } = joining(20);
      conn.replies.joinTable = () => undefined;
      await expect(api.startGame(params())).rejects.toMatchObject({ code: "START_TIMEOUT" });
      expect(conn.calls.at(-1)).toEqual(["leaveTable", { tableId: "t-77" }]);
    });

    it("ending the game while still waiting leaves the table instead of quitting a match", async () => {
      const { conn, api } = joining(600000);
      conn.replies.joinTable = () => undefined;
      const started = api.startGame(params());
      started.catch(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
      await api.endGame();
      expect(conn.actions()).toContain("leaveTable");
      expect(conn.actions()).not.toContain("quitMatch");
      await expect(started).rejects.toBeDefined();
    });
  });

  it("waiting at an open table outlasts the AI start timeout", async () => {
    const conn = new FakeConnection();
    const bus = fakeBus();
    conn.replies.joinTable = () => undefined;
    const api = new XmageGameApi({
      connection: conn as unknown as XmageApiConnection,
      username: "player1",
      events: bus,
      startTimeoutMs: 20,
    });
    api.setSeating({ kind: "join", tableId: "t-1", gameType: "g", deckType: "d" });
    const outcome = await Promise.race([
      api.startGame(params()).then(
        () => "started",
        () => "failed",
      ),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 150)),
    ]);
    expect(outcome).toBe("still waiting");
    await api.endGame();
  });

  it("fails fast with TABLE_REMOVED when a joined table disappears from lobby updates", async () => {
    const conn = new FakeConnection();
    const bus = fakeBus();
    conn.replies.joinTable = () => undefined;
    const api = new XmageGameApi({
      connection: conn as unknown as XmageApiConnection,
      username: "player1",
      events: bus,
      joinWaitMs: 60000,
    });
    api.setSeating({ kind: "join", tableId: "gone-table", gameType: "g", deckType: "d" });
    const started = api.startGame(params());
    await Promise.resolve();
    conn.emitLobby({ tables: [{ tableId: "other-table" }] });
    await expect(started).rejects.toMatchObject({ code: "TABLE_REMOVED" });
  });

  it("attaches as spectator using watchGame, ignores prompts, and calls stopWatching", async () => {
    const conn = new FakeConnection();
    const bus = fakeBus();
    const api = new XmageGameApi({
      connection: conn as unknown as XmageApiConnection,
      username: "viewer",
      events: bus,
    });
    api.setSeating({ kind: "attach", tableId: "t-1", gameId: "g-9", spectating: true });
    await api.startGame(params());
    expect(conn.calls).toContainEqual(["watchGame", { gameId: "g-9" }]);
    conn.emit({
      method: "GAME_SELECT",
      data: { gameView: lastViewOf("priority", "GAME_SELECT") },
    });
    expect(bus.emitted.some((entry) => entry.event === "game:state")).toBe(true);
    expect(bus.emitted.some((entry) => entry.event === "game:prompt")).toBe(false);
    await api.endGame();
    expect(conn.calls).toContainEqual(["stopWatching", { gameId: "g-9" }]);
  });

  it("emits sideboard and match info without ending the game until matchOver", async () => {
    const conn = new FakeConnection();
    const bus = fakeBus();
    const onSideboard = vi.fn();
    const onMatchInfo = vi.fn();
    const api = new XmageGameApi({
      connection: conn as unknown as XmageApiConnection,
      username: "player1",
      events: bus,
      onSideboard,
      onMatchInfo,
    });
    api.setSeating({ kind: "attach", tableId: "t-1", gameId: "g-1" });
    await api.startGame(params());
    conn.emit({
      method: "SIDEBOARD",
      data: {
        currentTableId: "t-1",
        time: 120,
        deck: { name: "Test", cards: {}, sideboard: {} },
      },
    });
    expect(onSideboard).toHaveBeenCalledWith(
      expect.objectContaining({ tableId: "t-1", deckName: "Test", timeLeft: 120 }),
    );
    conn.emit({
      method: "END_GAME_INFO",
      data: { won: true, wins: 1, loses: 0, matchView: {} },
    });
    expect(onMatchInfo).toHaveBeenCalledWith(
      expect.objectContaining({ won: true, wins: 1, losses: 0, matchOver: false }),
    );
    expect(bus.emitted.some((entry) => entry.event === "game:prompt")).toBe(false);
    conn.emit({
      method: "END_GAME_INFO",
      data: { won: true, wins: 2, loses: 0, matchView: { endTime: 1234 } },
    });
    expect(bus.emitted.some((entry) => entry.event === "game:prompt")).toBe(true);
  });

  it("tracks turn checkpoints, sends ROLLBACK_TURNS delta, and routes rollback USER_REQUEST_DIALOG through restoreVote", async () => {
    const conn = new FakeConnection();
    const bus = fakeBus();
    const api = new XmageGameApi({
      connection: conn as unknown as XmageApiConnection,
      username: "player1",
      events: bus,
    });
    api.setSeating({ kind: "attach", tableId: "t-1", gameId: "g-1" });
    await api.startGame(params());
    const base = lastViewOf("priority", "GAME_SELECT");
    conn.emit({ method: "GAME_UPDATE", data: { gameView: { ...base, turn: 1 } } });
    conn.emit({ method: "GAME_UPDATE", data: { gameView: { ...base, turn: 3 } } });
    const latest = bus.emitted.filter((e) => e.event === "game:state").at(-1)?.payload as {
      gameView: {
        checkpoints: Array<{ checkpointId: number; turn: number }>;
        restoreVote: unknown;
      };
    };
    expect(latest.gameView.checkpoints.map((cp) => cp.turn)).toEqual([1, 3]);

    await api.sendDirective({
      playerSlot: "player-0",
      directive: { type: "requestRestore", checkpointId: 1 },
    });
    expect(conn.calls).toContainEqual([
      "sendPlayerAction",
      { gameId: "g-1", action: "ROLLBACK_TURNS", data: 2 },
    ]);

    const opponent = base.players.find((p) => !p.controlled)!;
    conn.emit({
      method: "USER_REQUEST_DIALOG",
      data: {
        title: "Rollback request",
        message: "Rollback 1 turn?",
        relatedUserId: "u-opp",
        relatedUserName: opponent.name,
        button1Text: "Yes",
        button1Action: "ADD_PERMISSION_TO_ROLLBACK_TURN",
        button2Text: "No",
        button2Action: "DENY_PERMISSION_TO_ROLLBACK_TURN",
      },
    });
    const withVote = bus.emitted.filter((e) => e.event === "game:state").at(-1)?.payload as {
      gameView: { restoreVote: { voteId: number; checkpoint: { turn: number } } | null };
    };
    expect(withVote.gameView.restoreVote?.checkpoint.turn).toBe(2);
    expect(bus.emitted.some((e) => e.event === "game:prompt")).toBe(false);

    await api.sendDirective({
      playerSlot: "player-0",
      directive: {
        type: "restoreVote",
        voteId: withVote.gameView.restoreVote!.voteId,
        accept: true,
      },
    });
    expect(conn.calls).toContainEqual([
      "sendPlayerAction",
      { gameId: "g-1", action: "ADD_PERMISSION_TO_ROLLBACK_TURN", data: "u-opp" },
    ]);
    const cleared = bus.emitted.filter((e) => e.event === "game:state").at(-1)?.payload as {
      gameView: { restoreVote: unknown };
    };
    expect(cleared.gameView.restoreVote).toBeNull();
  });

  it("exposes hand-permission actions", async () => {
    const conn = new FakeConnection();
    const bus = fakeBus();
    const api = new XmageGameApi({
      connection: conn as unknown as XmageApiConnection,
      username: "player1",
      events: bus,
    });
    api.setSeating({ kind: "attach", tableId: "t-1", gameId: "g-1" });
    await api.startGame(params());
    await api.requestHandPermission("p-2");
    await api.setHandPermissionAllowed(false);
    await api.revokeHandPermissions();
    expect(conn.calls).toContainEqual([
      "sendPlayerAction",
      { gameId: "g-1", action: "REQUEST_PERMISSION_TO_SEE_HAND_CARDS", data: "p-2" },
    ]);
    expect(conn.calls).toContainEqual([
      "sendPlayerAction",
      { gameId: "g-1", action: "PERMISSION_REQUESTS_ALLOWED_OFF", data: null },
    ]);
    expect(conn.calls).toContainEqual([
      "sendPlayerAction",
      { gameId: "g-1", action: "REVOKE_PERMISSIONS_TO_SEE_HAND_CARDS", data: null },
    ]);
  });
});
