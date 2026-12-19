import { XMAGE_MAX_USERNAME_LENGTH, XmageError } from "./xmageConnection";

export interface XmageConnectConfig {
  proxyUrl: string;
  host: string;
  port: number;
  username: string;
  password?: string;
}

export interface TableSeatRow {
  seatNum: number;
  playerName: string;
  playerType: string;
}

export interface LobbyTableRow extends OpenTableRow {
  tableState: string;
  isTournament: boolean;
  limited: boolean;
  spectatorsAllowed: boolean;
  winsNeeded: number;
  seatsDetail: TableSeatRow[];
  gameIds: string[];
}

export interface CreateTableOptions {
  name: string;
  gameType: string;
  deckType: string;
  winsNeeded: number;
  playerTypes: string[];
  password: string;
  spectatorsAllowed: boolean;
  rollbackTurnsAllowed: boolean;
  rated: boolean;
  skillLevel: string;
  timeLimit: string;
  bufferTime: string;
  mulliganType?: string;
  freeMulligans?: number;
  attackOption?: string;
  range?: string;
  customStartLifeEnabled?: boolean;
  customStartLife?: number;
  customStartHandSizeEnabled?: boolean;
  customStartHandSize?: number;
  botSkill?: number;
}

export interface DeckValidationIssue {
  cardName: string;
  setCode?: string;
  cardNumber?: string;
  amount?: number;
  reason?: string;
  resolvedName?: string;
}

export interface DeckValidationReport {
  ready: boolean;
  missing: DeckValidationIssue[];
  mismatches: DeckValidationIssue[];
  formatErrors: string[];
  formatSupported: boolean;
  formatValid: boolean;
}

export interface ChatEntry {
  chatId: string;
  username: string;
  message: string;
  messageType: string;
  timestamp: number;
}

export interface SideboardOffer {
  tableId: string;
  parentTableId: string | null;
  deckName: string;
  timeLeft: number;
  limited: boolean;
  maindeck: Array<{ instanceId: string; name: string; setCode: string; cardNumber: string }>;
  sideboard: Array<{ instanceId: string; name: string; setCode: string; cardNumber: string }>;
}

export interface MatchEndSummary {
  won: boolean;
  wins: number;
  losses: number;
  matchInfo: string;
  gameInfo: string;
  matchOver: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function validateLogin(config: XmageConnectConfig, pageProtocol: string): string | null {
  const username = config.username.trim();
  if (!username) return "Enter a user name.";
  if (username.length > XMAGE_MAX_USERNAME_LENGTH) {
    return `XMage user names are at most ${XMAGE_MAX_USERNAME_LENGTH} characters.`;
  }
  if (!config.host.trim()) return "Enter the XMage server host.";
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
    return "Enter a valid XMage server port.";
  let url: URL;
  try {
    url = new URL(config.proxyUrl);
  } catch {
    return "Enter the proxy address, for example wss://proxy.example.";
  }
  if (url.protocol !== "ws:" && url.protocol !== "wss:")
    return "The proxy address must start with ws:// or wss://.";
  if (pageProtocol === "https:" && url.protocol === "ws:" && !LOCAL_HOSTS.has(url.hostname)) {
    return "This page is served over HTTPS, so the proxy must use wss://.";
  }
  return null;
}

export function describeConnectError(error: unknown): string {
  if (error instanceof XmageError) {
    if (error.code === "VERSION_MISMATCH") {
      return `The XMage server runs a different release than this proxy. ${error.message}`;
    }
    if (error.code === "PROXY_UNREACHABLE") return error.message;
    if (error.code === "PASSWORD") return "Wrong table password.";
    if (error.code === "TABLE_REMOVED") return "That table was removed by its owner.";
    if (error.code === "CARD_NOT_FOUND")
      return `Deck contains cards this XMage server does not have: ${error.message}`;
    if (error.code === "NOT_AUTHORIZED") return "Only the table owner can do that.";
    if (error.code === "WARMING_UP")
      return "The proxy is still starting its card database. Try again in a moment.";
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return "Connection failed";
}

export interface OpenTableRow {
  tableId: string;
  name: string;
  host: string;
  gameType: string;
  deckType: string;
  seats: string;
  passworded: boolean;
}

interface RawSeat {
  playerName?: string;
  playerType?: string;
}

interface RawTable {
  tableId?: string;
  tableName?: string;
  controllerName?: string;
  gameType?: string;
  deckType?: string;
  tableState?: string;
  seatsInfo?: string;
  isTournament?: boolean;
  limited?: boolean;
  passworded?: boolean;
  spectatorsAllowed?: boolean;
  watchingAllowed?: boolean;
  winsNeeded?: number;
  seats?: RawSeat[];
  games?: string[];
}

export function allTableRows(tables: unknown): LobbyTableRow[] {
  if (!Array.isArray(tables)) return [];
  return (tables as RawTable[]).map((table) => ({
    tableId: table.tableId ?? "",
    name: table.tableName ?? "",
    host: table.controllerName ?? "",
    gameType: table.gameType ?? "",
    deckType: table.deckType ?? "",
    tableState: table.tableState ?? "",
    seats: table.seatsInfo ?? "",
    passworded: table.passworded === true,
    isTournament: table.isTournament === true,
    limited: table.limited === true,
    spectatorsAllowed: table.spectatorsAllowed !== false && table.watchingAllowed !== false,
    winsNeeded: typeof table.winsNeeded === "number" ? table.winsNeeded : 1,
    seatsDetail: (table.seats ?? []).map((seat, index) => ({
      seatNum: index,
      playerName: seat.playerName ?? "",
      playerType: seat.playerType ?? "HUMAN",
    })),
    gameIds: Array.isArray(table.games) ? table.games.map(String) : [],
  }));
}

export function joinableTables(tables: unknown): OpenTableRow[] {
  return allTableRows(tables)
    .filter(
      (table) =>
        table.tableState === "WAITING" &&
        !table.isTournament &&
        !table.limited &&
        table.seatsDetail.some((seat) => !seat.playerName),
    )
    .map(({ tableId, name, host, gameType, deckType, seats, passworded }) => ({
      tableId,
      name,
      host,
      gameType,
      deckType,
      seats,
      passworded,
    }));
}

export function watchableTables(tables: unknown): LobbyTableRow[] {
  return allTableRows(tables).filter(
    (table) =>
      table.tableState === "DUELING" && table.spectatorsAllowed && table.gameIds.length > 0,
  );
}

export function validateCreateTable(options: CreateTableOptions): string | null {
  if (!options.name.trim()) return "Enter a table name.";
  if (!options.gameType.trim()) return "Select a game type.";
  if (!options.deckType.trim()) return "Select a deck type.";
  if (options.playerTypes.length < 2) return "A table needs at least 2 seats.";
  if (!Number.isInteger(options.winsNeeded) || options.winsNeeded < 1 || options.winsNeeded > 5) {
    return "Wins needed must be between 1 and 5.";
  }
  return null;
}

export function defaultSeatCountForGameType(gameType: string): number {
  const lower = gameType.toLowerCase();
  if (
    lower.includes("two player") ||
    lower.includes("duel") ||
    (lower.includes("brawl") && !lower.includes("free"))
  ) {
    return 2;
  }
  if (
    lower.includes("two-headed giant") ||
    lower.includes("commander") ||
    lower.includes("free for all")
  ) {
    return 4;
  }
  return 2;
}

export function parseDeckValidation(
  cardsCheck: unknown,
  formatCheck: unknown,
): DeckValidationReport {
  const cards = (cardsCheck && typeof cardsCheck === "object" ? cardsCheck : {}) as {
    ready?: boolean;
    missing?: DeckValidationIssue[];
    mismatches?: DeckValidationIssue[];
  };
  const format = (formatCheck && typeof formatCheck === "object" ? formatCheck : {}) as {
    ready?: boolean;
    supported?: boolean;
    valid?: boolean;
    errors?: Array<{ message?: string; cardName?: string; type?: string }>;
  };
  const formatErrors = (format.errors ?? []).map((err) => {
    const parts = [err.cardName, err.message ?? err.type].filter(Boolean);
    return parts.join(": ");
  });
  return {
    ready: cards.ready !== false && format.ready !== false,
    missing: Array.isArray(cards.missing) ? cards.missing : [],
    mismatches: Array.isArray(cards.mismatches) ? cards.mismatches : [],
    formatErrors,
    formatSupported: format.supported !== false,
    formatValid: format.valid !== false,
  };
}
