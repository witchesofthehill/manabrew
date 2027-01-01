import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { eligibleTables } from "./tables.ts";

interface RawSeat {
  playerName: string;
  playerType: string;
}
interface RawTable extends Record<string, unknown> {
  tableId: string;
  tableName: string;
  createTime: number;
  seats: RawSeat[];
}

const recorded = JSON.parse(
  readFileSync(new URL("./__fixtures__/lobby.json", import.meta.url), "utf8"),
) as { tables: RawTable[] };
const plain = recorded.tables.find((table) => table.tableName === "T mbPlain") as RawTable;
const options = { limit: 20, ownNames: new Set<string>() };
const pick = (...tables: unknown[]) => eligibleTables(tables, options);

describe("eligibleTables", () => {
  it("lists only the plain duel of a recorded lobby", () => {
    expect(eligibleTables(recorded.tables, options)).toEqual([
      {
        tableId: plain.tableId,
        name: "T mbPlain",
        owner: "mbPlain",
        ownerSeat: 0,
        gameType: "Two Player Duel",
        deckType: "Constructed - Modern",
        format: "Modern",
      },
    ]);
  });

  it("finds the owner in the second seat", () => {
    expect(pick({ ...plain, seats: [...plain.seats].reverse() })[0].ownerSeat).toBe(1);
  });

  it.each([
    ["passworded", { passworded: true }],
    ["a tournament", { isTournament: true }],
    ["limited", { limited: true }],
    ["already playing", { tableState: "DUELING" }],
    ["full", { seats: [plain.seats[0], plain.seats[0]] }],
    ["empty", { seats: [plain.seats[1], plain.seats[1]] }],
    ["for three players", { seats: [...plain.seats, plain.seats[1]] }],
    ["another game type", { gameType: "Commander Two Player Duel" }],
    ["a deck type Manabrew does not have", { deckType: "Constructed - Freeform" }],
    [
      "free only for a computer",
      { seats: [plain.seats[0], { playerName: "", playerType: "SIM" }] },
    ],
  ])("drops a table that is %s", (_reason, change) => {
    expect(pick({ ...plain, ...change })).toEqual([]);
  });

  it("drops a table opened by one of our own players", () => {
    expect(eligibleTables([plain], { limit: 20, ownNames: new Set(["mbPlain"]) })).toEqual([]);
  });

  it.each(["Standard", "Pioneer", "Modern", "Legacy", "Vintage", "Pauper", "Premodern"])(
    "maps the %s deck type",
    (format) => {
      expect(pick({ ...plain, deckType: `Constructed - ${format}` })[0].format).toBe(format);
    },
  );

  it("keeps the oldest tables when there are too many", () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      ...plain,
      tableId: `t${index}`,
      createTime: 1000 - index,
    }));
    const kept = eligibleTables(many, options).map((table) => table.tableId);
    expect(kept).toHaveLength(20);
    expect(kept[0]).toBe("t24");
    expect(kept).not.toContain("t0");
  });

  it("ignores entries that are not tables", () => {
    expect(pick(null, 3, {}, plain)).toHaveLength(1);
  });
});
