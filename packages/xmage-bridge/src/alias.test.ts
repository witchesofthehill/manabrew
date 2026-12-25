import { describe, expect, it } from "vitest";
import { xmageAlias } from "./alias.ts";

describe("xmageAlias", () => {
  it.each([
    ["Ana", 0, "Ana_mb"],
    ["Ana", 1, "Ana_mb1"],
    ["Maximiliano#1234", 0, "Maximiliano_mb"],
    ["Maximiliano#1234", 2, "Maximilian_mb2"],
    ["José Luis", 0, "JoseLuis_mb"],
    ["★★★", 0, "player_mb"],
    ["", 0, "player_mb"],
  ])("%s, attempt %i, plays as %s", (username, attempt, alias) => {
    expect(xmageAlias(username, attempt)).toBe(alias);
  });

  it("never passes 14 characters or leaves XMage's alphabet", () => {
    for (const name of ["a".repeat(40), "ñandú-verde", "x"]) {
      for (let attempt = 0; attempt < 12; attempt++) {
        expect(xmageAlias(name, attempt)).toMatch(/^[A-Za-z0-9_]{3,14}$/);
      }
    }
  });
});
