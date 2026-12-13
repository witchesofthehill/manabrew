import { CanvasSource, ImageSource, Texture } from "pixi.js";
import type { Rectangle } from "pixi.js";
import { retainCardRaster } from "@/lib/cardRenderTypes";
import type { CardRaster } from "@/lib/cardRenderTypes";
import { getCardArtWindows, type CardArtWindow } from "@/lib/cardRenderGeometry";

interface SharedRasterSource {
  source: ImageSource | CanvasSource;
  refs: number;
}

const artworkByTexture = new WeakMap<Texture, readonly CardArtWindow[]>();
const sourceByRaster = new WeakMap<CardRaster, SharedRasterSource>();
const NO_ART_WINDOWS: readonly CardArtWindow[] = [];

function acquireSharedSource(raster: CardRaster): SharedRasterSource {
  const existing = sourceByRaster.get(raster);
  if (existing && !existing.source.destroyed) {
    existing.refs++;
    return existing;
  }
  const release = retainCardRaster(raster);
  try {
    const options = {
      resource: raster,
      width: raster.width,
      height: raster.height,
      resolution: 1,
      autoGenerateMipmaps: true,
      addressMode: "clamp-to-edge" as const,
      scaleMode: "linear" as const,
      mipmapFilter: "linear" as const,
    };
    const source =
      "getContext" in raster
        ? new CanvasSource({ ...options, resource: raster, autoDensity: false })
        : new ImageSource({ ...options, resource: raster });
    const entry: SharedRasterSource = { source, refs: 1 };
    source.once("destroy", () => {
      if (sourceByRaster.get(raster) === entry) sourceByRaster.delete(raster);
      release();
    });
    sourceByRaster.set(raster, entry);
    return entry;
  } catch (error) {
    release();
    throw error;
  }
}

export function createGeneratedCardTexture(raster: CardRaster, frame?: Rectangle): Texture {
  const shared = acquireSharedSource(raster);
  const texture = new Texture({ frame, source: shared.source });
  let released = false;
  const originalDestroy = texture.destroy.bind(texture);
  texture.destroy = (destroySource = false) => {
    if (released) return;
    released = true;
    shared.refs = Math.max(0, shared.refs - 1);
    originalDestroy(destroySource && shared.refs === 0);
  };
  artworkByTexture.set(texture, getCardArtWindows(raster));
  return texture;
}

export function getGeneratedCardArtWindows(texture: Texture): readonly CardArtWindow[] {
  return artworkByTexture.get(texture) ?? NO_ART_WINDOWS;
}
