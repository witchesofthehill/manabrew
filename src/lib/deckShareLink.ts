import { encodeDeckCode } from "@/lib/deckCode";
import { deckToDeckCode } from "@/lib/deckCodeAdapter";
import type { Deck } from "@/protocol/deck";
import { getPlatformType } from "@/platform";

export function deckShareLink(deck: Deck, roomId?: string): string {
  const origin =
    getPlatformType() === "web" &&
    typeof window !== "undefined" &&
    /^https?:$/.test(window.location.protocol) &&
    window.location.hostname !== "tauri.localhost"
      ? window.location.origin
      : "https://play.manabrew.app";
  const url = new URL("/play/shared", origin);
  url.searchParams.set("d", encodeDeckCode(deckToDeckCode(deck)));
  if (roomId) url.searchParams.set("room", roomId);
  return url.href;
}
