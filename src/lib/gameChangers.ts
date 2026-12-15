import { useScryfallStore } from "@/stores/useScryfallStore";
import { frontFaceName } from "@/lib/scryfall.utils";

/** Normalize a card name for cross-source matching: front face only, lowercased.
 *  Deck cards store front-face names (see `scryfallToDeckCard`) while Scryfall and
 *  Commander Spellbook return full `Front // Back` names. */
export function normalizeCardName(name: string): string {
  return frontFaceName(name).trim().toLowerCase();
}

// Scryfall has no tag for this Game Changer category. Source: WotC brackets update, 2026-12-14.
export const PERMANENT_FAST_MANA = new Set<string>([
  "ancient tomb",
  "chrome mox",
  "gaea's cradle",
  "gemstone caverns",
  "grim monolith",
  "lion's eye diamond",
  "mana vault",
  "mishra's workshop",
  "mox amber",
  "mox diamond",
  "mox opal",
  "serra's sanctum",
]);

function cachedNameSearch(query: string): () => Promise<Set<string>> {
  let cache: Promise<Set<string>> | null = null;
  return () => {
    if (!cache) {
      cache = (async () => {
        const names = new Set<string>();
        let page = 1;
        for (;;) {
          const result = await useScryfallStore.getState().searchCards(query, page, "name");
          for (const card of result.data) names.add(normalizeCardName(card.name));
          if (!result.has_more) break;
          page += 1;
        }
        return names;
      })().catch((err) => {
        cache = null;
        throw err;
      });
    }
    return cache;
  };
}

/** WotC's Commander "Game Changers" list, sourced live from Scryfall's
 *  `is:gamechanger` keyword so it tracks bracket updates automatically. */
export const fetchGameChangers = cachedNameSearch("is:gamechanger lang:en");

export const fetchExtraTurnCards = cachedNameSearch("otag:extra-turn f:commander lang:en");
