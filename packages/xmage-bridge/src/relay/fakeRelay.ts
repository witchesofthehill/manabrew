export type RelayFrame = { type: string } & Record<string, unknown>;

export class FakeRelaySocket {
  readonly sent: RelayFrame[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  features = ["external_seats"];
  reconnected = false;
  reply: (frame: RelayFrame) => RelayFrame | null = (frame) => this.defaultReply(frame);

  constructor() {
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }

  send(data: string): void {
    const frame = JSON.parse(data) as RelayFrame;
    this.sent.push(frame);
    const answer = this.reply(frame);
    if (answer) queueMicrotask(() => this.push(answer));
  }

  push(frame: RelayFrame): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }

  ofType(type: string): RelayFrame[] {
    return this.sent.filter((frame) => frame.type === type);
  }

  defaultReply(frame: RelayFrame): RelayFrame | null {
    if (frame.type === "Authenticate") {
      return {
        type: "AuthResult",
        success: true,
        reconnected: this.reconnected,
        features: this.features,
      };
    }
    if (frame.type === "CreateRoom") {
      return { type: "RoomCreated", room_id: "room-1", room: { room_id: "room-1" } };
    }
    return null;
  }
}
