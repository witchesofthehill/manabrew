/**
 * The machine on this network that already downloaded the cards: its art at
 * `/scryfall-img/` and its card records at `/scryfall-card/`. Cleared when the
 * session ends.
 *
 * Art has three sources: the relay's `AuthResult.art_base_url`, an optional
 * deployed image-only `cardArtBaseUrl`, and an mDNS host. Card records use only
 * the relay or mDNS because the deployed static mirror has no record API.
 * A discovered host is plain http and desktop-only; advertised or configured
 * bases carry their own scheme.
 */
let advertised: string | null = null;
let discovered: string | null = null;
let configured: string | null =
  typeof window !== "undefined"
    ? window.__MANABREW_RUNTIME__?.cardArtBaseUrl?.trim() || null
    : null;

export function setRelayCacheBase(url: string | null): void {
  advertised = url ? url.replace(/\/+$/, "") : null;
}

export function setConfiguredCacheBase(url: string | null): void {
  configured = url ? url.replace(/\/+$/, "") : null;
}

export function setLanCacheHost(address: string | null, port?: number | null): void {
  discovered = address && port ? `http://${address}:${port}` : null;
}

function base(): string | null {
  return advertised ?? configured ?? discovered;
}

export function lanArtUrl(key: string): string | null {
  const host = base();
  return host ? `${host}/scryfall-img/${key}` : null;
}

/** `path` is a card-record route served by Relay or a discovered host. */
export function lanCacheUrl(path: string): string | null {
  const host = advertised ?? discovered;
  return host ? `${host}${path}` : null;
}
