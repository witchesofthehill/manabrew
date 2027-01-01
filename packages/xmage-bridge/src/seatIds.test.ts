import { describe, expect, it } from "vitest";
import type { PromptOutput } from "../../../src/protocol/index.ts";
import { SeatIds } from "./seatIds.ts";
import { lastViewOf } from "./xmage/testFixtures.ts";
import { projectGameView } from "./xmage/xmageProjection.ts";

const raw = lastViewOf("priority");
const [first, second] = raw.players.map((player) => player.playerId);
const view = projectGameView(raw, "g1");
const ids = new SeatIds({ [first]: "player-0", [second]: "player-1" });

describe("SeatIds", () => {
  it("leaves no XMage player id in a view", () => {
    const relayed = JSON.stringify(ids.toRelay(view));
    expect(JSON.stringify(view)).toContain(first);
    expect(relayed).not.toContain(first);
    expect(relayed).not.toContain(second);
    expect(ids.toRelay(view).players.map((player) => player.id)).toEqual(["player-0", "player-1"]);
  });

  it("gets the original back", () => {
    expect(ids.toXmage(ids.toRelay(view))).toEqual(view);
    const answer = {
      type: "boardTargets",
      targets: [{ kind: "player", id: second }],
    } as unknown as PromptOutput;
    expect(ids.toRelay(answer)).toEqual({
      type: "boardTargets",
      targets: [{ kind: "player", id: "player-1" }],
    });
    expect(ids.toXmage(ids.toRelay(answer))).toEqual(answer);
  });

  it("renames object keys too", () => {
    expect(ids.toRelay({ life: { [first]: 20 } })).toEqual({ life: { "player-0": 20 } });
  });

  it("keeps card ids and text that merely contains an id", () => {
    const value = { id: "card-1", text: `Hit ${first}`, count: 2, gone: null, seen: undefined };
    expect(ids.toRelay(value)).toEqual(value);
  });

  it("does not change what it was given", () => {
    const value = { id: first };
    ids.toRelay(value);
    expect(value.id).toBe(first);
  });
});
