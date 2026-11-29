import type { BattlefieldState } from "../types";

/**
 * During declare-blockers, tapping one of the prompt's *attacking* creatures
 * selects it as the attacker to block (routes to `onAttackerClick`, which sets
 * the pending attacker), whoever controls it: under Odric, Master Tactician the
 * declaring player blocks with an opponent's creatures. Every other tap is a
 * normal click. The region carries `attackingCardIds` only while
 * `chooseBlockers` is active.
 */
export function isAttackerTap(state: BattlefieldState | null, cardId: string): boolean {
  return state?.attackingCardIds?.includes(cardId) ?? false;
}
