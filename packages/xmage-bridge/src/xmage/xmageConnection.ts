export const XMAGE_MAX_USERNAME_LENGTH = 14;
const WARMING_UP_RETRIES = 5;
const WARMING_UP_DELAY_MS = 1000;

export type XmageLinkState = "lost" | "retrying" | "restored" | "failed";

export interface XmageEvent {
  method: string;
  data: unknown;
  objectId?: string;
}

export interface XmageLogin {
  host: string;
  port: number;
  username: string;
  password?: string;
  sessionSecret?: string;
}

export interface XmageSession {
  xmageRelease: string;
  protocolVersion: string;
  attached: boolean;
  streamId: string | null;
  resumed: boolean;
}

export interface XmageLobbyFrame {
  tables?: unknown[];
  users?: unknown[];
}

export class XmageError extends Error {
  readonly code: string;

  constructor(code: string, message: string = code) {
    super(message);
    this.name = "XmageError";
    this.code = code;
  }
}

interface ProxyFrame {
  type?: string;
  requestId?: string;
  ok?: boolean;
  data?: unknown;
  errorCode?: string;
  error?: string;
  method?: string;
  objectId?: string;
  state?: XmageLinkState;
  seq?: number;
  reason?: string;
  message?: string;
  tables?: unknown[];
  users?: unknown[];
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class XmageConnection {
  private socket: WebSocket | null = null;
  private nextId = 0;
  private streamId: string | null = null;
  private lastSeq = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly eventHandlers = new Set<(event: XmageEvent) => void>();
  private readonly linkHandlers = new Set<(state: XmageLinkState, reason?: string) => void>();
  private readonly lobbyHandlers = new Set<(frame: XmageLobbyFrame) => void>();
  private readonly noticeHandlers = new Set<(kind: "info" | "error", message: string) => void>();
  private readonly disconnectHandlers = new Set<() => void>();

  private readonly url: string;
  private readonly socketFactory: (url: string) => WebSocket;

  constructor(
    url: string,
    socketFactory: (url: string) => WebSocket = (target) => new WebSocket(target),
  ) {
    this.url = url;
    this.socketFactory = socketFactory;
  }

  async connect(login: XmageLogin): Promise<XmageSession> {
    if (login.username.length > XMAGE_MAX_USERNAME_LENGTH) {
      throw new XmageError(
        "USERNAME_TOO_LONG",
        `XMage user names are at most ${XMAGE_MAX_USERNAME_LENGTH} characters`,
      );
    }
    await this.open();
    try {
      const loginData = await this.loginWithRetry(login);
      const attached = loginData?.attached === true;
      const resumed = loginData?.resumed === true;
      const streamId = typeof loginData?.streamId === "string" ? loginData.streamId : null;
      if (!attached || !resumed || streamId !== this.streamId) {
        this.streamId = streamId;
        this.lastSeq = 0;
      }
      const info = await this.request<{ version: string; protocolVersion: string }>(
        "getServerInfo",
      );
      return {
        xmageRelease: info.version,
        protocolVersion: info.protocolVersion,
        attached,
        streamId,
        resumed,
      };
    } catch (error) {
      this.close();
      throw error;
    }
  }

  request<T = unknown>(action: string, args: object = {}): Promise<T> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new XmageError("NOT_CONNECTED"));
    const requestId = String(++this.nextId);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: resolve as (value: unknown) => void, reject });
      try {
        socket.send(JSON.stringify({ requestId, action, args }));
      } catch (error) {
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new XmageError("SEND_FAILED"));
      }
    });
  }

  onEvent(handler: (event: XmageEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  onLink(handler: (state: XmageLinkState, reason?: string) => void): () => void {
    this.linkHandlers.add(handler);
    return () => this.linkHandlers.delete(handler);
  }

  onLobby(handler: (frame: XmageLobbyFrame) => void): () => void {
    this.lobbyHandlers.add(handler);
    return () => this.lobbyHandlers.delete(handler);
  }

  onNotice(handler: (kind: "info" | "error", message: string) => void): () => void {
    this.noticeHandlers.add(handler);
    return () => this.noticeHandlers.delete(handler);
  }

  onDisconnect(handler: () => void): () => void {
    this.disconnectHandlers.add(handler);
    return () => this.disconnectHandlers.delete(handler);
  }

  notifyLeaving(): void {
    const socket = this.socket;
    if (!socket) return;
    try {
      socket.send(
        JSON.stringify({ requestId: String(++this.nextId), action: "leaving", args: {} }),
      );
    } catch {
      return;
    }
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.rejectAll(new XmageError("CONNECTION_CLOSED"));
  }

  private async loginWithRetry(
    login: XmageLogin,
  ): Promise<{ attached?: boolean; streamId?: string; resumed?: boolean } | null> {
    const resume =
      this.streamId && this.lastSeq > 0
        ? { streamId: this.streamId, seq: this.lastSeq }
        : undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await this.request<{
          attached?: boolean;
          streamId?: string;
          resumed?: boolean;
        } | null>("connect", {
          host: login.host,
          port: login.port,
          username: login.username,
          password: login.password ?? "",
          ...(login.sessionSecret ? { sessionSecret: login.sessionSecret } : {}),
          ...(resume ? { resume } : {}),
        });
        return result ?? null;
      } catch (error) {
        const warming = error instanceof XmageError && error.code === "WARMING_UP";
        if (!warming || attempt >= WARMING_UP_RETRIES) throw error;
        await sleep(WARMING_UP_DELAY_MS);
      }
    }
  }

  private open(): Promise<void> {
    this.close();
    const socket = this.socketFactory(this.url);
    this.socket = socket;
    return new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () =>
        reject(new XmageError("PROXY_UNREACHABLE", `Cannot reach the proxy at ${this.url}`));
      socket.onmessage = (message) => this.handleFrame(String(message.data));
      socket.onclose = () => {
        const lost = this.socket === socket;
        if (lost) this.socket = null;
        this.rejectAll(new XmageError("CONNECTION_CLOSED"));
        if (lost) for (const handler of this.disconnectHandlers) handler();
      };
    });
  }

  private handleFrame(raw: string): void {
    let frame: ProxyFrame;
    try {
      frame = JSON.parse(raw) as ProxyFrame;
    } catch {
      return;
    }
    if (frame.type === "result" && frame.requestId) {
      const waiting = this.pending.get(frame.requestId);
      if (!waiting) return;
      this.pending.delete(frame.requestId);
      if (frame.ok) waiting.resolve(frame.data);
      else
        waiting.reject(
          new XmageError(frame.errorCode ?? "ERROR", frame.error ?? frame.errorCode ?? "ERROR"),
        );
      return;
    }
    if (typeof frame.seq === "number") {
      if (frame.seq <= this.lastSeq) return;
      this.lastSeq = frame.seq;
    }
    if (frame.type === "event" && frame.method) {
      for (const handler of this.eventHandlers)
        handler({ method: frame.method, data: frame.data, objectId: frame.objectId });
    } else if (frame.type === "lobby") {
      const payload = (
        frame.data && typeof frame.data === "object" ? frame.data : frame
      ) as XmageLobbyFrame;
      for (const handler of this.lobbyHandlers) handler(payload);
    } else if (frame.type === "serverLink" && frame.state) {
      for (const handler of this.linkHandlers) handler(frame.state, frame.reason);
    } else if (frame.type === "info" || frame.type === "error") {
      const text =
        typeof frame.data === "string"
          ? frame.data
          : typeof frame.message === "string"
            ? frame.message
            : typeof frame.error === "string"
              ? frame.error
              : "";
      if (text) {
        for (const handler of this.noticeHandlers) handler(frame.type, text);
      }
    } else if (frame.type === "disconnected") {
      for (const handler of this.disconnectHandlers) handler();
    }
  }

  private rejectAll(error: Error): void {
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
  }
}
