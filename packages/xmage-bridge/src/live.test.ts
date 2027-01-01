import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  Deck,
  GameViewDto,
  Prompt,
  PromptInput,
  PromptOutput,
} from "../../../src/protocol/index.ts";
import { Bridge } from "./bridge.ts";
import { readConfig } from "./config.ts";
import type { RelayRoomInfo } from "./relay/messages.ts";
import { XmageConnection, type XmageEvent } from "./xmage/xmageConnection.ts";
import { toProxyDeck } from "./xmage/xmageDeck.ts";
import type { XmageGameView } from "./xmage/xmageProjection.ts";
import { PromptTranslator } from "./xmage/xmagePrompts.ts";

const LIVE = process.env.XMAGE_BRIDGE_LIVE === "1";
const config = LIVE
  ? readConfig({
      RELAY_URL: "ws://127.0.0.1:9443",
      RELAY_PASSWORD: "forge",
      XMAGE_HOST: "127.0.0.1",
      ...process.env,
    })
  : null;
const WAIT = { timeout: 20_000, interval: 50 };
const stamp = () => Math.random().toString(36).slice(2, 7);

function deckOf(name: string, ...entries: Array<[string, string, string, number]>): Deck {
  const card = (cardName: string, setCode: string, cardNumber: string) => ({
    identity: { name: cardName, setCode, cardNumber },
    uris: {},
    color: "",
    colorIdentity: [],
    manaCost: "",
    cmc: 0,
    types: [],
    subtypes: [],
    supertypes: [],
    text: "",
  });
  const cards = entries.flatMap(([cardName, set, number, count]) =>
    Array.from({ length: count }, () => card(cardName, set, number)),
  );
  return { name, cards, sideboard: [] } as unknown as Deck;
}

const GUEST_DECK = deckOf(
  "Elves",
  ["Forest", "M21", "274", 40],
  ["Llanowar Elves", "M19", "314", 4],
);
const OWNER_DECK = deckOf("Goblins", ["Mountain", "M21", "271", 60]);
GUEST_DECK.cards.push(...deckOf("", ["Forest", "M21", "273", 16]).cards);

function answer({ input }: Prompt): PromptOutput | null {
  switch (input.type) {
    case "mulligan":
      return { type: "mulligan", output: { type: "mulliganDecision", keep: true } };
    case "chooseAction": {
      const action = input.actions.find((candidate) => candidate.type === "cast");
      return {
        type: "chooseAction",
        output: action
          ? { type: "act", actionId: action.id }
          : { type: "pass", exhaustStack: false },
      };
    }
    case "chooseFromSelection":
      return {
        type: "chooseFromSelection",
        output: { type: "selectionDecision", chosenIndices: [0] },
      };
    case "chooseAttackers":
      return { type: "chooseAttackers", output: { type: "declareAttackers", assignments: [] } };
    case "chooseBlockers":
      return { type: "chooseBlockers", output: { type: "declareBlockers", assignments: [] } };
    case "chooseBoardTargets":
      return {
        type: "chooseBoardTargets",
        output: { type: "boardTargets", chosen: input.candidates.slice(0, 1) },
      };
    case "payManaCost":
      return {
        type: "payManaCost",
        output: input.actions[0]
          ? { type: "act", actionId: input.actions[0].id }
          : { type: "cancel" },
      };
    case "revealCards":
      return { type: "revealCards", output: { type: "revealCardsAcknowledged" } };
    case "chooseBoolean":
      return { type: "chooseBoolean", output: { type: "decision", value: false } };
    case "chooseCards":
      return {
        type: "chooseCards",
        output: {
          type: "chooseCardsDecision",
          chosenCardIds: input.cards.slice(0, input.min).map((card) => card.id),
        },
      };
    default:
      return null;
  }
}

class XmageOwner {
  readonly name = `own${stamp()}`;
  readonly connection = new XmageConnection(config?.proxyUrl ?? "");
  readonly events: XmageEvent[] = [];
  tableId = "";
  gameId = "";
  tableState = "";
  private translator: PromptTranslator | null = null;

  async openTable(winsNeeded = 1): Promise<void> {
    const { connection } = this;
    connection.onEvent((event) => this.handle(event));
    connection.onLobby((frame) => {
      const rows = (frame.tables ?? []) as Array<{ tableId: string; tableState: string }>;
      this.tableState = rows.find((row) => row.tableId === this.tableId)?.tableState ?? "";
    });
    await connection.connect({
      host: config?.xmageHost ?? "",
      port: config?.xmagePort ?? 0,
      username: this.name,
    });
    const table = { gameType: "Two Player Duel", deckType: "Constructed - Modern", password: "" };
    const created = await connection.request<{ tableId: string }>("createTable", {
      name: `Live ${this.name}`,
      winsNeeded,
      playerTypes: ["HUMAN", "HUMAN"],
      ...table,
    });
    this.tableId = created.tableId;
    await connection.request("joinTable", {
      tableId: this.tableId,
      playerName: this.name,
      playerType: "HUMAN",
      skill: 1,
      deck: toProxyDeck(OWNER_DECK),
      ...table,
    });
  }

  async startWhenFull(): Promise<void> {
    await vi.waitFor(() => expect(this.tableState).toBe("READY_TO_START"), WAIT);
    await this.connection.request("startMatch", { tableId: this.tableId });
  }

  deal(zones: Record<string, string[]>): Promise<unknown> {
    const { gameId } = this;
    const view = this.events
      .map((event) => (event.data as { gameView?: XmageGameView } | null)?.gameView)
      .findLast((seen) => seen);
    const playerId = view?.players.find((player) => !player.controlled)?.playerId;
    return this.connection.request("cheatSetup", { gameId, playerId, zones });
  }

  concede(): Promise<unknown> {
    return this.connection.request("sendPlayerAction", { gameId: this.gameId, action: "CONCEDE" });
  }

  async leave(): Promise<void> {
    await this.connection.request("removeTable", { tableId: this.tableId }).catch(() => undefined);
    await this.connection.request("quitMatch", { tableId: this.tableId }).catch(() => undefined);
    await this.connection.request("disconnect").catch(() => undefined);
    this.connection.close();
  }

  private handle(event: XmageEvent): void {
    this.events.push(event);
    const data = event.data as Record<string, unknown>;
    if (event.method === "START_GAME") {
      this.gameId = String(data.gameId);
      this.translator = new PromptTranslator(this.connection, this.gameId);
      void this.connection.request("joinGame", { gameId: this.gameId });
      return;
    }
    if (event.method === "SIDEBOARD") {
      void this.connection.request("submitDeck", {
        tableId: data.currentTableId,
        deck: toProxyDeck(OWNER_DECK),
      });
      return;
    }
    if (!this.translator || !event.method.startsWith("GAME_") || event.method === "GAME_OVER") {
      return;
    }
    const { prompt } = this.translator.handleEvent({ method: event.method, data });
    const reply = prompt && answer(prompt);
    if (prompt && reply) void this.translator.respond(Number(prompt.promptId), reply);
  }
}

type Frame = Record<string, unknown> & { type: string };

class RelayGuest {
  readonly name = `Guest-${stamp()}`;
  readonly frames: Frame[] = [];
  readonly states: GameViewDto[] = [];
  readonly prompts: Prompt[] = [];
  rooms: RelayRoomInfo[] = [];
  room: RelayRoomInfo | null = null;
  autoPlay = true;
  private answered: string | undefined;
  private readonly socket = new WebSocket(config?.relayUrl ?? "");

  async enter(): Promise<void> {
    await new Promise((resolve, reject) => {
      this.socket.onopen = resolve;
      this.socket.onerror = reject;
    });
    this.socket.onmessage = (event) => this.handle(JSON.parse(String(event.data)) as Frame);
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
    const iat = Math.floor(Date.now() / 1000);
    const claims = {
      sub: `guest:${this.name}`,
      handle: this.name,
      iss: "manabrew-client",
      aud: "manabrew-relay",
      iat,
      exp: iat + 3600,
    };
    this.send({
      type: "Authenticate",
      username: this.name,
      password: config?.relayPassword,
      client_version: "3.107.0",
      identity: { token: `${encode({ alg: "none" })}.${encode(claims)}.` },
    });
    await vi.waitFor(() => expect(this.ofType("AuthResult")[0]?.success).toBe(true), WAIT);
  }

  async findRoom(owner: string): Promise<RelayRoomInfo> {
    return vi.waitFor(() => {
      this.send({ type: "ListRooms" });
      const room = this.rooms.find((entry) =>
        entry.external_seats?.some((seat) => seat.name === owner),
      );
      if (!room) throw new Error(`no room for ${owner}`);
      return room;
    }, WAIT);
  }

  async sit(room: RelayRoomInfo): Promise<void> {
    this.send({ type: "JoinRoom", room_id: room.room_id });
    this.send({ type: "SetDeckSelection", deck_name: GUEST_DECK.name, deck: GUEST_DECK });
    this.send({ type: "SetReady", ready: true });
    this.send({ type: "StartGame", format: null });
    await vi.waitFor(() => expect(this.ofType("GameStarted")).toHaveLength(1), WAIT);
  }

  nextPrompt(): Promise<Prompt> {
    return vi.waitFor(() => {
      const last = this.prompts[this.prompts.length - 1];
      if (!last || last.promptId === this.answered) throw new Error("no new prompt");
      return last;
    }, WAIT);
  }

  async next<T extends PromptInput["type"]>(type: T) {
    const prompt = await this.nextPrompt();
    expect(prompt.input.type).toBe(type);
    return prompt.input as Extract<PromptInput, { type: T }>;
  }

  reply(output: PromptOutput): void {
    const { promptId } = this.prompts[this.prompts.length - 1];
    this.answered = promptId;
    this.sendEnvelope({ kind: "response", promptId: Number(promptId), action: output });
  }

  card(zone: string, name: string) {
    const cards = this.states[this.states.length - 1].zones
      .filter((entry) => entry.zone === zone && entry.ownerId === "player-0")
      .flatMap((entry) => entry.cards);
    return cards.flatMap((card) =>
      card.visibility === "visible" && card.identity.name === name ? [card] : [],
    );
  }

  concede(): void {
    this.sendEnvelope({ kind: "directive", directive: { type: "concede" } });
  }

  send(frame: object): void {
    this.socket.send(JSON.stringify(frame));
  }

  close(): void {
    this.socket.close();
  }

  ofType(type: string): Frame[] {
    return this.frames.filter((frame) => frame.type === type);
  }

  fatal(): string | undefined {
    const frame = this.ofType("StateUpdate").find(
      (entry) => (entry.state as { kind?: string }).kind === "fatal",
    );
    return (frame?.state as { message?: string } | undefined)?.message;
  }

  private sendEnvelope(state: object): void {
    this.send({ type: "BroadcastState", state: { fromPlayer: "player-0", ...state } });
  }

  private handle(frame: Frame): void {
    this.frames.push(frame);
    if (frame.type === "RoomList") this.rooms = frame.rooms as RelayRoomInfo[];
    if (frame.type === "RoomUpdate") this.room = frame.room as RelayRoomInfo;
    if (frame.type !== "StateUpdate") return;
    const envelope = frame.state as {
      kind: string;
      state?: { gameView: GameViewDto };
      prompt?: Prompt;
    };
    if (envelope.kind === "state" && envelope.state) this.states.push(envelope.state.gameView);
    if (envelope.kind !== "prompt" || !envelope.prompt) return;
    this.prompts.push(envelope.prompt);
    const reply = this.autoPlay ? answer(envelope.prompt) : null;
    if (reply) {
      this.sendEnvelope({
        kind: "response",
        promptId: Number(envelope.prompt.promptId),
        action: reply,
      });
    }
  }
}

describe.skipIf(!LIVE)("a bridged game against a live relay and XMage server", () => {
  let bridge: Bridge;
  const owners: XmageOwner[] = [];
  const guests: RelayGuest[] = [];

  async function meet(winsNeeded = 1) {
    const owner = new XmageOwner();
    const guest = new RelayGuest();
    owners.push(owner);
    guests.push(guest);
    await Promise.all([owner.openTable(winsNeeded), guest.enter()]);
    const room = await guest.findRoom(owner.name);
    return { owner, guest, room };
  }

  beforeAll(async () => {
    if (!config) return;
    bridge = new Bridge(config, { log: () => undefined });
    await bridge.start();
  });

  afterAll(async () => {
    await Promise.all(owners.map((owner) => owner.leave()));
    for (const guest of guests) guest.close();
    await bridge?.stop();
  }, 30_000);

  it.concurrent(
    "is played for several turns and won",
    async () => {
      const { owner, guest, room } = await meet();
      expect(room).toMatchObject({
        hosted_by: `XMage, ${config?.xmageHost}`,
        format: "Modern",
        max_players: 2,
        external_seats: [{ seat_index: 0, name: owner.name }],
      });
      await guest.sit(room);
      await owner.startWhenFull();
      await vi.waitFor(() => {
        const view = guest.states[guest.states.length - 1];
        expect(view?.turn).toBeGreaterThanOrEqual(4);
      }, WAIT);

      const views = guest.states.filter((view) => view.players.length === 2);
      const zone = (view: GameViewDto, kind: string, owner_: string) =>
        view.zones.find((entry) => entry.zone === kind && entry.ownerId === owner_);
      for (const view of views) {
        expect(view.players.map((player) => player.id).sort()).toEqual(["player-0", "player-1"]);
        const hidden = zone(view, "hand", "player-1")?.cards ?? [];
        expect(hidden.every((card) => card.visibility === "hidden")).toBe(true);
      }
      const last = views[views.length - 1];
      expect(zone(last, "hand", "player-1")?.count).toBeGreaterThan(0);
      expect(JSON.stringify(zone(last, "hand", "player-1"))).not.toContain("Mountain");
      expect(zone(last, "battlefield", "player-0")?.cards.length).toBeGreaterThan(0);
      expect(zone(last, "battlefield", "player-1")?.cards.length).toBeGreaterThan(0);

      await owner.concede();
      await vi.waitFor(() => expect(guest.room?.status).toBe("Finished"), WAIT);
      expect(guest.states[guest.states.length - 1]).toMatchObject({
        gameOver: true,
        winnerId: "player-0",
      });
      expect(JSON.stringify(guest.frames)).not.toMatch(/"fatal"/);
    },
    60_000,
  );

  it.concurrent(
    "cancels a payment, pays with convoke and shows the cards a spell looks at",
    async () => {
      const { owner, guest, room } = await meet();
      guest.autoPlay = false;
      const pass = () =>
        guest.reply({ type: "chooseAction", output: { type: "pass", exhaustStack: false } });
      const act = (type: "chooseAction" | "payManaCost", actionId: string) =>
        guest.reply({ type, output: { type: "act", actionId } } as PromptOutput);
      const cast = async (name: string) => {
        const { actions } = await guest.next("chooseAction");
        const [card] = guest.card("hand", name);
        act("chooseAction", actions.find((a) => a.type === "cast" && a.cardId === card.id)!.id);
      };
      const aimAtOwner = async () => {
        await guest.next("chooseBoardTargets");
        const chosen = [{ kind: "player" as const, id: "player-1" }];
        guest.reply({ type: "chooseBoardTargets", output: { type: "boardTargets", chosen } });
      };
      const step = () => guest.states[guest.states.length - 1];

      await guest.sit(room);
      await owner.startWhenFull();
      const playOnUntil = async (ready: () => boolean) => {
        while (true) {
          const prompt = await guest.nextPrompt();
          if (prompt.input.type === "chooseAction") {
            if (ready()) return;
            pass();
          } else guest.reply(answer(prompt)!);
        }
      };
      await playOnUntil(() => step().activePlayerId === "player-1");
      await owner.deal({
        hand: ["Stoke the Flames", "Gitaxian Probe"],
        battlefield: ["Mountain", "Mountain", "Memnite", "Memnite"],
      });
      await playOnUntil(() => step().activePlayerId === "player-0" && step().step === "main1");

      await cast("Stoke the Flames");
      await aimAtOwner();
      expect(await guest.next("payManaCost")).toMatchObject({
        manaCost: "{2}{R}{R}",
        cancellable: true,
      });
      guest.reply({ type: "payManaCost", output: { type: "cancel" } });
      await guest.next("chooseAction");
      expect(guest.card("hand", "Stoke the Flames")).toHaveLength(1);

      await cast("Stoke the Flames");
      await aimAtOwner();
      for (const mountain of guest.card("battlefield", "Mountain")) {
        const { actions } = await guest.next("payManaCost");
        act("payManaCost", actions.find((a) => "cardId" in a && a.cardId === mountain.id)!.id);
      }
      expect((await guest.next("payManaCost")).manaCost).toBe("{2}");
      const [first, second] = guest.card("battlefield", "Memnite");
      act("payManaCost", `convoke:${first.id}`);
      expect((await guest.next("payManaCost")).manaCost).toBe("{1}");
      act("payManaCost", `convoke:${second.id}`);
      await guest.next("chooseAction");
      expect(step().stack).toHaveLength(1);
      for (const memnite of guest.card("battlefield", "Memnite")) expect(memnite.tapped).toBe(true);
      pass();
      await guest.next("chooseAction");
      expect(step().players.find((player) => player.id === "player-1")?.life).toBe(16);

      await cast("Gitaxian Probe");
      await guest.next("chooseBoolean");
      guest.reply({ type: "chooseBoolean", output: { type: "decision", value: true } });
      await aimAtOwner();
      await guest.next("chooseAction");
      pass();
      const shown = await guest.next("revealCards");
      expect(shown.presentation.title).toBe("Gitaxian Probe");
      expect(shown.cards.length).toBeGreaterThan(0);
      expect(shown.cards.every((card) => card.identity.setCode === "M21")).toBe(true);
      guest.reply({ type: "revealCards", output: { type: "revealCardsAcknowledged" } });
      await guest.next("chooseAction");
    },
    60_000,
  );

  it.concurrent(
    "goes through a best of three",
    async () => {
      const { owner, guest, room } = await meet(2);
      await guest.sit(room);
      await owner.startWhenFull();
      const turnOne = (count: number) =>
        vi.waitFor(() => {
          expect(guest.prompts.filter((p) => p.input.type === "mulligan")).toHaveLength(count);
          expect(guest.states[guest.states.length - 1].turn).toBeGreaterThanOrEqual(2);
        }, WAIT);
      await turnOne(1);
      guest.concede();
      await vi.waitFor(
        () => expect(owner.events.filter((e) => e.method === "START_GAME")).toHaveLength(2),
        WAIT,
      );
      await turnOne(2);
      expect(guest.room?.status).toBe("InGame");
      guest.concede();
      await vi.waitFor(() => expect(guest.room?.status).toBe("Finished"), WAIT);
      expect(guest.states[guest.states.length - 1].winnerId).toBe("player-1");
    },
    60_000,
  );

  it.concurrent(
    "tells the player when the owner closes the table",
    async () => {
      const { owner, guest, room } = await meet();
      await guest.sit(room);
      await vi.waitFor(() => expect(owner.tableState).toBe("READY_TO_START"), WAIT);
      await owner.leave();
      await vi.waitFor(() => expect(guest.fatal()).toContain(owner.name), WAIT);
    },
    60_000,
  );

  it.concurrent(
    "gives the owner the win when the player leaves mid-game",
    async () => {
      const { owner, guest, room } = await meet();
      await guest.sit(room);
      await owner.startWhenFull();
      await vi.waitFor(() => expect(guest.prompts.length).toBeGreaterThan(2), WAIT);
      guest.send({ type: "LeaveRoom" });
      await vi.waitFor(() => {
        const end = owner.events.find((event) => event.method === "END_GAME_INFO");
        expect((end?.data as { won?: boolean } | undefined)?.won).toBe(true);
      }, WAIT);
    },
    60_000,
  );

  it.concurrent(
    "publishes the table again when a visitor stands up without starting",
    async () => {
      const { owner, guest, room } = await meet();
      guest.send({ type: "JoinRoom", room_id: room.room_id });
      await vi.waitFor(() => expect(guest.room?.room_id).toBe(room.room_id), WAIT);
      guest.send({ type: "LeaveRoom" });
      await vi.waitFor(async () => {
        const again = await guest.findRoom(owner.name);
        expect(again.room_id).not.toBe(room.room_id);
        expect(again).toMatchObject({ format: "Modern", max_players: 2 });
      }, WAIT);
    },
    60_000,
  );
});
