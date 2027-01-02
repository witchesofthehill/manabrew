import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XmageConnection, XmageError } from "./xmageConnection.ts";

interface Frame {
  requestId?: string;
  action?: string;
  args?: Record<string, unknown>;
}

class FakeSocket {
  static instances: FakeSocket[] = [];
  readonly sent: Frame[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  reply: (frame: Frame, socket: FakeSocket) => void = () => undefined;
  closed = false;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
    queueMicrotask(() => this.onopen?.());
  }

  send(data: string) {
    const frame = JSON.parse(data) as Frame;
    this.sent.push(frame);
    this.reply(frame, this);
  }

  push(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  close() {
    this.closed = true;
    this.onclose?.();
  }
}

const factory = (url: string) => new FakeSocket(url) as unknown as WebSocket;

const ok = (frame: Frame, data: unknown) => ({
  type: "result",
  requestId: frame.requestId,
  ok: true,
  data,
});
const fail = (frame: Frame, errorCode: string, error = errorCode) => ({
  type: "result",
  requestId: frame.requestId,
  ok: false,
  errorCode,
  error,
});

function acceptLogin(info = { version: "1.4.63-V2 (build: x)", protocolVersion: "1" }) {
  return (frame: Frame, socket: FakeSocket) => {
    if (frame.action === "connect") socket.push(ok(frame, { attached: false, streamId: "s1" }));
    if (frame.action === "getServerInfo") socket.push(ok(frame, info));
  };
}

const login = { host: "beta.xmage.today", port: 17171, username: "player1" };

beforeEach(() => {
  FakeSocket.instances = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("XmageConnection", () => {
  it("request correlates result frames by requestId", async () => {
    const conn = new XmageConnection("ws://proxy", factory);
    const connecting = conn.connect(login);
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    const socket = FakeSocket.instances[0];
    socket.reply = acceptLogin();
    await connecting;

    const held: Frame[] = [];
    socket.reply = (frame) => held.push(frame);
    const first = conn.request<string>("getTables");
    const second = conn.request<string>("getUsers");
    await vi.waitFor(() => expect(held).toHaveLength(2));
    socket.push(ok(held[1], "users"));
    socket.push(ok(held[0], "tables"));

    await expect(first).resolves.toBe("tables");
    await expect(second).resolves.toBe("users");
  });

  it("connect resolves with the XMage release and protocol version", async () => {
    const conn = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = acceptLogin();
      return socket as unknown as WebSocket;
    });
    await expect(conn.connect(login)).resolves.toMatchObject({
      xmageRelease: "1.4.63-V2 (build: x)",
      protocolVersion: "1",
      attached: false,
      resumed: false,
      streamId: "s1",
    });
    expect(FakeSocket.instances[0].sent[0]).toMatchObject({
      action: "connect",
      args: { host: "beta.xmage.today", port: 17171, username: "player1", password: "" },
    });
  });

  it("connect rejects with code VERSION_MISMATCH", async () => {
    const conn = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = (frame, s) => s.push(fail(frame, "VERSION_MISMATCH", "Your version 1.4.62"));
      return socket as unknown as WebSocket;
    });
    await expect(conn.connect(login)).rejects.toMatchObject({ code: "VERSION_MISMATCH" });
    await expect(conn.connect(login)).rejects.toBeInstanceOf(XmageError);
  });

  it("WARMING_UP retries up to 5 times with 1s spacing", async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const conn = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = (frame, s) => {
        if (frame.action === "connect") {
          attempts += 1;
          if (attempts <= 5) s.push(fail(frame, "WARMING_UP"));
          else s.push(ok(frame, { attached: false, streamId: "s1" }));
        }
        if (frame.action === "getServerInfo")
          s.push(ok(frame, { version: "v", protocolVersion: "1" }));
      };
      return socket as unknown as WebSocket;
    });
    const connecting = conn.connect(login);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(connecting).resolves.toMatchObject({ protocolVersion: "1" });
    expect(attempts).toBe(6);
  });

  it("WARMING_UP past the fifth retry rejects with the same code", async () => {
    vi.useFakeTimers();
    const conn = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = (frame, s) => s.push(fail(frame, "WARMING_UP"));
      return socket as unknown as WebSocket;
    });
    const connecting = conn.connect(login);
    const assertion = expect(connecting).rejects.toMatchObject({ code: "WARMING_UP" });
    await vi.advanceTimersByTimeAsync(10000);
    await assertion;
  });

  it("onEvent delivers event frames and not result frames", async () => {
    const conn = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = acceptLogin();
      return socket as unknown as WebSocket;
    });
    await conn.connect(login);
    const seen: string[] = [];
    const off = conn.onEvent((e) => seen.push(e.method));
    const socket = FakeSocket.instances[0];
    socket.push({ type: "event", method: "GAME_SELECT", objectId: "g1", data: {} });
    socket.push({ type: "result", requestId: "nope", ok: true });
    socket.push({ type: "lobby", tables: [] });
    off();
    socket.push({ type: "event", method: "GAME_UPDATE", data: {} });
    expect(seen).toEqual(["GAME_SELECT"]);
  });

  it("onLink reports serverLink states", async () => {
    const conn = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = acceptLogin();
      return socket as unknown as WebSocket;
    });
    await conn.connect(login);
    const states: string[] = [];
    conn.onLink((s) => states.push(s));
    FakeSocket.instances[0].push({ type: "serverLink", state: "lost" });
    FakeSocket.instances[0].push({ type: "serverLink", state: "restored" });
    expect(states).toEqual(["lost", "restored"]);
  });

  it("a username longer than 14 characters rejects before opening a socket", async () => {
    const conn = new XmageConnection("ws://proxy", factory);
    await expect(conn.connect({ ...login, username: "fifteen-chars-xx" })).rejects.toMatchObject({
      code: "USERNAME_TOO_LONG",
    });
    expect(FakeSocket.instances).toHaveLength(0);
  });
});

describe("session secret", () => {
  async function connectArgs(login: { sessionSecret?: string }) {
    const connection = new XmageConnection("ws://proxy", (url) => {
      const socket = new FakeSocket(url);
      socket.reply = (frame, target) =>
        queueMicrotask(() =>
          target.push({
            type: "result",
            requestId: frame.requestId,
            ok: true,
            data: { attached: false, streamId: "s1", version: "1", protocolVersion: "1" },
          }),
        );
      return socket as unknown as WebSocket;
    });
    await connection.connect({ host: "h", port: 1, username: "ana", ...login });
    const socket = FakeSocket.instances[FakeSocket.instances.length - 1];
    connection.close();
    return socket.sent[0].args ?? {};
  }

  it("is sent with the login", async () => {
    expect((await connectArgs({ sessionSecret: "s" })).sessionSecret).toBe("s");
  });

  it("is left out when there is none", async () => {
    expect(await connectArgs({})).not.toHaveProperty("sessionSecret");
  });
});

describe("lost socket", () => {
  async function connected() {
    const conn = new XmageConnection("ws://proxy", factory);
    const connecting = conn.connect(login);
    const socket = FakeSocket.instances[0];
    socket.reply = acceptLogin();
    await connecting;
    const lost = vi.fn();
    conn.onDisconnect(lost);
    return { conn, socket, lost };
  }

  it("is reported as a disconnect", async () => {
    const { socket, lost } = await connected();
    socket.close();
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("is not reported when we closed it", async () => {
    const { conn, lost } = await connected();
    conn.close();
    expect(lost).not.toHaveBeenCalled();
  });
});

describe("surviving a lost socket", () => {
  const answerLogin = (resumed: boolean) => (frame: Frame, socket: FakeSocket) => {
    if (frame.action === "connect") {
      socket.push(ok(frame, { attached: resumed, resumed, streamId: resumed ? "s1" : "s2" }));
      if (resumed) socket.push({ type: "event", seq: 2, method: "MISSED", data: {} });
    } else if (frame.action === "getServerInfo") {
      socket.push(ok(frame, { version: "v", protocolVersion: "1" }));
    } else socket.push(ok(frame, "done"));
  };

  async function dropped() {
    vi.useFakeTimers();
    const conn = new XmageConnection("ws://proxy", factory);
    const connecting = conn.connect(login);
    FakeSocket.instances[0].reply = acceptLogin();
    await connecting;
    conn.surviveDrops();
    const events: string[] = [];
    const lost = vi.fn();
    conn.onEvent(({ method }) => events.push(method));
    conn.onDisconnect(lost);
    FakeSocket.instances[0].push({ type: "event", seq: 1, method: "FIRST", data: {} });
    const inFlight = conn.request("sendPlayerBoolean").catch(() => events.push("REJECTED"));
    await Promise.resolve();
    FakeSocket.instances[0].close();
    return { conn, events, lost, inFlight };
  }

  it("takes the session back with the missed events, and then sends waiting requests", async () => {
    const { conn, events, lost } = await dropped();
    const waiting = conn.request("sendPlayerUUID");
    await vi.advanceTimersByTimeAsync(499);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await Promise.resolve();
    FakeSocket.instances[1].reply = answerLogin(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await waiting).toBe("done");
    const { sent } = FakeSocket.instances[1];
    expect(sent[0].args?.resume).toEqual({ streamId: "s1", seq: 1 });
    expect(sent.map(({ action }) => action)).toEqual([
      "connect",
      "getServerInfo",
      "sendPlayerUUID",
    ]);
    expect(events).toEqual(["FIRST", "MISSED", "REJECTED"]);
    expect(lost).not.toHaveBeenCalled();
  });

  it("gives up when the proxy no longer has the session", async () => {
    const { conn, lost } = await dropped();
    vi.advanceTimersByTime(500);
    await Promise.resolve();
    FakeSocket.instances[1].reply = answerLogin(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.instances[1].sent.at(-1)?.action).toBe("disconnect");
    expect(lost).toHaveBeenCalledTimes(1);
    await expect(conn.request("ping")).rejects.toMatchObject({ code: "NOT_CONNECTED" });
  });

  it("stops trying once closed", async () => {
    const { conn, lost } = await dropped();
    conn.close();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(lost).not.toHaveBeenCalled();
  });
});
