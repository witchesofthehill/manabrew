import { useCallback, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionCommanderRef, CompanionPlayer } from "@/stores/useCompanionStore.types";
import { CommanderDeckSelect } from "./CommanderDeckSelect";
import { CommanderSlot } from "./CommanderSlot";

interface CommanderPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  player: CompanionPlayer;
  returnFocus: () => void;
}
interface SlotState {
  query: string;
  pick: CompanionCommanderRef | null;
}
export function CommanderPickerDialog({
  open,
  onOpenChange,
  player,
  returnFocus,
}: CommanderPickerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md gap-4 overscroll-contain rounded-lg p-4 sm:p-5"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle>Choose commander</DialogTitle>
          <DialogDescription className="sr-only">
            Search for a card or choose a deck.
          </DialogDescription>
        </DialogHeader>
        {open && <CommanderPickerForm player={player} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
function CommanderPickerForm({
  player,
  onClose,
}: {
  player: CompanionPlayer;
  onClose: () => void;
}) {
  const setCommanderSetup = useCompanionStore((s) => s.setCommanderSetup);
  const oathbreaker = useCompanionStore((s) => s.session?.oathbreaker ?? false);
  const slotLabel = oathbreaker ? "Oathbreaker" : "Commander";
  const partnerLabel = oathbreaker ? "Signature spell" : "Partner or background";
  const [partnerEnabled, setPartnerEnabled] = useState(Boolean(player.commanders[1]));
  const [useCommanderName, setUseCommanderName] = useState(false);
  const [slots, setSlots] = useState<[SlotState, SlotState]>([
    { query: player.commanders[0]?.name ?? "", pick: player.commanders[0] },
    { query: player.commanders[1]?.name ?? "", pick: player.commanders[1] },
  ]);
  const [companion, setCompanion] = useState<SlotState | null>(() =>
    player.companion ? { query: player.companion.name, pick: player.companion } : null,
  );
  const commanderName = (slots[0].pick ?? (partnerEnabled && !oathbreaker ? slots[1].pick : null))
    ?.name;
  const updateSlot = useCallback((index: 0 | 1, patch: Partial<SlotState>) => {
    setSlots((prev) => {
      const next: [SlotState, SlotState] = [prev[0], prev[1]];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }, []);
  const hasCards = Boolean(slots[0].pick || (partnerEnabled && slots[1].pick) || companion?.pick);
  const hadCards = Boolean(player.commanders[0] || player.commanders[1] || player.companion);
  const confirm = () => {
    setCommanderSetup(player.id, {
      commanders: [slots[0].pick, partnerEnabled ? slots[1].pick : null],
      companion: companion?.pick ?? null,
      name: useCommanderName ? commanderName : undefined,
    });
    onClose();
  };
  const clearAll = () => {
    setSlots([
      { query: "", pick: null },
      { query: "", pick: null },
    ]);
    setPartnerEnabled(false);
    setCompanion(null);
    setUseCommanderName(false);
  };
  return (
    <>
      <div className="grid gap-3">
        <CommanderSlot
          slotLabel={slotLabel}
          action={
            <CommanderDeckSelect
              oathbreaker={oathbreaker}
              onChoose={([primary, secondary], deckCompanion) => {
                setSlots([
                  { query: primary.name, pick: primary },
                  { query: secondary?.name ?? "", pick: secondary },
                ]);
                setPartnerEnabled(Boolean(secondary));
                setCompanion(
                  deckCompanion ? { query: deckCompanion.name, pick: deckCompanion } : null,
                );
              }}
            />
          }
          query={slots[0].query}
          pick={slots[0].pick}
          onQueryChange={(query) => updateSlot(0, { query })}
          onPick={(pick) => updateSlot(0, { pick })}
        />
        {partnerEnabled ? (
          <CommanderSlot
            slotLabel={partnerLabel}
            action={
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => {
                  updateSlot(1, { query: "", pick: null });
                  setPartnerEnabled(false);
                }}
                aria-label={`Remove ${partnerLabel.toLowerCase()} slot`}
              >
                <Minus /> Remove
              </Button>
            }
            query={slots[1].query}
            pick={slots[1].pick}
            onQueryChange={(query) => updateSlot(1, { query })}
            onPick={(pick) => updateSlot(1, { pick })}
          />
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 w-fit max-w-full justify-start whitespace-normal px-2 text-left text-muted-foreground"
            aria-expanded={false}
            onClick={() => setPartnerEnabled(true)}
          >
            <Plus /> {oathbreaker ? "Add a signature spell" : "Add a partner or background"}
          </Button>
        )}
        {companion && (
          <CommanderSlot
            slotLabel="Companion"
            action={
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => setCompanion(null)}
                aria-label="Remove companion slot"
              >
                <Minus /> Remove
              </Button>
            }
            query={companion.query}
            pick={companion.pick}
            onQueryChange={(query) => setCompanion({ ...companion, query })}
            onPick={(pick) => setCompanion({ ...companion, pick })}
          />
        )}
        {commanderName && (
          <label className="flex cursor-pointer items-center gap-2 text-ui-label touch:min-h-11">
            <input
              type="checkbox"
              checked={useCommanderName}
              onChange={(e) => setUseCommanderName(e.target.checked)}
              className="size-4 shrink-0 accent-selection"
            />
            Use commander's name as player name
          </label>
        )}
      </div>
      <DialogFooter className="flex-row items-center justify-between border-t pt-3 sm:justify-between">
        {hasCards && (
          <Button variant="ghost" size="sm" onClick={clearAll}>
            Clear cards
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          onClick={confirm}
          disabled={!hasCards && !hadCards}
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
