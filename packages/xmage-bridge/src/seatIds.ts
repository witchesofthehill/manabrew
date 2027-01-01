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
