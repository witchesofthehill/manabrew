import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, X } from "lucide-react";
import { stepLabel } from "@/components/game/game.utils";
import { Button } from "@/components/ui/button";
import type { ReplayView } from "@/game/replayStorage";
import { stripUsernameTag } from "@/lib/username";

interface ReplayControlsProps {
  frames: ReplayView[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

export function ReplayControls({ frames, index, onIndexChange, onClose }: ReplayControlsProps) {
  const last = frames.length - 1;
  const frame = frames[index]!;
  const activePlayer = frame.players.find((player) => player.id === frame.activePlayerId);
  const previousTurn = () => {
    const turn = frames[Math.max(0, index - 1)]!.turn;
    return frames.findIndex((candidate) => candidate.turn === turn);
  };
  const nextTurn = () => {
    const next = frames.findIndex(
      (candidate, position) => position > index && candidate.turn !== frame.turn,
    );
    return next === -1 ? last : next;
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-card px-3 py-2 [padding-bottom:max(0.5rem,var(--safe-area-inset-bottom))]">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous turn"
        disabled={index === 0}
        onClick={() => onIndexChange(previousTurn())}
      >
        <ChevronsLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous step"
        disabled={index === 0}
        onClick={() => onIndexChange(index - 1)}
      >
        <ChevronLeft />
      </Button>
      <input
        type="range"
        aria-label="Position in the game"
        className="min-w-32 flex-1 accent-primary"
        min={0}
        max={last}
        value={index}
        onChange={(event) => onIndexChange(Number(event.target.value))}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next step"
        disabled={index === last}
        onClick={() => onIndexChange(index + 1)}
      >
        <ChevronRight />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next turn"
        disabled={index === last}
        onClick={() => onIndexChange(nextTurn())}
      >
        <ChevronsRight />
      </Button>
      <span className="min-w-48 text-ui-meta tabular-nums text-muted-foreground">
        {`Turn ${frame.turn} · ${activePlayer ? stripUsernameTag(activePlayer.name) : ""} · ${stepLabel(frame.step)}`}
      </span>
      <Button variant="outline" size="sm" onClick={onClose}>
        <X />
        Close replay
      </Button>
    </div>
  );
}
