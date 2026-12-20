import type { CreateTableOptions } from "@/game/xmage/xmageConnectModel";

export type LobbyTab = "tables" | "create" | "chat";
export type TableFilter = "open" | "running" | "all";

export interface SeatedTableState {
  tableId: string;
  name: string;
  gameType: string;
  deckType: string;
  owner: boolean;
}

export const DEFAULT_GAME_TYPES = [
  "Two Player Duel",
  "Commander Free For All",
  "Free For All",
  "Brawl",
];

export const DEFAULT_DECK_TYPES = [
  "Constructed - Freeform",
  "Constructed - Standard",
  "Constructed - Modern",
  "Constructed - Pioneer",
  "Constructed - Legacy",
  "Constructed - Vintage",
  "Constructed - Pauper",
  "Constructed - Commander",
];

export const TIME_LIMITS = ["NONE", "MIN__15", "MIN__25", "MIN__30", "MIN__45", "MIN__60"];
export const SKILL_LEVELS = ["CASUAL", "BEGINNER", "SERIOUS"];

export function makeDefaultCreateOptions(
  username: string,
  gameTypes: string[],
  deckTypes: string[],
): CreateTableOptions {
  return {
    name: `${username || "manabrew"}'s table`,
    gameType: gameTypes[0] ?? "Two Player Duel",
    deckType: deckTypes.includes("Constructed - Freeform")
      ? "Constructed - Freeform"
      : (deckTypes[0] ?? "Constructed - Freeform"),
    winsNeeded: 1,
    playerTypes: ["HUMAN", "HUMAN"],
    password: "",
    spectatorsAllowed: true,
    rollbackTurnsAllowed: true,
    rated: false,
    skillLevel: "CASUAL",
    timeLimit: "NONE",
    bufferTime: "NONE",
    botSkill: 2,
  };
}
