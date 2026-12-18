import type { CardAssetWorkerRequest, CardAssetWorkerResponse } from "@/workers/cardAsset.worker";

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 0;

const pendingDecodes = new Map<number, { resolve: (bitmap: ImageBitmap | null) => void }>();
const pendingStores = new Map<number, { resolve: (ok: boolean) => void }>();

export function canUseCardAssetWorker(): boolean {
  return (
    !workerFailed &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  );
}

function resetWorker(): void {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const entry of pendingDecodes.values()) entry.resolve(null);
  pendingDecodes.clear();
  for (const entry of pendingStores.values()) entry.resolve(false);
  pendingStores.clear();
}

function getWorker(): Worker | null {
  if (!canUseCardAssetWorker()) return null;
  if (worker) return worker;
  try {
    const instance = new Worker(new URL("../workers/cardAsset.worker.ts", import.meta.url), {
      type: "module",
      name: "card-asset",
    });
    instance.onmessage = (event: MessageEvent<CardAssetWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === "decodeResult") {
        const pending = pendingDecodes.get(msg.id);
        pendingDecodes.delete(msg.id);
        if (pending) pending.resolve(msg.bitmap);
        else msg.bitmap.close();
      } else if (msg.type === "decodeError") {
        const pending = pendingDecodes.get(msg.id);
        pendingDecodes.delete(msg.id);
        pending?.resolve(null);
      } else if (msg.type === "storeResult") {
        const pending = pendingStores.get(msg.id);
        pendingStores.delete(msg.id);
        pending?.resolve(msg.ok);
      }
    };
    instance.onerror = () => {
      workerFailed = true;
      resetWorker();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", resetWorker, { once: true });
    }
    worker = instance;
    return instance;
  } catch {
    workerFailed = true;
    return null;
  }
}

export function decodeCardBlobOffThread(
  blob: Blob,
  rounded: boolean,
  radiusRatio: number,
): Promise<ImageBitmap | null> {
  const instance = getWorker();
  if (!instance) return Promise.resolve(null);
  const id = ++nextId;
  return new Promise<ImageBitmap | null>((resolve) => {
    pendingDecodes.set(id, { resolve });
    const message: CardAssetWorkerRequest = {
      type: "decodeImage",
      id,
      blob,
      rounded,
      radiusRatio,
    };
    instance.postMessage(message);
  });
}

export function storeCardFaceOffThread(request: {
  key: string;
  storePrefix: string;
  storeName: string;
  maxStoredFaces: number;
  trimEveryWrites: number;
  quality: number;
  bitmap: ImageBitmap;
}): Promise<boolean> {
  const instance = getWorker();
  if (!instance) {
    request.bitmap.close();
    return Promise.resolve(false);
  }
  const id = ++nextId;
  return new Promise<boolean>((resolve) => {
    pendingStores.set(id, { resolve });
    const message: CardAssetWorkerRequest = {
      type: "storeFace",
      id,
      ...request,
    };
    instance.postMessage(message, [request.bitmap]);
  });
}

export function clearCardFaceStoreOffThread(storeName: string): void {
  const instance = worker;
  if (!instance) return;
  const message: CardAssetWorkerRequest = { type: "clearStore", storeName };
  instance.postMessage(message);
}
