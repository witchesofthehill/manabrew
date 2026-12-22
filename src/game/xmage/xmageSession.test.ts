import { describe, expect, it, vi } from "vitest";
import { XmageError } from "./xmageConnection";
import { XmageSessionApi, type XmageSessionDeps } from "./xmageSession";

const config = {
  proxyUrl: "ws://127.0.0.1:8787",
  host: "localhost",
  port: 17171,
  username: "player1",
};

function deps(overrides: Partial<XmageSessionDeps> = {}): XmageSessionDeps {
  const connection = {
    connect: vi.fn(async () => ({ xmageRelease: "1.4.63-V2", protocolVersion: "1" })),
    close: vi.fn(),
    request: vi.fn(),
    onEvent: vi.fn(() => () => undefined),
  };
  const game = {
    startGame: vi.fn(async () => "game-1"),
    startMultiplayerGame: vi.fn(),
    respond: vi.fn(async () => undefined),
    sendDirective: vi.fn(async () => undefined),
    sendHostDirective: vi.fn(async () => undefined),
    endGame: vi.fn(async () => undefined),
    getPrompt: vi.fn(async () => null),
  };
  return {
    createConnection: vi.fn(() => connection as never),
    createGame: vi.fn(() => game as never),
    events: { on: vi.fn(() => () => undefined), emit: vi.fn() },
    ...overrides,
  };
}

describe("XmageSessionApi", () => {
  it("starting a game before connecting fails with a clear NOT_CONNECTED error", async () => {
    const api = new XmageSessionApi(deps());
    await expect(api.startGame({} as never)).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    expect(api.isConnected()).toBe(false);
  });

  it("connect reports the XMage release and delegates the game API afterwards", async () => {
    const d = deps();
    const api = new XmageSessionApi(d);
    await expect(api.connect(config)).resolves.toEqual({
      xmageRelease: "1.4.63-V2",
      protocolVersion: "1",
    });
    expect(api.isConnected()).toBe(true);
    await expect(api.startGame({} as never)).resolves.toBe("game-1");
  });

  it("a failed connect leaves the session disconnected and closes the socket", async () => {
    const d = deps();
    const failing = {
      connect: vi.fn(async () => {
        throw new XmageError("VERSION_MISMATCH", "different");
      }),
      close: vi.fn(),
      request: vi.fn(),
      onEvent: vi.fn(),
    };
    d.createConnection = vi.fn(() => failing as never);
    const api = new XmageSessionApi(d);
    await expect(api.connect(config)).rejects.toMatchObject({ code: "VERSION_MISMATCH" });
    expect(api.isConnected()).toBe(false);
    expect(failing.close).toHaveBeenCalled();
  });

  it("a second connect replaces the first connection and closes it", async () => {
    const d = deps();
    const api = new XmageSessionApi(d);
    await api.connect(config);
    const first = (d.createConnection as ReturnType<typeof vi.fn>).mock.results[0].value;
    await api.connect(config);
    expect(first.close).toHaveBeenCalled();
  });

  it("disconnect ends the game and closes the connection", async () => {
    const d = deps();
    const api = new XmageSessionApi(d);
    await api.connect(config);
    await api.disconnect();
    expect(api.isConnected()).toBe(false);
    await expect(api.getPrompt()).resolves.toBeNull();
  });

  it("listTables asks the server and returns the rows; before connecting it fails clearly", async () => {
    const d = deps();
    const api = new XmageSessionApi(d);
    await expect(api.listTables()).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    await api.connect(config);
    const conn = (d.createConnection as ReturnType<typeof vi.fn>).mock.results[0].value;
    conn.request.mockResolvedValueOnce([{ tableId: "t1" }]);
    await expect(api.listTables()).resolves.toEqual([{ tableId: "t1" }]);
    expect(conn.request).toHaveBeenCalledWith("getTables", {});
  });

  it("setSeating is passed to the game", async () => {
    const d = deps();
    const api = new XmageSessionApi(d);
    await api.connect(config);
    const game = (d.createGame as ReturnType<typeof vi.fn>).mock.results[0].value;
    game.setSeating = vi.fn();
    api.setSeating({ kind: "ai" });
    expect(game.setSeating).toHaveBeenCalledWith({ kind: "ai" });
  });
});
