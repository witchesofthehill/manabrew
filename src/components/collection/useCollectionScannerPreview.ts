import { useCallback, useLayoutEffect, useRef } from "react";
import { useCardPreview } from "@/hooks/useCardPreview";
import { deckCardToPreviewDto, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScannerEntry } from "./CollectionScannerCard";

export function useCollectionScannerPreview(entry: ScannerEntry | undefined) {
  const preview = useCardPreview([], { subscribe: false });
  const { dismiss, flipCard, getSnapshot, handleMouseEnter } = preview;
  const previous = useRef<ScannerEntry | undefined>(undefined);
  const showEntry = useCallback(
    (next: ScannerEntry | undefined) => {
      const snapshot = getSnapshot();
      if (previous.current === next && snapshot.phase === "open") return;
      previous.current = next;
      if (!next || !("card" in next) || !chooseImageUrisForCard(next.card, { frontOnly: true })) {
        if (snapshot.card) dismiss();
        return;
      }
      const card = scryfallToDeckCard(next.card);
      card.identity.foil = next.foil;
      handleMouseEnter(deckCardToPreviewDto(card), undefined, { placement: "pinned" });
    },
    [dismiss, getSnapshot, handleMouseEnter],
  );
  useLayoutEffect(() => showEntry(entry), [entry, showEntry]);
  return {
    preview: {
      ...preview,
      flipCard: () => flipCard(),
      onMouseLeavePreview: () => {
        const card = getSnapshot().card;
        if (card) handleMouseEnter(card, undefined, { placement: "pinned" });
      },
    },
    showEntry,
  };
}
