export type ReplayPatch =
  | [type: 0, value: unknown]
  | [type: 1, changed: Record<string, ReplayPatch>, removed?: string[]]
  | [type: 2, changed: [key: string, patch: ReplayPatch][], order?: string[]];

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entryKey(entry: unknown): string | null {
  if (!isObject(entry)) return null;
  if (typeof entry.id === "string") return entry.id;
  if (typeof entry.ownerId === "string" && typeof entry.zone === "string")
    return `${entry.ownerId}/${entry.zone}`;
  return null;
}

function entryKeys(list: unknown[]): string[] | null {
  const keys: string[] = [];
  for (const entry of list) {
    const key = entryKey(entry);
    if (key === null) return null;
    keys.push(key);
  }
  return new Set(keys).size === keys.length ? keys : null;
}

function diffLists(before: unknown[], after: unknown[]): ReplayPatch | undefined {
  if (after.length === 0) return before.length === 0 ? undefined : [0, after];
  const beforeKeys = entryKeys(before);
  const afterKeys = entryKeys(after);
  if (!beforeKeys || !afterKeys) {
    const same =
      before.length === after.length &&
      after.every((value, index) => diffReplayValue(before[index], value) === undefined);
    return same ? undefined : [0, after];
  }
  const previous = new Map(beforeKeys.map((key, index) => [key, before[index]]));
  const changed: [string, ReplayPatch][] = [];
  afterKeys.forEach((key, index) => {
    const patch: ReplayPatch | undefined = previous.has(key)
      ? diffReplayValue(previous.get(key), after[index])
      : [0, after[index]];
    if (patch) changed.push([key, patch]);
  });
  const sameOrder =
    beforeKeys.length === afterKeys.length &&
    afterKeys.every((key, index) => key === beforeKeys[index]);
  if (sameOrder) return changed.length === 0 ? undefined : [2, changed];
  return [2, changed, afterKeys];
}

export function diffReplayValue(before: unknown, after: unknown): ReplayPatch | undefined {
  if (Object.is(before, after)) return undefined;
  if (Array.isArray(before) && Array.isArray(after)) return diffLists(before, after);
  if (!isObject(before) || !isObject(after)) return [0, after];
  const changed: Record<string, ReplayPatch> = {};
  let hasChanges = false;
  for (const key of Object.keys(after)) {
    if (after[key] === undefined) continue;
    const patch: ReplayPatch | undefined =
      before[key] === undefined ? [0, after[key]] : diffReplayValue(before[key], after[key]);
    if (!patch) continue;
    changed[key] = patch;
    hasChanges = true;
  }
  const removed = Object.keys(before).filter(
    (key) => before[key] !== undefined && after[key] === undefined,
  );
  if (removed.length > 0) return [1, changed, removed];
  return hasChanges ? [1, changed] : undefined;
}

export function applyReplayPatch(before: unknown, patch: ReplayPatch): unknown {
  switch (patch[0]) {
    case 0:
      return patch[1];
    case 1: {
      const next: JsonObject = { ...(before as JsonObject) };
      for (const key of patch[2] ?? []) delete next[key];
      for (const [key, child] of Object.entries(patch[1])) {
        next[key] = applyReplayPatch(next[key], child);
      }
      return next;
    }
    case 2: {
      const entries = before as unknown[];
      const order = entries.map((entry) => entryKey(entry)!);
      const byKey = new Map(order.map((key, index) => [key, entries[index]]));
      for (const [key, child] of patch[1]) byKey.set(key, applyReplayPatch(byKey.get(key), child));
      return (patch[2] ?? order).map((key) => byKey.get(key));
    }
  }
}

export function decodeReplayChunk(text: string): unknown[] {
  const frames: unknown[] = [];
  for (const line of text.split("\n")) {
    const entry = JSON.parse(line) as ReplayPatch;
    frames.push(applyReplayPatch(frames.at(-1), entry));
  }
  return frames;
}
