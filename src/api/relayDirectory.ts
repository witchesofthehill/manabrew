import type { DirectoryClient, Listing, Listings, Table } from "@/protocol";

const ROOMS_PATH = "/api/v1/rooms";
const TABLES_PATH = "/api/v1/tables";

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

/** `null` when the id is not a table reserved over HTTP. */
export async function fetchReservedTable(
  host: string,
  port: number,
  id: string,
): Promise<Table | null> {
  const response = await fetch(`${relayDirectoryOrigin(host, port)}${TABLES_PATH}?id=${id}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Relay tables answered ${response.status}`);
  return (await response.json()) as Table;
}
