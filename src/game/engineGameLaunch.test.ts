import { describe, expect, it } from "vitest";
import { buildEngineGameRouteState } from "@/game/engineGameLaunch";
import type { RoomInfo } from "@/types/server";

const ROOM = {
  room_id: "room",
  host: "xmage",
  engine: "Forge",
  format: "Pauper",
  players: [{ username: "Ana", ready: true, connected: true }],
  external_seats: [{ seat_index: 1, name: "Bob" }],
} as unknown as RoomInfo;

describe("buildEngineGameRouteState", () => {
  it("launches a game against a player seated outside the relay", () => {
    const { state } = buildEngineGameRouteState("Ana", ROOM, ["Ana", "Bob"], [], 20);
    expect(state).toMatchObject({
      spectator: false,
      myPlayerSlot: "player-0",
      playerOrder: ["Ana", "Bob"],
      externalPlayers: ["Bob"],
    });
  });

  it("still rejects a player nobody seated", () => {
    const { error } = buildEngineGameRouteState("Ana", ROOM, ["Ana", "Eve"], [], 20);
    expect(error).toBe("Server player order does not match the current room.");
  });
});
