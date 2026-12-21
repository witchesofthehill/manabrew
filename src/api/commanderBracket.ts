import type { Deck } from "@/protocol/deck";
import { hubJson } from "@/api/hub";

export const COMMANDER_BRACKET_HOME = "https://commanderbracket.app/?ref=manabrew";

export type CommanderBracketFactor = string | { label?: string; detail?: string };

export interface CommanderBracketReport {
  bracket?: number;
  reason?: string;
  narrative?: string;
  estimated_win_turn?: number | string;
  bracket_fit?: string;
  classification_confidence?: number | string;
  why_this_bracket_factors?: CommanderBracketFactor[];
  tutor_tier_summary?: string;
  floor_summary?: string | { headline?: string };
  deep_link?: string;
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
