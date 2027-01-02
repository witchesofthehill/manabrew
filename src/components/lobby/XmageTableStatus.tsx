import { Hourglass, Swords } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { TopBarStatus } from "@/components/layout/TopBarStatus";
import { xmageTableOwner } from "@/components/lobby/tables.utils";
import { useElapsed } from "@/hooks/useElapsed";
import { ROUTES } from "@/lib/constants";
import { isWaitingForXmage } from "@/lib/xmageTable";
import { useGameStore } from "@/stores/useGameStore";
import { useServerStore } from "@/stores/useServerStore";

export function XmageTableStatus() {
  const navigate = useNavigate();
  const waiting = useGameStore(isWaitingForXmage);
  const startedAt = useGameStore((s) => s.multiplayerStartedAt);
  const endGame = useGameStore((s) => s.endGame);
  const room = useServerStore((s) => s.currentRoom);
  const [open, setOpen] = useState(false);
  const elapsed = useElapsed(startedAt);
  const owner = (room && xmageTableOwner(room)) ?? "the host";
  const title = waiting ? `Waiting for ${owner} to start the match` : "Your match has started";

  return (
    <TopBarStatus
      id="xmage-table-status"
      title={title}
      label={waiting ? `At a table · ${elapsed}` : "Match started"}
      shortLabel={waiting ? elapsed : undefined}
      icon={waiting ? <Hourglass /> : <Swords />}
      highlighted={!waiting}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="space-y-1">
        <p className="break-words text-ui-body font-semibold">{title}</p>
        {room && <p className="break-words text-ui-meta text-muted-foreground">{room.room_name}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => void endGame()}>
          Leave table
        </Button>
        <Button variant="primary" size="sm" onClick={() => navigate(ROUTES.PLAY)}>
          Return to table
        </Button>
      </div>
    </TopBarStatus>
  );
}
