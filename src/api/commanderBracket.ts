import type { Deck } from "@/protocol/deck";
import { hubJson } from "@/api/hub";

export interface CommanderBracketFactor {
  key: string;
  label: string;
  value: string | number;
  detail?: string;
}

export interface CommanderBracketReport {
  deck_bracket?: number;
  bracket_name?: string;
  bracket_description?: string;
  bracket_reason?: string;
  bracket_narrative?: string;
  estimated_win_turn?: number;
  classification_confidence?: {
    level?: string;
    score?: number;
    reason?: string;
    borderline_bracket?: number;
  };
  why_this_bracket_factors?: CommanderBracketFactor[];
  deep_link?: string;
  attribution?: { label?: string; url?: string; cta?: string };
}

export function commanderBracketDecklist(deck: Deck): string {
  const counts = new Map<string, number>();
  for (const card of [...(deck.commanders ?? []), ...deck.cards]) {
    counts.set(card.identity.name, (counts.get(card.identity.name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `${count} ${name}`).join("\n");
}

export function fetchCommanderBracket(deck: Deck): Promise<CommanderBracketReport> {
  return hubJson<CommanderBracketReport>("/api/brackets/deck", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      decklist: commanderBracketDecklist(deck),
      commander: deck.commanders?.[0]?.identity.name,
    }),
  });
}

export function commanderBracketLink(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" &&
      (parsed.hostname === "commanderbracket.app" ||
        parsed.hostname.endsWith(".commanderbracket.app"))
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}
