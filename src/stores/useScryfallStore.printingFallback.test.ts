import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScryfallCard } from "@/types/scryfall";
import { CardNotFoundError } from "@/api/scryfallBatch";
import { useScryfallStore } from "@/stores/useScryfallStore";

const scryfallMocks = vi.hoisted(() => ({
  getCardByName: vi.fn(),
  getCardBySetAndNumber: vi.fn(),
}));

vi.mock("pixi.js", () => ({
  ImageSource: class {},
  Texture: class {
    static EMPTY = {};
  },
}));

vi.mock("@/api/scryfall", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/scryfall")>()),
  getCardByName: scryfallMocks.getCardByName,
  getCardBySetAndNumber: scryfallMocks.getCardBySetAndNumber,
}));

vi.mock("@/platform", () => ({
  getPlatformType: () => "web",
}));

const bolt = {
  oracle_id: "bolt",
  id: "bolt-m10",
  name: "Lightning Bolt",
  set: "m10",
  collector_number: "146",
  lang: "en",
  image_uris: { normal: "https://cards.test/m10/146.jpg" },
} as ScryfallCard;

describe("printing lookup fallback", () => {
  beforeEach(() => {
    scryfallMocks.getCardByName.mockReset().mockResolvedValue(bolt);
    scryfallMocks.getCardBySetAndNumber.mockReset();
  });

  it("uses the card name when the printing does not exist", async () => {
    scryfallMocks.getCardBySetAndNumber.mockRejectedValue(new CardNotFoundError("missing"));

    const card = await useScryfallStore
      .getState()
      .getCard({ name: "Lightning Bolt", setCode: "xxx", collectorNumber: "1" });

    expect(card.info.id).toBe("bolt-m10");
    expect(scryfallMocks.getCardByName).toHaveBeenCalledWith("Lightning Bolt");
  });

  it("does not swap the printing when the request itself fails", async () => {
    scryfallMocks.getCardBySetAndNumber.mockRejectedValue(new Error("network unavailable"));

    await expect(
      useScryfallStore
        .getState()
        .getCard({ name: "Lightning Bolt", setCode: "xxx", collectorNumber: "2" }),
    ).rejects.toThrow("network unavailable");
    expect(scryfallMocks.getCardByName).not.toHaveBeenCalled();
  });

  it("reports the missing printing when the lookup has no name", async () => {
    scryfallMocks.getCardBySetAndNumber.mockRejectedValue(new CardNotFoundError("missing"));

    await expect(
      useScryfallStore.getState().getCard({ setCode: "xxx", collectorNumber: "3" }),
    ).rejects.toThrow("missing");
    expect(scryfallMocks.getCardByName).not.toHaveBeenCalled();
  });
});
