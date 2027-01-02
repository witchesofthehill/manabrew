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
  const roomId = useXmageSeatStore((s) => (s.matchReady ? s.roomId : null));
  const openMatch = useOpenXmageMatch();
  const [postponed, setPostponed] = useState<string | null>(null);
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
    <Dialog
      open={busy && roomId !== null && postponed !== roomId}
      onOpenChange={(open) => {
        if (!open) setPostponed(roomId);
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Your XMage match has started</DialogTitle>
          <DialogDescription>
            The other players are waiting for you.
            {inSolo && " Joining ends your solo game."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="ghost" disabled={opening} onClick={() => setPostponed(roomId)}>
            Not yet
          </Button>
          <Button variant="primary" disabled={opening} onClick={() => void join()}>
            Join match
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
