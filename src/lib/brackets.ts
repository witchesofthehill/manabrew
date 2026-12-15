import type { Deck } from "@/protocol/deck";
import type { SpellbookCombo } from "@/api/commanderSpellbook";
import type { EdhrecComboVote } from "@/api/edhrec";
import { normalizeCardName, PERMANENT_FAST_MANA } from "@/lib/gameChangers";

export type Bracket = 1 | 2 | 3 | 4 | 5;

export const BRACKET_INFO: Record<Bracket, { name: string; blurb: string }> = {
  1: { name: "Exhibition", blurb: "Ultra-casual, theme over power." },
  2: { name: "Battlecruiser", blurb: "Precon-level. No Game Changers." },
  3: { name: "Clash", blurb: "Tuned. Up to 3 Game Changers, no fast mana, no two-card combos." },
  4: { name: "High-Power", blurb: "Up to 6 Game Changers. Combos and extra turns allowed." },
  5: { name: "Unlimited", blurb: "No restrictions. Includes cEDH." },
};

const MAX_GAME_CHANGERS = { 3: 3, 4: 6 } as const;
const MAX_FAST_MANA = { 3: 0, 4: 3 } as const;

const MASS_LAND_DENIAL = new Set<string>([
  "armageddon",
  "ravages of war",
  "catastrophe",
  "jokulhaups",
  "obliterate",
  "decree of annihilation",
  "impending disaster",
  "sunder",
  "devastation",
  "death cloud",
  "worldfire",
  "fall of the thran",
  "wildfire",
  "burning of xinye",
  "boom // bust",
  "cleansing",
  "global ruin",
  "mana vortex",
  "epicenter",
]);

export interface BracketAssessment {
  /** Estimated bracket, 2–5. Bracket 1 (deliberately casual) is not auto-assigned. */
  bracket: Bracket;
  gameChangers: string[];
  fastMana: string[];
  massLandDenial: string[];
  extraTurns: string[];
  twoCardCombos: number;
  communityCombos: { id: string; names: string; vote: EdhrecComboVote }[];
  reasons: string[];
}

function isTwoCardWinCombo(combo: SpellbookCombo): boolean {
  const distinct = new Set(combo.uses.map((u) => normalizeCardName(u.card.name)));
  if (distinct.size > 2) return false;
  return combo.produces.some((p) => /infinite|win the game|wins the game/i.test(p.feature.name));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function assessBracket(
  deck: Deck,
  gameChangers: Set<string>,
  extraTurnCards: Set<string>,
  includedCombos: SpellbookCombo[],
  comboVotes: Map<string, EdhrecComboVote> = new Map(),
): BracketAssessment {
  const deckCards = [...deck.cards, ...(deck.commanders ?? [])];

  const seen = new Set<string>();
  const gameChangerNames: string[] = [];
  const fastMana: string[] = [];
  const massLandDenial: string[] = [];
  const extraTurns: string[] = [];
  for (const card of deckCards) {
    const { name } = card.identity;
    const key = normalizeCardName(name);
    if (seen.has(key)) continue;
    seen.add(key);
    if (gameChangers.has(key)) {
      gameChangerNames.push(name);
      if (PERMANENT_FAST_MANA.has(key)) fastMana.push(name);
    }
    if (MASS_LAND_DENIAL.has(key)) massLandDenial.push(name);
    if (extraTurnCards.has(key)) extraTurns.push(name);
  }

  const communityCombos = includedCombos.flatMap((combo) => {
    const vote = comboVotes.get(combo.id);
    return vote
      ? [{ id: combo.id, names: combo.uses.map((u) => u.card.name).join(" + "), vote }]
      : [];
  });
  // EDHREC votes predate the 2026-12-14 update, where Bracket 3 lost the "after turn six"
  // combo allowance. Only an "any bracket" vote still clears a two-card combo.
  const twoCardCombos = includedCombos.filter((combo) => {
    const vote = comboVotes.get(combo.id);
    return vote ? vote.bracket !== 2 : isTwoCardWinCombo(combo);
  }).length;

  const gc = gameChangerNames.length;
  const unlimited: string[] = [];
  if (gc > MAX_GAME_CHANGERS[4]) unlimited.push(`${gc} Game Changers (more than 6)`);
  if (fastMana.length > MAX_FAST_MANA[4])
    unlimited.push(`${fastMana.length} fast mana Game Changers (more than 3)`);
  if (massLandDenial.length > 0) unlimited.push(`Mass land denial: ${massLandDenial.join(", ")}`);

  const highPower: string[] = [];
  if (gc > MAX_GAME_CHANGERS[3] && gc <= MAX_GAME_CHANGERS[4])
    highPower.push(`${gc} Game Changers (4 to 6)`);
  if (fastMana.length > 0 && fastMana.length <= MAX_FAST_MANA[4])
    highPower.push(`Fast mana Game Changers: ${fastMana.join(", ")}`);
  if (twoCardCombos > 0) highPower.push(plural(twoCardCombos, "two-card combo"));
  if (extraTurns.length > 1)
    highPower.push(`${extraTurns.length} extra-turn cards: ${extraTurns.join(", ")}`);

  let bracket: Bracket;
  let reasons: string[];
  if (unlimited.length > 0) {
    bracket = 5;
    reasons = [...unlimited, ...highPower];
  } else if (highPower.length > 0) {
    bracket = 4;
    reasons = highPower;
  } else if (gc > 0) {
    bracket = 3;
    reasons = [`${plural(gc, "Game Changer")} (1 to 3)`];
  } else {
    bracket = 2;
    reasons = ["No Game Changers, mass land denial, two-card combos, or chained extra turns"];
  }

  return {
    bracket,
    gameChangers: gameChangerNames,
    fastMana,
    massLandDenial,
    extraTurns,
    twoCardCombos,
    communityCombos,
    reasons,
  };
}

/** Actionable steps to drop the deck to the next-lower bracket, or null when
 *  already at the auto-assignable floor (Bracket 2). */
export function bracketAdvice(
  assessment: BracketAssessment,
): { target: Bracket; actions: string[] } | null {
  const { bracket, gameChangers, fastMana, massLandDenial, extraTurns, twoCardCombos } = assessment;
  const actions: string[] = [];
  if (bracket === 5) {
    if (gameChangers.length > MAX_GAME_CHANGERS[4])
      actions.push(`Cut ${plural(gameChangers.length - MAX_GAME_CHANGERS[4], "Game Changer")}`);
    if (fastMana.length > MAX_FAST_MANA[4])
      actions.push(
        `Cut ${plural(fastMana.length - MAX_FAST_MANA[4], "fast mana Game Changer")}: ${fastMana.join(", ")}`,
      );
    if (massLandDenial.length > 0)
      actions.push(`Remove mass land denial: ${massLandDenial.join(", ")}`);
    return { target: 4, actions };
  }
  if (bracket === 4) {
    if (fastMana.length > 0) actions.push(`Cut fast mana Game Changers: ${fastMana.join(", ")}`);
    const otherGameChangers = gameChangers.length - fastMana.length;
    if (otherGameChangers > MAX_GAME_CHANGERS[3])
      actions.push(`Cut ${plural(otherGameChangers - MAX_GAME_CHANGERS[3], "other Game Changer")}`);
    if (twoCardCombos > 0) actions.push(`Break up ${plural(twoCardCombos, "two-card combo")}`);
    if (extraTurns.length > 1)
      actions.push(`Keep at most 1 extra-turn card (now ${extraTurns.length})`);
    return { target: 3, actions };
  }
  if (bracket === 3) {
    actions.push(`Cut all ${plural(gameChangers.length, "Game Changer")}`);
    return { target: 2, actions };
  }
  return null;
}
