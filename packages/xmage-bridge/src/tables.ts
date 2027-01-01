import type { GameFormat } from "../../../src/protocol/index.ts";

const FORMATS: ReadonlyMap<string, GameFormat> = new Map<string, GameFormat>([
  ["Constructed - Standard", "Standard"],
  ["Constructed - Pioneer", "Pioneer"],
  ["Constructed - Modern", "Modern"],
  ["Constructed - Legacy", "Legacy"],
  ["Constructed - Vintage", "Vintage"],
  ["Constructed - Pauper", "Pauper"],
  ["Constructed - Premodern", "Premodern"],
]);
const DUEL = "Two Player Duel";

export interface OpenTable {
  tableId: string;
  name: string;
  owner: string;
  ownerSeat: 0 | 1;
  gameType: string;
  deckType: string;
  format: GameFormat;
}

interface RawTable {
  tableId?: string;
  tableName?: string;
  gameType?: string;
  deckType?: string;
  tableState?: string;
  createTime?: number;
  isTournament?: boolean;
  limited?: boolean;
  passworded?: boolean;
  seats?: Array<{ playerName?: string; playerType?: string }>;
}

export function eligibleTables(
  raw: unknown[],
  options: { limit: number; ownNames: ReadonlySet<string> },
): OpenTable[] {
  return raw
    .filter((entry): entry is RawTable => typeof entry === "object" && entry !== null)
    .sort((a, b) => (a.createTime ?? 0) - (b.createTime ?? 0))
    .flatMap((table) => toOpenTable(table) ?? [])
    .filter((table) => !options.ownNames.has(table.owner))
    .slice(0, options.limit);
}

function toOpenTable(raw: RawTable): OpenTable | null {
  const format = FORMATS.get(raw.deckType ?? "");
  const seats = raw.seats ?? [];
  if (!raw.tableId || !format || raw.gameType !== DUEL || raw.tableState !== "WAITING") return null;
  if (raw.isTournament || raw.limited || raw.passworded || seats.length !== 2) return null;
  const ownerSeat = seats[0].playerName ? 0 : 1;
  const owner = seats[ownerSeat].playerName;
  const free = seats[1 - ownerSeat];
  if (!owner || free.playerName || free.playerType !== "HUMAN") return null;
  return {
    tableId: raw.tableId,
    name: raw.tableName || `${owner}'s table`,
    owner,
    ownerSeat,
    gameType: DUEL,
    deckType: raw.deckType as string,
    format,
  };
}
