import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Label } from "@/components/ui/label";
import { PartnerBadge } from "@/components/deck/PartnerBadge";
import { cn } from "@/lib/utils";
import type { DeckSelectionModel } from "./useDeckSelection";

export function DeckSelectionCommander({
  model,
  compact = false,
}: {
  model: DeckSelectionModel;
  compact?: boolean;
}) {
  const {
    needsCommander,
    selectedDeckEntry,
    selectedPartnerLabel,
    selectedDeckCommanders,
    commanderCandidates,
    selectedCommander,
    chooseCommander,
    disabled,
  } = model;
  if (!needsCommander || !selectedDeckEntry) return null;
  return (
    <div className={cn(compact && "flex min-w-0 items-center gap-2")}>
      <Label className={cn("font-semibold", compact ? "shrink-0 text-ui-meta" : "text-ui-label")}>
        Commander
      </Label>
      <div className={cn("min-w-0", compact ? "flex-1" : "mt-2 space-y-1.5")}>
        {selectedPartnerLabel ? (
          <div className="flex min-w-0 items-center gap-1.5 rounded border border-border bg-background px-2 py-1.5 text-ui-meta">
            <span
              className="min-w-0 flex-1 truncate"
              title={selectedDeckCommanders.map((card) => card.identity.name).join(" + ")}
            >
              {selectedDeckCommanders.map((card) => card.identity.name).join(" + ")}
            </span>
            <PartnerBadge label={selectedPartnerLabel} />
          </div>
        ) : (
          <>
            {commanderCandidates.length === 0 && (
              <p className={cn("text-ui-meta text-muted-foreground italic", compact && "sr-only")}>
                No commander candidates in this deck. Enter a commander name.
              </p>
            )}
            {commanderCandidates.length > 0 ? (
              <AppSelect
                className="w-full rounded border border-border bg-background px-2 py-1.5 text-ui-label "
                value={selectedCommander}
                onValueChange={chooseCommander}
                disabled={disabled}
                aria-label="Commander"
              >
                <AppSelectOption value="">— Choose —</AppSelectOption>
                {commanderCandidates.map((name) => (
                  <AppSelectOption key={name} value={name}>
                    {name}
                  </AppSelectOption>
                ))}
              </AppSelect>
            ) : (
              <input
                className="w-full rounded border border-border bg-background px-2 py-1.5 text-ui-input touch:min-h-11 touch:min-w-11"
                placeholder={`Card name`}
                aria-label="Commander"
                value={selectedCommander}
                onChange={(event) => chooseCommander(event.target.value)}
                disabled={disabled}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
