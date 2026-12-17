import type { CardDto, StepKind } from "@/protocol/game";
import type { ClientCardDto, ClientGameView } from "@/stores/gameStore.types";

export interface CombatStrike {
  attackerId: string;
  blockerIds: string[];
  targetId: string;
  targetKind: "player" | "card";
  power: number;
  maxBlockerPower: number;
  attackerDied: boolean;
  diedBlockerIds: string[];
}

export interface CombatStrikeWave {
  key: string;
  firstStrike: boolean;
  strikes: CombatStrike[];
}

const PRE_DAMAGE_STEPS = new Set<StepKind>([
  "combatDeclareAttackers",
  "combatDeclareBlockers",
  "combatFirstStrikeDamage",
]);

const POST_DAMAGE_STEPS = new Set<StepKind>([
  "combatDamage",
  "combatEnd",
  "main2",
  "endOfTurn",
  "cleanup",
]);

function hasKeyword(card: CardDto, name: string): boolean {
  const needle = name.toLowerCase();
  const check = (list: readonly string[] | undefined) =>
    list?.some((kw) => kw.toLowerCase().includes(needle)) ?? false;
  return check(card.keywords) || check(card.grantedKeywords);
}

function numericPower(card: CardDto | undefined): number {
  if (!card?.power) return 0;
  const parsed = Number.parseInt(card.power, 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 1;
}

function completesRestore(previous: ClientGameView, next: ClientGameView): boolean {
  const vote = next.restoreVote;
  if (vote?.status.type !== "approved") return false;
  const before = previous.restoreVote;
  return before?.voteId !== vote.voteId || before.status.type !== "approved";
}

export function detectCombatStrikeWave(
  previous: ClientGameView | null,
  next: ClientGameView | null,
): CombatStrikeWave | null {
  if (!previous || !next) return null;
  if (previous.gameId !== next.gameId) return null;
  if (previous.turn !== next.turn) return null;
  if (completesRestore(previous, next)) return null;
  if (next.decisionHistory?.rewinding) return null;
  if (!PRE_DAMAGE_STEPS.has(previous.step)) return null;

  const isFirstStrikeStep =
    previous.step !== "combatFirstStrikeDamage" && next.step === "combatFirstStrikeDamage";
  const isRegularDamageStep =
    POST_DAMAGE_STEPS.has(next.step) || (next.gameOver && !previous.gameOver);
  if (!isFirstStrikeStep && !isRegularDamageStep) return null;

  const prevAttackers = previous.battlefield.filter((c) => c.isAttacking);
  if (prevAttackers.length === 0) return null;

  const prevById = new Map(previous.battlefield.map((c) => [c.id, c]));
  const nextIds = new Set(next.battlefield.map((c) => c.id));
  const playerIds = new Set(previous.players.map((p) => p.id));

  const blockersByAttacker = new Map<string, string[]>();
  for (const { blockerId, attackerId } of previous.combatAssignments) {
    if (!prevById.has(blockerId)) continue;
    const list = blockersByAttacker.get(attackerId);
    if (list) list.push(blockerId);
    else blockersByAttacker.set(attackerId, [blockerId]);
  }

  const strikes: CombatStrike[] = [];
  for (const attacker of prevAttackers) {
    const firstStrike = hasKeyword(attacker, "first strike");
    const doubleStrike = hasKeyword(attacker, "double strike");
    const blockerIds = blockersByAttacker.get(attacker.id) ?? [];
    const blockers = blockerIds
      .map((id) => prevById.get(id))
      .filter((c): c is ClientCardDto => c != null);
    const anyBlockerFirstStrike = blockers.some(
      (b) => hasKeyword(b, "first strike") || hasKeyword(b, "double strike"),
    );

    if (isFirstStrikeStep) {
      if (!firstStrike && !doubleStrike && !anyBlockerFirstStrike) continue;
    } else if (previous.step === "combatFirstStrikeDamage") {
      const anyBlockerRegular = blockers.some(
        (b) => !hasKeyword(b, "first strike") || hasKeyword(b, "double strike"),
      );
      if (firstStrike && !doubleStrike && !anyBlockerRegular) continue;
    }

    const power = numericPower(attacker);
    const maxBlockerPower = blockers.reduce((max, b) => Math.max(max, numericPower(b)), 0);
    if (blockerIds.length === 0 && power <= 0) continue;
    if (blockerIds.length > 0 && power <= 0 && maxBlockerPower <= 0) continue;

    const targetId = attacker.attackTargetId ?? attacker.attackingPlayerId ?? "";
    if (!targetId && blockerIds.length === 0) continue;
    const targetKind: "player" | "card" = playerIds.has(targetId) ? "player" : "card";

    strikes.push({
      attackerId: attacker.id,
      blockerIds,
      targetId,
      targetKind,
      power,
      maxBlockerPower,
      attackerDied: !nextIds.has(attacker.id),
      diedBlockerIds: blockerIds.filter((id) => !nextIds.has(id)),
    });
  }

  if (strikes.length === 0) return null;
  return {
    key: `${next.gameId}:${next.turn}:${previous.step}->${next.step}:${next.gameOver ? 1 : 0}:${strikes.map((s) => s.attackerId).join(",")}`,
    firstStrike: isFirstStrikeStep,
    strikes,
  };
}
