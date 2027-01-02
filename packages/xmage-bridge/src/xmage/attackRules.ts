import type { XmageGameView } from "./xmageProjection.ts";

const SIDES = ["left", "right"] as const;
type Side = (typeof SIDES)[number];

/**
 * Which opponents a creature may attack. XMage does not publish whether a table only allows attacks
 * to one side, so this learns it from the attacks XMage redirects. One creature can be limited by a
 * card instead, so any attack that goes elsewhere takes the conclusion back.
 */
export class AttackRules {
  private side: Side | null = null;
  private readonly ruledOut = new Set<Side>();
  private readonly limits = new Map<string, string[]>();
  private turn = 0;

  observe(view: XmageGameView): void {
    if (view.turn !== this.turn) {
      this.turn = view.turn;
      this.limits.clear();
    }
    for (const { defenderId, attackers } of view.combat ?? []) {
      const player = defenderId ? defendingPlayer(view, defenderId) : undefined;
      if (!player || player.hasLeft || Object.keys(attackers ?? {}).length === 0) continue;
      for (const side of SIDES) {
        if (neighbour(view, side) !== player.playerId) this.ruledOut.add(side);
      }
    }
    if (this.side && this.ruledOut.has(this.side)) this.side = null;
  }

  limit(view: XmageGameView, attackerId: string, targetIds: string[]): void {
    this.limits.set(attackerId, targetIds);
    const players = new Set(targetIds.flatMap((id) => defendingPlayer(view, id)?.playerId ?? []));
    if (players.size !== 1 || neighbour(view, "left") === neighbour(view, "right")) return;
    const [only] = players;
    this.side =
      SIDES.find((side) => !this.ruledOut.has(side) && neighbour(view, side) === only) ?? null;
  }

  targetsOf(view: XmageGameView | null, attackerId: string, targetIds: string[]): string[] {
    const limit = this.limits.get(attackerId);
    const only = view && this.side ? neighbour(view, this.side) : undefined;
    const allowed = targetIds.filter((id) => {
      if (limit) return limit.includes(id);
      const player = view && only ? defendingPlayer(view, id) : undefined;
      return !player || player.playerId === only;
    });
    return allowed.length > 0 ? allowed : targetIds;
  }
}

/** The player attacked directly or through a planeswalker. Anyone may attack a battle. */
function defendingPlayer(view: XmageGameView, targetId: string) {
  return view.players.find(
    ({ playerId, battlefield }) =>
      playerId === targetId ||
      battlefield?.[targetId]?.cardTypes?.some((type) => type.toUpperCase() === "PLANESWALKER"),
  );
}

function neighbour(view: XmageGameView, side: Side): string | undefined {
  const active = view.activePlayerId;
  const seated = view.players.filter((player) => !player.hasLeft || player.playerId === active);
  const index = seated.findIndex((player) => player.playerId === active);
  if (index < 0) return undefined;
  const step = side === "left" ? 1 : seated.length - 1;
  return seated[(index + step) % seated.length].playerId;
}
