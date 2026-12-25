import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionCommanderSlot, CompanionPlayer } from "@/stores/useCompanionStore.types";
import { GameIcon } from "./GameIcon";
import { usePressHold } from "./usePressHold";

const COMMANDER_SLOTS = [
  [0, "Commander"],
  [1, "Partner"],
] as const;
const OATHBREAKER_SLOTS = [
  [0, "Oathbreaker"],
  [1, "Signature spell"],
  [2, "Second Oathbreaker"],
  [3, "Second signature spell"],
] as const;
const TAX_PER_CAST = 2;
const taxBadgeClass = "companion-badge [--companion-badge-tone:var(--format-badge-indigo)]";
const stepButtonClass =
  "grid size-6 shrink-0 place-items-center rounded-full text-ui-label hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring @sm:size-7 touch:min-h-11 touch:min-w-11";

interface CommanderTaxRailProps {
  player: CompanionPlayer;
  commanderRules: boolean;
  compact?: boolean;
}
export function CommanderTaxRail({ player, commanderRules, compact }: CommanderTaxRailProps) {
  const oathbreaker = useCompanionStore((s) => s.session?.oathbreaker ?? false);
  if (!commanderRules) return null;
  const slots = (oathbreaker ? OATHBREAKER_SLOTS : COMMANDER_SLOTS).filter(
    ([slot]) => slot === 0 || player.commanders[slot] || (player.commanderCasts?.[slot] ?? 0) > 0,
  );

  if (compact) {
    const values: number[] = [];
    const descriptions: string[] = [];
    for (const [slot, slotLabel] of slots) {
      const tax = (player.commanderCasts?.[slot] ?? 0) * TAX_PER_CAST;
      values.push(tax);
      descriptions.push(`${player.commanders[slot]?.name ?? slotLabel} tax: ${tax}`);
    }
    const description = descriptions.join("; ");
    return (
      <span
        className={cn(
          taxBadgeClass,
          "flex h-5 min-w-0 max-w-1/2 items-center gap-1 rounded-full px-1 text-ui-meta font-semibold",
        )}
        title={description}
      >
        <GameIcon icon="overlord-helm" className="companion-badge-icon size-3 shrink-0" />
        <span aria-hidden className="truncate tabular-nums">
          {values.join("/")}
        </span>
        <span className="sr-only">{description}</span>
      </span>
    );
  }
  return (
    <div className="flex max-w-full flex-wrap items-center gap-2">
      {slots.map(([slot, slotLabel]) => (
        <TaxChip
          key={slot}
          playerId={player.id}
          slot={slot}
          casts={player.commanderCasts?.[slot] ?? 0}
          label={player.commanders[slot]?.name ?? slotLabel}
        />
      ))}
    </div>
  );
}

function TaxChip({
  playerId,
  slot,
  casts,
  label,
}: {
  playerId: string;
  slot: CompanionCommanderSlot;
  casts: number;
  label: string;
}) {
  const adjust = useCompanionStore((s) => s.adjustCommanderCast);
  const tax = casts * TAX_PER_CAST;
  const decrement = () => adjust(playerId, slot, -1);
  const increment = () => adjust(playerId, slot, 1);
  const decBindings = usePressHold({ onTap: decrement, onHoldTick: decrement });
  const incBindings = usePressHold({ onTap: increment, onHoldTick: increment });

  return (
    <div
      className={cn(
        taxBadgeClass,
        "flex max-w-full items-center gap-0.5 rounded-full px-1 py-0.5 @sm:gap-1 @sm:px-2 @sm:py-1",
      )}
    >
      <button
        type="button"
        className={stepButtonClass}
        aria-label={`Decrease ${label} tax by 2`}
        {...decBindings}
      >
        −
      </button>
      <div
        className="flex min-w-0 items-center gap-1 px-0.5 text-ui-meta font-medium @sm:px-1"
        title={`${label} tax: ${tax} generic mana`}
      >
        <GameIcon
          icon="overlord-helm"
          className="companion-badge-icon size-3.5 shrink-0 @sm:size-4"
        />
        <output className="tabular-nums" aria-label={`${label} tax`}>
          {tax}
        </output>
        <span className="truncate">Tax</span>
      </div>
      <button
        type="button"
        className={stepButtonClass}
        aria-label={`Increase ${label} tax by 2`}
        {...incBindings}
      >
        +
      </button>
    </div>
  );
}
