import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import { matchesIdentifier } from "@/api/scryfallBatch";
import type { CardPreviewController } from "@/hooks/useCardPreview";
import { parseCollectionCardKey, type CollectionCardIdentity } from "@/lib/collection";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { paperPrintingChanges, paperZoneLabels } from "@/lib/paperDecks";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";
import { availablePrintingFoil, useDeckStore } from "@/stores/useDeckStore";
import { chooseImageUrisForCard, useCard, useScryfallStore } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import { executeDeckEdit } from "./deckEditor.history";

interface PaperDeckContextValue {
  preview: CardPreviewController;
  deckId?: string;
  zones: Map<string, PaperZone>;
  locations: Map<string, PaperAssignment[]>;
  deckNames: Map<string, string>;
  openCard: (name: string, zone?: PaperZone) => void;
}

export const PaperDeckContext = createContext<PaperDeckContextValue | null>(null);

export function usePaperDeck() {
  const context = useContext(PaperDeckContext);
  if (!context) throw new Error("Missing editor collection scope");
  return context;
}

function matchesCollectionPrinting(
  info: ScryfallCard,
  { name, setCode, collectorNumber }: CollectionCardIdentity,
) {
  return (
    !!setCode &&
    !!collectorNumber &&
    matchesIdentifier(info, { set: setCode, collector_number: collectorNumber }) &&
    matchesIdentifier(info, { name }) &&
    !!chooseImageUrisForCard(info, { frontOnly: true })
  );
}

export function useCollectionPrinting(cardKey?: string) {
  const printing = useMemo(
    () => (cardKey ? parseCollectionCardKey(cardKey) : undefined),
    [cardKey],
  );
  const info = useCard(printing?.setCode && printing.collectorNumber ? printing : null)?.info;
  return useMemo(() => {
    if (!printing || !info || !matchesCollectionPrinting(info, printing)) return null;
    const card = scryfallToDeckCard(info);
    card.identity.foil = printing.foil ?? availablePrintingFoil(card.identity, info);
    return card;
  }, [info, printing]);
}

export function useAssignedPrintings(
  deckId: string | undefined,
  zones: Map<string, PaperZone>,
  assignments: PaperAssignment[],
) {
  const ready = useCollectionStore(paperReady);
  const applied = useRef<{
    deckId: string;
    session: string;
    occurrences: Map<string, Set<string>>;
  }>(undefined);
  useEffect(() => {
    if (!deckId) {
      applied.current = undefined;
      return;
    }
    if (!ready) return;
    const rows = assignments.filter((row) => row.deckId === deckId);
    if (!rows.length) {
      applied.current = undefined;
      return;
    }
    if (!zones.size) return;
    const { currentDeck, editorSessionId } = useDeckStore.getState();
    const previous = applied.current;
    const { changes, applied: occurrences } = paperPrintingChanges(
      currentDeck,
      rows,
      previous?.deckId === deckId && previous.session === editorSessionId
        ? previous.occurrences
        : undefined,
    );
    const next = { deckId, session: editorSessionId, occurrences };
    if (!changes.length) {
      applied.current = next;
      return;
    }
    let active = true;
    const updates = changes.map(async ({ card, printing, samePrint }) => {
      const { id, cosmetics, foil } = card.identity;
      const info = samePrint
        ? undefined
        : (await useScryfallStore.getState().getCard(printing)).info;
      if (info && !matchesCollectionPrinting(info, printing)) throw new Error("Printing mismatch");
      return {
        cardId: id,
        printing: info,
        foil: printing.foil ?? (info ? availablePrintingFoil(card.identity, info) : !!foil),
        cosmetics: cosmetics && {
          ...cosmetics,
          printing: undefined,
          finish: printing.foil === undefined ? cosmetics.finish : undefined,
        },
      };
    });
    void Promise.allSettled(updates).then((results) => {
      const store = useDeckStore.getState();
      const collection = useCollectionStore.getState();
      if (
        !active ||
        store.editorSessionId !== editorSessionId ||
        store.isReadOnly ||
        store.currentDeck.cards !== currentDeck.cards ||
        store.currentDeck.sideboard !== currentDeck.sideboard ||
        store.currentDeck.commanders !== currentDeck.commanders ||
        store.currentDeck.companion !== currentDeck.companion ||
        collection.assignments !== assignments ||
        !paperReady(collection) ||
        !collection.paperDeckIds.includes(deckId)
      )
        return;
      const resolved = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      if (resolved.length) {
        executeDeckEdit("Match assigned paper printings", () => store.setCardCosmetics(resolved));
        toast.success("Matched the assigned printings. Save the deck to keep these changes.");
      }
      applied.current = next;
      if (resolved.length !== changes.length)
        toast.error(
          "Some assigned printings could not be loaded. Their deck entries are unchanged.",
        );
    });
    return () => {
      active = false;
    };
  }, [assignments, deckId, ready, zones]);
}

export function assignmentLocation(
  { deckId, deckNames }: PaperDeckContextValue,
  row: PaperAssignment,
) {
  const deck = row.deckId === deckId ? "this deck" : (deckNames.get(row.deckId) ?? "another deck");
  return `${row.quantity} in ${deck} (${paperZoneLabels[row.zone]})`;
}

export function printingLocations(paper: PaperDeckContextValue, key: string, owned: number) {
  const held = paper.locations.get(key) ?? [];
  const available = held.reduce((n, row) => n - row.quantity, owned);
  return [`${available} unassigned`, ...held.map((row) => assignmentLocation(paper, row))].join(
    " · ",
  );
}
