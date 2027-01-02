import { Hourglass, Swords } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TopBarStatus } from "@/components/layout/TopBarStatus";
import { xmageTableOwner } from "@/components/lobby/tables.utils";
import { useElapsed } from "@/hooks/useElapsed";
import { useOpenXmageMatch } from "@/hooks/useXmageSeatWatcher";
import { useServerStore } from "@/stores/useServerStore";
import { useXmageSeatStore } from "@/stores/useXmageSeatStore";

export function XmageTableStatus() {
  const { launch, seatedAt, matchReady, leave } = useXmageSeatStore();
  const room = useServerStore((s) => s.currentRoom);
  const openMatch = useOpenXmageMatch();
  const [open, setOpen] = useState(false);
  const elapsed = useElapsed(seatedAt);
  if (!launch) return null;

  const owner = (room && xmageTableOwner(room)) ?? "the host";
  const title = matchReady ? "Your match has started" : `Waiting for ${owner} to start the match`;

  return (
    <TopBarStatus
      id="xmage-table-status"
      title={title}
      label={matchReady ? "Match started" : `At a table · ${elapsed}`}
      shortLabel={matchReady ? undefined : elapsed}
      icon={matchReady ? <Swords /> : <Hourglass />}
      highlighted={matchReady}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="space-y-1">
        <p className="break-words text-ui-body font-semibold">{title}</p>
        {room && <p className="break-words text-ui-meta text-muted-foreground">{room.room_name}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => void leave()}>
          Leave table
        </Button>
        {matchReady && (
          <Button variant="primary" size="sm" onClick={() => void openMatch()}>
            Join match
          </Button>
        )}
      </div>
    </TopBarStatus>
  );
}
