import type { GameFormat } from "../../../src/protocol/index.ts";
import type { ExternalSeat } from "./relay/messages.ts";

type Formats = ReadonlyMap<string, GameFormat>;

const CONSTRUCTED: Formats = new Map<string, GameFormat>([
  ["Constructed - Standard", "Standard"],
  ["Constructed - Pioneer", "Pioneer"],
  ["Constructed - Modern", "Modern"],
  ["Constructed - Legacy", "Legacy"],
  ["Constructed - Vintage", "Vintage"],
  ["Constructed - Pauper", "Pauper"],
  ["Constructed - Premodern", "Premodern"],
]);
/** XMage lists these without the "Variant Magic - " they have in its configuration. */
const COMMANDER: Formats = new Map<string, GameFormat>([
  ["Commander", "Commander"],
  ["Duel Commander", "DuelCommander"],
]);
const FREEFORM = "Freeform Commander";
const FREEFORM_COMMANDER: Formats = new Map<string, GameFormat>([[FREEFORM, "Commander"]]);
const BRAWL: Formats = new Map<string, GameFormat>([["Brawl", "Brawl"]]);
const GAME_TYPES: ReadonlyMap<string, Formats> = new Map([
  ["Two Player Duel", CONSTRUCTED],
  ["Commander Two Player Duel", COMMANDER],
  ["Commander Free For All", COMMANDER],
  ["Freeform Commander Two Player Duel", FREEFORM_COMMANDER],
  ["Freeform Commander Free For All", FREEFORM_COMMANDER],
  ["Brawl Two Player Duel", BRAWL],
  ["Brawl Free For All", BRAWL],
]);
const RELAY_MAX_SEATS = 8;
const RELAY_MAX_NAME_CHARS = 32;

export interface OpenTable {
  tableId: string;
  name: string;
  owner: string;
  size: number;
  seats: ExternalSeat[];
  gameType: string;
  deckType: string;
  format: GameFormat;
}

interface RawTable {
  tableId?: string;
  tableName?: string;
  controllerName?: string;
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
  const { tableId, gameType = "", deckType = "" } = raw;
  const format = GAME_TYPES.get(gameType)?.get(deckType);
  if (!tableId || !format || raw.tableState !== "WAITING") return null;
  if (raw.isTournament || raw.limited || raw.passworded) return null;
  const all = raw.seats ?? [];
  if (all.length < 2 || all.length > RELAY_MAX_SEATS) return null;
  const seats = all.flatMap(({ playerName }, seat_index) => {
    const name = playerName?.trim().slice(0, RELAY_MAX_NAME_CHARS);
    return name ? [{ seat_index, name }] : [];
  });
  const free = all.filter(({ playerName }) => !playerName?.trim());
  if (seats.length === 0 || !free.some(({ playerType }) => playerType === "HUMAN")) return null;
  const controller = raw.controllerName?.split(", ")[0];
  const owner = (seats.find(({ name }) => name === controller) ?? seats[0]).name;
  const name = raw.tableName || `${owner}'s table`;
  return {
    tableId,
    name: deckType === FREEFORM ? `Freeform: ${name}` : name,
    owner,
    size: all.length,
    seats,
    gameType,
    deckType,
    format,
  };
}
