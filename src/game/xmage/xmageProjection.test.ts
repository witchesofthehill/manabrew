import { describe, expect, it } from "vitest";
import { lastViewOf, loadGameView, viewAtMessage } from "./testFixtures";
import { cleanXmageText, projectGameView } from "./xmageProjection";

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

  it("a face-down opponent card projects as hidden without a name and does not throw", () => {
    const view = lastViewOf("priority", "GAME_SELECT");
    const rival = view.players.find((p) => !p.controlled)!;
    const template = Object.values(view.myHand)[0];
    const faceDown = { ...template, id: "face-down-1", faceDown: true };
    const withFaceDown = {
      ...view,
      players: view.players.map((p) =>
        p.playerId === rival.playerId
          ? { ...p, battlefield: { ...p.battlefield, [faceDown.id]: faceDown } }
          : p,
      ),
    };
    const projected = projectGameView(withFaceDown, GAME_ID);
    const zone = projected.zones.find(
      (z) => z.zone === "battlefield" && z.ownerId === rival.playerId,
    )!;
    expect(zone.cards.find((c) => c.id === faceDown.id)).toEqual({
      visibility: "hidden",
      id: faceDown.id,
    });
    expect(projected.players).toHaveLength(2);
  });

  it("a mutated permanent projects as one card with its merged ids", () => {
    const view = loadGameView("mutate-view");
    const projected = projectGameView(view, GAME_ID);
    const cards = projected.zones.flatMap((z) => z.cards).filter((c) => c.visibility === "visible");
    const mutated = cards.find((c) => c.visibility === "visible" && c.mergedCardIds.length > 0);
    expect(mutated).toBeDefined();
  });

  it("combat groups project to assignments and attacking flags", () => {
    const view = viewAtMessage("blockers", "Select blockers");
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
      ["ask-mulligan", "GAME_SELECT"],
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
