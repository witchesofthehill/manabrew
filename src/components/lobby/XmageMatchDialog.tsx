import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useOpenXmageMatch } from "@/hooks/useXmageSeatWatcher";
import { useXmageSeatStore } from "@/stores/useXmageSeatStore";

/** Asks a player who is busy elsewhere to come to the XMage match that began. */
export function XmageMatchDialog({ busy, inSolo }: { busy: boolean; inSolo: boolean }) {
  const matchReady = useXmageSeatStore((s) => s.matchReady);
  const leave = useXmageSeatStore((s) => s.leave);
  const openMatch = useOpenXmageMatch();
  const [opening, setOpening] = useState(false);

  async function join() {
    setOpening(true);
    try {
      await openMatch();
    } finally {
      setOpening(false);
    }
  }

  return (
    <Dialog open={matchReady && (busy || opening)} onOpenChange={() => {}}>
      <DialogContent
        className="max-w-sm [&>button]:hidden"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Your XMage match has started</DialogTitle>
          <DialogDescription>
            The other players are waiting for you.
            {inSolo && " Joining ends your solo game."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="ghost" disabled={opening} onClick={() => void leave()}>
            Leave table
          </Button>
          <Button variant="primary" disabled={opening} onClick={() => void join()}>
            Join match
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
