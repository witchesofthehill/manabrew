import type { DirectoryClient, Listing, Listings } from "@/protocol";

const ROOMS_PATH = "/api/v1/rooms";

export function relayDirectoryOrigin(host: string, port: number): string {
  const explicit = /^(wss?):\/\/(.+)$/i.exec(host);
  if (explicit) {
    const scheme = explicit[1]!.toLowerCase() === "wss" ? "https" : "http";
    return `${scheme}://${explicit[2]}`;
  }
  if (port === 443) return `https://${host}`;
  return `http://${host}:${port + 1}`;
}

export async function fetchRelayListings(
  host: string,
  port: number,
  client: DirectoryClient,
): Promise<Listing[]> {
  const response = await fetch(`${relayDirectoryOrigin(host, port)}${ROOMS_PATH}?client=${client}`);
  if (!response.ok) throw new Error(`Relay directory answered ${response.status}`);
  const body = (await response.json()) as Listings;
  return body.rooms;
}
