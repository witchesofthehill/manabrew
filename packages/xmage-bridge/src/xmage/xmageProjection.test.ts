import { describe, expect, it } from "vitest";
import { lastViewOf, loadCard, loadGameView } from "./testFixtures.ts";
import {
  cleanXmageText,
  CommanderRecords,
  projectGameView,
  SPECIAL_CARD_ID,
  type XmageCard,
  type XmageGameView,
  type XmagePlayer,
} from "./xmageProjection.ts";

const GAME_ID = "game-1";

describe("projectGameView", () => {
  it("projects the priority fixture to the expected players, life and zone counts", () => {
    const view = lastViewOf("priority", "GAME_SELECT");
    const projected = projectGameView(view, GAME_ID);

    expect(projected.gameId).toBe(GAME_ID);
    expect(projected.players).toHaveLength(2);
    const mine = view.players.find((p) => p.controlled)!;
    const dto = projected.players.find((p) => p.id === mine.playerId)!;
    expect(dto.life).toBe(mine.life);
    expect(dto.name).toBe(mine.name);
    expect(projected.activePlayerId).toBe(view.activePlayerId);

    const hand = projected.zones.find((z) => z.zone === "hand" && z.ownerId === mine.playerId)!;
    expect(hand.cards).toHaveLength(Object.keys(view.myHand).length);
    expect(hand.count).toBe(mine.handCount);
    const library = projected.zones.find(
      (z) => z.zone === "library" && z.ownerId === mine.playerId,
    )!;
    expect(library.count).toBe(mine.libraryCount);
    const battlefield = projected.zones.find(
      (z) => z.zone === "battlefield" && z.ownerId === mine.playerId,
    )!;
    expect(battlefield.cards).toHaveLength(Object.keys(mine.battlefield).length);
  });

  it("marks only the viewer as human when both seats are people", () => {
    const view = lastViewOf("priority", "GAME_SELECT");
    const bothHuman = {
      ...view,
      players: [...view.players]
        .sort((a, b) => Number(a.controlled) - Number(b.controlled))
        .map((player) => ({ ...player, isHuman: true })),
    };
    const projected = projectGameView(bothHuman, GAME_ID);
    const viewer = bothHuman.players.find((p) => p.controlled)!;
    expect(projected.players.filter((p) => p.isHuman).map((p) => p.id)).toEqual([viewer.playerId]);
  });

  it("maps XMage steps to Manabrew steps", () => {
    const view = lastViewOf("priority", "GAME_SELECT");
    expect(projectGameView({ ...view, step: "PRECOMBAT_MAIN" }, GAME_ID).step).toBe("main1");
    expect(projectGameView({ ...view, step: "DECLARE_BLOCKERS" }, GAME_ID).step).toBe(
      "combatDeclareBlockers",
    );
    expect(projectGameView({ ...view, step: "END_TURN" }, GAME_ID).step).toBe("endOfTurn");
  });

  it("a card renders with identity, types and mana cost from the XMage card", () => {
    const view = lastViewOf("priority", "GAME_SELECT");
    const projected = projectGameView(view, GAME_ID);
    const mine = view.players.find((p) => p.controlled)!;
    const hand = projected.zones.find((z) => z.zone === "hand" && z.ownerId === mine.playerId)!;
    const card = hand.cards[0];
    expect(card.visibility).toBe("visible");
    if (card.visibility !== "visible") return;
    const source = view.myHand[card.id];
    expect(card.identity).toEqual({
      name: source.name,
      setCode: source.expansionSetCode,
      cardNumber: source.cardNumber,
      isToken: source.isToken,
    });
    expect(card.types).toContain("Land");
    expect(card.supertypes).toContain("Basic");
    expect(card.ownerId).toBe(mine.playerId);
  });

  function withRival(change: Partial<XmagePlayer>, view: Partial<XmageGameView> = {}) {
    const base = lastViewOf("priority", "GAME_SELECT");
    const rival = base.players.find((p) => !p.controlled)!;
    const projected = projectGameView(
      {
        ...base,
        ...view,
        players: base.players.map((p) => (p.controlled ? p : { ...p, name: "Bob", ...change })),
      },
      GAME_ID,
    );
    const zone = (kind: string, ownerId = rival.playerId) =>
      projected.zones.find((z) => z.zone === kind && z.ownerId === ownerId)!;
    return { zone, me: base.myPlayerId!, handCount: rival.handCount };
  }

  it("shows what everyone can see of an opponent's face-down permanent", () => {
    const morph = loadCard("face-down");
    const { zone } = withRival({ battlefield: { [morph.id]: morph } });
    const [shown] = zone("battlefield").cards;
    expect(shown).toMatchObject({
      visibility: "visible",
      id: morph.id,
      isFaceDown: true,
      identity: { name: "Morph", setCode: "", cardNumber: "" },
      types: ["Creature"],
      power: "2",
      toughness: "2",
      summoningSick: true,
    });
  });

  it("an opponent's hand stays hidden by default", () => {
    const { zone, handCount } = withRival({});
    expect(zone("hand")).toMatchObject({ cards: [], count: handCount });
  });

  const bolt = { id: "bolt", name: "Lightning Bolt", expansionSetCode: "M11", cardNumber: "149" };
  it.each([
    ["controls that player", { opponentHands: { Bob: { bolt } } }],
    ["may watch it", { watchedHands: { Bob: { bolt } } }],
    [
      "sees it revealed by an effect",
      { revealed: [{ name: "Cards in Bob's hand", cards: { bolt } }] },
    ],
  ])("shows an opponent's hand when the player %s", (_reason, view) => {
    const { zone, handCount } = withRival({}, view);
    expect(zone("hand").count).toBe(handCount);
    expect(zone("hand").cards).toMatchObject([
      { visibility: "visible", id: "bolt", identity: { name: "Lightning Bolt", setCode: "M11" } },
    ]);
  });

  it("does not put cards revealed by a spell in anyone's hand", () => {
    const { zone } = withRival({}, { revealed: [{ name: "Duress [02d]", cards: { bolt } }] });
    expect(zone("hand").cards).toEqual([]);
  });

  it("names a shown card by its printing when XMage gave no name", () => {
    const { name: _name, ...unnamed } = bolt;
    const { zone } = withRival({}, { opponentHands: { Bob: { bolt: unnamed } } });
    expect(zone("hand").cards).toMatchObject([{ identity: { name: "M11 149" } }]);
  });

  it("shows the top card of a library only when XMage does", () => {
    expect(withRival({}).zone("library").cards).toEqual([]);
    const open = withRival({ topCard: bolt, libraryCount: 40 }).zone("library");
    expect(open).toMatchObject({ count: 40, cards: [{ id: "bolt", visibility: "visible" }] });
    const { zone, me } = withRival(
      {},
      { lookedAt: [{ name: "Top card of your library", cards: { bolt } }] },
    );
    expect(zone("library", me).cards).toMatchObject([{ id: "bolt" }]);
    expect(zone("library").cards).toEqual([]);
  });

  it("offers a card for special actions only while XMage has some", () => {
    const usual = withRival({});
    expect(usual.zone("command", usual.me)).toBeUndefined();
    const { zone, me } = withRival({}, { special: true });
    expect(zone("command", me).cards).toMatchObject([
      { id: SPECIAL_CARD_ID, identity: { name: "Special action" } },
    ]);
  });

  it("a mutated permanent projects as one card with its merged ids", () => {
    const view = loadGameView("mutate-view");
    const projected = projectGameView(view, GAME_ID);
    const cards = projected.zones.flatMap((z) => z.cards).filter((c) => c.visibility === "visible");
    const mutated = cards.find((c) => c.visibility === "visible" && c.mergedCardIds.length > 0);
    expect(mutated).toBeDefined();
  });

  it("combat groups project to assignments and attacking flags", () => {
    const view = lastViewOf("blockers");
    const projected = projectGameView(view, GAME_ID);
    const group = view.combat[0];
    expect(group).toBeDefined();
    const attackerId = Object.keys(group.attackers)[0];
    const cards = projected.zones.flatMap((z) => z.cards);
    const attacker = cards.find((c) => c.id === attackerId);
    expect(attacker?.visibility === "visible" && attacker.isAttacking).toBe(true);
  });

  it("fields XMage never sends take neutral defaults", () => {
    const projected = projectGameView(lastViewOf("priority", "GAME_SELECT"), GAME_ID);
    expect(projected.checkpoints).toEqual([]);
    expect(projected.restoreVote).toBeNull();
    expect(projected.snapshotRecording).toBe(false);
    expect(projected.gameOver).toBe(false);
    expect(projected.winnerId).toBeNull();
    expect(projected.dayTime).toBe("neither");
  });

  it("strips HTML tags, entities, and {this} from rules text and normalizes cardNumber 0", () => {
    expect(
      cleanXmageText(
        "<i>Landfall</i> &mdash; Flying<br/><hintstart/><div style='font-size:11pt'>&bull; Spells&nbsp;cast: {this} &amp; &#60;more&#62; &ouml; &acirc; &Aelig;</div>",
        "Storm Crow",
      ),
    ).toBe("Landfall — Flying\n• Spells cast: Storm Crow & <more> ö â Æ");

    const base = lastViewOf("priority", "GAME_SELECT");
    const mine = base.players.find((p) => p.controlled)!;
    const firstId = Object.keys(base.myHand)[0];
    const modified = {
      ...base,
      myHand: {
        ...base.myHand,
        [firstId]: {
          ...base.myHand[firstId],
          name: "Test Card",
          cardNumber: "0",
          rules: ["Line one<br/>Line two", "<hintstart/>", "<i>Reminder &amp; hint</i>"],
        },
      },
    };
    const projected = projectGameView(modified, GAME_ID);
    const hand = projected.zones.find((z) => z.zone === "hand" && z.ownerId === mine.playerId)!;
    const card = hand.cards.find((c) => c.visibility === "visible" && c.id === firstId);
    expect(card?.visibility).toBe("visible");
    if (card?.visibility !== "visible") return;
    expect(card.identity.cardNumber).toBe("");
    expect(card.text).toBe("Line one\nLine two\nReminder & hint");
  });

  it("leaves no raw HTML tags in any projected card across recorded fixtures", () => {
    for (const [fixture, method] of [
      ["priority", "GAME_SELECT"],
      ["mutate-view", ""],
      ["choose-mode", "GAME_CHOOSE_ABILITY"],
      ["target", "GAME_TARGET"],
    ] as const) {
      const view =
        fixture === "mutate-view" ? loadGameView("mutate-view") : lastViewOf(fixture, method);
      const projected = projectGameView(view, GAME_ID);
      for (const zone of projected.zones) {
        for (const card of zone.cards) {
          if (card.visibility !== "visible") continue;
          expect(card.identity.name).not.toMatch(/<[a-z/][^>]*>/i);
          expect(card.text).not.toMatch(/<[a-z/][^>]*>/i);
          expect(card.text).not.toMatch(/&(?:[a-zA-Z]+|#x?[0-9a-fA-F]+);/);
          expect(card.identity.cardNumber).not.toBe("0");
        }
      }
      for (const obj of projected.stack) {
        expect(obj.identity?.name ?? "").not.toMatch(/<[a-z/][^>]*>/i);
        expect(obj.text).not.toMatch(/<[a-z/][^>]*>/i);
      }
    }
  });

  it("projects commandList into a command zone and flattens AbilityView stack items", () => {
    const base = lastViewOf("priority", "GAME_SELECT");
    const mine = base.players.find((p) => p.controlled)!;
    const modified = {
      ...base,
      players: base.players.map((p) =>
        p.playerId === mine.playerId
          ? {
              ...p,
              commandList: [
                { id: "cmd-1", name: "Sol Ring", expansionSetCode: "CMD", cardNumber: "261" },
              ],
            }
          : p,
      ),
      stack: {
        "ab-1": {
          id: "ab-1",
          name: "Ability",
          sourceName: "Lightning Bolt",
          sourceCard: {
            id: "bolt-1",
            name: "Lightning Bolt",
            expansionSetCode: "M11",
            cardNumber: "149",
            cardTypes: ["INSTANT"],
          },
          rules: ["Deal 3 damage<br/>to any target."],
        },
      },
    };
    const projected = projectGameView(modified, GAME_ID);
    const cmdZone = projected.zones.find(
      (z) => z.zone === "command" && z.ownerId === mine.playerId,
    );
    expect(cmdZone?.cards).toHaveLength(1);
    expect(projected.stack[0]?.identity?.name).toBe("Lightning Bolt");
    expect(projected.stack[0]?.text).toBe("Deal 3 damage\nto any target.");
  });
});

describe("CommanderRecords", () => {
  const base = lastViewOf("priority");
  const mine = base.players.find((player) => player.controlled)!;
  const rival = base.players.find((player) => !player.controlled)!;
  const named = (name: string) => `<font color='#20B2AA'>${name}</font>`;
  const commander = (id: string, ...rules: string[]): XmageCard => ({ id, name: "Krenko", rules });
  const withZones = (change: Partial<XmageGameView["players"][number]>): XmageGameView => ({
    ...base,
    players: base.players.map((player) => (player === rival ? { ...player, ...change } : player)),
  });
  const player = (view: XmageGameView, id: string, records: CommanderRecords) =>
    projectGameView(view, "g1", records).players.find((entry) => entry.id === id)!;

  it("reads tax and damage, and keeps them when the commander is hidden", () => {
    const records = new CommanderRecords();
    const onBoard = withZones({
      battlefield: {
        k: commander(
          "k",
          "Haste",
          "<b>Commander</b> 2 times played from the command zone.",
          `<b>Commander</b> did 7 combat damage to player ${named(mine.name)}.`,
        ),
      },
    });
    expect(player(onBoard, mine.playerId, records).commanderDamage).toEqual({ k: 7 });
    expect(player(onBoard, mine.playerId, records).commanderCasts).toEqual({});
    expect(player(onBoard, rival.playerId, records).commanderCasts).toEqual({ k: 2 });
    const hidden = withZones({ battlefield: {} });
    expect(player(hidden, mine.playerId, records).commanderDamage).toEqual({ k: 7 });
  });

  it("splits damage to several players and names with dots", () => {
    const records = new CommanderRecords();
    const rule = `<b>Commander</b> did 3 combat damage to player ${named("J. Doe")}. <b>Commander</b> did 5 combat damage to player ${named(mine.name)}.`;
    records.read(withZones({ battlefield: { k: commander("k", "<b>Commander</b>", rule) } }));
    expect(records.damageTo("J. Doe")).toEqual({ k: 3 });
    expect(records.damageTo(mine.name)).toEqual({ k: 5 });
  });

  it("keeps the owner when somebody steals the commander", () => {
    const records = new CommanderRecords();
    const card = commander("k", "<b>Commander</b> 1 time played from the command zone.");
    records.read(withZones({ commandList: [card] }));
    records.read({
      ...base,
      players: base.players.map((entry) =>
        entry === mine ? { ...entry, battlefield: { k: card } } : entry,
      ),
    });
    expect(records.castsOf(rival.name)).toEqual({ k: 1 });
    expect(records.castsOf(mine.name)).toEqual({});
  });

  it("ignores cards that only mention commanders", () => {
    const records = new CommanderRecords();
    records.read(
      withZones({ battlefield: { k: commander("k", "Commander creatures have haste.") } }),
    );
    expect(records.castsOf(rival.name)).toEqual({});
  });

  it("tells a player who lost from one who conceded", () => {
    const status = (change: object) =>
      player(withZones({ hasLeft: true, ...change }), rival.playerId, new CommanderRecords())
        .status;
    expect(status({ life: 0 })).toBe("lost");
    expect(status({ life: 12 })).toBe("conceded");
  });
});
