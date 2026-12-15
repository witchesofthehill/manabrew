import { useEffect, useState } from "react";
import { decodeDeckCode } from "@/lib/deckCode";
import { deckCodeToManabrew, MANABREW_DECK_CODE_ZONES } from "@/lib/deckCodeAdapter";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { useScryfallStore } from "@/stores/useScryfallStore";
import type { Deck, DeckCard } from "@/protocol/deck";

export function useSharedDeck(code: string | null) {
  const [result, setResult] = useState<{
    code: string;
    deck?: Deck;
    error?: string;
    retryable?: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (code === null) return;
    let active = true;
    async function resolve() {
      let decoded: ReturnType<typeof deckCodeToManabrew>;
      try {
        decoded = deckCodeToManabrew(decodeDeckCode(code!), Number(code![3]));
      } catch (error) {
        if (active)
          setResult({
            code: code!,
            error: error instanceof Error ? error.message : "Could not open this deck link.",
          });
        return;
      }
      try {
        const resolved = new Map<string, DeckCard>();
        const unique = [
          ...new Map(
            decoded.entries.map((entry) => [`${entry.setCode}:${entry.collectorNumber}`, entry]),
          ).values(),
        ];
        await Promise.all(
          unique.map(async (entry) => {
            try {
              const { info } = await useScryfallStore.getState().getCard(entry);
              if (
                info.set.toLowerCase() !== entry.setCode ||
                info.collector_number.toLowerCase() !== entry.collectorNumber.toLowerCase()
              )
                throw new Error("Printing mismatch");
              resolved.set(`${entry.setCode}:${entry.collectorNumber}`, scryfallToDeckCard(info));
            } catch {
              throw new Error(
                `Could not load ${entry.setCode.toUpperCase()} #${entry.collectorNumber}. Check your connection or ask for a new link.`,
              );
            }
          }),
        );
        if (!active) return;
        const deck: Deck = {
          name: decoded.name || "Shared deck",
          format: decoded.format,
          cards: [],
          sideboard: [],
        };
        for (const zone of MANABREW_DECK_CODE_ZONES) {
          const cards = decoded.entries
            .filter((entry) => entry.zone === zone)
            .flatMap((entry) => {
              const card = resolved.get(`${entry.setCode}:${entry.collectorNumber}`)!;
              return Array.from({ length: entry.count }, () => ({
                ...card,
                identity: { ...card.identity, id: crypto.randomUUID() },
              }));
            });
          if (zone === "companion") deck.companion = cards[0];
          else deck[zone] = cards;
        }
        if (active) setResult({ code: code!, deck });
      } catch (error) {
        if (active)
          setResult({
            code: code!,
            error: error instanceof Error ? error.message : "Could not load this deck.",
            retryable: true,
          });
      }
    }
    void resolve();
    return () => {
      active = false;
    };
  }, [code, attempt]);
  return {
    deck: result?.code === code ? result.deck : undefined,
    error: result?.code === code ? result.error : undefined,
    retryable: result?.code === code && result.retryable === true,
    retry: () => {
      setResult(undefined);
      setAttempt((value) => value + 1);
    },
  };
}
