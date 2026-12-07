import { Users } from "lucide-react";
import type { RoomInfo } from "@/types/server";

export function TableMatchmakingSettings({ room }: { room: RoomInfo }) {
  if (
    room.status !== "Lobby" ||
    room.draft_config ||
    room.sealed_config ||
    room.password_protected ||
    !["Any", "Commander"].includes(room.format) ||
    room.table_bracket == null ||
    room.players.length >= room.max_players
  )
    return null;

  return (
    <div className="flex basis-full items-start gap-2">
      <Users className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <div className="min-w-0">
        <p className="text-ui-label font-medium">Finding players for your table</p>
        <p className="mt-1 text-ui-meta text-muted-foreground">
          Inviting queued players at bracket {room.table_bracket}. You can invite friends too.
        </p>
      </div>
    </div>
  );
}
