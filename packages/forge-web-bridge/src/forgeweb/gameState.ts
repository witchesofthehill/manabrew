import type { StateMessage } from "./messages.ts";

export type Props = Record<string, unknown>;

export const CARD = 0;
export const PLAYER = 1;
export const STACK_ITEM = 2;
export const GAME = 3;

export function typeOf(key: number): number {
  return key >>> 28;
}

export function refKey(value: unknown): number | null {
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { ref?: unknown }).ref === "number"
  ) {
    return (value as { ref: number }).ref;
  }
  return null;
}

export function refKeys(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map(refKey).filter((key): key is number => key !== null);
}

export class GameState {
  readonly objects = new Map<number, Props>();
  root = 0;
  seq = -1;
  visible = new Set<number>();
  localPlayers: number[] = [];

  apply(message: StateMessage): void {
    if (message.full) this.objects.clear();
    this.root = message.root;
    this.seq = message.seq;
    this.visible = new Set(message.visible);
    this.localPlayers = message.localPlayers;
    for (const [key, props] of Object.entries(message.newObjects)) {
      this.objects.set(Number(key), { ...props });
    }
    for (const [key, delta] of Object.entries(message.deltas)) {
      const target = this.objects.get(Number(key)) ?? {};
      for (const [name, value] of Object.entries(delta)) {
        if (value === null) delete target[name];
        else target[name] = value;
      }
      this.objects.set(Number(key), target);
    }
  }

  get(key: number | null): Props | undefined {
    return key === null ? undefined : this.objects.get(key);
  }

  game(): Props | undefined {
    return this.objects.get(this.root);
  }

  cardState(cardKey: number): Props | undefined {
    return this.get(refKey(this.get(cardKey)?.CurrentState));
  }
}
