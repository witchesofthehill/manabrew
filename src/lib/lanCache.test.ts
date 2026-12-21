import { afterEach, describe, expect, it } from "vitest";
import {
  lanArtUrl,
  lanCacheUrl,
  setConfiguredCacheBase,
  setLanCacheHost,
  setRelayCacheBase,
} from "./lanCache";

afterEach(() => {
  setRelayCacheBase(null);
  setConfiguredCacheBase(null);
  setLanCacheHost(null);
});

describe("deployed card art cache", () => {
  it("builds image and record URLs from the deployed mirror", () => {
    setConfiguredCacheBase("https://cn-nb2.rains3.com/mymtg/");
    expect(lanArtUrl("normal/front/a/b/card.jpg")).toBe(
      "https://cn-nb2.rains3.com/mymtg/scryfall-img/normal/front/a/b/card.jpg",
    );
    expect(lanCacheUrl("/scryfall-names")).toBe("https://cn-nb2.rains3.com/mymtg/scryfall-names");
  });

  it("prefers the authenticated relay but retains deployment config after disconnect", () => {
    setConfiguredCacheBase("https://static.example/mymtg");
    setRelayCacheBase("https://relay.example/card-cache");
    expect(lanArtUrl("normal/a.jpg")).toBe(
      "https://relay.example/card-cache/scryfall-img/normal/a.jpg",
    );

    setRelayCacheBase(null);
    expect(lanArtUrl("normal/a.jpg")).toBe(
      "https://static.example/mymtg/scryfall-img/normal/a.jpg",
    );
  });

  it("returns no URL when no cache is configured", () => {
    expect(lanArtUrl("normal/a.jpg")).toBeNull();
    expect(lanCacheUrl("/scryfall-names")).toBeNull();
  });
});
