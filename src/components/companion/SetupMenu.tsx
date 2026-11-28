import { ListOrdered, Minus, Plus, RotateCcw, Settings, XOctagon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import {
  COMPANION_MAX_PLAYERS,
  COMPANION_MIN_PLAYERS,
  COMPANION_STARTING_LIFE_PRESETS,
} from "@/stores/useCompanionStore.constants";
import type { CompanionSession } from "@/stores/useCompanionStore.types";
import { GameIcon } from "./GameIcon";
import { LayoutIcon } from "./LayoutIcon";
import { LayoutMenuItems } from "./LayoutMenuItems";
interface SetupMenuProps {
  session: CompanionSession;
  onOpenNewSession: () => void;
  onOpenLog: () => void;
  onArrangeSeats: () => void;
}
export function SetupMenu({
  session,
  onOpenNewSession,
  onOpenLog,
  onArrangeSeats,
}: SetupMenuProps) {
  const setPlayerCount = useCompanionStore((s) => s.setPlayerCount);
  const setStartingLife = useCompanionStore((s) => s.setStartingLife);
  const setCommanderRules = useCompanionStore((s) => s.setCommanderRules);
  const setPhasesEnabled = useCompanionStore((s) => s.setPhasesEnabled);
  const setTimerMode = useCompanionStore((s) => s.setTimerMode);
  const setSessionTag = useCompanionStore((s) => s.setSessionTag);
  const resetCounters = useCompanionStore((s) => s.resetCounters);
  const resetGame = useCompanionStore((s) => s.resetGame);
  const endSession = useCompanionStore((s) => s.endSession);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="h-9 shrink-0 gap-1.5 px-2 touch:min-h-11 touch:min-w-11"
          aria-label={`Game setup`}
          title={`Game setup`}
        >
          <Settings className="size-4" />
          <span className="hidden @min-[24rem]/companion-tracker:inline">Game</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem onSelect={onOpenNewSession}>
          <Plus /> New game
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <LayoutIcon layout={session.layout} /> Layout
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent>
              <LayoutMenuItems session={session} onArrangeSeats={onArrangeSeats} />
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Players</DropdownMenuLabel>
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <Button
            size="icon"
            variant="outline"
            className="size-7 touch:min-h-11 touch:min-w-11"
            onClick={() => setPlayerCount(session.players.length - 1)}
            disabled={session.players.length <= COMPANION_MIN_PLAYERS}
            aria-label={`Fewer players`}
          >
            <Minus className="size-3.5" />
          </Button>
          <span className="text-ui-label font-semibold tabular-nums">{session.players.length}</span>
          <Button
            size="icon"
            variant="outline"
            className="size-7 touch:min-h-11 touch:min-w-11"
            onClick={() => setPlayerCount(session.players.length + 1)}
            disabled={session.players.length >= COMPANION_MAX_PLAYERS}
            aria-label={`More players`}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Starting life</DropdownMenuLabel>
        <div className="flex flex-wrap gap-1 px-2 pb-2">
          {COMPANION_STARTING_LIFE_PRESETS.map((value) => (
            <button
              type="button"
              key={value}
              onClick={() => setStartingLife(value)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-ui-label font-medium transition touch:min-h-11 touch:min-w-11",
                value === session.startingLife
                  ? "border-selection-border bg-selection text-selection-foreground"
                  : "border-border bg-background hover:bg-muted",
              )}
            >
              {value}
            </button>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            setCommanderRules(!session.commanderRules);
          }}
          className={cn(session.commanderRules && "bg-accent")}
        >
          <GameIcon icon="overlord-helm" className="mr-2 size-4" /> Commander rules
          {session.commanderRules && <span className="ml-auto text-ui-meta">on</span>}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            setPhasesEnabled(!session.phasesEnabled);
          }}
          className={cn(session.phasesEnabled && "bg-accent")}
        >
          <ListOrdered className="mr-2 size-4" /> Phase tracking
          {session.phasesEnabled && <span className="ml-auto text-ui-meta">on</span>}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Timer mode</DropdownMenuLabel>
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            setTimerMode("shared");
          }}
          className={cn(session.timerMode === "shared" && "bg-accent")}
        >
          Shared game clock
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            setTimerMode("chess");
          }}
          className={cn(session.timerMode === "chess" && "bg-accent")}
        >
          Per-player chess clock
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Game title</DropdownMenuLabel>
        <div className="px-2 pb-2">
          <Input
            key={session.id}
            defaultValue={session.tag ?? ""}
            onBlur={(e) => setSessionTag(e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            placeholder={`Untitled game`}
            className="h-auto min-h-8 text-ui-input touch:min-h-11"
          />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onOpenLog}>
          <ListOrdered className="mr-2 size-4" /> Game log
          <span className="ml-auto tabular-nums text-ui-meta text-muted-foreground">
            {session.history.length}
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Reset</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => resetCounters("life")}>
          <RotateCcw className="mr-2 size-4" /> Life only
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => resetCounters("counters")}>
          <RotateCcw className="mr-2 size-4" /> Counters only
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => resetCounters("commander-damage")}>
          <RotateCcw className="mr-2 size-4" /> Commander damage
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => resetGame()}>
          <RotateCcw className="mr-2 size-4" /> Reset everything
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => endSession()}
          className="text-destructive focus:text-destructive"
        >
          <XOctagon className="mr-2 size-4" /> End game
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
