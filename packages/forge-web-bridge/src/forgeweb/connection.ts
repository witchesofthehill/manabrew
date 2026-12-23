import { randomBytes } from "node:crypto";
import { type ForgeWebAddress, socketUrl } from "./invite.ts";
import type { FromBrowser, Hello, ToBrowser } from "./messages.ts";

const HELLO_TIMEOUT_MS = 15_000;

export class ForgeWebError extends Error {
  readonly code: string;

  constructor(code: string, message: string = code) {
    super(message);
    this.name = "ForgeWebError";
    this.code = code;
  }
}

export type SocketFactory = (url: string, origin: string) => WebSocket;

const nodeSocket: SocketFactory = (url, origin) =>
  new WebSocket(url, { headers: { Origin: origin } } as unknown as string[]);

export class ForgeWebConnection {
  readonly clientId: string;
  private readonly address: ForgeWebAddress;
  private readonly socketFactory: SocketFactory;
  private readonly messageHandlers = new Set<(message: ToBrowser) => void>();
  private readonly closeHandlers = new Set<() => void>();
  private socket: WebSocket | null = null;
  private closed = false;

  constructor(
    address: ForgeWebAddress,
    clientId = randomBytes(12).toString("hex"),
    socketFactory = nodeSocket,
  ) {
    this.address = address;
    this.clientId = clientId;
    this.socketFactory = socketFactory;
  }

  connect(): Promise<Hello> {
    return new Promise((resolve, reject) => {
      const socket = this.socketFactory(
        socketUrl(this.address, this.clientId),
        this.address.origin,
      );
      this.socket = socket;
      const timer = setTimeout(() => {
        reject(new ForgeWebError("FORGE_WEB_TIMEOUT", "Forge Web did not greet the bridge"));
        this.close();
      }, HELLO_TIMEOUT_MS);
      let greeted = false;
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data)) as ToBrowser;
        if (!greeted && message.t === "hello") {
          greeted = true;
          clearTimeout(timer);
          resolve(message);
        }
        for (const handler of this.messageHandlers) {
          handler(message);
        }
      });
      socket.addEventListener("close", () => {
        clearTimeout(timer);
        if (!greeted) {
          reject(
            new ForgeWebError("FORGE_WEB_REFUSED", "Forge Web closed the socket before greeting"),
          );
        }
        this.closed = true;
        for (const handler of this.closeHandlers) {
          handler();
        }
      });
    });
  }

  send(command: FromBrowser): void {
    if (this.closed || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new ForgeWebError("FORGE_WEB_CLOSED", "The Forge Web socket is closed");
    }
    this.socket.send(JSON.stringify(command));
  }

  get open(): boolean {
    return !this.closed && this.socket?.readyState === WebSocket.OPEN;
  }

  onMessage(handler: (message: ToBrowser) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
  }
}
