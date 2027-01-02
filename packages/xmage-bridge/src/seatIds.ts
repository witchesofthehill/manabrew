interface NamedPlayer {
  playerId: string;
  name: string;
}

/** The relay slot of everyone at a table. Our players come first, as in the relay's own order. */
export class SeatSlots {
  private readonly ours: number;
  private readonly slots = new Map<string, number>();

  constructor(ours: number, others: string[]) {
    this.ours = ours;
    others.forEach((name, index) => this.slots.set(name, ours + index));
  }

  assign(name: string, slot: number): void {
    this.slots.set(name, slot);
  }

  nameAt(slot: number): string | undefined {
    return [...this.slots].find(([, taken]) => taken === slot)?.[0];
  }

  slotOf(name: string): string | undefined {
    const slot = this.slots.get(name);
    return slot === undefined ? undefined : `player-${slot}`;
  }

  idsOf(players: NamedPlayer[]): SeatIds {
    const names = new Set(players.map(({ name }) => name));
    for (const name of [...this.slots.keys()]) if (!names.has(name)) this.slots.delete(name);
    const taken = new Set(this.slots.values());
    let next = this.ours;
    for (const name of names) {
      if (this.slots.has(name)) continue;
      while (taken.has(next)) next += 1;
      taken.add(next);
      this.slots.set(name, next);
    }
    return new SeatIds(
      Object.fromEntries(players.map(({ playerId, name }) => [playerId, this.slotOf(name) ?? ""])),
    );
  }
}

export class SeatIds {
  private readonly slots: ReadonlyMap<string, string>;
  private readonly players: ReadonlyMap<string, string>;

  constructor(bySeat: Record<string, string>) {
    const entries = Object.entries(bySeat);
    this.slots = new Map(entries);
    this.players = new Map(entries.map(([player, slot]) => [slot, player]));
  }

  toRelay<T>(value: T): T {
    return replace(value, this.slots) as T;
  }

  toXmage<T>(value: T): T {
    return replace(value, this.players) as T;
  }
}

function replace(value: unknown, names: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return names.get(value) ?? value;
  if (Array.isArray(value)) return value.map((entry) => replace(entry, names));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [names.get(key) ?? key, replace(entry, names)]),
  );
}
