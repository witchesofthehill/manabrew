import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { ArrowRight } from "lucide-react";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { GameIcon } from "./GameIcon";
import { CommanderArt } from "./CommanderArt";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useCompanionStore } from "@/stores/useCompanionStore";
import {
  COMPANION_ACCENT_COLORS,
  COMPANION_LETHAL_COMMANDER_DAMAGE,
} from "@/stores/useCompanionStore.constants";
import type { CompanionCommanderSlot, CompanionPlayer } from "@/stores/useCompanionStore.types";
interface CommanderDamageDialogProps {
  player: CompanionPlayer;
  opponent: CompanionPlayer;
  opponents?: CompanionPlayer[];
  children: ReactElement;
}
export function CommanderDamageDialog({
  player,
  opponent,
  opponents,
  children,
}: CommanderDamageDialogProps) {
  const [open, setOpen] = useState(false);
  const [opponentId, setOpponentId] = useState(opponent.id);
  const [dealing, setDealing] = useState(false);
  const oathbreaker = useCompanionStore((s) => s.session?.oathbreaker ?? false);
  const other = opponents?.find((candidate) => candidate.id === opponentId) ?? opponent;
  const source = dealing ? player : other;
  const target = dealing ? other : player;
  const sourceAccent = COMPANION_ACCENT_COLORS[source.accentKey];
  const targetAccent = COMPANION_ACCENT_COLORS[target.accentKey];
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpponentId(opponent.id);
          setDealing(false);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        data-modal-panel
        aria-describedby={undefined}
        className="max-w-sm overflow-y-auto overscroll-contain"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GameIcon icon="crossed-swords" className="size-5" /> Commander damage
          </DialogTitle>
        </DialogHeader>
        {open && opponents && opponents.length > 1 && (
          <AppSelect
            aria-label="Opponent"
            prefix="Opponent"
            value={other.id}
            onValueChange={setOpponentId}
          >
            {opponents.map((candidate) => (
              <AppSelectOption key={candidate.id} value={candidate.id}>
                {candidate.name}
              </AppSelectOption>
            ))}
          </AppSelect>
        )}
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Damage direction">
          <Button
            variant={dealing ? "outline" : "selected"}
            size="sm"
            aria-pressed={!dealing}
            onClick={() => setDealing(false)}
          >
            Damage taken
          </Button>
          <Button
            variant={dealing ? "selected" : "outline"}
            size="sm"
            aria-pressed={dealing}
            onClick={() => setDealing(true)}
          >
            Damage dealt
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 text-ui-label">
          <span className="flex min-w-0 items-center gap-1.5 break-words font-semibold">
            <span
              className="size-3 shrink-0 rounded-full"
              style={{ backgroundColor: sourceAccent }}
            />
            {source.name}
          </span>
          <ArrowRight className="size-4 text-muted-foreground" />
          <span className="flex min-w-0 items-center gap-1.5 break-words font-semibold">
            <span
              className="size-3 shrink-0 rounded-full"
              style={{ backgroundColor: targetAccent }}
            />
            {target.name}
          </span>
        </div>
        {open && (
          <div key={`${source.id}:${target.id}`} className="flex flex-col gap-2.5">
            <DamageStepper target={target} source={source} slot={0} accent={sourceAccent} />
            {!oathbreaker && source.commanders[1] && (
              <DamageStepper target={target} source={source} slot={1} accent={sourceAccent} />
            )}
            {oathbreaker && source.commanders[2] && (
              <DamageStepper target={target} source={source} slot={2} accent={sourceAccent} />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
/** Tap-to-step plus press-and-hold to repeat, using `onClick` for the tap so it
 *  works reliably inside a modal Dialog (pointer-capture gestures fight Radix's
 *  focus/dismissable layer). A hold suppresses the trailing click. */
function useHoldStep(step: () => void) {
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const held = useRef(false);
  const clear = useCallback(() => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (tickTimer.current) {
      clearInterval(tickTimer.current);
      tickTimer.current = null;
    }
  }, []);
  useEffect(() => clear, [clear]);
  const onPointerDown = useCallback(() => {
    held.current = false;
    clear();
    holdTimer.current = setTimeout(() => {
      held.current = true;
      step();
      tickTimer.current = setInterval(step, 110);
    }, 320);
  }, [clear, step]);
  const onClick = useCallback(() => {
    if (held.current) {
      held.current = false;
      return;
    }
    step();
  }, [step]);
  return {
    onPointerDown,
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onClick,
  };
}
function DamageStepper({
  target,
  source,
  slot,
  accent,
}: {
  target: CompanionPlayer;
  source: CompanionPlayer;
  slot: CompanionCommanderSlot;
  accent: string;
}) {
  const adjust = useCompanionStore((s) => s.adjustCommanderDamage);
  const damage = target.commanderDamage[source.id]?.[slot] ?? 0;
  const commander = source.commanders[slot];
  const label =
    commander?.name ?? (slot === 0 ? "Commander" : slot === 2 ? "Second Oathbreaker" : "Partner");
  const lethal = damage >= COMPANION_LETHAL_COMMANDER_DAMAGE;
  const dec = useHoldStep(
    useCallback(() => adjust(target.id, source.id, slot, -1), [adjust, target.id, source.id, slot]),
  );
  const inc = useHoldStep(
    useCallback(() => adjust(target.id, source.id, slot, 1), [adjust, target.id, source.id, slot]),
  );
  return (
    <div className="rounded-xl border border-border bg-card/40 p-3">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <div
          className="size-8 shrink-0 overflow-hidden rounded-full ring-1 ring-white/15"
          style={{ backgroundColor: accent }}
        >
          <CommanderArt refs={[commander ?? null, null]} variant="avatar" className="size-full" />
        </div>
        <span className="min-w-0 flex-1 break-words text-ui-label font-medium" title={label}>
          {label}
        </span>
        {lethal && (
          <span className="rounded-full bg-destructive px-2 py-0.5 text-ui-meta font-bold uppercase tracking-wide text-destructive-foreground">
            Lethal
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          className="grid size-14 shrink-0 touch-none select-none place-items-center rounded-full bg-muted text-3xl font-light text-foreground transition active:scale-95 active:bg-muted/70"
          aria-label={`Decrease commander damage`}
          {...dec}
        >
          −
        </button>
        <span
          className={cn(
            "min-w-[3rem] max-w-full break-all text-center text-5xl font-black tabular-nums",
            lethal && "text-destructive",
          )}
        >
          {damage}
        </span>
        <button
          type="button"
          className="grid size-14 shrink-0 touch-none select-none place-items-center rounded-full bg-muted text-3xl font-light text-foreground transition active:scale-95 active:bg-muted/70"
          aria-label={`Increase commander damage`}
          {...inc}
        >
          +
        </button>
      </div>
    </div>
  );
}
