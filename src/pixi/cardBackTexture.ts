import { CanvasSource, ImageSource, Texture } from "pixi.js";
import { CARD_BACK_IMAGE_URL, CARD_RADIUS, CARD_W } from "@/components/game/game.constants";
import { fetchImageElement } from "@/api/scryfall";

let cardBackTexture: Texture | null = null;
let cardBackPromise: Promise<Texture> | null = null;

function createRoundedCardTexture(image: HTMLImageElement): Texture {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (width > 0 && height > 0 && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const radius = (CARD_RADIUS / CARD_W) * Math.min(width, height);
      ctx.beginPath();
      ctx.roundRect(0, 0, width, height, radius);
      ctx.clip();
      ctx.drawImage(image, 0, 0, width, height);
      return new Texture({
        source: new CanvasSource({ resource: canvas, autoDensity: false, resolution: 1 }),
      });
    }
  }
  return new Texture({ source: new ImageSource({ resource: image }) });
}

export function peekCardBack(): Texture | null {
  return cardBackTexture && !cardBackTexture.destroyed ? cardBackTexture : null;
}

export function loadCardBack(): Promise<Texture> {
  if (cardBackTexture && !cardBackTexture.destroyed) return Promise.resolve(cardBackTexture);
  cardBackTexture = null;
  if (!cardBackPromise) {
    cardBackPromise = fetchImageElement(CARD_BACK_IMAGE_URL)
      .then(async (image) => {
        if (typeof image.decode === "function") await image.decode().catch(() => {});
        cardBackTexture = createRoundedCardTexture(image);
        return cardBackTexture;
      })
      .catch((error: unknown) => {
        cardBackPromise = null;
        throw error;
      });
  }
  return cardBackPromise;
}
