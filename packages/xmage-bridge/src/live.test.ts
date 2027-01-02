import { connect, createServer, type Socket } from "node:net";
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
import { withKnownPrintings } from "./xmage/knownPrintings.ts";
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
const COMMANDER_DECK = {
  ...deckOf("Isamaru", ["Plains", "M21", "260", 99]),
  commanders: deckOf("", ["Isamaru, Hound of Konda", "CHK", "19", 1]).cards,
} as Deck;
const MODERN = {
  table: { gameType: "Two Player Duel", deckType: "Constructed - Modern", password: "" },
  size: 2,
  deck: OWNER_DECK,
};
const COMMANDER = {
  table: {
    gameType: "Commander Two Player Duel",
    deckType: "Variant Magic - Commander",
    password: "",
  },
  size: 2,
  deck: COMMANDER_DECK,
};
const POD = {
  ...COMMANDER,
  size: 4,
  table: { ...COMMANDER.table, gameType: "Commander Free For All" },
};
const LEFT_POD = { ...POD, table: { ...POD.table, attackOption: "LEFT" } };
const PARTNER_DECK = {
  ...deckOf("Partners", ["Plains", "M21", "260", 98]),
  commanders: deckOf(
    "",
    ["Thrasios, Triton Hero", "C16", "46", 1],
    ["Tymna the Weaver", "C16", "48", 1],
  ).cards,
} as Deck;
const TWO_FACED_DECK = {
  ...deckOf("Esika", ["Plains", "M21", "260", 99]),
  commanders: deckOf("", ["Esika, God of the Tree // The Prismatic Bridge", "KHM", "168", 1]).cards,
} as Deck;
const BRAWL = {
  size: 2,
  table: { gameType: "Brawl Two Player Duel", deckType: "Variant Magic - Brawl", password: "" },
  deck: {
    ...deckOf("Brawl", ["Forest", "M21", "274", 59]),
    commanders: deckOf("", ["Llanowar Elves", "M19", "314", 1]).cards,
  } as Deck,
};
const FREEFORM = {
  ...COMMANDER,
  table: {
    gameType: "Freeform Commander Two Player Duel",
    deckType: "Variant Magic - Freeform Commander",
    password: "",
  },
};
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
    case "payManaCost": {
      const colors = input.manaCost.match(/[WUBRG]/g) ?? [];
      const needed = (action: object) =>
        colors.some((color) => JSON.stringify(action).includes(`Add {${color}}`));
      const source = input.actions.find(needed) ?? input.actions[0];
      return {
        type: "payManaCost",
        output: source ? { type: "act", actionId: source.id } : { type: "cancel" },
      };
    }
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

  async connect(): Promise<void> {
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
  }

  async openTable(winsNeeded = 1, kind = MODERN): Promise<void> {
    await this.connect();
    const created = await this.connection.request<{ tableId: string }>("createTable", {
      name: `Live ${this.name}`,
      winsNeeded,
      playerTypes: Array.from({ length: kind.size }, () => "HUMAN"),
      attackOption: "MULTIPLE",
      ...kind.table,
    });
    await this.sitAt(created.tableId, kind);
  }

  async sitAt(tableId: string, kind: typeof MODERN): Promise<void> {
    this.tableId = tableId;
    await this.connection.request("joinTable", {
      tableId,
      playerName: this.name,
      playerType: "HUMAN",
      skill: 1,
      deck: toProxyDeck(kind.deck),
      ...kind.table,
    });
  }

  async startWhenFull(): Promise<void> {
    await vi.waitFor(() => expect(this.tableState).toBe("READY_TO_START"), WAIT);
    await this.connection.request("startMatch", { tableId: this.tableId });
  }

  deal(zones: Record<string, string[]>, name?: string): Promise<unknown> {
    const { gameId } = this;
    const view = this.events
      .map((event) => (event.data as { gameView?: XmageGameView } | null)?.gameView)
      .findLast((seen) => seen);
    const playerId = view?.players.find((player) =>
      name ? player.name === name : !player.controlled,
    )?.playerId;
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
      client_version: "3.108.0",
      identity: { token: `${encode({ alg: "none" })}.${encode(claims)}.` },
    });
    await vi.waitFor(() => expect(this.ofType("AuthResult")[0]?.success).toBe(true), WAIT);
  }

  async findRoom(owner: string): Promise<RelayRoomInfo> {
    return vi.waitFor(() => {
      this.send({ type: "ListRooms" });
      const room = this.rooms.find(
        (entry) =>
          entry.status === "Lobby" && entry.external_seats?.some((seat) => seat.name === owner),
      );
      if (!room) throw new Error(`no room for ${owner}`);
      return room;
    }, WAIT);
  }

  async join(room: RelayRoomInfo, deck = GUEST_DECK): Promise<void> {
    this.send({ type: "JoinRoom", room_id: room.room_id });
    this.send({ type: "SetDeckSelection", deck_name: deck.name, deck });
    this.send({ type: "SetReady", ready: true });
    await vi.waitFor(() => {
      const me = this.room?.players.find((player) => player.username === this.name);
      expect(me?.selected_deck_name).toBe(deck.name);
    }, WAIT);
  }

  async sit(room: RelayRoomInfo, deck = GUEST_DECK): Promise<void> {
    await this.join(room, deck);
    this.send({ type: "StartGame", format: null });
    await vi.waitFor(() => expect(this.ofType("GameStarted")).toHaveLength(1), WAIT);
  }

  get view(): GameViewDto {
    return this.states[this.states.length - 1];
  }

  player(id: string) {
    return this.view.players.find((player) => player.id === id)!;
  }

  named(name: string) {
    return this.view.players.find((player) => player.name === name)!;
  }

  /** Answers everything until `ready` holds at a priority prompt. */
  async playOnUntil(ready: () => boolean, attack?: () => string): Promise<void> {
    for (;;) {
      const prompt = await this.nextPrompt();
      const { input } = prompt;
      if (input.type === "chooseAction") {
        if (ready()) return;
        this.reply({ type: "chooseAction", output: { type: "pass", exhaustStack: false } });
      } else if (input.type === "chooseAttackers" && attack) {
        const assignments = input.attackers.map(({ attackerId }) => ({
          attackerId,
          targetId: attack(),
        }));
        this.reply({ type: "chooseAttackers", output: { type: "declareAttackers", assignments } });
      } else this.reply(answer(prompt)!);
    }
  }

  async cast(zone: string, name: string): Promise<void> {
    const { actions } = await this.next("chooseAction");
    const [card] = this.card(zone, name);
    const action = actions.find((entry) => entry.type === "cast" && entry.cardId === card?.id);
    expect(action, `${name} castable from ${zone}`).toBeDefined();
    this.reply({ type: "chooseAction", output: { type: "act", actionId: action!.id } });
  }

  async payAll(): Promise<string> {
    const { manaCost } = await this.next("payManaCost");
    while ((await this.nextPrompt()).input.type === "payManaCost") {
      this.reply(answer(await this.nextPrompt())!);
    }
    return manaCost;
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

  private get slot(): string {
    const order = this.ofType("GameStarted")[0]?.player_order as string[] | undefined;
    return `player-${order?.indexOf(this.name) ?? 0}`;
  }

  private sendEnvelope(state: object): void {
    this.send({ type: "BroadcastState", state: { fromPlayer: this.slot, ...state } });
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

  async function meet(winsNeeded = 1, kind = MODERN) {
    const owner = new XmageOwner();
    const guest = new RelayGuest();
    owners.push(owner);
    guests.push(guest);
    await Promise.all([owner.openTable(winsNeeded, kind), guest.enter()]);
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
    "keeps the table listed when a visitor stands up without starting",
    async () => {
      const { owner, guest, room } = await meet();
      guest.send({ type: "JoinRoom", room_id: room.room_id });
      await vi.waitFor(() => expect(guest.room?.room_id).toBe(room.room_id), WAIT);
      guest.send({ type: "LeaveRoom" });
      await vi.waitFor(async () => {
        const again = await guest.findRoom(owner.name);
        expect(again).toMatchObject({ format: "Modern", max_players: 2, players: [] });
      }, WAIT);
    },
    60_000,
  );

  const myMain = (guest: RelayGuest) =>
    guest.view.activePlayerId === "player-0" &&
    guest.view.step === "main1" &&
    guest.view.stack.length === 0;
  const me = (guest: RelayGuest) => guest.player("player-0").name;
  const PLAINS = Array.from({ length: 6 }, () => "Plains");

  it.concurrent(
    "plays a Commander duel with tax, commander damage and the command zone",
    async () => {
      const { owner, guest, room } = await meet(1, COMMANDER);
      expect(room).toMatchObject({ format: "Commander", max_players: 2 });
      guest.autoPlay = false;
      await guest.sit(room, COMMANDER_DECK);
      await owner.startWhenFull();
      await guest.playOnUntil(() => guest.view.activePlayerId === "player-1");
      expect(guest.player("player-0").life).toBe(40);
      expect(guest.card("command", "Isamaru, Hound of Konda")).toHaveLength(1);
      await owner.deal({ battlefield: [...PLAINS, "Mountain"] });
      await guest.playOnUntil(() => myMain(guest));

      await guest.cast("command", "Isamaru, Hound of Konda");
      expect(await guest.payAll()).toBe("{W}");
      const turn = guest.view.turn;
      await guest.playOnUntil(
        () => myMain(guest) && guest.view.turn > turn + 2,
        () => "player-1",
      );
      const [isamaru] = guest.card("battlefield", "Isamaru, Hound of Konda");
      expect(guest.player("player-1")).toMatchObject({
        life: 38,
        commanderDamage: { [isamaru.id]: 2 },
      });
      expect(guest.player("player-0").commanderCasts).toEqual({ [isamaru.id]: 1 });

      await guest.playOnUntil(() => guest.view.activePlayerId === "player-1");
      await owner.deal({ hand: ["Lightning Bolt"] });
      await guest.playOnUntil(() => myMain(guest));
      await guest.cast("hand", "Lightning Bolt");
      await guest.next("chooseBoardTargets");
      const chosen = [{ kind: "card" as const, id: isamaru.id }];
      guest.reply({ type: "chooseBoardTargets", output: { type: "boardTargets", chosen } });
      await guest.payAll();
      await guest.next("chooseAction");
      guest.reply({ type: "chooseAction", output: { type: "pass", exhaustStack: false } });
      expect((await guest.next("chooseBoolean")).presentation.title).toMatch(/command zone/i);
      guest.reply({ type: "chooseBoolean", output: { type: "decision", value: true } });
      await guest.playOnUntil(() => myMain(guest));
      expect(guest.card("command", "Isamaru, Hound of Konda")).toHaveLength(1);
      expect(Object.values(guest.player("player-1").commanderDamage)).toEqual([2]);
      await guest.cast("command", "Isamaru, Hound of Konda");
      expect(await guest.payAll()).toBe("{W}{2}");
      guest.concede();
      await vi.waitFor(() => expect(guest.room?.status).toBe("Finished"), WAIT);
      expect(guest.view.winnerId).toBe("player-1");
    },
    60_000,
  );

  async function podPlayer(tableId: string) {
    const player = new XmageOwner();
    owners.push(player);
    await player.connect();
    await player.sitAt(tableId, POD);
    return player;
  }

  it.concurrent(
    "plays a four-player pod that fills up after the player sat down",
    async () => {
      const { owner, guest, room } = await meet(1, POD);
      expect(room).toMatchObject({ format: "Commander", max_players: 4 });
      guest.autoPlay = false;
      const cat = await podPlayer(owner.tableId);
      await vi.waitFor(async () => {
        const { external_seats } = await guest.findRoom(owner.name);
        expect(external_seats?.map((seat) => seat.name)).toEqual([owner.name, cat.name]);
      }, WAIT);
      await guest.sit(room, COMMANDER_DECK);
      const dan = await podPlayer(owner.tableId);
      await owner.startWhenFull();
      await guest.playOnUntil(() => true);
      expect(guest.view.players.map((player) => player.id).sort()).toEqual([
        "player-0",
        "player-1",
        "player-2",
        "player-3",
      ]);
      expect(guest.named(owner.name).id).toBe("player-1");
      expect(guest.named(cat.name).id).toBe("player-2");
      expect(guest.named(dan.name).id).toBe("player-3");

      await guest.playOnUntil(() => myMain(guest));
      await owner.deal({ battlefield: PLAINS }, me(guest));
      await guest.playOnUntil(() => guest.view.activePlayerId !== "player-0");
      await guest.playOnUntil(() => myMain(guest));
      await guest.cast("command", "Isamaru, Hound of Konda");
      await guest.payAll();
      const { turn } = guest.view;
      await guest.playOnUntil(
        () => guest.view.turn > turn + 4,
        () => "player-3",
      );
      expect(guest.named(dan.name).life).toBe(38);
      expect(Object.values(guest.named(dan.name).commanderDamage)).toEqual([2]);
      expect(guest.named(cat.name).life).toBe(40);

      await dan.concede();
      guest.autoPlay = true;
      guest.reply({ type: "chooseAction", output: { type: "pass", exhaustStack: false } });
      await vi.waitFor(() => expect(guest.player("player-3").status).toBe("conceded"), WAIT);
      expect(guest.room?.status).toBe("InGame");
      guest.concede();
      await vi.waitFor(() => expect(guest.player("player-0").status).toBe("conceded"), WAIT);
      expect(guest.room?.status).toBe("InGame");
      await owner.concede();
      await vi.waitFor(() => expect(guest.room?.status).toBe("Finished"), WAIT);
      expect(guest.view).toMatchObject({ gameOver: true, winnerId: "player-2" });
    },
    90_000,
  );

  it.concurrent(
    "takes back an attack a left-only pod does not allow",
    async () => {
      const { owner, guest, room } = await meet(1, LEFT_POD);
      guest.autoPlay = false;
      await podPlayer(owner.tableId);
      await guest.sit(room, COMMANDER_DECK);
      await podPlayer(owner.tableId);
      await owner.startWhenFull();
      await guest.playOnUntil(() => myMain(guest));
      await owner.deal({ battlefield: ["Grizzly Bears", "Elvish Mystic"] }, me(guest));
      const { turn } = guest.view;
      const upToAttack = async () => {
        for (;;) {
          const prompt = await guest.nextPrompt();
          if (prompt.input.type === "chooseAttackers") return prompt.input;
          if (prompt.input.type === "chooseAction") {
            guest.reply({ type: "chooseAction", output: { type: "pass", exhaustStack: false } });
          } else guest.reply(answer(prompt)!);
        }
      };
      const attack = (
        { attackers }: Extract<PromptInput, { type: "chooseAttackers" }>,
        ...targetIds: string[]
      ) => {
        const assignments = attackers.map(({ attackerId }, index) => ({
          attackerId,
          targetId: targetIds[index] ?? targetIds[0],
        }));
        guest.reply({ type: "chooseAttackers", output: { type: "declareAttackers", assignments } });
      };
      let asked = await upToAttack();
      if (guest.view.turn === turn) {
        guest.reply({
          type: "chooseAttackers",
          output: { type: "declareAttackers", assignments: [] },
        });
        asked = await upToAttack();
      }
      expect(asked.attackers).toHaveLength(2);
      expect(asked.attackers[0].validTargetIds).toHaveLength(3);
      const order = guest.view.players.map(({ id }) => id);
      const at = (step: number) => order[(order.indexOf("player-0") + step) % 4];
      attack(asked, at(1), at(2));
      const again = await guest.next("chooseAttackers");
      const [allowed] = again.attackers[0].validTargetIds;
      expect([at(1), at(3)]).toContain(allowed);
      expect(again.attackers.map(({ validTargetIds }) => validTargetIds)).toEqual([
        [allowed],
        [allowed],
      ]);
      expect(JSON.stringify(guest.ofType("ChatMessage"))).toContain("can only attack");
      attack(again, allowed);
      await guest.playOnUntil(() => guest.view.activePlayerId !== "player-0");
      const hurt = guest.view.players.filter(({ life }) => life < 40);
      expect(hurt.map(({ id, life }) => [id, life])).toEqual([[allowed, 37]]);
      const nextTurn = await upToAttack();
      expect(nextTurn.attackTargets.map(({ id }) => id)).toEqual([allowed]);
    },
    90_000,
  );

  it.concurrent(
    "lets a friend join a pod after the first player pressed Start",
    async () => {
      const { owner, guest, room } = await meet(1, POD);
      const friend = new RelayGuest();
      guests.push(friend);
      await friend.enter();
      await guest.sit(room, COMMANDER_DECK);
      const second = await friend.findRoom(owner.name);
      expect(second.room_id).not.toBe(room.room_id);
      expect(second.external_seats).toHaveLength(2);
      await friend.sit(second, COMMANDER_DECK);
      await podPlayer(owner.tableId);
      await owner.startWhenFull();
      await vi.waitFor(() => {
        expect(guest.view?.turn).toBeGreaterThanOrEqual(3);
        expect(friend.view?.turn).toBeGreaterThanOrEqual(3);
      }, WAIT);
      const names = ({ view }: RelayGuest) => view.players.map(({ name }) => name).sort();
      expect(names(friend)).toEqual(names(guest));
      expect(names(friend)).toHaveLength(4);
      friend.send({ type: "LeaveRoom" });
      const { turn } = guest.view;
      await vi.waitFor(() => expect(guest.view.turn).toBeGreaterThan(turn + 1), WAIT);
      expect(guest.fatal()).toBeUndefined();
      expect(guest.room?.status).toBe("InGame");
    },
    90_000,
  );

  it.concurrent.each([
    ["partner commanders", COMMANDER, PARTNER_DECK, 2],
    ["a double-faced commander", COMMANDER, TWO_FACED_DECK, 1],
    ["Brawl", BRAWL, BRAWL.deck, 1],
    ["Freeform Commander", FREEFORM, COMMANDER_DECK, 1],
  ])(
    "plays %s",
    async (_what, kind, deck, commanders) => {
      const { owner, guest, room } = await meet(1, kind);
      guest.autoPlay = false;
      await guest.sit(room, deck);
      await owner.startWhenFull();
      await guest.playOnUntil(() => guest.view.activePlayerId === "player-1");
      const lands = ["Plains", "Island", "Swamp", "Mountain", "Forest"];
      await owner.deal({ battlefield: [...lands, ...lands] });
      await guest.playOnUntil(() => myMain(guest));
      const zone = guest.view.zones.find((z) => z.zone === "command" && z.ownerId === "player-0");
      expect(zone?.cards).toHaveLength(commanders);
      for (let count = 1; count <= commanders; count++) {
        const { actions } = await guest.next("chooseAction");
        const ids = new Set(zone?.cards.map((card) => card.id));
        const cast = actions.find((entry) => entry.type === "cast" && ids.has(entry.cardId));
        expect(cast, JSON.stringify(actions)).toBeDefined();
        guest.reply({ type: "chooseAction", output: { type: "act", actionId: cast!.id } });
        await guest.playOnUntil(
          () =>
            Object.keys(guest.player("player-0").commanderCasts).length === count && myMain(guest),
        );
      }
      expect(Object.values(guest.player("player-0").commanderCasts)).toEqual(
        Array.from({ length: commanders }, () => 1),
      );
    },
    60_000,
  );

  it.concurrent(
    "seats two friends at the same pod",
    async () => {
      const { owner, guest, room } = await meet(1, POD);
      const friend = new RelayGuest();
      guests.push(friend);
      await friend.enter();
      const cat = await podPlayer(owner.tableId);
      await guest.join(room, COMMANDER_DECK);
      await friend.join(room, COMMANDER_DECK);
      guest.send({ type: "StartGame", format: null });
      await owner.startWhenFull();
      await vi.waitFor(() => {
        expect(guest.view?.turn).toBeGreaterThanOrEqual(3);
        expect(friend.view?.turn).toBeGreaterThanOrEqual(3);
      }, WAIT);
      const seats = ({ view }: RelayGuest) =>
        view.players.map(({ id, name }) => `${id} ${name}`).sort();
      expect(seats(friend)).toEqual(seats(guest));
      expect(friend.view.players.find((player) => player.isHuman)?.id).toBe("player-1");
      const handOf = ({ view }: RelayGuest, id: string) =>
        view.zones.find((entry) => entry.zone === "hand" && entry.ownerId === id)?.cards ?? [];
      expect(handOf(guest, "player-1").every((card) => card.visibility === "hidden")).toBe(true);

      guest.send({ type: "LeaveRoom" });
      await vi.waitFor(() => expect(friend.player("player-0").status).not.toBe("playing"), WAIT);
      expect(friend.fatal()).toBeUndefined();
      await owner.concede();
      await cat.concede();
      await vi.waitFor(() => expect(friend.room?.status).toBe("Finished"), WAIT);
      expect(friend.view.winnerId).toBe("player-1");
    },
    90_000,
  );
});

/** Forwards to a local port, and can cut everything that goes through it. */
class Cable {
  private readonly sockets = new Set<Socket>();
  private readonly server = createServer((near) => {
    const far = connect(this.port, "127.0.0.1");
    for (const [from, to] of [
      [near, far],
      [far, near],
    ]) {
      this.sockets.add(from);
      from.on("error", () => undefined);
      from.on("close", () => {
        this.sockets.delete(from);
        to.destroy();
      });
      from.pipe(to);
    }
  });
  private readonly port: number;

  constructor(port: number) {
    this.port = port;
  }

  async plugIn(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    return `ws://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }

  cut(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  unplug(): void {
    this.cut();
    this.server.close();
  }
}

describe.skipIf(!LIVE)("printings XMage lacks", () => {
  const owner = new XmageOwner();
  beforeAll(() => owner.connect());
  afterAll(() => owner.leave());

  it("replaces promos with a printing it has", async () => {
    const promos = deckOf(
      "Promos",
      ["Sacred Foundry", "peoe", "256s", 1],
      ["Hallowed Fountain", "pecl", "265", 1],
      ["Ugin, Eye of the Storms", "ptdm", "1", 1],
      ["Forest", "m21", "274", 1],
    );
    const { cards } = await withKnownPrintings(owner.connection, toProxyDeck(promos));
    expect(cards.map(({ setCode }) => setCode)).toEqual(["", "", "", "m21"]);
  });

  it("names a card it does not have", async () => {
    const deck = toProxyDeck(deckOf("Unknown", ["No Such Card", "trk", "179", 1]));
    await expect(withKnownPrintings(owner.connection, deck)).rejects.toThrow("No Such Card");
  });
});

describe.skipIf(!LIVE)("a bridge whose connections drop", () => {
  it("goes on with the game", async () => {
    const proxy = new Cable(Number(new URL(config!.proxyUrl).port));
    const relay = new Cable(Number(new URL(config!.relayUrl).port));
    const bridge = new Bridge(
      { ...config!, proxyUrl: await proxy.plugIn(), relayUrl: await relay.plugIn() },
      { log: () => undefined },
    );
    await bridge.start();
    const owner = new XmageOwner();
    const guest = new RelayGuest();
    try {
      await Promise.all([owner.openTable(), guest.enter()]);
      await guest.sit(await guest.findRoom(owner.name));
      await owner.startWhenFull();
      const reach = (turn: number) =>
        vi.waitFor(() => expect(guest.view?.turn).toBeGreaterThanOrEqual(turn), WAIT);
      await reach(2);
      proxy.cut();
      await reach(guest.view.turn + 3);
      relay.cut();
      await reach(guest.view.turn + 3);
      proxy.cut();
      relay.cut();
      await reach(guest.view.turn + 3);
      expect(guest.fatal()).toBeUndefined();
      await owner.concede();
      await vi.waitFor(() => expect(guest.room?.status).toBe("Finished"), WAIT);
      expect(guest.view.winnerId).toBe("player-0");
    } finally {
      await owner.leave();
      guest.close();
      await bridge.stop();
      proxy.unplug();
      relay.unplug();
    }
  }, 90_000);
});
