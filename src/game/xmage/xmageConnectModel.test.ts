import { describe, expect, it } from "vitest";
import { XmageError } from "./xmageConnection";
import { describeConnectError, joinableTables, validateLogin } from "./xmageConnectModel";

const valid = {
  proxyUrl: "wss://proxy.example/xmage",
  host: "beta.xmage.today",
  port: 17171,
  username: "player1",
};

describe("validateLogin", () => {
  it("accepts a complete login", () => {
    expect(validateLogin(valid, "https:")).toBeNull();
  });

  it("rejects a 15-character username before any socket is opened", () => {
    expect(validateLogin({ ...valid, username: "fifteen-chars-x" }, "https:")).toMatch(/14/);
  });

  it("accepts a 14-character username", () => {
    expect(validateLogin({ ...valid, username: "fourteen-chars" }, "https:")).toBeNull();
  });

  it("rejects an empty username, host or a bad port", () => {
    expect(validateLogin({ ...valid, username: " " }, "https:")).not.toBeNull();
    expect(validateLogin({ ...valid, host: "" }, "https:")).not.toBeNull();
    expect(validateLogin({ ...valid, port: 0 }, "https:")).not.toBeNull();
    expect(validateLogin({ ...valid, port: 70000 }, "https:")).not.toBeNull();
  });

  it("requires a websocket proxy url", () => {
    expect(validateLogin({ ...valid, proxyUrl: "https://proxy.example" }, "https:")).not.toBeNull();
  });

  it("an HTTPS page cannot use a plain ws proxy except on localhost", () => {
    expect(validateLogin({ ...valid, proxyUrl: "ws://proxy.example" }, "https:")).toMatch(/wss/);
    expect(validateLogin({ ...valid, proxyUrl: "ws://127.0.0.1:8787" }, "https:")).toBeNull();
    expect(validateLogin({ ...valid, proxyUrl: "ws://proxy.example" }, "http:")).toBeNull();
  });
});

describe("describeConnectError", () => {
  it("explains VERSION_MISMATCH in plain words and keeps the server's detail", () => {
    const message = describeConnectError(
      new XmageError("VERSION_MISMATCH", "Your version 1.4.62 / Server version 1.4.63"),
    );
    expect(message).toContain("different release");
    expect(message).toContain("Server version 1.4.63");
    expect(message).not.toContain("VERSION_MISMATCH");
  });

  it("explains an unreachable proxy and a warming proxy", () => {
    expect(
      describeConnectError(
        new XmageError("PROXY_UNREACHABLE", "Cannot reach the proxy at wss://x"),
      ),
    ).toContain("Cannot reach");
    expect(describeConnectError(new XmageError("WARMING_UP"))).toMatch(/starting/i);
  });

  it("explains a wrong table password", () => {
    expect(describeConnectError(new XmageError("PASSWORD", "wrong password"))).toMatch(/password/i);
    expect(describeConnectError(new XmageError("PASSWORD", "wrong password"))).toMatch(/table/i);
  });

  it("falls back to the message for anything else", () => {
    expect(describeConnectError(new XmageError("ERROR", "Wrong password"))).toBe("Wrong password");
    expect(describeConnectError(new Error("boom"))).toBe("boom");
    expect(describeConnectError("odd")).toBe("Connection failed");
  });
});

function table(overrides: Record<string, unknown> = {}) {
  return {
    tableId: "t1",
    tableName: "b3",
    controllerName: "Lapi",
    gameType: "Commander Free For All",
    deckType: "Commander",
    tableState: "WAITING",
    seatsInfo: "1/4",
    isTournament: false,
    limited: false,
    passworded: false,
    seats: [{ playerName: "Lapi" }, { playerName: "" }, { playerName: "" }, { playerName: "" }],
    ...overrides,
  };
}

describe("joinableTables", () => {
  it("keeps a waiting table with a free seat and describes it", () => {
    expect(joinableTables([table()])).toEqual([
      {
        tableId: "t1",
        name: "b3",
        host: "Lapi",
        gameType: "Commander Free For All",
        deckType: "Commander",
        seats: "1/4",
        passworded: false,
      },
    ]);
  });

  it("keeps a passworded table and marks it", () => {
    const rows = joinableTables([table({ passworded: true })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].passworded).toBe(true);
  });

  it("drops started, tournament, limited and full tables", () => {
    const full = table({ seats: [{ playerName: "a" }, { playerName: "b" }] });
    const rows = joinableTables([
      table({ tableState: "DUELING" }),
      table({ isTournament: true }),
      table({ limited: true }),
      full,
    ]);
    expect(rows).toEqual([]);
  });

  it("tolerates a missing or malformed list", () => {
    expect(joinableTables(undefined)).toEqual([]);
    expect(joinableTables("nope" as never)).toEqual([]);
  });
});
