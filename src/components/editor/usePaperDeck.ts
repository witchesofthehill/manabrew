import { createContext, useContext } from "react";
import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import { paperZoneLabels } from "@/lib/paperDecks";

interface PaperDeckContextValue {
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

export function printingLocations(
  { locations, deckNames, deckId }: PaperDeckContextValue,
  key: string,
  owned: number,
) {
  const held = locations.get(key) ?? [];
  const available = held.reduce((n, row) => n - row.quantity, owned);
  return [
    `${available} available`,
    ...held.map(
      (row) =>
        `${row.quantity} in ${row.deckId === deckId ? "this deck" : (deckNames.get(row.deckId) ?? "another deck")} (${paperZoneLabels[row.zone]})`,
    ),
  ].join(" · ");
}
