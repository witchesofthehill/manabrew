import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionCounter, CompanionCounterKind } from "@/stores/useCompanionStore.types";
import { CompanionIcon } from "./icons";
import { usePressHold } from "./usePressHold";

const counterTones: Record<CompanionCounterKind, string> = {
  poison: "[--companion-badge-tone:var(--badges-poison)]",
  energy: "[--companion-badge-tone:var(--badges-energy)]",
  experience: "[--companion-badge-tone:var(--badges-experience)]",
  rad: "[--companion-badge-tone:var(--badges-radiation)]",
  tickets: "[--companion-badge-tone:var(--badges-ticket)]",
  storm: "[--companion-badge-tone:var(--format-badge-sky)]",
  custom: "[--companion-badge-tone:var(--counter-default)]",
};
const stepButtonClass =
  "grid size-6 shrink-0 place-items-center rounded-full text-ui-label hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring @sm:size-7 touch:min-h-11 touch:min-w-11";

interface CountersRailProps {
  playerId: string;
  counters: CompanionCounter[];
  className?: string;
  compact?: boolean;
}

export function CountersRail({ playerId, counters, className, compact }: CountersRailProps) {
  if (counters.length === 0) return null;
  if (compact)
    return counters.map((counter) => (
      <span
        key={counter.id}
        title={`${counter.label}: ${counter.value}`}
        className={cn(
          "companion-badge flex h-5 max-w-full items-center gap-1 rounded-full px-1 text-ui-meta font-semibold",
          counterTones[counter.kind],
        )}
      >
        <CounterReadout counter={counter} compact />
      </span>
    ));
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {counters.map((counter) => (
        <CounterChip key={counter.id} playerId={playerId} counter={counter} />
      ))}
    </div>
  );
}

function CounterChip({ playerId, counter }: { playerId: string; counter: CompanionCounter }) {
  const adjust = useCompanionStore((s) => s.adjustCounter);
  const remove = useCompanionStore((s) => s.removeCounter);

  const decBindings = usePressHold({
    onTap: () => adjust(playerId, counter.id, -1),
    onHoldTick: () => adjust(playerId, counter.id, -1),
  });
  const incBindings = usePressHold({
    onTap: () => adjust(playerId, counter.id, 1),
    onHoldTick: () => adjust(playerId, counter.id, 1),
  });

  return (
    <div
      className={cn(
        "companion-badge flex max-w-full flex-wrap items-center gap-0.5 rounded-full px-1 py-0.5 @sm:gap-1 @sm:px-2 @sm:py-1",
        counterTones[counter.kind],
      )}
    >
      <button
        type="button"
        className={stepButtonClass}
        aria-label={`Decrease ${counter.label}`}
        {...decBindings}
      >
        −
      </button>
      <div className="flex min-w-0 flex-wrap items-center gap-1 break-words px-0.5 text-ui-meta font-medium @sm:px-1">
        <CounterReadout counter={counter} />
      </div>
      <button
        type="button"
        className={stepButtonClass}
        aria-label={`Increase ${counter.label}`}
        {...incBindings}
      >
        +
      </button>
      <button
        type="button"
        className={cn(stepButtonClass, "ml-0.5 text-muted-foreground")}
        aria-label={`Remove ${counter.label}`}
        onClick={() => remove(playerId, counter.id)}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function CounterReadout({ counter, compact }: { counter: CompanionCounter; compact?: boolean }) {
  return (
    <>
      <CompanionIcon
        iconKey={counter.iconKey}
        className={cn("companion-badge-icon shrink-0", compact ? "size-3" : "size-3.5 @sm:size-4")}
      />
      <span className={cn("tabular-nums", compact && "truncate")}>{counter.value}</span>
      <span className={cn(compact && "sr-only")}>{counter.label}</span>
    </>
  );
}
