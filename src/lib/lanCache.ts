/**
 * The machine on this network that already downloaded the cards: its art at
 * `/scryfall-img/` and its card records at `/scryfall-card/`. Cleared when the
 * session ends.
 *
 * Three sources: the relay's `AuthResult.art_base_url`, an optional deployed
 * `cardArtBaseUrl`, and an mDNS host. The relay wins, then deployment config,
 * then discovery. A discovered host is plain http and desktop-only; an
 * advertised or configured base carries its own scheme.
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

/** `path` is the same route this machine serves on itself, so a caller writes
 *  one path and both sources answer it. */
export function lanCacheUrl(path: string): string | null {
  const host = base();
  return host ? `${host}${path}` : null;
}
