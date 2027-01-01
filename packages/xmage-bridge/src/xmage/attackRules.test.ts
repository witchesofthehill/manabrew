import { describe, expect, it } from "vitest";
import { AttackRules } from "./attackRules.ts";
import type { XmageGameView } from "./xmageProjection.ts";

const ALL = ["ana", "bob", "cat", "dan"];

function table({ active = "ana", left = [] as string[], turn = 1, attacks = [] as string[] } = {}) {
  return {
    turn,
    activePlayerId: active,
    players: ALL.map((playerId) => ({
      playerId,
      name: playerId,
      hasLeft: left.includes(playerId),
      battlefield: {
        [`${playerId}-pw`]: { cardTypes: ["PLANESWALKER"] },
        [`${playerId}-battle`]: { cardTypes: ["BATTLE"] },
      },
    })),
    combat: attacks.map((defenderId) => ({ defenderId, attackers: { x: {} }, blockers: {} })),
  } as unknown as XmageGameView;
}
const TARGETS = ["bob", "bob-pw", "bob-battle", "cat", "dan", "dan-battle"];

describe("AttackRules", () => {
  it("allows everything until XMage redirects an attack", () => {
    expect(new AttackRules().targetsOf(table(), "bear", TARGETS)).toEqual(TARGETS);
  });

  it("learns the side and keeps battles and planeswalkers of that neighbour", () => {
    const rules = new AttackRules();
    rules.limit(table(), "bear", ["bob"]);
    expect(rules.targetsOf(table(), "bear", TARGETS)).toEqual(["bob"]);
    const later = table({ turn: 5 });
    rules.observe(later);
    expect(rules.targetsOf(later, "bear", TARGETS)).toEqual([
      "bob",
      "bob-pw",
      "bob-battle",
      "dan-battle",
    ]);
  });

  it("moves on to the next player when the neighbour is out", () => {
    const rules = new AttackRules();
    rules.limit(table(), "bear", ["dan"]);
    const later = table({ turn: 5, left: ["dan"] });
    rules.observe(later);
    expect(rules.targetsOf(later, "bear", ["bob", "cat"])).toEqual(["cat"]);
  });

  it("limits one creature for the turn when a card names several players", () => {
    const rules = new AttackRules();
    rules.limit(table(), "goaded", ["bob", "cat"]);
    expect(rules.targetsOf(table(), "goaded", TARGETS)).toEqual(["bob", "cat"]);
    expect(rules.targetsOf(table(), "bear", TARGETS)).toEqual(TARGETS);
    rules.observe(table({ turn: 2 }));
    expect(rules.targetsOf(table({ turn: 2 }), "goaded", TARGETS)).toEqual(TARGETS);
  });

  it("does not take a limited creature for a table rule once anyone attacked elsewhere", () => {
    const rules = new AttackRules();
    rules.limit(table(), "goaded", ["bob"]);
    rules.observe(table({ turn: 2, active: "bob", attacks: ["ana"] }));
    expect(rules.targetsOf(table({ turn: 5 }), "bear", TARGETS)).toEqual(TARGETS);
    rules.limit(table({ turn: 5 }), "goaded", ["bob"]);
    expect(rules.targetsOf(table({ turn: 5 }), "bear", TARGETS)).toEqual(TARGETS);
  });

  it("never leaves a creature without a target", () => {
    const rules = new AttackRules();
    rules.limit(table(), "bear", ["gone"]);
    expect(rules.targetsOf(table(), "bear", TARGETS)).toEqual(TARGETS);
  });
});
