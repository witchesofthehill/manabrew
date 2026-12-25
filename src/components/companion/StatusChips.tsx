import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionPlayer } from "@/stores/useCompanionStore.types";
import { GameIcon, type GameIconKey } from "./GameIcon";

interface StatusChipsProps {
  player: CompanionPlayer;
  compact?: boolean;
}

export function StatusChips({ player, compact }: StatusChipsProps) {
  const isFirstPlayer = useCompanionStore((s) => s.session?.lastFirstPlayerId === player.id);
  return (
    <>
      {isFirstPlayer && (
        <StatusBadge
          label="Goes first"
          tone="[--companion-badge-tone:var(--success)]"
          compact={compact}
        />
      )}
      {player.isMonarch && (
        <StatusBadge
          label="Monarch"
          icon="crown"
          tone="[--companion-badge-tone:var(--badges-monarch)]"
          compact={compact}
        />
      )}
      {player.hasInitiative && (
        <StatusBadge
          label="Initiative"
          icon="checkered-flag"
          tone="[--companion-badge-tone:var(--badges-initiative)]"
          compact={compact}
        />
      )}
      {player.hasCityBlessing && (
        <StatusBadge
          label="Ascend"
          icon="fairy-wand"
          tone="[--companion-badge-tone:var(--badges-city-blessing)]"
          compact={compact}
        />
      )}
      {(player.ringLevel ?? 0) > 0 && (
        <StatusBadge
          label="Ring"
          icon="magic-portal"
          tone="[--companion-badge-tone:var(--badges-ring)]"
          value={player.ringLevel}
          compact={compact}
        />
      )}
      {(player.speed ?? 0) > 0 && (
        <StatusBadge
          label="Speed"
          icon="lightning-trio"
          tone="[--companion-badge-tone:var(--badges-speed)]"
          value={player.speed}
          compact={compact}
        />
      )}
    </>
  );
}

function StatusBadge({
  label,
  icon,
  tone,
  value,
  compact,
}: {
  label: string;
  icon?: GameIconKey;
  tone: string;
  value?: number;
  compact?: boolean;
}) {
  return (
    <span
      className={cn(
        "companion-badge flex max-w-full items-center gap-1 rounded-full px-1 text-ui-meta font-semibold",
        compact ? "h-5" : "flex-wrap py-0.5 @sm:px-1.5",
        tone,
      )}
      title={compact ? label : undefined}
    >
      {icon ? (
        <GameIcon
          icon={icon}
          className={cn("companion-badge-icon shrink-0", compact ? "size-3" : "size-3.5")}
        />
      ) : (
        <span aria-hidden className="companion-badge-icon tabular-nums">
          1
        </span>
      )}
      <span className={cn(compact && "sr-only")}>{label}</span>
      {value !== undefined && <span className="tabular-nums">{value}/4</span>}
    </span>
  );
}
