// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setConfiguredCacheBase } from "@/lib/lanCache";

const imageSource = vi.hoisted(() => ({
  loadScryfallImage: vi.fn(async () => "blob:cached"),
  peekScryfallImage: vi.fn(() => undefined),
}));

vi.mock("@/platform", () => ({ getPlatformType: () => "web" }));
vi.mock("@/lib/cardGlintAssetCache", () => ({
  cachedCardGlintAsset: vi.fn(async () => undefined),
  offlineCacheAvailable: () => false,
}));
vi.mock("@/lib/scryfallImageSource", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scryfallImageSource")>();
  return { ...actual, ...imageSource };
});

import { useScryfallImageSrc } from "./useScryfallImageSrc";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const url = "https://cards.scryfall.io/normal/front/a/b/card.jpg";
let root: Root;
let result: string | undefined;

function Probe({ value }: { value: string }) {
  const source = useScryfallImageSrc(value);
  useEffect(() => {
    result = source;
  }, [source]);
  return null;
}

describe("useScryfallImageSrc with a deployed mirror", () => {
  beforeEach(() => {
    root = createRoot(document.createElement("div"));
    result = undefined;
    imageSource.loadScryfallImage.mockClear();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    setConfiguredCacheBase(null);
  });

  it("loads web card art through the configured cache chain", async () => {
    setConfiguredCacheBase("https://cn-nb2.rains3.com/mymtg");
    await act(async () => {
      root.render(createElement(Probe, { value: url }));
      await Promise.resolve();
    });

    expect(imageSource.loadScryfallImage).toHaveBeenCalledWith(url);
    expect(result).toBe("blob:cached");
  });

  it("keeps the original CDN URL when no mirror is configured", async () => {
    await act(async () => {
      root.render(createElement(Probe, { value: url }));
      await Promise.resolve();
    });

    expect(imageSource.loadScryfallImage).not.toHaveBeenCalled();
    expect(result).toBe(url);
  });
});
