import { describe, expect, it } from "vitest";
import type { PromptOutput } from "../../../src/protocol/index.ts";
import { SeatIds, SeatSlots } from "./seatIds.ts";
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

describe("SeatSlots", () => {
  const people = (...names: string[]) => names.map((name) => ({ playerId: `id-${name}`, name }));

  it("puts our players first, then the others as the relay ordered them", () => {
    const slots = new SeatSlots(2, ["Cat", "Bob"]);
    slots.assign("Ana_mb", 0);
    slots.assign("Eve_mb", 1);
    const ids = slots.idsOf(people("Bob", "Ana_mb", "Cat", "Eve_mb"));
    expect(ids.toRelay(["id-Ana_mb", "id-Eve_mb", "id-Cat", "id-Bob"])).toEqual([
      "player-0",
      "player-1",
      "player-2",
      "player-3",
    ]);
  });

  it("gives people who sat down later the free slots, and keeps them there", () => {
    const slots = new SeatSlots(1, ["Bob", "Gone"]);
    slots.assign("Ana_mb", 0);
    const first = slots.idsOf(people("Dan", "Ana_mb", "Bob", "Cat"));
    const again = slots.idsOf(people("Cat", "Bob", "Ana_mb", "Dan"));
    const all = ["id-Ana_mb", "id-Bob", "id-Dan", "id-Cat"];
    expect(first.toRelay(all)).toEqual(["player-0", "player-1", "player-2", "player-3"]);
    expect(again.toRelay(all)).toEqual(first.toRelay(all));
    expect(slots.slotOf("Cat")).toBe("player-3");
    expect(slots.slotOf("Nobody")).toBeUndefined();
  });
});
