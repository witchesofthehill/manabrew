export interface ForgeWebAddress {
  origin: string;
  host: string;
  token: string;
}

export function parseInvite(link: string): ForgeWebAddress | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  const token = url.searchParams.get("token");
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.host || !token) {
    return null;
  }
  return { origin: url.origin, host: url.host, token };
}

export function socketUrl(address: ForgeWebAddress, clientId: string): string {
  const scheme = address.origin.startsWith("https:") ? "wss:" : "ws:";
  const query = new URLSearchParams({ token: address.token, client: clientId });
  return `${scheme}//${address.host}/ws?${query}`;
}
