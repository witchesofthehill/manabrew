import { describe, expect, it } from "vitest";
import { readConfig } from "./config.ts";

describe("readConfig", () => {
  it("needs only the relay", () => {
    expect(readConfig({ RELAY_URL: "wss://relay" })).toEqual({
      relayUrl: "wss://relay",
      relayPassword: "",
      proxyUrl: "ws://127.0.0.1:8787",
      xmageHost: "beta.xmage.today",
      xmagePort: 17171,
      maxRooms: 20,
      maxPlayers: 100,
    });
  });

  it("names the missing relay", () => {
    expect(() => readConfig({})).toThrow("RELAY_URL");
  });

  it.each([
    ["XMAGE_PORT", "abc"],
    ["XMAGE_PORT", "70000"],
    ["MAX_ROOMS", "0"],
    ["MAX_ROOMS", "21"],
    ["MAX_PLAYERS", "0"],
  ])("refuses %s=%s", (name, value) => {
    expect(() => readConfig({ RELAY_URL: "wss://relay", [name]: value })).toThrow(name);
  });
});
