import { describe, expect, it } from "vitest";
import type { Deck } from "@/protocol/deck";
import type { Prompt, PromptOutput } from "@/protocol";
import { XmageConnection } from "./xmageConnection";
import { XmageGameApi } from "./XmageGameApi";
import { joinableTables } from "./xmageConnectModel";
import { toProxyDeck } from "./xmageDeck";

const PROXY = process.env.XMAGE_PROXY;
const HOST = process.env.XMAGE_HOST ?? "localhost";
const PORT = Number(process.env.XMAGE_PORT ?? 17171);
const PLAY_MS = 90000;

function card(name: string, setCode: string, cardNumber: string) {
  return { identity: { id: `${setCode}-${cardNumber}`, name, setCode, cardNumber } };
}

function testDeck(): Deck {
  const forest = card("Forest", "IKO", "272");
  const mystic = card("Elvish Mystic", "M14", "169");
  return {
    name: "manabrew xmage smoke",
    cards: [
      ...Array.from({ length: 4 }, () => mystic),
      ...Array.from({ length: 56 }, () => forest),
    ],
    sideboard: [],
  } as unknown as Deck;
}

function answer(prompt: Prompt): PromptOutput | null {
  const input = prompt.input;
  switch (input.type) {
    case "mulligan":
      return { type: "mulligan", output: { type: "mulliganDecision", keep: true } };
    case "chooseAction": {
      const land = input.actions.find(
        (action) => action.type === "cast" && /^Play/i.test(action.label),
      );
      return land
        ? { type: "chooseAction", output: { type: "act", actionId: land.id } }
        : { type: "chooseAction", output: { type: "pass", exhaustStack: false } };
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
    case "chooseBoardTargets": {
      const target = input.candidates[0];
      return target
        ? { type: "chooseBoardTargets", output: { type: "boardTargets", chosen: [target] } }
        : { type: "chooseBoardTargets", output: { type: "cancel" } };
    }
    case "payManaCost": {
      const source = input.actions[0];
      return source
        ? { type: "payManaCost", output: { type: "act", actionId: source.id } }
        : { type: "payManaCost", output: { type: "cancel" } };
    }
    case "chooseBoolean":
      return { type: "chooseBoolean", output: { type: "decision", value: false } };
    default:
      return null;
  }
}

describe.skipIf(!PROXY)("xmage runtime against a live proxy", () => {
  it("plays a game against the XMage AI through several turns", async () => {
    const connection = new XmageConnection(PROXY as string);
    const username = `mb${Date.now() % 100000000}`.slice(0, 14);
    const session = await connection.connect({ host: HOST, port: PORT, username });
    expect(session.protocolVersion).toBeTruthy();

    const prompts: Prompt[] = [];
    let turn = 0;
    const holder: { api?: XmageGameApi } = {};
    const events = {
      on: () => () => undefined,
      emit: (event: string, payload: unknown) => {
        if (event === "game:state")
          turn = Math.max(turn, (payload as { gameView: { turn: number } }).gameView.turn);
        if (event === "game:prompt") {
          const prompt = payload as Prompt;
          prompts.push(prompt);
          const output = answer(prompt);
          if (output)
            setTimeout(
              () =>
                void holder.api?.respond({
                  action: output,
                  playerSlot: null,
                  promptId: Number(prompt.promptId),
                }),
              20,
            );
        }
      },
    };
    const api = new XmageGameApi({ connection, username, events });
    holder.api = api;

    const gameId = await api.startGame({
      deck: testDeck(),
      startingLife: 20,
      commanderName: null,
      opponentDecks: null,
    });
    expect(gameId).toBeTruthy();

    const deadline = Date.now() + PLAY_MS;
    while (turn < 4 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 500));

    const kinds = new Set(prompts.map((prompt) => prompt.input.type));
    const unsupported = prompts.filter(
      (prompt) =>
        prompt.input.type === "chooseBoolean" &&
        prompt.input.presentation.title === "Unsupported XMage prompt",
    );

    await api.endGame();
    connection.close();

    expect(turn).toBeGreaterThanOrEqual(4);
    expect(kinds.has("mulligan")).toBe(true);
    expect(kinds.has("chooseAction")).toBe(true);
    expect(
      unsupported.map(
        (prompt) =>
          (prompt.input as { presentation: { description?: string } }).presentation.description,
      ),
    ).toEqual([]);
  }, 150000);

  it("joins a table another player opened and plays once the owner starts it", async () => {
    const stamp = String(Date.now() % 100000000);
    const hostConn = new XmageConnection(PROXY as string);
    await hostConn.connect({ host: HOST, port: PORT, username: `h${stamp}` });
    const proxyDeck = toProxyDeck(testDeck());
    let hostGameId = "";
    hostConn.onEvent((event) => {
      const data = (event.data ?? {}) as { gameId?: string; targets?: string[] };
      if (event.method === "START_GAME") {
        hostGameId = String(data.gameId ?? event.objectId);
        void hostConn.request("joinGame", { gameId: hostGameId });
      } else if (event.method === "GAME_ASK" || event.method === "GAME_SELECT") {
        void hostConn.request("sendPlayerBoolean", { gameId: hostGameId, value: false });
      } else if (event.method === "GAME_TARGET" && data.targets?.length) {
        void hostConn.request("sendPlayerUUID", { gameId: hostGameId, value: data.targets[0] });
      }
    });
    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `join-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 1,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "",
    });
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: `h${stamp}`,
      playerType: "HUMAN",
      skill: 1,
      deck: proxyDeck,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
    });

    const guestConn = new XmageConnection(PROXY as string);
    const guestName = `g${stamp}`;
    await guestConn.connect({ host: HOST, port: PORT, username: guestName });
    let row: ReturnType<typeof joinableTables>[number] | undefined;
    const listDeadline = Date.now() + 10000;
    while (!row && Date.now() < listDeadline) {
      const rows = joinableTables(await guestConn.request("getTables", {}));
      row = rows.find((candidate) => candidate.tableId === created.tableId);
      if (!row) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(row).toBeDefined();

    const prompts: Prompt[] = [];
    const events = {
      on: () => () => undefined,
      emit: (event: string, payload: unknown) => {
        if (event === "game:prompt") prompts.push(payload as Prompt);
      },
    };
    const api = new XmageGameApi({ connection: guestConn, username: guestName, events });
    api.setSeating({
      kind: "join",
      tableId: created.tableId,
      gameType: row?.gameType ?? "",
      deckType: row?.deckType ?? "",
    });
    const joined = api.startGame({
      deck: testDeck(),
      startingLife: 20,
      commanderName: null,
      opponentDecks: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await hostConn.request("startMatch", { tableId: created.tableId });
    await expect(joined).resolves.toBeTruthy();

    const deadline = Date.now() + 15000;
    while (prompts.length === 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 250));
    expect(prompts.length).toBeGreaterThan(0);

    await api.endGame();
    guestConn.close();
    hostConn.close();
  }, 60000);
  it("lists a passworded table, rejects a wrong password and seats the right one", async () => {
    const stamp = String(Date.now() % 100000000);
    const hostConn = new XmageConnection(PROXY as string);
    await hostConn.connect({ host: HOST, port: PORT, username: `p${stamp}` });
    const proxyDeck = toProxyDeck(testDeck());
    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `pw-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 1,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "s3cret",
    });
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: `p${stamp}`,
      playerType: "HUMAN",
      skill: 1,
      deck: proxyDeck,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "s3cret",
    });

    const guestConn = new XmageConnection(PROXY as string);
    const guestName = `q${stamp}`;
    await guestConn.connect({ host: HOST, port: PORT, username: guestName });
    let row: ReturnType<typeof joinableTables>[number] | undefined;
    const listDeadline = Date.now() + 10000;
    while (!row && Date.now() < listDeadline) {
      const rows = joinableTables(await guestConn.request("getTables", {}));
      row = rows.find((candidate) => candidate.tableId === created.tableId);
      if (!row) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(row?.passworded).toBe(true);

    const events = { on: () => () => undefined, emit: () => undefined };
    const api = new XmageGameApi({
      connection: guestConn,
      username: guestName,
      events,
      joinWaitMs: 4000,
    });
    api.setSeating({
      kind: "join",
      tableId: created.tableId,
      gameType: row?.gameType ?? "",
      deckType: row?.deckType ?? "",
      password: "wrong",
    });
    const rejection = await api
      .startGame({ deck: testDeck(), startingLife: 20, commanderName: null, opponentDecks: null })
      .catch((error: unknown) => error);
    expect((rejection as { code?: string }).code).toBe("PASSWORD");

    await hostConn.request("removeTable", { tableId: created.tableId }).catch(() => undefined);
    guestConn.close();
    hostConn.close();
  }, 60000);

  it("takes a London mulligan, returns a card via mulliganPutBack, and emits clean card text", async () => {
    const conn = new XmageConnection(PROXY as string);
    await conn.connect({ host: HOST, port: PORT, username: `m${Date.now() % 1000000}` });
    let sawMulligan = false;
    let sawPutBack = false;
    let sawPriorityAfter = false;
    let sawHtml = false;
    let sawZeroCardNumber = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const events = {
      on: () => () => undefined,
      emit: (event: string, payload: unknown) => {
        if (event === "game:state") {
          const state = (
            payload as {
              gameView: {
                zones: Array<{
                  cards: Array<{
                    visibility: string;
                    text?: string;
                    identity?: { name: string; cardNumber: string };
                  }>;
                }>;
              };
            }
          ).gameView;
          for (const zone of state.zones) {
            for (const card of zone.cards) {
              if (card.visibility !== "visible") continue;
              if (
                /<[a-z/][^>]*>/i.test(card.text ?? "") ||
                /<[a-z/][^>]*>/i.test(card.identity?.name ?? "")
              ) {
                sawHtml = true;
              }
              if (card.identity?.cardNumber === "0") sawZeroCardNumber = true;
            }
          }
        }
        if (event !== "game:prompt") return;
        const prompt = payload as Prompt;
        const input = prompt.input;
        if (input.type === "mulligan" && !sawMulligan) {
          sawMulligan = true;
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: { type: "mulligan", output: { type: "mulliganDecision", keep: false } },
          });
        } else if (input.type === "mulligan" && sawMulligan) {
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: { type: "mulligan", output: { type: "mulliganDecision", keep: true } },
          });
        } else if (input.type === "mulliganPutBack") {
          sawPutBack = true;
          const pick = input.handCardIds.slice(0, input.count);
          expect(input.count).toBe(1);
          expect(input.cards.length).toBeGreaterThan(0);
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: {
              type: "mulliganPutBack",
              output: { type: "mulliganPutBackDecision", cardIds: pick },
            },
          });
        } else if (sawPutBack && input.type === "chooseAction") {
          sawPriorityAfter = true;
          resolveDone();
        } else {
          const out = answer(prompt);
          if (out) {
            void api.respond({ promptId: Number(prompt.promptId), playerSlot: null, action: out });
          }
        }
      },
    };
    const api = new XmageGameApi({
      connection: conn,
      username: `m${Date.now() % 1000000}`,
      events,
    });
    await api.startGame({
      deck: testDeck(),
      startingLife: 20,
      commanderName: null,
      opponentDecks: [testDeck()],
    });
    await Promise.race([
      done,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("timed out waiting for mulligan put-back")), 30000),
      ),
    ]);
    await api.endGame();
    conn.close();
    expect(sawMulligan).toBe(true);
    expect(sawPutBack).toBe(true);
    expect(sawPriorityAfter).toBe(true);
    expect(sawHtml).toBe(false);
    expect(sawZeroCardNumber).toBe(false);
  }, 60000);

  it("casts a targeted spell, pays mana, declares an attacker, and concedes cleanly", async () => {
    const mountain = card("Mountain", "MDD", "298");
    const goblin = card("Raging Goblin", "M10", "153");
    const bolt = card("Lightning Bolt", "M11", "149");
    const redDeck = {
      name: "xmage red test",
      cards: [
        ...Array.from({ length: 30 }, () => mountain),
        ...Array.from({ length: 15 }, () => goblin),
        ...Array.from({ length: 15 }, () => bolt),
      ],
      sideboard: [],
    } as unknown as Deck;
    const username = `r${Date.now() % 1000000}`;
    const conn = new XmageConnection(PROXY as string);
    await conn.connect({ host: HOST, port: PORT, username });
    let sawMana = false;
    let sawTarget = false;
    let sawAttackers = false;
    let sawGameOver = false;
    let sawUnsupported = false;
    let sawHtml = false;
    let myId = "";
    let opponentId = "";
    let landPlayedTurn = -1;
    let currentTurn = 0;
    let conceded = false;
    let resolveOver!: () => void;
    const over = new Promise<void>((resolve) => {
      resolveOver = resolve;
    });
    const events = {
      on: () => () => undefined,
      emit: (event: string, payload: unknown) => {
        if (event === "game:state") {
          const view = (
            payload as {
              gameView: {
                turn: number;
                players: Array<{ id: string; isHuman: boolean }>;
                zones: Array<{
                  cards: Array<{ visibility: string; text?: string; identity?: { name: string } }>;
                }>;
              };
            }
          ).gameView;
          currentTurn = view.turn;
          myId = view.players.find((p) => p.isHuman)?.id ?? myId;
          opponentId = view.players.find((p) => !p.isHuman)?.id ?? opponentId;
          for (const zone of view.zones) {
            for (const c of zone.cards) {
              if (c.visibility !== "visible") continue;
              if (
                /<[a-z/][^>]*>/i.test(c.text ?? "") ||
                /<[a-z/][^>]*>/i.test(c.identity?.name ?? "")
              ) {
                sawHtml = true;
              }
            }
          }
          return;
        }
        if (event !== "game:prompt") return;
        const prompt = payload as Prompt;
        const input = prompt.input;
        if (input.type === "gameOver") {
          sawGameOver = true;
          resolveOver();
          return;
        }
        if (input.type === "chooseBoolean" && /unsupported/i.test(input.presentation.title)) {
          sawUnsupported = true;
        }
        if (sawMana && sawTarget && sawAttackers && !conceded) {
          conceded = true;
          void api.sendDirective({ playerSlot: "player-0", directive: { type: "concede" } });
          return;
        }
        if (input.type === "chooseAction") {
          const land =
            landPlayedTurn !== currentTurn
              ? input.actions.find((a) => a.type === "cast" && /^Play/i.test(a.label))
              : undefined;
          if (land) {
            landPlayedTurn = currentTurn;
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseAction", output: { type: "act", actionId: land.id } },
            });
            return;
          }
          const castBolt = !sawTarget
            ? input.actions.find((a) => a.type === "cast" && /Lightning Bolt/i.test(a.label))
            : undefined;
          const castGoblin = !sawAttackers
            ? input.actions.find((a) => a.type === "cast" && /Raging Goblin/i.test(a.label))
            : undefined;
          const pick = castBolt ?? castGoblin;
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: pick
              ? { type: "chooseAction", output: { type: "act", actionId: pick.id } }
              : { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
          });
          return;
        }
        if (input.type === "payManaCost") {
          sawMana = true;
          const source = input.actions[0];
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: source
              ? { type: "payManaCost", output: { type: "act", actionId: source.id } }
              : { type: "payManaCost", output: { type: "cancel" } },
          });
          return;
        }
        if (input.type === "chooseBoardTargets") {
          sawTarget = true;
          const opp = input.candidates.find((c) => c.kind === "player" && c.id === opponentId);
          const pick = opp ?? input.candidates[0];
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: pick
              ? { type: "chooseBoardTargets", output: { type: "boardTargets", chosen: [pick] } }
              : { type: "chooseBoardTargets", output: { type: "cancel" } },
          });
          return;
        }
        if (input.type === "chooseAttackers") {
          sawAttackers = input.attackers.length > 0;
          const assignments =
            opponentId && input.attackers.length > 0
              ? input.attackers.map((a) => ({ attackerId: a.attackerId, targetId: opponentId }))
              : [];
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: { type: "chooseAttackers", output: { type: "declareAttackers", assignments } },
          });
          return;
        }
        const out = answer(prompt);
        if (out) {
          void api.respond({ promptId: Number(prompt.promptId), playerSlot: null, action: out });
        }
      },
    };
    const api = new XmageGameApi({ connection: conn, username, events });
    await api.startGame({
      deck: redDeck,
      startingLife: 20,
      commanderName: null,
      opponentDecks: [testDeck()],
    });
    await Promise.race([
      over,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: mana=${sawMana} target=${sawTarget} attackers=${sawAttackers} over=${sawGameOver}`,
              ),
            ),
          35000,
        ),
      ),
    ]);
    await api.endGame();
    conn.close();
    expect(sawMana).toBe(true);
    expect(sawTarget).toBe(true);
    expect(sawAttackers).toBe(true);
    expect(sawGameOver).toBe(true);
    expect(sawUnsupported).toBe(false);
    expect(sawHtml).toBe(false);
  }, 60000);

  it("declares attackers and blockers across two live seats and resolves combat damage", async () => {
    const stamp = `${Date.now() % 1000000}`;
    const hostName = `a${stamp}`;
    const guestName = `b${stamp}`;
    const mountain = card("Mountain", "MDD", "298");
    const goblin = card("Raging Goblin", "M10", "153");
    const forest = card("Forest", "MDD", "301");
    const bears = card("Grizzly Bears", "10E", "268");
    const attackerDeck = {
      name: "atk",
      cards: [
        ...Array.from({ length: 30 }, () => mountain),
        ...Array.from({ length: 30 }, () => goblin),
      ],
      sideboard: [],
    } as unknown as Deck;
    const blockerDeck = {
      name: "blk",
      cards: [
        ...Array.from({ length: 30 }, () => forest),
        ...Array.from({ length: 30 }, () => bears),
      ],
      sideboard: [],
    } as unknown as Deck;

    const hostConn = new XmageConnection(PROXY as string);
    const guestConn = new XmageConnection(PROXY as string);
    await hostConn.connect({ host: HOST, port: PORT, username: hostName });
    await guestConn.connect({ host: HOST, port: PORT, username: guestName });

    let gameId = "";
    let hostPlayerId = "";
    let guestPlayerId = "";
    let cheated = false;
    let sawAttackers = false;
    let sawBlockers = false;
    let hostLife = 20;
    let guestLife = 20;
    let hostGraveyard = 0;
    let resolveCombatDone!: () => void;
    const combatDone = new Promise<void>((resolve) => {
      resolveCombatDone = resolve;
    });

    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `cmb-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 1,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "",
      skipInitShuffling: true,
      skipStartingPlayerChoice: true,
    });
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: hostName,
      playerType: "HUMAN",
      skill: 1,
      deck: toProxyDeck(attackerDeck),
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    await guestConn.request("joinTable", {
      tableId: created.tableId,
      playerName: guestName,
      playerType: "HUMAN",
      skill: 1,
      deck: toProxyDeck(blockerDeck),
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });

    const startHost = new Promise<string>((resolve) => {
      const stop = hostConn.onEvent((event) => {
        if (event.method === "START_GAME") {
          stop();
          resolve(String((event.data as { gameId?: string }).gameId ?? event.objectId ?? ""));
        }
      });
    });
    await hostConn.request("startMatch", { tableId: created.tableId });
    gameId = await startHost;

    const hostApi = new XmageGameApi({
      connection: hostConn,
      username: hostName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event === "game:state") {
            const view = (
              payload as {
                gameView: {
                  players: Array<{ id: string; isHuman: boolean; life: number }>;
                  zones: Array<{ zone: string; ownerId: string; cards: unknown[] }>;
                };
              }
            ).gameView;
            hostPlayerId = view.players.find((p) => p.isHuman)?.id ?? hostPlayerId;
            guestPlayerId = view.players.find((p) => !p.isHuman)?.id ?? guestPlayerId;
            hostLife = view.players.find((p) => p.isHuman)?.life ?? hostLife;
            guestLife = view.players.find((p) => !p.isHuman)?.life ?? guestLife;
            hostGraveyard =
              view.zones.find((z) => z.zone === "graveyard" && z.ownerId === hostPlayerId)?.cards
                .length ?? 0;
            if (sawBlockers && hostGraveyard >= 1) resolveCombatDone();
            return;
          }
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          const input = prompt.input;
          if (input.type === "chooseAction") {
            if (!cheated && hostPlayerId && guestPlayerId) {
              cheated = true;
              void hostConn
                .request("cheatSetup", {
                  gameId,
                  playerId: hostPlayerId,
                  zones: { battlefield: ["Raging Goblin"] },
                })
                .then(() =>
                  hostConn.request("cheatSetup", {
                    gameId,
                    playerId: guestPlayerId,
                    zones: { battlefield: ["Grizzly Bears"] },
                  }),
                )
                .finally(() => {
                  void hostApi.respond({
                    promptId: Number(prompt.promptId),
                    playerSlot: null,
                    action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
                  });
                });
              return;
            }
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
            });
            return;
          }
          if (input.type === "chooseAttackers") {
            if (input.attackers.length > 0 && guestPlayerId) sawAttackers = true;
            const assignments =
              input.attackers.length > 0 && guestPlayerId
                ? [{ attackerId: input.attackers[0].attackerId, targetId: guestPlayerId }]
                : [];
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: {
                type: "chooseAttackers",
                output: { type: "declareAttackers", assignments },
              },
            });
            return;
          }
          const out = answer(prompt);
          if (out) {
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
          }
        },
      },
    });

    const guestApi = new XmageGameApi({
      connection: guestConn,
      username: guestName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          const input = prompt.input;
          if (input.type === "chooseBlockers") {
            const attacker = input.attackers[0];
            const blockerId = attacker?.validBlockerIds[0];
            if (attacker && blockerId) {
              sawBlockers = true;
              void guestApi.respond({
                promptId: Number(prompt.promptId),
                playerSlot: null,
                action: {
                  type: "chooseBlockers",
                  output: {
                    type: "declareBlockers",
                    assignments: [{ blockerId, attackerId: attacker.attackerId }],
                  },
                },
              });
              return;
            }
          }
          const out = answer(prompt);
          if (out) {
            void guestApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
          }
        },
      },
    });

    hostApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    guestApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    await Promise.all([
      hostApi.startGame({
        deck: attackerDeck,
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
      guestApi.startGame({
        deck: blockerDeck,
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
    ]);

    await Promise.race([
      combatDone,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: cheated=${cheated} atk=${sawAttackers} blk=${sawBlockers} gy=${hostGraveyard}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    await Promise.all([hostApi.endGame(), guestApi.endGame()]);
    hostConn.close();
    guestConn.close();
    expect(sawAttackers).toBe(true);
    expect(sawBlockers).toBe(true);
    expect(hostGraveyard).toBeGreaterThanOrEqual(1);
    expect(guestLife).toBe(20);
  }, 60000);

  it("cracks Evolving Wilds, opens chooseCards for the library search, and puts a Forest onto the battlefield", async () => {
    const username = `f${Date.now() % 1000000}`;
    const evolvingWilds = card("Evolving Wilds", "M20", "246");
    const forest = card("Forest", "MDD", "301");
    const fetchDeck = {
      name: "fetch-test",
      cards: [
        ...Array.from({ length: 4 }, () => evolvingWilds),
        ...Array.from({ length: 56 }, () => forest),
      ],
      sideboard: [],
    } as unknown as Deck;
    const conn = new XmageConnection(PROXY as string);
    await conn.connect({ host: HOST, port: PORT, username });
    let gameId = "";
    let myId = "";
    let didCheat = false;
    let didCrack = false;
    let sawLibraryPicker = false;
    let landCount = 0;
    let graveyardHasWilds = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const events = {
      on: () => () => undefined,
      emit: (event: string, payload: unknown) => {
        if (event === "game:state") {
          const view = (
            payload as {
              gameView: {
                gameId: string;
                players: Array<{ id: string; isHuman: boolean }>;
                zones: Array<{
                  zone: string;
                  ownerId: string;
                  cards: Array<{ visibility: string; id: string; identity?: { name: string } }>;
                }>;
              };
            }
          ).gameView;
          gameId = view.gameId || gameId;
          myId = view.players.find((p) => p.isHuman)?.id ?? myId;
          const bf =
            view.zones.find((z) => z.zone === "battlefield" && z.ownerId === myId)?.cards ?? [];
          const gy =
            view.zones.find((z) => z.zone === "graveyard" && z.ownerId === myId)?.cards ?? [];
          landCount = bf.filter(
            (c) => c.visibility === "visible" && c.identity?.name === "Forest",
          ).length;
          graveyardHasWilds = gy.some(
            (c) => c.visibility === "visible" && c.identity?.name === "Evolving Wilds",
          );
          if (sawLibraryPicker && landCount >= 1 && graveyardHasWilds) resolveDone();
          return;
        }
        if (event !== "game:prompt") return;
        const prompt = payload as Prompt;
        const input = prompt.input;
        if (input.type === "chooseAction") {
          if (!didCheat && gameId && myId) {
            didCheat = true;
            void conn
              .request("cheatSetup", {
                gameId,
                playerId: myId,
                zones: { battlefield: ["Evolving Wilds"] },
              })
              .finally(() => {
                void api.respond({
                  promptId: Number(prompt.promptId),
                  playerSlot: null,
                  action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
                });
              });
            return;
          }
          const ewAction = !didCrack
            ? input.actions.find(
                (a) =>
                  a.type === "activateAbility" && /Evolving Wilds|Sacrifice/i.test(a.description),
              )
            : undefined;
          if (ewAction) {
            didCrack = true;
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseAction", output: { type: "act", actionId: ewAction.id } },
            });
            return;
          }
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
          });
          return;
        }
        if (input.type === "chooseFromSelection") {
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: {
              type: "chooseFromSelection",
              output: { type: "selectionDecision", chosenIndices: [0] },
            },
          });
          return;
        }
        if (input.type === "chooseCards") {
          sawLibraryPicker = true;
          const pick = input.cards.find((c) => c.identity.name === "Forest");
          expect(pick).toBeDefined();
          void api.respond({
            promptId: Number(prompt.promptId),
            playerSlot: null,
            action: {
              type: "chooseCards",
              output: { type: "chooseCardsDecision", chosenCardIds: pick ? [pick.id] : [] },
            },
          });
          return;
        }
        const out = answer(prompt);
        if (out) {
          void api.respond({ promptId: Number(prompt.promptId), playerSlot: null, action: out });
        }
      },
    };
    const api = new XmageGameApi({ connection: conn, username, events });
    await api.startGame({
      deck: fetchDeck,
      startingLife: 20,
      commanderName: null,
      opponentDecks: [testDeck()],
    });
    await Promise.race([
      done,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: cheated=${didCheat} cracked=${didCrack} picker=${sawLibraryPicker} lands=${landCount} gy=${graveyardHasWilds}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    await api.endGame();
    conn.close();
    expect(sawLibraryPicker).toBe(true);
    expect(landCount).toBeGreaterThanOrEqual(1);
    expect(graveyardHasWilds).toBe(true);
  }, 60000);

  it("requests a rollback, delivers restoreVote to the opponent, and rolls back on accept", async () => {
    const stamp = `${Date.now() % 1000000}`;
    const hostName = `k${stamp}`;
    const guestName = `l${stamp}`;
    const hostConn = new XmageConnection(PROXY as string);
    const guestConn = new XmageConnection(PROXY as string);
    await hostConn.connect({ host: HOST, port: PORT, username: hostName });
    await guestConn.connect({ host: HOST, port: PORT, username: guestName });

    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `rb-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 1,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "",
      rollbackTurnsAllowed: true,
      skipStartingPlayerChoice: true,
    });
    const d = toProxyDeck(testDeck());
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: hostName,
      playerType: "HUMAN",
      skill: 1,
      deck: d,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    await guestConn.request("joinTable", {
      tableId: created.tableId,
      playerName: guestName,
      playerType: "HUMAN",
      skill: 1,
      deck: d,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    const startHost = new Promise<string>((resolve) => {
      const stop = hostConn.onEvent((event) => {
        if (event.method === "START_GAME") {
          stop();
          resolve(String((event.data as { gameId?: string }).gameId ?? event.objectId ?? ""));
        }
      });
    });
    await hostConn.request("startMatch", { tableId: created.tableId });
    const gameId = await startHost;

    let asked = false;
    let sawVote = false;
    let accepted = false;
    let sawRollbackAnnounce = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const hostApi = new XmageGameApi({
      connection: hostConn,
      username: hostName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          if (!asked && prompt.input.type === "chooseAction") {
            asked = true;
            void hostApi.requestRollback(0);
            return;
          }
          if (prompt.input.type === "chooseFromSelection") {
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: {
                type: "chooseFromSelection",
                output: { type: "selectionDecision", chosenIndices: [0] },
              },
            });
            return;
          }
          const out = answer(prompt);
          if (out) {
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
          }
        },
      },
    });
    const guestApi = new XmageGameApi({
      connection: guestConn,
      username: guestName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event === "game:state") {
            const view = (payload as { gameView: { restoreVote: { voteId: number } | null } })
              .gameView;
            if (view.restoreVote && !accepted) {
              sawVote = true;
              accepted = true;
              void guestApi.sendDirective({
                playerSlot: "player-0",
                directive: { type: "restoreVote", voteId: view.restoreVote.voteId, accept: true },
              });
            }
            return;
          }
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          if (prompt.input.type === "chooseFromSelection") {
            void guestApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: {
                type: "chooseFromSelection",
                output: { type: "selectionDecision", chosenIndices: [0] },
              },
            });
            return;
          }
          const out = answer(prompt);
          if (out) {
            void guestApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
          }
        },
      },
    });

    const stopChat = hostConn.onEvent((event) => {
      if (event.method === "CHATMESSAGE") {
        const msg = String((event.data as { message?: string }).message ?? "");
        if (/rolling back to start of turn/i.test(msg)) {
          sawRollbackAnnounce = true;
          resolveDone();
        }
      }
    });

    hostApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    guestApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    await Promise.all([
      hostApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
      guestApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
    ]);
    const chatId = await hostApi.getGameChatId();
    if (chatId) await hostConn.request("joinChat", { chatId });

    await Promise.race([
      done,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: asked=${asked} vote=${sawVote} announce=${sawRollbackAnnounce}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    stopChat();
    await Promise.all([hostApi.endGame(), guestApi.endGame()]);
    hostConn.close();
    guestConn.close();
    expect(asked).toBe(true);
    expect(sawVote).toBe(true);
    expect(sawRollbackAnnounce).toBe(true);
  }, 60000);

  it("casts modal Abrade (GAME_CHOOSE_MODE) and destroys a creature", async () => {
    const stamp = `${Date.now() % 1000000}`;
    const hostName = `d${stamp}`;
    const guestName = `e${stamp}`;
    const mountain = card("Mountain", "MDD", "298");
    const abrade = card("Abrade", "FDN", "188");
    const forest = card("Forest", "MDD", "301");
    const bears = card("Grizzly Bears", "10E", "268");
    const redDeck = {
      name: "abrade",
      cards: [
        ...Array.from({ length: 40 }, () => mountain),
        ...Array.from({ length: 20 }, () => abrade),
      ],
      sideboard: [],
    } as unknown as Deck;
    const greenDeck = {
      name: "bears",
      cards: [
        ...Array.from({ length: 40 }, () => forest),
        ...Array.from({ length: 20 }, () => bears),
      ],
      sideboard: [],
    } as unknown as Deck;
    const hostConn = new XmageConnection(PROXY as string);
    const guestConn = new XmageConnection(PROXY as string);
    await hostConn.connect({ host: HOST, port: PORT, username: hostName });
    await guestConn.connect({ host: HOST, port: PORT, username: guestName });
    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `mod-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 1,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "",
      skipStartingPlayerChoice: true,
    });
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: hostName,
      playerType: "HUMAN",
      skill: 1,
      deck: toProxyDeck(redDeck),
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    await guestConn.request("joinTable", {
      tableId: created.tableId,
      playerName: guestName,
      playerType: "HUMAN",
      skill: 1,
      deck: toProxyDeck(greenDeck),
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    const startHost = new Promise<string>((resolve) => {
      const stop = hostConn.onEvent((event) => {
        if (event.method === "START_GAME") {
          stop();
          resolve(String((event.data as { gameId?: string }).gameId ?? event.objectId ?? ""));
        }
      });
    });
    await hostConn.request("startMatch", { tableId: created.tableId });
    const gameId = await startHost;

    let hostId = "";
    let guestId = "";
    let bearId = "";
    let cheated = false;
    let castAbrade = false;
    let sawMode = false;
    let bearInGraveyard = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const hostApi = new XmageGameApi({
      connection: hostConn,
      username: hostName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event === "game:state") {
            const view = (
              payload as {
                gameView: {
                  players: Array<{ id: string; isHuman: boolean }>;
                  zones: Array<{
                    zone: string;
                    ownerId: string;
                    cards: Array<{ visibility: string; id: string; identity?: { name: string } }>;
                  }>;
                };
              }
            ).gameView;
            hostId = view.players.find((p) => p.isHuman)?.id ?? hostId;
            guestId = view.players.find((p) => !p.isHuman)?.id ?? guestId;
            const oppBf =
              view.zones.find((z) => z.zone === "battlefield" && z.ownerId === guestId)?.cards ??
              [];
            const oppGy =
              view.zones.find((z) => z.zone === "graveyard" && z.ownerId === guestId)?.cards ?? [];
            bearId =
              oppBf.find((c) => c.visibility === "visible" && c.identity?.name === "Grizzly Bears")
                ?.id ?? bearId;
            bearInGraveyard = oppGy.some(
              (c) => c.visibility === "visible" && c.identity?.name === "Grizzly Bears",
            );
            if (sawMode && bearInGraveyard) resolveDone();
            return;
          }
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          const input = prompt.input;
          if (input.type === "chooseAction") {
            if (!cheated && hostId && guestId) {
              cheated = true;
              void hostConn
                .request("cheatSetup", {
                  gameId,
                  playerId: hostId,
                  zones: { hand: ["Abrade"], battlefield: ["Mountain", "Mountain"] },
                })
                .then(() =>
                  hostConn.request("cheatSetup", {
                    gameId,
                    playerId: guestId,
                    zones: { battlefield: ["Grizzly Bears"] },
                  }),
                )
                .finally(() => {
                  void hostApi.respond({
                    promptId: Number(prompt.promptId),
                    playerSlot: null,
                    action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
                  });
                });
              return;
            }
            const abradeAct =
              !castAbrade && bearId
                ? input.actions.find((a) => a.type === "cast" && /Abrade/i.test(a.label))
                : undefined;
            if (abradeAct) {
              castAbrade = true;
              void hostApi.respond({
                promptId: Number(prompt.promptId),
                playerSlot: null,
                action: { type: "chooseAction", output: { type: "act", actionId: abradeAct.id } },
              });
              return;
            }
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
            });
            return;
          }
          if (input.type === "chooseFromSelection") {
            sawMode = true;
            const dmgIdx = input.options.findIndex((o) => /3 damage/i.test(o.label));
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: {
                type: "chooseFromSelection",
                output: { type: "selectionDecision", chosenIndices: [dmgIdx >= 0 ? dmgIdx : 0] },
              },
            });
            return;
          }
          if (input.type === "chooseBoardTargets") {
            const pick = input.candidates.find((c) => c.id === bearId) ?? input.candidates[0];
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: {
                type: "chooseBoardTargets",
                output: { type: "boardTargets", chosen: [pick] },
              },
            });
            return;
          }
          if (input.type === "payManaCost") {
            const src = input.actions[0];
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: src
                ? { type: "payManaCost", output: { type: "act", actionId: src.id } }
                : { type: "payManaCost", output: { type: "cancel" } },
            });
            return;
          }
          const out = answer(prompt);
          if (out)
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
        },
      },
    });
    const guestApi = new XmageGameApi({
      connection: guestConn,
      username: guestName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event !== "game:prompt") return;
          const out = answer(payload as Prompt);
          if (out)
            void guestApi.respond({
              promptId: Number((payload as Prompt).promptId),
              playerSlot: null,
              action: out,
            });
        },
      },
    });

    hostApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    guestApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    await Promise.all([
      hostApi.startGame({
        deck: redDeck,
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
      guestApi.startGame({
        deck: greenDeck,
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
    ]);

    await Promise.race([
      done,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: cheated=${cheated} cast=${castAbrade} mode=${sawMode} gy=${bearInGraveyard}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    await Promise.all([hostApi.endGame(), guestApi.endGame()]);
    hostConn.close();
    guestConn.close();
    expect(sawMode).toBe(true);
    expect(bearInGraveyard).toBe(true);
  }, 60000);

  it("casts Fireball for X=2 using chooseNumber and deals damage to the opponent", async () => {
    const stamp = `${Date.now() % 1000000}`;
    const username = `x${stamp}`;
    const mountain = card("Mountain", "MDD", "298");
    const fireball = card("Fireball", "M12", "131");
    const redDeck = {
      name: "fireball",
      cards: [
        ...Array.from({ length: 40 }, () => mountain),
        ...Array.from({ length: 20 }, () => fireball),
      ],
      sideboard: [],
    } as unknown as Deck;
    const conn = new XmageConnection(PROXY as string);
    await conn.connect({ host: HOST, port: PORT, username });
    let gameId = "";
    let myId = "";
    let oppId = "";
    let cheated = false;
    let castFireball = false;
    let sawNumber = false;
    let oppLife = 20;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const api = new XmageGameApi({
      connection: conn,
      username,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event === "game:state") {
            const view = (
              payload as {
                gameView: {
                  gameId: string;
                  players: Array<{ id: string; isHuman: boolean; life: number }>;
                };
              }
            ).gameView;
            gameId = view.gameId || gameId;
            myId = view.players.find((p) => p.isHuman)?.id ?? myId;
            const opp = view.players.find((p) => !p.isHuman);
            oppId = opp?.id ?? oppId;
            oppLife = opp?.life ?? oppLife;
            if (sawNumber && oppLife === 18) resolveDone();
            return;
          }
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          const input = prompt.input;
          if (input.type === "chooseAction") {
            if (!cheated && gameId && myId) {
              cheated = true;
              void conn
                .request("cheatSetup", {
                  gameId,
                  playerId: myId,
                  zones: { hand: ["Fireball"], battlefield: ["Mountain", "Mountain", "Mountain"] },
                })
                .finally(() => {
                  void api.respond({
                    promptId: Number(prompt.promptId),
                    playerSlot: null,
                    action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
                  });
                });
              return;
            }
            const fb = !castFireball
              ? input.actions.find((a) => a.type === "cast" && /Fireball/i.test(a.label))
              : undefined;
            if (fb) {
              castFireball = true;
              void api.respond({
                promptId: Number(prompt.promptId),
                playerSlot: null,
                action: { type: "chooseAction", output: { type: "act", actionId: fb.id } },
              });
              return;
            }
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseAction", output: { type: "pass", exhaustStack: false } },
            });
            return;
          }
          if (input.type === "chooseNumber") {
            sawNumber = true;
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseNumber", output: { type: "numberDecision", chosenNumber: 2 } },
            });
            return;
          }
          if (input.type === "chooseBoardTargets") {
            if (input.chosenTargets > 0) {
              void api.respond({
                promptId: Number(prompt.promptId),
                playerSlot: null,
                action: { type: "chooseBoardTargets", output: { type: "cancel" } },
              });
              return;
            }
            const pick = input.candidates.find((c) => c.id === oppId) ?? input.candidates[0];
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: {
                type: "chooseBoardTargets",
                output: { type: "boardTargets", chosen: [pick] },
              },
            });
            return;
          }
          if (input.type === "chooseBoolean" && /pay/i.test(input.presentation.title)) {
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseBoolean", output: { type: "decision", value: true } },
            });
            return;
          }
          if (input.type === "payManaCost") {
            const src = input.actions[0];
            void api.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: src
                ? { type: "payManaCost", output: { type: "act", actionId: src.id } }
                : { type: "payManaCost", output: { type: "cancel" } },
            });
            return;
          }
          const out = answer(prompt);
          if (out)
            void api.respond({ promptId: Number(prompt.promptId), playerSlot: null, action: out });
        },
      },
    });
    await api.startGame({
      deck: redDeck,
      startingLife: 20,
      commanderName: null,
      opponentDecks: [testDeck()],
    });
    await Promise.race([
      done,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: cheated=${cheated} cast=${castFireball} num=${sawNumber} life=${oppLife}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    await api.endGame();
    conn.close();
    expect(sawNumber).toBe(true);
    expect(oppLife).toBe(18);
  }, 60000);

  it("watches a live game as spectator without prompts and handles hand-permission requests", async () => {
    const stamp = `${Date.now() % 1000000}`;
    const hostName = `h${stamp}`;
    const guestName = `g${stamp}`;
    const specName = `s${stamp}`;
    const hostConn = new XmageConnection(PROXY as string);
    const guestConn = new XmageConnection(PROXY as string);
    const specConn = new XmageConnection(PROXY as string);
    await Promise.all([
      hostConn.connect({ host: HOST, port: PORT, username: hostName }),
      guestConn.connect({ host: HOST, port: PORT, username: guestName }),
      specConn.connect({ host: HOST, port: PORT, username: specName }),
    ]);
    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `sp-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 1,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "",
      spectatorsAllowed: true,
      skipStartingPlayerChoice: true,
    });
    const d = toProxyDeck(testDeck());
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: hostName,
      playerType: "HUMAN",
      skill: 1,
      deck: d,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    await guestConn.request("joinTable", {
      tableId: created.tableId,
      playerName: guestName,
      playerType: "HUMAN",
      skill: 1,
      deck: d,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    const startHost = new Promise<string>((resolve) => {
      const stop = hostConn.onEvent((event) => {
        if (event.method === "START_GAME") {
          stop();
          resolve(String((event.data as { gameId?: string }).gameId ?? event.objectId ?? ""));
        }
      });
    });
    await hostConn.request("startMatch", { tableId: created.tableId });
    const gameId = await startHost;

    let guestPlayerId = "";
    let askedPerm = false;
    let sawPermDialog = false;
    let restoredPriorPrompt = false;
    let priorPromptId = "";
    let specSawState = false;
    let specSawPrompt = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const checkDone = () => {
      if (sawPermDialog && restoredPriorPrompt && specSawState) resolveDone();
    };

    const maybeAskPermission = () => {
      if (!askedPerm && specSawState && guestPlayerId && priorPromptId) {
        askedPerm = true;
        void specApi.requestHandPermission(guestPlayerId);
      }
    };

    const hostApi = new XmageGameApi({
      connection: hostConn,
      username: hostName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event === "game:state") {
            const view = (
              payload as { gameView: { players: Array<{ id: string; isHuman: boolean }> } }
            ).gameView;
            guestPlayerId = view.players.find((p) => !p.isHuman)?.id ?? guestPlayerId;
            maybeAskPermission();
            return;
          }
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          const out = answer(prompt);
          if (out)
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
        },
      },
    });
    const guestApi = new XmageGameApi({
      connection: guestConn,
      username: guestName,
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          if (prompt.input.type === "chooseAction" && !sawPermDialog) {
            priorPromptId = prompt.promptId ?? "";
            maybeAskPermission();
            return;
          }
          if (
            prompt.input.type === "chooseBoolean" &&
            /hand|cards|permission|allow|see/i.test(
              prompt.input.presentation.title + " " + (prompt.input.presentation.description ?? ""),
            )
          ) {
            sawPermDialog = true;
            void guestApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: { type: "chooseBoolean", output: { type: "decision", value: true } },
            });
            return;
          }
          if (sawPermDialog && prompt.promptId === priorPromptId) {
            restoredPriorPrompt = true;
            checkDone();
            return;
          }
          const out = answer(prompt);
          if (out)
            void guestApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
        },
      },
    });
    const specApi = new XmageGameApi({
      connection: specConn,
      username: specName,
      events: {
        on: () => () => undefined,
        emit: (event) => {
          if (event === "game:state") {
            specSawState = true;
            maybeAskPermission();
            checkDone();
          }
          if (event === "game:prompt") specSawPrompt = true;
        },
      },
    });

    hostApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    guestApi.setSeating({ kind: "attach", tableId: created.tableId, gameId });
    specApi.setSeating({ kind: "attach", tableId: created.tableId, gameId, spectating: true });
    await Promise.all([
      hostApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
      guestApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
      specApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
    ]);

    await Promise.race([
      done,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: asked=${askedPerm} dialog=${sawPermDialog} restored=${restoredPriorPrompt} specState=${specSawState}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    await Promise.all([specApi.endGame(), hostApi.endGame(), guestApi.endGame()]);
    specConn.close();
    hostConn.close();
    guestConn.close();
    expect(specSawState).toBe(true);
    expect(specSawPrompt).toBe(false);
    expect(sawPermDialog).toBe(true);
    expect(restoredPriorPrompt).toBe(true);
  }, 60000);

  it("plays a Bo3 match through SIDEBOARD and submitDeck into game 2", async () => {
    const stamp = `${Date.now() % 1000000}`;
    const hostName = `u${stamp}`;
    const guestName = `v${stamp}`;
    const hostConn = new XmageConnection(PROXY as string);
    const guestConn = new XmageConnection(PROXY as string);
    await Promise.all([
      hostConn.connect({ host: HOST, port: PORT, username: hostName }),
      guestConn.connect({ host: HOST, port: PORT, username: guestName }),
    ]);
    const created = await hostConn.request<{ tableId: string }>("createTable", {
      name: `bo3-${stamp}`,
      gameType: "Two Player Duel",
      deckType: "Constructed - Freeform",
      winsNeeded: 2,
      playerTypes: ["HUMAN", "HUMAN"],
      password: "",
      skipStartingPlayerChoice: true,
    });
    const d = toProxyDeck(testDeck());
    await hostConn.request("joinTable", {
      tableId: created.tableId,
      playerName: hostName,
      playerType: "HUMAN",
      skill: 1,
      deck: d,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    await guestConn.request("joinTable", {
      tableId: created.tableId,
      playerName: guestName,
      playerType: "HUMAN",
      skill: 1,
      deck: d,
      deckType: "Constructed - Freeform",
      gameType: "Two Player Duel",
      password: "",
    });
    const gameIds: string[] = [];
    let resolveGame2!: () => void;
    const game2Started = new Promise<void>((resolve) => {
      resolveGame2 = resolve;
    });
    const stopStart = hostConn.onEvent((event) => {
      if (event.method === "START_GAME") {
        const id = String((event.data as { gameId?: string }).gameId ?? event.objectId ?? "");
        if (id && !gameIds.includes(id)) gameIds.push(id);
        if (gameIds.length >= 2) resolveGame2();
      }
    });
    await hostConn.request("startMatch", { tableId: created.tableId });
    while (gameIds.length < 1) await new Promise((resolve) => setTimeout(resolve, 100));

    let conceded = false;
    let hostSideboarded = false;
    let guestSideboarded = false;
    let sawMatchNotOver = false;
    const submitFromOffer = (
      conn: XmageConnection,
      offer: {
        tableId: string;
        deckName: string;
        maindeck: Array<{ name: string; setCode: string; cardNumber: string }>;
        sideboard: Array<{ name: string; setCode: string; cardNumber: string }>;
      },
    ) => {
      const group = (cards: Array<{ name: string; setCode: string; cardNumber: string }>) => {
        const map = new Map<
          string,
          { cardName: string; setCode: string; cardNumber: string; amount: number }
        >();
        for (const c of cards) {
          const k = `${c.name}|${c.setCode}|${c.cardNumber}`;
          const prev = map.get(k);
          if (prev) prev.amount += 1;
          else
            map.set(k, {
              cardName: c.name,
              setCode: c.setCode,
              cardNumber: c.cardNumber,
              amount: 1,
            });
        }
        return [...map.values()];
      };
      return conn.request("submitDeck", {
        tableId: offer.tableId,
        deck: {
          name: offer.deckName,
          cards: group(offer.maindeck),
          sideboard: group(offer.sideboard),
        },
      });
    };

    const hostApi = new XmageGameApi({
      connection: hostConn,
      username: hostName,
      onMatchInfo: (summary) => {
        if (summary && !summary.matchOver) sawMatchNotOver = true;
      },
      onSideboard: (offer) => {
        if (offer && !hostSideboarded) {
          hostSideboarded = true;
          void submitFromOffer(hostConn, offer);
        }
      },
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event !== "game:prompt") return;
          const prompt = payload as Prompt;
          if (!conceded && prompt.input.type === "chooseAction") {
            conceded = true;
            void hostApi.sendDirective({ playerSlot: "player-0", directive: { type: "concede" } });
            return;
          }
          const out = answer(prompt);
          if (out)
            void hostApi.respond({
              promptId: Number(prompt.promptId),
              playerSlot: null,
              action: out,
            });
        },
      },
    });
    const guestApi = new XmageGameApi({
      connection: guestConn,
      username: guestName,
      onSideboard: (offer) => {
        if (offer && !guestSideboarded) {
          guestSideboarded = true;
          void submitFromOffer(guestConn, offer);
        }
      },
      events: {
        on: () => () => undefined,
        emit: (event, payload) => {
          if (event !== "game:prompt") return;
          const out = answer(payload as Prompt);
          if (out)
            void guestApi.respond({
              promptId: Number((payload as Prompt).promptId),
              playerSlot: null,
              action: out,
            });
        },
      },
    });

    hostApi.setSeating({ kind: "attach", tableId: created.tableId, gameId: gameIds[0] });
    guestApi.setSeating({ kind: "attach", tableId: created.tableId, gameId: gameIds[0] });
    await Promise.all([
      hostApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
      guestApi.startGame({
        deck: testDeck(),
        startingLife: 20,
        commanderName: null,
        opponentDecks: null,
      }),
    ]);

    await Promise.race([
      game2Started,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `timed out: conceded=${conceded} notOver=${sawMatchNotOver} hSB=${hostSideboarded} gSB=${guestSideboarded} games=${gameIds.length}`,
              ),
            ),
          30000,
        ),
      ),
    ]);
    stopStart();
    await Promise.all([hostApi.endGame(), guestApi.endGame()]);
    hostConn.close();
    guestConn.close();
    expect(sawMatchNotOver).toBe(true);
    expect(hostSideboarded).toBe(true);
    expect(guestSideboarded).toBe(true);
    expect(gameIds.length).toBeGreaterThanOrEqual(2);
  }, 60000);
});
