import { Hourglass, Swords } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { xmageTableOwner } from "@/components/lobby/tables.utils";
import { useElapsed } from "@/hooks/useElapsed";
import { ROUTES } from "@/lib/constants";
import { useXmageSeatStore } from "@/stores/useXmageSeatStore";
import type { RoomInfo } from "@/types/server";

export function XmageWaitingPanel({ room }: { room: RoomInfo }) {
  const navigate = useNavigate();
  const leave = useXmageSeatStore((s) => s.leave);
  const elapsed = useElapsed(useXmageSeatStore((s) => s.seatedAt));
  const owner = xmageTableOwner(room) ?? "the host";

  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-primary/40 bg-card p-4 shadow-md sm:p-5">
      <Hourglass aria-hidden="true" className="h-8 w-8 shrink-0 text-primary" />
      <div className="min-w-0 flex-1 basis-72 space-y-1">
        <h2 className="break-words text-ui-body font-semibold">
          Waiting for {owner} to start the match
        </h2>
        <p className="text-ui-body text-muted-foreground">
          {owner} starts it in XMage, which can take several minutes. You keep your seat while you
          play solo or look around. To join another table, leave this one first.
        </p>
        <p className="break-words text-ui-meta tabular-nums text-muted-foreground">
          {room.room_name} · Time waited: {elapsed}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void leave()}>
          Leave table
        </Button>
        <Button variant="primary" onClick={() => navigate(ROUTES.PLAY_OFFLINE_CONSTRUCTED)}>
          <Swords /> Play solo
        </Button>
      </div>
    </section>
  );
}
