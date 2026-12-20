import { Eye, BadgeCheck, LockKeyhole, UserRoundPlus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EngineMark } from "@/components/lobby/EngineMark";
import { OpenTableSeats } from "@/components/lobby/OpenTableSeats";
import { getFormat } from "@/lib/formats";
import { stripUsernameTag } from "@/lib/username";
import { cn } from "@/lib/utils";
import { PROTOCOL_VERSION } from "@/protocol";
import type { RoomInfo, RoomPlayerInfo } from "@/types/server";
interface OpenTableCardProps {
  room: RoomInfo;
  currentRoomId: string | null;
  joining: boolean;
  onJoin: (room: RoomInfo) => void;
}
export function OpenTableCard({ room, currentRoomId, joining, onJoin }: OpenTableCardProps) {
  const isMyRoom = room.room_id === currentRoomId;
  const isCompatible = room.protocol_version === PROTOCOL_VERSION;
  const seated: RoomPlayerInfo[] = [
    ...room.players,
    ...(room.external_seats ?? []).map((seat) => ({
      username: seat.name,
      seat_index: seat.seat_index,
      ready: true,
      connected: true,
      external: true,
    })),
  ];
  const isFull = seated.length >= room.max_players;
  const canJoin = isCompatible && currentRoomId == null && room.status === "Lobby" && !isFull;
  const canWatch = isCompatible && currentRoomId == null && room.can_spectate === true;
  const format = getFormat(room.format.toLowerCase());
  const modeLabel = format?.name ?? room.format;
  const limitedLabel = room.draft_config
    ? (room.draft_config.cube_name ?? room.draft_config.set_code)
    : room.sealed_config
      ? room.sealed_config.set_code
      : null;
  const hostLabel = room.hosted_by
    ? `Hosted by ${room.hosted_by}`
    : !room.official && !room.hosted
      ? `Hosted by ${stripUsernameTag(room.host)}`
      : null;
  return (
    <article
      className={cn(
        "flex min-h-64 flex-col gap-3 rounded-2xl border bg-card/85 p-4 shadow-md backdrop-blur-md motion-safe:transition-[transform,border-color,box-shadow]",
        isMyRoom && "border-primary/40 bg-primary/5",
        !isMyRoom &&
          canJoin &&
          "hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg motion-reduce:hover:translate-y-0",
        !isCompatible && "opacity-60",
      )}
    >
      <div className="flex items-center gap-1.5">
        <h3 className="min-w-0 flex-1 break-words text-ui-label font-semibold">{room.room_name}</h3>
        {room.official && (
          <span
            role="img"
            aria-label={`Official table`}
            title={`Official table`}
            className="inline-flex shrink-0"
          >
            <BadgeCheck aria-hidden="true" className="h-4 w-4 text-primary" />
          </span>
        )}
        {room.password_protected && (
          <span
            role="img"
            aria-label={`Password-protected table`}
            title={`Password-protected table`}
            className="inline-flex shrink-0"
          >
            <LockKeyhole aria-hidden="true" className="h-3.5 w-3.5 text-format-badge-amber" />
          </span>
        )}
        {!isCompatible && (
          <span className="inline-flex items-center rounded bg-format-badge-rose/15 px-2 py-0.5 text-ui-meta font-semibold leading-tight text-format-badge-rose">
            Incompatible
          </span>
        )}
      </div>
      {/* Rendered even with no host so the seat ring lines up across the row. */}
      <p
        className="-mt-1.5 break-words text-ui-meta text-muted-foreground"
        title={room.hosted_by ? `Named by the host, not checked by this relay` : undefined}
      >
        {hostLabel ?? " "}
      </p>

      <OpenTableSeats
        players={seated}
        maxPlayers={room.max_players}
        className="max-w-72"
        centerContent={
          <span className="flex flex-col items-center gap-0.5">
            <span className="flex items-center gap-1 text-ui-meta font-semibold text-foreground/85">
              <EngineMark engine={room.engine} className="h-3 w-3" />
              {room.engine}
            </span>
            <span className="max-w-40 break-words text-ui-meta text-muted-foreground">
              {limitedLabel ?? modeLabel}
            </span>
          </span>
        }
      />

      {room.status === "InGame" && (
        <div className="space-y-1 text-ui-meta text-muted-foreground">
          <p className="font-semibold text-foreground">Playing · {modeLabel}</p>
          {room.players.map((player) => (
            <p key={player.username} className="break-words">
              {stripUsernameTag(player.username)} · {player.selected_deck_name ?? "Deck not shared"}
            </p>
          ))}
          {!!room.spectator_count && <p>{room.spectator_count} watching</p>}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="flex items-center gap-1.5 text-ui-meta text-muted-foreground">
          <Users aria-hidden="true" className="h-3.5 w-3.5" />
          {seated.length}/{room.max_players} seated
        </span>
        {isMyRoom ? (
          <Badge variant="secondary" className="text-ui-meta">
            Seated
          </Badge>
        ) : canJoin ? (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={joining}
            aria-busy={joining}
            onClick={() => onJoin(room)}
          >
            <UserRoundPlus aria-hidden="true" className="h-3.5 w-3.5" />
            {joining ? `Joining\u2026` : `Join table`}
          </Button>
        ) : canWatch ? (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={joining}
            onClick={() => onJoin(room)}
          >
            <Eye className="h-3.5 w-3.5" />
            {joining ? "Joining…" : "Watch"}
          </Button>
        ) : room.status === "InGame" ? (
          <span className="text-ui-meta text-muted-foreground">Not watchable</span>
        ) : isFull ? (
          <span className="text-ui-meta text-muted-foreground">Full</span>
        ) : null}
      </div>
    </article>
  );
}
