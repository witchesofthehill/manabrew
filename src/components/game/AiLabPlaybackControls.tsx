import { Pause, Play } from "lucide-react";
import { memo } from "react";
import { Button } from "@/components/ui/button";
import type { AiLabPlaybackSpeed } from "@/platform/types";

const playbackSpeeds = [0.5, 1, 2] as const;

interface AiLabPlaybackControlsProps {
  paused: boolean;
  speed: AiLabPlaybackSpeed;
  onTogglePause: () => void;
  onSpeedChange: (speed: AiLabPlaybackSpeed) => void;
}

// Keep this group outside the Pixi prompt layer, which rebuilds as turns advance.
export const AiLabPlaybackControls = memo(function AiLabPlaybackControls({
  paused,
  speed,
  onTogglePause,
  onSpeedChange,
}: AiLabPlaybackControlsProps) {
  return (
    <div
      role="group"
      aria-label="AI Lab playback"
      className="pointer-events-auto absolute left-3 top-3 z-20 flex touch-manipulation items-center gap-1 rounded-lg border bg-background p-1 text-foreground shadow-sm"
    >
      <Button type="button" variant="ghost" size="sm" className="w-24" onClick={onTogglePause}>
        {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        {paused ? "Resume" : "Pause"}
      </Button>
      <div role="group" aria-label="Playback speed" className="flex items-center gap-1">
        {playbackSpeeds.map((value) => (
          <Button
            key={value}
            type="button"
            variant={speed === value ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={speed === value}
            onClick={() => onSpeedChange(value)}
          >
            {value}×
          </Button>
        ))}
      </div>
    </div>
  );
});
