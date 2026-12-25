import { useMemo, useState, type ComponentProps } from "react";
import type { PaperZone } from "@/api/hubTypes";
import type { CardPreviewController } from "@/hooks/useCardPreview";
import { indexAssignments } from "@/lib/paperDecks";
import { useAccountDecksStore } from "@/stores/useAccountDecksStore";
import { useCollectionStore } from "@/stores/useCollectionStore";
import { useDeckStore } from "@/stores/useDeckStore";
import { CardCollectionOwnershipScope } from "./useCardCollectionOwnership";
import { PaperDeckContext, useAssignedPrintings } from "./usePaperDeck";
import { PaperPrintingDialog } from "./PaperPrintingDialog";

export function EditorCollectionScope({
  deckId,
  preview,
  ...props
}: ComponentProps<typeof CardCollectionOwnershipScope> & {
  deckId?: string;
  preview: CardPreviewController;
}) {
  const accountId = useCollectionStore((state) => state.accountId);
  const decks = useAccountDecksStore((state) =>
    state.accountId === accountId ? state.decks : undefined,
  );
  const assignments = useCollectionStore((state) => state.assignments);
  const session = useDeckStore((state) => state.editorSessionId);
  const { cards, sideboard, commanders, companion } = useDeckStore((state) => state.currentDeck);
  const zones = useMemo(() => {
    const byId = new Map<string, PaperZone>();
    if (!props.disabled && (deckId || assignments.length)) {
      for (const card of cards) byId.set(card.identity.id, "main");
      for (const card of sideboard) byId.set(card.identity.id, "sideboard");
      for (const card of commanders ?? []) byId.set(card.identity.id, "commander");
      if (companion) byId.set(companion.identity.id, "companion");
    }
    return byId;
  }, [assignments.length, cards, commanders, companion, deckId, props.disabled, sideboard]);
  useAssignedPrintings(deckId, zones, assignments);
  const [selection, setSelection] = useState<{
    name: string;
    zone?: PaperZone;
    session: string;
    accountId: string | null;
  }>();
  const locations = useMemo(() => indexAssignments(assignments), [assignments]);
  const deckNames = useMemo(() => new Map(decks?.map((deck) => [deck.id, deck.name])), [decks]);
  const value = useMemo(
    () => ({
      deckId,
      preview,
      locations,
      deckNames,
      zones,
      openCard: (name: string, zone?: PaperZone) =>
        setSelection({ name, zone, session, accountId }),
    }),
    [accountId, deckId, deckNames, locations, preview, session, zones],
  );
  return (
    <PaperDeckContext.Provider value={value}>
      <CardCollectionOwnershipScope {...props} />
      {selection &&
        selection.session === session &&
        selection.accountId === accountId &&
        !props.disabled && (
          <PaperPrintingDialog
            name={selection.name}
            zone={selection.zone}
            onClose={() => setSelection(undefined)}
          />
        )}
    </PaperDeckContext.Provider>
  );
}
