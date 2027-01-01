import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameViewDto, Prompt } from "../../../src/protocol/index.ts";
import { FakeRelaySocket } from "./relay/fakeRelay.ts";
import { RelayClient } from "./relay/relayClient.ts";
import type { SeatSessionOptions } from "./seatSession.ts";
import { type RoomSession, TableRoom } from "./tableRoom.ts";
import type { OpenTable } from "./tables.ts";

const TABLE: OpenTable = {
  tableId: "3e4f50f6-f650-49d7-9eca-0d8c77ded11e",
  name: "Fun modern",
  owner: "Bob",
  size: 2,
  seats: [{ seat_index: 1, name: "Bob" }],
  gameType: "Two Player Duel",
  deckType: "Constructed - Modern",
  format: "Modern",
};
const DECK = { name: "Elves", cards: [], sideboard: [] };

class FakeSession implements RoomSession {
  readonly options: SeatSessionOptions;
  log: unknown[] = [];
  constructor(options: SeatSessionOptions) {
    this.options = options;
  }
  async start() {
    this.log.push("start");
  }
  async respond(promptId: number, action: unknown) {
    this.log.push(["respond", promptId, action]);
  }
  async concede() {
    this.log.push("concede");
  }
  async leave() {
    this.log.push("leave");
  }
  resend() {
    this.log.push("resend");
  }
}

function setup(table = TABLE) {
  const socket = new FakeRelaySocket();
  const sockets = [socket];
  const memory = { reconnected: false };
  const sessions: FakeSession[] = [];
  const closed = vi.fn();
  const room = new TableRoom(table, {
    relayPassword: "forge",
    proxyUrl: "ws://proxy",
    host: "beta.xmage.today",
    port: 17171,
    createRelay: () => {
      let opened = 0;
      return new RelayClient("ws://relay", "Xmage", () => {
        sockets[opened] ??= Object.assign(new FakeRelaySocket(), memory);
        return sockets[opened++] as unknown as WebSocket;
      });
    },
    createSession: (options) => {
      const session = new FakeSession(options);
      sessions.push(session);
      return session;
    },
    onClosed: closed,
  });
  return { socket, sockets, memory, sessions, closed, room };
}

async function started() {
  const context = setup();
  await context.room.open();
  context.socket.push({ type: "PlayerJoined", room_id: "room-1", username: "Ana" });
  context.socket.push({
    type: "GameStarted",
    room_id: "room-1",
    game_id: "g1",
    player_order: ["Ana", "Bob"],
    player_decks: [{ username: "Ana", deck_name: "Elves", deck: DECK }],
  });
  await vi.advanceTimersByTimeAsync(0);
  return { ...context, session: context.sessions[0] };
}

const envelope = (from: string, state: object) => ({
  type: "StateUpdate",
  from_player: from,
  state,
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("TableRoom", () => {
  it("publishes the table with its owner as an external seat", async () => {
    const { socket, room } = setup();
    await room.open();
    expect(socket.ofType("CreateRoom")[0]).toMatchObject({
      room_name: "Fun modern",
      format: "Modern",
      max_players: 2,
      hosted_by: "XMage, beta.xmage.today",
    });
    expect(socket.ofType("SetExternalSeats")).toEqual([
      { type: "SetExternalSeats", seats: [{ seat_index: 1, name: "Bob" }] },
    ]);
    expect(room.busy).toBe(false);
  });

  it("closes when the relay resets it after a visitor left", async () => {
    const { socket, room, closed } = setup();
    await room.open();
    const update = (info: object) =>
      socket.push({
        type: "RoomUpdate",
        room: { room_id: "room-1", status: "Lobby", players: [], ...info },
      });
    update({ format: "Modern", max_players: 2 });
    update({ format: "Any", max_players: 4, players: [{ username: "Ana" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).not.toHaveBeenCalled();
    update({ format: "Any", max_players: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("closes only this room when the relay sends something unreadable", async () => {
    const { socket, room, closed } = setup();
    await room.open();
    expect(() => socket.push({ type: "RoomUpdate" })).not.toThrow();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  });

  it("leaves starting the game to the player", async () => {
    const { socket, room } = setup();
    await room.open();
    const players = [
      { username: "Ana", connected: true, ready: true, selected_deck_name: "Elves" },
    ];
    socket.push({
      type: "RoomUpdate",
      room: { room_id: "room-1", status: "Lobby", format: "Modern", max_players: 2, players },
    });
    expect(socket.ofType("StartGame")).toEqual([]);
  });

  it("uses a new relay name each time", async () => {
    const first = setup();
    const second = setup();
    await Promise.all([first.room.open(), second.room.open()]);
    const name = (socket: FakeRelaySocket) => socket.ofType("Authenticate")[0].username as string;
    expect(name(first.socket)).toMatch(/^xmage-[0-9a-f]{8}$/);
    expect(name(first.socket)).not.toBe(name(second.socket));
  });

  it("sits the player down with their deck when the game starts", async () => {
    const { session, room, socket } = await started();
    expect(session.log).toEqual(["start"]);
    expect(session.options).toMatchObject({
      username: "Ana",
      slot: 0,
      deck: DECK,
      table: TABLE,
      proxyUrl: "ws://proxy",
      host: "beta.xmage.today",
      port: 17171,
      startTimeoutMs: 300_000,
    });
    expect(room.busy).toBe(true);
    expect(socket.ofType("SendChat")[0].text).toContain("Bob");
  });

  it("sends the game only to that player", async () => {
    const { session, socket } = await started();
    session.options.events.state({ turn: 1 } as GameViewDto);
    session.options.events.prompt({ promptId: "1" } as Prompt);
    const sent = socket.ofType("BroadcastState");
    expect(sent).toHaveLength(2);
    expect(sent.every((frame) => frame.target_player === "Ana")).toBe(true);
  });

  it("passes on answers and concessions", async () => {
    const { session, socket } = await started();
    const action = { type: "chooseBoolean" };
    socket.push(envelope("Ana", { kind: "response", fromPlayer: "player-0", promptId: 4, action }));
    socket.push(
      envelope("Ana", {
        kind: "directive",
        fromPlayer: "player-0",
        directive: { type: "concede" },
      }),
    );
    expect(session.log).toEqual(["start", ["respond", 4, action], "concede"]);
  });

  it("ignores envelopes that are not the seated player's", async () => {
    const { session, socket } = await started();
    const response = { kind: "response", promptId: 4, action: {} };
    socket.push(envelope("Eve", { ...response, fromPlayer: "player-0" }));
    socket.push(envelope("Ana", { ...response, fromPlayer: "player-1" }));
    socket.push(envelope("Ana", { kind: "log", fromPlayer: "player-0", entry: {} }));
    expect(session.log).toEqual(["start"]);
  });

  it("explains a failure and stays until the player has read it", async () => {
    const { session, socket, room, closed } = await started();
    session.options.events.failed("Bob closed the table", true);
    expect(socket.ofType("BroadcastState")).toEqual([
      {
        type: "BroadcastState",
        target_player: "Ana",
        state: { kind: "fatal", message: "Bob closed the table", expected: true },
      },
    ]);
    expect(room.busy).toBe(true);
    socket.push({ type: "PlayerLeft", room_id: "room-1", username: "Ana" });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("reports a fault as one", async () => {
    const { session, socket } = await started();
    session.options.events.failed("XMage stopped the game because of an error", false);
    expect(socket.ofType("BroadcastState")[0].state).toEqual({
      kind: "fatal",
      message: "XMage stopped the game because of an error",
      expected: false,
    });
  });

  it("does not announce the seat when the join already failed", async () => {
    const context = setup();
    await context.room.open();
    context.socket.push({
      type: "GameStarted",
      room_id: "room-1",
      game_id: "g1",
      player_order: ["Ana", "Bob"],
      player_decks: [{ username: "Ana", deck_name: "Elves", deck: DECK }],
    });
    context.sessions[0].options.events.failed("Illegal deck", true);
    await vi.advanceTimersByTimeAsync(0);
    expect(context.socket.ofType("SendChat")).toEqual([]);
  });

  it("reports the outcome and closes once the player leaves", async () => {
    const { session, socket, room, closed } = await started();
    session.options.events.ended({ game_over: true, winner_slot: "player-0" });
    expect(socket.sent.slice(-2).map((frame) => frame.type)).toEqual([
      "ReportGameOutcome",
      "FinishGame",
    ]);
    expect(room.busy).toBe(true);
    expect(closed).not.toHaveBeenCalled();
    socket.push({ type: "PlayerLeft", room_id: "room-1", username: "Ana" });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("closes a finished room by itself after a while", async () => {
    const { session, closed } = await started();
    session.options.events.ended({ game_over: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the player leaves", { type: "PlayerLeft", room_id: "room-1", username: "Ana" }],
    ["the relay aborts the game", { type: "GameAborted", room_id: "room-1" }],
  ])("frees the XMage seat and closes when %s", async (_reason, frame) => {
    const { session, socket, closed } = await started();
    socket.push(frame);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.log).toEqual(["start", "leave"]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("keeps the game when the relay socket drops, and sends what it missed", async () => {
    const { session, socket, sockets, memory, closed } = await started();
    memory.reconnected = true;
    socket.close();
    session.options.events.state({ turn: 7 } as GameViewDto);
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets[1].sent.map(({ type }) => type)).toEqual(["Authenticate", "BroadcastState"]);
    expect(sockets[1].sent[0].username).toBe(socket.sent[0].username);
    const answer = { kind: "response", fromPlayer: "player-0", promptId: 4, action: {} };
    sockets[1].push(envelope("Ana", answer));
    expect(session.log).toEqual(["start", "resend", ["respond", 4, {}]]);
    expect(closed).not.toHaveBeenCalled();
  });

  it("frees the XMage seat when the relay forgot the room", async () => {
    const { session, socket, closed } = await started();
    socket.close();
    await vi.advanceTimersByTimeAsync(500);
    expect(session.log).toEqual(["start", "leave"]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("another player leaving does not matter", async () => {
    const { session, socket } = await started();
    socket.push({ type: "PlayerLeft", room_id: "room-1", username: "Eve" });
    expect(session.log).toEqual(["start"]);
  });

  it("closing waits for the XMage seat to be freed", async () => {
    const { session, room, socket, closed } = await started();
    await room.close();
    expect(session.log).toEqual(["start", "leave"]);
    expect(socket.sent.slice(-1)).toEqual([{ type: "EndGame", game_id: "g1" }]);
    expect(socket.readyState).toBe(3);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("a relay that refuses the room leaves nothing open", async () => {
    const { socket, room, closed } = setup();
    socket.features = [];
    await expect(room.open()).rejects.toMatchObject({ code: "RELAY_TOO_OLD" });
    expect(socket.readyState).toBe(3);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("TableRoom: a pod", () => {
  const POD: OpenTable = {
    ...TABLE,
    size: 4,
    seats: [
      { seat_index: 0, name: "Bob" },
      { seat_index: 1, name: "Cat" },
    ],
    gameType: "Commander Free For All",
    deckType: "Commander",
    format: "Commander",
  };
  const lobby = (players: object[], external_seats: object[] = POD.seats) => ({
    type: "RoomUpdate",
    room: {
      room_id: "room-1",
      status: "Lobby",
      format: "Commander",
      max_players: 4,
      players,
      external_seats,
    },
  });

  async function friends() {
    const context = setup(POD);
    await context.room.open();
    context.socket.push({
      type: "GameStarted",
      room_id: "room-1",
      game_id: "g1",
      player_order: ["Ana", "Eve", "Bob", "Cat"],
      player_decks: ["Ana", "Eve"].map((username) => ({
        username,
        deck_name: "Elves",
        deck: DECK,
      })),
    });
    await vi.advanceTimersByTimeAsync(0);
    return context;
  }

  it("shows everyone who sits there", async () => {
    const { socket, room } = setup(POD);
    await room.open();
    expect(socket.ofType("CreateRoom")[0]).toMatchObject({ max_players: 4, format: "Commander" });
    expect(socket.ofType("SetExternalSeats")[0].seats).toEqual(POD.seats);
  });

  it("follows people who sit down in XMage, around our own player", async () => {
    const { socket, room } = setup(POD);
    await room.open();
    socket.push(lobby([{ username: "Ana", seat_index: 2 }]));
    expect(socket.ofType("SetExternalSeats")).toHaveLength(1);
    const seats = [...POD.seats, { seat_index: 2, name: "Dan" }];
    room.update({ ...POD, seats });
    const sent = [...POD.seats, { seat_index: 3, name: "Dan" }];
    expect(socket.ofType("SetExternalSeats")[1].seats).toEqual(sent);
    socket.push(lobby([{ username: "Ana", seat_index: 2 }], sent));
    room.update({ ...POD, seats });
    expect(socket.ofType("SetExternalSeats")).toHaveLength(2);
  });

  it("leaves the seats alone once the game started", async () => {
    const { socket, room } = await friends();
    room.update({ ...POD, seats: [] });
    expect(socket.ofType("SetExternalSeats")).toHaveLength(1);
  });

  it("knows when XMage lists all of our players", async () => {
    const { sessions, room } = await friends();
    const withOurs = (...names: string[]) => ({
      ...POD,
      seats: [...POD.seats, ...names.map((name, i) => ({ seat_index: i + 2, name }))],
    });
    expect(room.allSeated(withOurs("Ana_mb"))).toBe(false);
    sessions[0].options.slots.assign("Ana_mb", 0);
    sessions[1].options.slots.assign("Eve_mb", 1);
    expect(room.allSeated(withOurs("Ana_mb"))).toBe(false);
    expect(room.allSeated(withOurs("Ana_mb", "Eve_mb"))).toBe(true);
    sessions[1].options.events.failed("no", true);
    expect(room.allSeated(withOurs("Ana_mb"))).toBe(true);
  });

  it("gives each of our players their own XMage seat, and more time to fill the table", async () => {
    const { sessions, socket } = await friends();
    expect(sessions.map(({ options }) => [options.username, options.slot])).toEqual([
      ["Ana", 0],
      ["Eve", 1],
    ]);
    expect(sessions[0].options.slots).toBe(sessions[1].options.slots);
    expect(sessions[0].options.startTimeoutMs).toBe(1_200_000);
    expect(socket.ofType("SendChat")).toHaveLength(1);
    sessions[1].options.events.state({ turn: 1 } as GameViewDto);
    expect(socket.ofType("BroadcastState")[0]).toMatchObject({
      target_player: "Eve",
      state: { forPlayer: "player-1" },
    });
    const response = { kind: "response", promptId: 4, action: {} };
    socket.push(envelope("Eve", { ...response, fromPlayer: "player-1" }));
    socket.push(envelope("Eve", { ...response, fromPlayer: "player-0" }));
    expect(sessions[0].log).toEqual(["start"]);
    expect(sessions[1].log).toEqual(["start", ["respond", 4, {}]]);
  });

  it("goes on for the others when one of ours leaves", async () => {
    const { sessions, socket, closed } = await friends();
    socket.push({ type: "PlayerLeft", room_id: "room-1", username: "Ana" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sessions[0].log).toEqual(["start", "leave"]);
    expect(sessions[1].log).toEqual(["start"]);
    expect(closed).not.toHaveBeenCalled();
    socket.push({ type: "PlayerLeft", room_id: "room-1", username: "Eve" });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("reports one outcome, after the last of ours is done", async () => {
    const { sessions, socket } = await friends();
    const ended = { game_over: true, winner_slot: "player-2" };
    sessions[0].options.events.ended({ ...ended, conceded_slots: ["player-0"] });
    expect(socket.ofType("FinishGame")).toEqual([]);
    sessions[1].options.events.ended(ended);
    expect(socket.ofType("FinishGame")).toHaveLength(1);
    expect(socket.ofType("ReportGameOutcome")).toEqual([
      {
        type: "ReportGameOutcome",
        game_id: "g1",
        outcome: { ...ended, conceded_slots: ["player-0"] },
      },
    ]);
  });
});
