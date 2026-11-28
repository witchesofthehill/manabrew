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
import type {
  CompanionCommanderRef,
  CompanionCommanderSlot,
  CompanionPlayer,
} from "@/stores/useCompanionStore.types";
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
        className="max-w-md gap-4 overflow-y-auto overscroll-contain rounded-lg p-4 sm:p-5"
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
  const [slots, setSlots] = useState<[SlotState, SlotState, SlotState?, SlotState?]>(() => {
    const first: [SlotState, SlotState] = [
      { query: player.commanders[0]?.name ?? "", pick: player.commanders[0] },
      { query: player.commanders[1]?.name ?? "", pick: player.commanders[1] },
    ];
    return oathbreaker && player.commanders.length > 2
      ? [
          ...first,
          { query: player.commanders[2]?.name ?? "", pick: player.commanders[2] ?? null },
          { query: player.commanders[3]?.name ?? "", pick: player.commanders[3] ?? null },
        ]
      : first;
  });
  const [companion, setCompanion] = useState<SlotState | null>(() =>
    player.companion ? { query: player.companion.name, pick: player.companion } : null,
  );
  const commanderName = (
    slots[0].pick ?? (oathbreaker ? slots[2]?.pick : partnerEnabled ? slots[1].pick : null)
  )?.name;
  const updateSlot = useCallback((index: CompanionCommanderSlot, patch: Partial<SlotState>) => {
    setSlots((prev) => {
      const next = [...prev] as typeof prev;
      next[index] = { ...(next[index] ?? { query: "", pick: null }), ...patch };
      return next;
    });
  }, []);
  const hasCards = Boolean(
    slots[0].pick ||
    (partnerEnabled && slots[1].pick) ||
    slots[2]?.pick ||
    slots[3]?.pick ||
    companion?.pick,
  );
  const hadCards = Boolean(player.commanders.some(Boolean) || player.companion);
  const confirm = () => {
    setCommanderSetup(player.id, {
      commanders: slots[2]
        ? [
            slots[0].pick,
            partnerEnabled ? slots[1].pick : null,
            slots[2].pick,
            slots[3]?.pick ?? null,
          ]
        : [slots[0].pick, partnerEnabled ? slots[1].pick : null],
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
              onChoose={([primary, secondary, second, signature], deckCompanion) => {
                setSlots(
                  second
                    ? [
                        { query: primary.name, pick: primary },
                        { query: secondary?.name ?? "", pick: secondary },
                        { query: second.name, pick: second },
                        { query: signature?.name ?? "", pick: signature ?? null },
                      ]
                    : [
                        { query: primary.name, pick: primary },
                        { query: secondary?.name ?? "", pick: secondary },
                      ],
                );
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
        {slots[2] &&
          ([2, 3] as const).map((index) => (
            <CommanderSlot
              key={index}
              slotLabel={index === 2 ? "Second Oathbreaker" : "Second signature spell"}
              action={
                index === 2 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => setSlots((prev) => [prev[0], prev[1]])}
                    aria-label="Remove second Oathbreaker pair"
                  >
                    <Minus /> Remove pair
                  </Button>
                ) : undefined
              }
              query={slots[index]?.query ?? ""}
              pick={slots[index]?.pick ?? null}
              onQueryChange={(query) => updateSlot(index, { query })}
              onPick={(pick) => updateSlot(index, { pick })}
            />
          ))}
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
            onQueryChange={(query) => setCompanion((prev) => (prev ? { ...prev, query } : null))}
            onPick={(pick) => setCompanion((prev) => (prev ? { ...prev, pick } : null))}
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
