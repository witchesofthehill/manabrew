export const ROUTES = {
  LOBBY: "/lobby",
  PLAY: "/play",
  PLAY_OFFLINE: "/play/offline",
  PLAY_OFFLINE_CONSTRUCTED: "/play/offline/constructed",
  PLAY_OFFLINE_AI: "/play/offline/ai",
  PLAY_OFFLINE_LIMITED: "/play/offline/limited",
  PLAY_DECK: "/play/deck",
  DRAFT: "/draft",
  SEALED: "/sealed",
  WINSTON: "/winston",
  GAUNTLET: "/gauntlet",
  GAME: "/game",
  SEARCH: "/search",
  DECK_EDITOR: "/deck-editor",
  MY_COLLECTION: "/mycollection",
  HUB: "/hub",
  HUB_TOP: "/hub/top",
  COMPANION: "/companion",
  SETTINGS: "/settings",
  ABOUT: "/about",
  DESIGN_SYSTEM: "/design-system",
} as const;

export const GITHUB_REPO_URL = "https://github.com/witchesofthehill/manabrew";
export const DISCORD_INVITE_URL = "https://discord.gg/NqrKpbhtcd";
export const WEBSITE_URL = "https://manabrew.app";
export const DOCS_URL = "https://docs.manabrew.app";

export const APP_VERSION = __APP_VERSION__;

export const STORAGE_KEYS = {
  DECK: "manabrew-deck-storage",
  PREFERRED_PRINTS: "manabrew-preferred-prints",
  PREFERENCES: "manabrew-preferences",
  COMPANION: "manabrew-companion",
  KEYBINDINGS: "manabrew-keybindings",
  STATUS_BANNER: "manabrew-status-banner",
  PUBLISHED_DECKS: "manabrew-published-decks",
  DECK_PLAY_REPORTS: "manabrew-deck-play-reports",
  ENGINE_STATS_REPORTS: "manabrew-engine-stats-reports",
  OFFLINE_PLAY_RECORDS: "manabrew-offline-play-records",
  DECK_CHECKPOINTS: "manabrew-deck-checkpoints",
  DECK_EDITOR_PRESENTATION: "manabrew-deck-editor-presentation",
  FORGE_WASM_VALIDATION: "manabrew-forge-wasm-validation",
  DECK_BRACKETS: "manabrew-deck-brackets",
} as const;

export { DEFAULT_DECK_NAME, DEFAULT_IMPORT_NAME } from "./deckNames.constants";

export const FORMAT_DISPLAY: Record<string, string> = {
  standard: "Standard",
  pioneer: "Pioneer",
  modern: "Modern",
  legacy: "Legacy",
  vintage: "Vintage",
  commander: "Commander",
  pauper: "Pauper",
  paupercommander: "Pauper Commander",
  centurion: "Centurion",
  premodern: "Premodern",
  historic: "Historic",
  brawl: "Brawl",
  oathbreaker: "Oathbreaker",
};

export const LEGALITY_STYLES: Record<string, string> = {
  legal: "bg-legality-legal/20 text-legality-legal border-legality-legal/30",
  banned: "bg-legality-banned/20 text-legality-banned border-legality-banned/30",
  restricted: "bg-legality-restricted/20 text-legality-restricted border-legality-restricted/30",
  not_legal: "bg-muted text-muted-foreground border-border",
};

export const DROP_ZONE = {
  MAIN: "drop-main",
  SIDE: "drop-side",
  MAYBE: "drop-maybe",
  COMMAND: "drop-command",
  TAG_PREFIX: "drop-tag-",
} as const;

export const MAIN_SET_TYPES = new Set([
  "core",
  "expansion",
  "masters",
  "draft_innovation",
  "commander",
  "starter",
  "remaster",
]);
