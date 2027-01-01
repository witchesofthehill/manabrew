import type {
  EngineKind,
  GameFormat,
  GameViewDto,
  Prompt,
} from "../../../../src/protocol/index.ts";
import { PROTOCOL_VERSION } from "../../../../src/protocol/version.ts";
import type { ExternalSeat, GameOutcomeReport, ServerMessage } from "./messages.ts";

const EXTERNAL_SEATS = "external_seats";
const CHAT_MAX_CHARS = 500;
const TOKEN_TTL_S = 24 * 60 * 60;
const REPLY_TIMEOUT_MS = 20_000;

export interface RelayRoomOptions {
  roomName: string;
  format: GameFormat;
  maxPlayers: number;
  hostedBy: string;
}

export class RelayError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "RelayError";
    this.code = code;
  }
}

export class RelayClient {
  private readonly url: string;
  private readonly engine: EngineKind;
  private readonly socketFactory: (url: string) => WebSocket;
  private readonly messageHandlers = new Set<(message: ServerMessage) => void>();
  private readonly closeHandlers = new Set<() => void>();
  private socket: WebSocket | null = null;
  private closed = false;

  constructor(
    url: string,
    engine: EngineKind,
    socketFactory: (url: string) => WebSocket = (u) => new WebSocket(u),
  ) {
    this.url = url;
    this.engine = engine;
    this.socketFactory = socketFactory;
  }

  async authenticate(login: {
    username: string;
    password: string;
  }): Promise<{ features: string[] }> {
    await this.open();
    const answer = await this.exchange(
      {
        type: "Authenticate",
        username: login.username,
        password: login.password,
        service: true,
        identity: { token: selfMintedToken(login.username) },
      },
      "AuthResult",
    );
    if (!answer.success) {
      this.close();
      throw new RelayError("RELAY_LOGIN", answer.error ?? "The relay refused the login");
    }
    const features = answer.features ?? [];
    if (!features.includes(EXTERNAL_SEATS)) {
      this.close();
      throw new RelayError("RELAY_TOO_OLD", "The relay does not support external seats");
    }
    return { features };
  }

  async createRoom(options: RelayRoomOptions): Promise<{ roomId: string }> {
    const created = await this.exchange(
      {
        type: "CreateRoom",
        room_name: options.roomName,
        max_players: options.maxPlayers,
        format: options.format,
        protocol_version: PROTOCOL_VERSION,
        hosted: true,
        engine: this.engine,
        hosted_by: options.hostedBy,
      },
      "RoomCreated",
    );
    return { roomId: created.room_id };
  }

  setExternalSeats(seats: ExternalSeat[]): void {
    this.send({ type: "SetExternalSeats", seats });
  }

  sendFatal(username: string, message: string, expected: boolean): void {
    this.sendTo(username, { kind: "fatal", message, expected });
  }

  sendState(username: string, slot: string, state: GameViewDto): void {
    this.sendTo(username, { kind: "state", forPlayer: slot, state: { gameView: state } });
  }

  sendPrompt(username: string, slot: string, prompt: Prompt): void {
    this.sendTo(username, {
      kind: "prompt",
      forPlayer: slot,
      prompt: { ...prompt, promptId: Number(prompt.promptId) },
    });
  }

  chat(text: string): void {
    this.send({ type: "SendChat", scope: "Room", text: text.slice(0, CHAT_MAX_CHARS) });
  }

  finish(gameId: string, outcome: GameOutcomeReport): void {
    this.send({ type: "ReportGameOutcome", game_id: gameId, outcome });
    this.send({ type: "FinishGame", game_id: gameId });
  }

  endGame(gameId: string): void {
    this.send({ type: "EndGame", game_id: gameId });
  }

  onMessage(handler: (message: ServerMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  close(): void {
    const socket = this.socket;
    this.handleClose();
    socket?.close();
  }

  private sendTo(username: string, state: object): void {
    this.send({ type: "BroadcastState", target_player: username, state });
  }

  private send(frame: object): void {
    if (this.closed || !this.socket) return;
    this.socket.send(JSON.stringify(frame));
  }

  private open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = this.socketFactory(this.url);
      this.socket = socket;
      this.onClose(() => reject(relayClosed()));
      socket.onopen = () => resolve();
      socket.onmessage = (event) => this.receive(String(event.data));
      socket.onclose = () => this.handleClose();
      socket.onerror = () => this.handleClose();
    });
  }

  private receive(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    for (const handler of [...this.messageHandlers]) handler(message);
  }

  private handleClose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const handler of [...this.closeHandlers]) handler();
  }

  private exchange<T extends ServerMessage["type"]>(
    frame: object,
    expected: T,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    return new Promise((resolve, reject) => {
      const settle = (finish: () => void) => {
        clearTimeout(timer);
        offMessage();
        offClose();
        finish();
      };
      const timer = setTimeout(
        () =>
          settle(() => reject(new RelayError("RELAY_TIMEOUT", `No ${expected} from the relay`))),
        REPLY_TIMEOUT_MS,
      );
      const offMessage = this.onMessage((message) => {
        if (message.type === expected) {
          settle(() => resolve(message as Extract<ServerMessage, { type: T }>));
        } else if (message.type === "Error") {
          settle(() => reject(new RelayError(message.code, message.message)));
        }
      });
      const offClose = this.onClose(() => settle(() => reject(relayClosed())));
      if (this.closed) settle(() => reject(relayClosed()));
      else this.send(frame);
    });
  }
}

function relayClosed(): RelayError {
  return new RelayError("RELAY_CLOSED", "The relay closed the connection");
}

function selfMintedToken(username: string): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const claims = {
    sub: `xmage-bridge:${username}`,
    handle: username,
    iss: "manabrew-client",
    aud: "manabrew-relay",
    iat: issuedAt,
    exp: issuedAt + TOKEN_TTL_S,
  };
  return `${encode({ alg: "none" })}.${encode(claims)}.`;
}
