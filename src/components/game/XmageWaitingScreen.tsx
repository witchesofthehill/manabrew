import { Hourglass } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { xmageTableOwner } from "@/components/lobby/tables.utils";
import { useElapsed } from "@/hooks/useElapsed";
import { ROUTES } from "@/lib/constants";
import { requestMatchNotifications } from "@/lib/matchNotification";
import { useGameStore } from "@/stores/useGameStore";
import { useServerStore } from "@/stores/useServerStore";

export function XmageWaitingScreen() {
  const navigate = useNavigate();
  const endGame = useGameStore((s) => s.endGame);
  const elapsed = useElapsed(useGameStore((s) => s.multiplayerStartedAt));
  const owner =
    useServerStore((s) => s.currentRoom && xmageTableOwner(s.currentRoom)) ?? "the host";

  function browseDecks() {
    requestMatchNotifications();
    navigate(ROUTES.DECK_EDITOR);
  }

  return (
    <div className="flex h-full min-h-0 flex-col items-center [justify-content:safe_center] gap-4 overflow-y-auto p-4 text-center [&>*]:shrink-0">
      <Hourglass aria-hidden="true" className="h-10 w-10 text-primary" />
      <h2 className="max-w-xl break-words text-2xl font-semibold">
        Waiting for {owner} to start the match
      </h2>
      <p className="max-w-md break-words text-ui-body text-muted-foreground">
        This table is on XMage, and {owner} starts the match there. This can take several minutes,
        especially while the table has free seats.
      </p>
      <p className="max-w-md text-ui-body text-muted-foreground">
        You keep your seat while you look around Manabrew. When the match begins, a sound plays and
        the table opens.
      </p>
      <p className="text-ui-meta tabular-nums text-muted-foreground">Time waited: {elapsed}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" className="touch:min-h-11" onClick={() => void endGame()}>
          Leave table
        </Button>
        <Button variant="primary" className="touch:min-h-11" onClick={browseDecks}>
          Browse my decks
        </Button>
      </div>
    </div>
  );
}
