export type Screen = "menu" | "opening" | "setup" | "event" | "playing";
export type LobbySlotType = "LOCAL" | "REMOTE" | "AI" | "OPEN";
export type ButtonKind = "ok" | "auto" | "endTurn" | "alphaStrike" | "callBack";

export interface Ref {
  ref: number;
}

export interface Hello {
  t: "hello";
  screen: Screen;
  spectating: boolean;
  host: boolean;
  canClaimHost: boolean;
  networked: boolean;
  playerName: string | null;
  version: string | null;
  protocol: string | null;
  session: number;
}

export interface Seat {
  name: string | null;
  type: LobbySlotType;
  mine: boolean;
  ready: boolean;
  deck: string | null;
  deckName: string | null;
  problem: string | null;
}

export interface LobbyTable {
  host: boolean;
  mySeat: number;
  format: string;
  maxSeats: number;
  gamesPerMatch: number;
  seats: Seat[];
  problems: string[];
  canStart: boolean;
  illegalDecks: string[];
}

export interface LobbyMessage {
  t: "lobby";
  table: LobbyTable | null;
}

export interface StateMessage {
  t: "state";
  full: boolean;
  seq: number;
  root: number;
  newObjects: Record<string, Record<string, unknown>>;
  deltas: Record<string, Record<string, unknown>>;
  visible: number[];
  localPlayers: number[];
  events: Array<{ kind: string } & Record<string, unknown>>;
}

export interface PromptButton {
  label: string;
  enabled: boolean;
  kind: ButtonKind | null;
}

export interface PromptMessage {
  t: "prompt";
  message: string;
  priority: boolean;
  card: Ref | null;
  ok: PromptButton;
  cancel: PromptButton;
  focusOk: boolean;
  paying: boolean;
  endsTurn: boolean;
  selectable: Ref[];
  selectableMin: number;
  selectablePlayers: Ref[];
  selectableStack: number[];
  highlighted: number[];
  starterChoice: "toss" | "lastGame" | null;
  opening: "keep" | "bottom" | null;
}

export interface PlayableMessage {
  t: "playable";
  cards: Ref[];
  autoTap: Ref[];
}

export interface RequestOption {
  label: string;
  card: Ref | null;
  name: string | null;
  imageKey: string | null;
  player: Ref | null;
  source: Ref | null;
  symbol: string | null;
  sideways: boolean;
}

export type RequestMessage = { t: "request"; id: number; default?: unknown } & (
  | {
      kind: "choices" | "reveal" | "costs";
      message: string | null;
      min: number;
      max: number;
      options: RequestOption[];
      selected: number[];
    }
  | { kind: "order"; title: string | null; min: number; max: number; options: RequestOption[] }
  | {
      kind: "manipulate";
      title: string | null;
      options: RequestOption[];
      movable: number[];
      secondPile: string;
    }
  | {
      kind: "option";
      title: string | null;
      message: string | null;
      card: Ref | null;
      labels: string[];
    }
  | {
      kind: "text";
      title: string | null;
      message: string | null;
      initial: string | null;
      numeric: boolean;
    }
  | { kind: "number"; message: string | null; min: number; max: number | null; maySkip: boolean }
  | {
      kind: "distribute";
      message: string | null;
      amount: number;
      perMin: number;
      options: RequestOption[];
      maySkip: boolean;
    }
  | { kind: "sideboard" }
);

export interface GameOverMessage {
  t: "gameOver";
  score: Array<{ player: Ref; won: number }>;
}

export type ToBrowser =
  | Hello
  | LobbyMessage
  | StateMessage
  | PromptMessage
  | PlayableMessage
  | RequestMessage
  | GameOverMessage
  | { t: "error"; message: string }
  | { t: "nameTaken"; name: string }
  | { t: "decks"; decks: Array<{ key: string; name: string }> }
  | {
      t: "presence";
      people: Array<{
        name: string;
        doing: "waiting" | "joining" | "table" | "playing" | "watching";
        host: boolean;
        disconnected: boolean;
      }>;
    }
  | { t: "notice"; title: string | null; message: string | null; error: boolean }
  | { t: "chat"; from: string | null; text: string; earlier: boolean };

export type PlainCommand = "join" | "leave" | "ok" | "cancel" | "endTurn" | "undo" | "concede";

export type FromBrowser =
  | { t: PlainCommand }
  | { t: "setName"; name: string; avatar: number | null; sleeve: number | null }
  | { t: "ready"; ready: boolean }
  | { t: "setSeat"; index: number; deck: string | null }
  | { t: "deviceDecks"; decks: Array<{ id: string; text: string; format: string | null }> }
  | { t: "chat"; text: string }
  | { t: "selectCard"; key: number; menu: boolean; x: number; y: number }
  | { t: "selectPlayer" | "selectStackItem"; key: number }
  | { t: "useMana"; color: number }
  | { t: "reply"; id: number; value: unknown };
