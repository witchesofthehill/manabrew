import { useEffect, useState } from "react";
import { Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { playSound } from "@/lib/soundRuntime";
import { useGameStore } from "@/stores/useGameStore";
interface XmageWaitingScreenProps {
  owner: string;
}
export function XmageWaitingScreen({ owner }: XmageWaitingScreenProps) {
  const endGame = useGameStore((s) => s.endGame);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1_000)),
      1_000,
    );
    return () => {
      clearInterval(timer);
      if (useGameStore.getState().gameView) playSound("matchFound");
    };
  }, []);
  return (
    <div className="flex h-full min-h-0 flex-col items-center [justify-content:safe_center] gap-4 overflow-y-auto p-4 text-center [&>*]:shrink-0 [padding-bottom:max(1rem,var(--safe-area-inset-bottom))] [padding-left:max(1rem,var(--safe-area-inset-left))] [padding-right:max(1rem,var(--safe-area-inset-right))] [padding-top:max(1rem,var(--safe-area-inset-top))]">
      <Hourglass aria-hidden="true" className="h-10 w-10 text-primary" />
      <h2 className="max-w-xl break-words text-2xl font-semibold">
        Waiting for {owner} to start the match
      </h2>
      <p className="max-w-md break-words text-ui-body text-muted-foreground">
        This table is on XMage, and {owner} starts the match there. This can take several minutes,
        especially while the table has free seats.
      </p>
      <p className="max-w-md text-ui-body text-muted-foreground">
        You can switch to another tab. A sound plays when the match begins.
      </p>
      <p className="text-ui-meta tabular-nums text-muted-foreground">
        Time waited: {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
      <Button variant="outline" className="touch:min-h-11" onClick={() => void endGame()}>
        Leave table
      </Button>
    </div>
  );
}
