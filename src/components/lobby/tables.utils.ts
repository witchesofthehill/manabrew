import type { RoomInfo, RoomPlayerInfo } from "@/types/server";

export function seatedPlayers(room: RoomInfo): RoomPlayerInfo[] {
  return [
    ...room.players,
    ...(room.external_seats ?? []).map((seat) => ({
      username: seat.name,
      seat_index: seat.seat_index,
      ready: true,
      connected: true,
      external: true,
    })),
  ];
}

/** The player who starts the match on XMage's side, or null when the table is not an XMage one. */
export function xmageTableOwner(room: RoomInfo): string | null {
  return room.engine === "Xmage" ? (room.external_seats?.[0]?.name ?? null) : null;
}

export function needsFormatChoice(room: RoomInfo) {
  return (
    room.format === "Any" &&
    !room.draft_config &&
    !room.sealed_config &&
    room.players.every((player) => player.is_bot)
  );
}

export function tableController(room: RoomInfo): string | undefined {
  return room.players.find((player) => !player.is_bot)?.username ?? room.players[0]?.username;
}

export function tableStartsAutomatically(room: RoomInfo): boolean {
  return (
    !room.draft_config &&
    !room.sealed_config &&
    !["Any", "Draft", "Sealed"].includes(room.format) &&
    (room.auto_start ?? !!room.matchmade_bracket)
  );
}

function everyoneIsReady(room: RoomInfo): boolean {
  return room.players.every(
    (player) => player.connected && player.ready && !!player.selected_deck_name,
  );
}

export function tableIsReady(room: RoomInfo): boolean {
  return (
    room.players.length === room.max_players && room.players.length >= 2 && everyoneIsReady(room)
  );
}

/** XMage holds no seats for us until we start, so its own players can fill the table first. */
export function xmageSeatsCanBeTaken(room: RoomInfo): boolean {
  return xmageTableOwner(room) !== null && room.players.length > 0 && everyoneIsReady(room);
}
