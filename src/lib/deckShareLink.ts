import { encodeDeckCode } from "@/lib/deckCode";
import { deckToDeckCode } from "@/lib/deckCodeAdapter";
import type { Deck } from "@/protocol/deck";
import { getPlatformType } from "@/platform";

function sharedPlayUrl(): URL {
  const origin =
    getPlatformType() === "web" &&
    typeof window !== "undefined" &&
    /^https?:$/.test(window.location.protocol) &&
    window.location.hostname !== "tauri.localhost"
      ? window.location.origin
      : "https://play.manabrew.app";
  return new URL("/play/shared", origin);
}

export function deckShareLink(deck: Deck, roomId?: string): string {
  const url = sharedPlayUrl();
  url.searchParams.set("d", encodeDeckCode(deckToDeckCode(deck)));
  if (roomId) url.searchParams.set("room", roomId);
  return url.href;
}

export function tableInviteLink(roomId: string): string {
  const url = sharedPlayUrl();
  url.searchParams.set("room", roomId);
  url.searchParams.set("utm_source", "invite");
  return url.href;
}
