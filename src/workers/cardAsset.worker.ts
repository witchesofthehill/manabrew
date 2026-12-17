export type CardAssetWorkerRequest =
  | {
      type: "decodeImage";
      id: number;
      blob: Blob;
      rounded: boolean;
      radiusRatio: number;
    }
  | {
      type: "storeFace";
      id: number;
      key: string;
      storePrefix: string;
      storeName: string;
      maxStoredFaces: number;
      trimEveryWrites: number;
      quality: number;
      bitmap: ImageBitmap;
    }
  | {
      type: "clearStore";
      storeName: string;
    };

export type CardAssetWorkerResponse =
  | { type: "decodeResult"; id: number; bitmap: ImageBitmap }
  | { type: "decodeError"; id: number; message: string }
  | { type: "storeResult"; id: number; ok: boolean };

interface AssetWorkerRealm {
  caches?: CacheStorage;
  location: Location;
  postMessage(message: CardAssetWorkerResponse, transfer?: Transferable[]): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<CardAssetWorkerRequest>) => void,
  ): void;
}

const realm = globalThis as unknown as AssetWorkerRealm;

let decodeCanvas: OffscreenCanvas | null = null;
let decodeCtx: OffscreenCanvasRenderingContext2D | null = null;
let storeCanvas: OffscreenCanvas | null = null;
let storeCtx: OffscreenCanvasRenderingContext2D | null = null;
let openedStoreName: string | null = null;
let openedStore: Promise<Cache> | null = null;
let writes = 0;
let storeChain: Promise<void> = Promise.resolve();

function openStore(storePrefix: string, storeName: string): Promise<Cache> {
  if (openedStore && openedStoreName === storeName) return openedStore;
  openedStoreName = storeName;
  openedStore = (async () => {
    const cacheStorage = realm.caches!;
    for (const name of await cacheStorage.keys()) {
      if (name.startsWith(storePrefix) && name !== storeName) {
        void cacheStorage.delete(name);
      }
    }
    return cacheStorage.open(storeName);
  })();
  return openedStore;
}

async function faceUrl(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  return new URL(`/__card-faces/${hash.join("")}`, realm.location.origin).href;
}

async function decodeImage(
  blob: Blob,
  rounded: boolean,
  radiusRatio: number,
): Promise<ImageBitmap> {
  const raw = await createImageBitmap(blob);
  if (!rounded) return raw;
  try {
    const width = raw.width;
    const height = raw.height;
    if (width <= 0 || height <= 0) return raw;
    if (!decodeCanvas) {
      decodeCanvas = new OffscreenCanvas(width, height);
      decodeCtx = decodeCanvas.getContext("2d");
    }
    if (!decodeCtx) return raw;
    if (decodeCanvas.width !== width || decodeCanvas.height !== height) {
      decodeCanvas.width = width;
      decodeCanvas.height = height;
    } else {
      decodeCtx.clearRect(0, 0, width, height);
    }
    const radius = radiusRatio * Math.min(width, height);
    decodeCtx.save();
    decodeCtx.beginPath();
    decodeCtx.roundRect(0, 0, width, height, radius);
    decodeCtx.clip();
    decodeCtx.drawImage(raw, 0, 0, width, height);
    decodeCtx.restore();
    raw.close();
    return decodeCanvas.transferToImageBitmap();
  } catch (error) {
    raw.close();
    throw error;
  }
}

async function persistFace(
  message: Extract<CardAssetWorkerRequest, { type: "storeFace" }>,
): Promise<boolean> {
  const { bitmap } = message;
  try {
    if (!realm.caches || typeof crypto?.subtle === "undefined") return false;
    const width = bitmap.width;
    const height = bitmap.height;
    if (width <= 0 || height <= 0) return false;
    if (!storeCanvas) {
      storeCanvas = new OffscreenCanvas(width, height);
      storeCtx = storeCanvas.getContext("2d");
    }
    if (!storeCtx) return false;
    if (storeCanvas.width !== width || storeCanvas.height !== height) {
      storeCanvas.width = width;
      storeCanvas.height = height;
    } else {
      storeCtx.clearRect(0, 0, width, height);
    }
    storeCtx.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  const blob = await storeCanvas.convertToBlob({
    type: "image/webp",
    quality: message.quality,
  });
  const [cache, url] = await Promise.all([
    openStore(message.storePrefix, message.storeName),
    faceUrl(message.key),
  ]);
  await cache.put(url, new Response(blob, { headers: { "content-type": blob.type } }));
  if (++writes % message.trimEveryWrites === 0) {
    const keys = await cache.keys();
    await Promise.all(
      keys
        .slice(0, Math.max(0, keys.length - message.maxStoredFaces))
        .map((request) => cache.delete(request)),
    );
  }
  return true;
}

realm.addEventListener("message", (event) => {
  const message = event.data;
  if (message.type === "decodeImage") {
    void decodeImage(message.blob, message.rounded, message.radiusRatio).then(
      (bitmap) => {
        realm.postMessage({ type: "decodeResult", id: message.id, bitmap }, [bitmap]);
      },
      (error: unknown) => {
        realm.postMessage({
          type: "decodeError",
          id: message.id,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  } else if (message.type === "storeFace") {
    storeChain = storeChain
      .then(() => persistFace(message))
      .then(
        (ok) => realm.postMessage({ type: "storeResult", id: message.id, ok }),
        () => realm.postMessage({ type: "storeResult", id: message.id, ok: false }),
      );
  } else if (message.type === "clearStore") {
    storeChain = storeChain.then(async () => {
      openedStore = null;
      openedStoreName = null;
      if (realm.caches) await realm.caches.delete(message.storeName).catch(() => undefined);
    });
  }
});
