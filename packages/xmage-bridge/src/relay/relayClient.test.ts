import { describe, expect, it, vi } from "vitest";
import type { EngineKind, GameViewDto, Prompt } from "../../../../src/protocol/index.ts";
import { FakeRelaySocket } from "./fakeRelay.ts";
import { RelayClient } from "./relayClient.ts";

const LOGIN = { username: "xmage-1", password: "forge" };
const VIEW = { gameId: "g1" } as unknown as GameViewDto;
const PROMPT = {
  promptId: "7",
  decidingPlayerId: "player-0",
  input: { type: "mulligan" },
} as unknown as Prompt;

function setup(engine: EngineKind = "Xmage") {
  const socket = new FakeRelaySocket();
  const client = new RelayClient("ws://relay", engine, () => socket as unknown as WebSocket);
  return { socket, client };
}

describe("RelayClient", () => {
  it("logs in as a service named by its token", async () => {
    const { socket, client } = setup();
    await client.authenticate(LOGIN);
    const [frame] = socket.ofType("Authenticate");
    expect(frame).toMatchObject({ username: "xmage-1", password: "forge", service: true });
    const { token } = frame.identity as { token: string };
    const [header, claims, signature] = token.split(".");
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    expect(decode(header)).toEqual({ alg: "none" });
    expect(decode(claims)).toMatchObject({
      handle: "xmage-1",
      iss: "manabrew-client",
      aud: "manabrew-relay",
    });
    expect(signature).toBe("");
  });

  it("a relay without external_seats is refused", async () => {
    const { socket, client } = setup();
    socket.features = [];
    await expect(client.authenticate(LOGIN)).rejects.toMatchObject({ code: "RELAY_TOO_OLD" });
  });

  it("a rejected login says why", async () => {
    const { socket, client } = setup();
    socket.reply = () => ({ type: "AuthResult", success: false, error: "bad password" });
    await expect(client.authenticate(LOGIN)).rejects.toThrow("bad password");
  });

  it("a socket lost while logging in rejects the login", async () => {
    const { socket, client } = setup();
    socket.reply = () => {
      socket.close();
      return null;
    };
    await expect(client.authenticate(LOGIN)).rejects.toMatchObject({ code: "RELAY_CLOSED" });
  });

  it("a room is hosted, unofficial and labelled", async () => {
    const { socket, client } = setup();
    await client.authenticate(LOGIN);
    const room = await client.createRoom({
      roomName: "Bob's table",
      format: "Modern",
      maxPlayers: 2,
      hostedBy: "XMage, beta.xmage.today",
    });
    expect(room).toEqual({ roomId: "room-1" });
    const [frame] = socket.ofType("CreateRoom");
    expect(frame).toMatchObject({
      room_name: "Bob's table",
      format: "Modern",
      hosted: true,
      max_players: 2,
      engine: "Xmage",
      hosted_by: "XMage, beta.xmage.today",
    });
    expect(frame).not.toHaveProperty("official_key");
  });

  it("a room is announced with the engine kind of its bridge", async () => {
    const { socket, client } = setup("Forge");
    await client.authenticate(LOGIN);
    await client.createRoom({
      roomName: "Bob's table",
      format: "Modern",
      maxPlayers: 2,
      hostedBy: "Forge Web",
    });
    expect(socket.ofType("CreateRoom")[0]).toMatchObject({ engine: "Forge" });
  });

  it("a refused room says why", async () => {
    const { socket, client } = setup();
    await client.authenticate(LOGIN);
    socket.reply = () => ({ type: "Error", code: "bad_room", message: "name taken" });
    await expect(
      client.createRoom({ roomName: "x", format: "Modern", maxPlayers: 2, hostedBy: "XMage, h" }),
    ).rejects.toThrow("name taken");
  });

  it("private envelopes are always targeted", async () => {
    const { socket, client } = setup();
    await client.authenticate(LOGIN);
    client.sendState("ana", "player-0", VIEW);
    client.sendPrompt("ana", "player-0", PROMPT);
    expect(socket.ofType("BroadcastState")).toEqual([
      {
        type: "BroadcastState",
        target_player: "ana",
        state: { kind: "state", forPlayer: "player-0", state: { gameView: { gameId: "g1" } } },
      },
      {
        type: "BroadcastState",
        target_player: "ana",
        state: {
          kind: "prompt",
          forPlayer: "player-0",
          prompt: { promptId: 7, decidingPlayerId: "player-0", input: { type: "mulligan" } },
        },
      },
    ]);
  });

  it("the outcome is reported before the game is finished", async () => {
    const { socket, client } = setup();
    await client.authenticate(LOGIN);
    client.finish("g1", { game_over: true, winner_slot: "player-0" });
    expect(socket.sent.slice(-2)).toEqual([
      {
        type: "ReportGameOutcome",
        game_id: "g1",
        outcome: { game_over: true, winner_slot: "player-0" },
      },
      { type: "FinishGame", game_id: "g1" },
    ]);
  });

  it("chat goes to the room and fits the relay's limit", async () => {
    const { socket, client } = setup();
    await client.authenticate(LOGIN);
    client.chat("x".repeat(900));
    const [frame] = socket.ofType("SendChat");
    expect(frame.scope).toBe("Room");
    expect((frame.text as string).length).toBe(500);
  });

  it("closing reports the close once and later sends are dropped", async () => {
    const { socket, client } = setup();
    const closed = vi.fn();
    client.onClose(closed);
    await client.authenticate(LOGIN);
    client.close();
    client.chat("late");
    expect(closed).toHaveBeenCalledTimes(1);
    expect(socket.ofType("SendChat")).toEqual([]);
  });
});
