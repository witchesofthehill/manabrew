import type { PlayerDeckInfo } from "../../../../src/protocol/lobby/index.ts";
import type { GameFormat } from "../../../../src/protocol/game/index.ts";

export interface ExternalSeat {
  seat_index: number;
  name: string;
}

export interface RelayRoomPlayer {
  username: string;
  seat_index?: number;
  ready: boolean;
  connected: boolean;
  selected_deck_name?: string;
}

export interface RelayRoomInfo {
  room_id: string;
  room_name: string;
  players: RelayRoomPlayer[];
  external_seats?: ExternalSeat[];
  status: "Lobby" | "InGame" | "Finished";
  format: GameFormat;
  max_players: number;
  hosted_by?: string;
}

export interface GameOutcomeReport {
  game_over: boolean;
  winner_slot?: string;
  conceded_slots?: string[];
  turns?: number;
}

export type ServerMessage =
  | {
      type: "AuthResult";
      success: boolean;
      reconnected?: boolean;
      error?: string;
      features?: string[];
    }
  | { type: "RoomCreated"; room_id: string; room: RelayRoomInfo }
  | { type: "RoomUpdate"; room: RelayRoomInfo }
  | { type: "PlayerJoined"; room_id: string; username: string }
  | { type: "PlayerLeft"; room_id: string; username: string }
  | {
      type: "GameStarted";
      room_id: string;
      game_id: string;
      player_order: string[];
      player_decks: PlayerDeckInfo[];
    }
  | { type: "StateUpdate"; from_player: string; state: Record<string, unknown> }
  | { type: "GameAborted"; room_id: string }
  | { type: "Error"; code: string; message: string }
  | { type: "Other" };
