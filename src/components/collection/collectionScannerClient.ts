import type { ScannerFrame, ScannerRequest, ScannerResponse } from "@/lib/collectionScanner.types";

type Progress = (loaded: number, total: number) => void;
let pendingPrefetch: Promise<void> | undefined;
const prefetchListeners = new Set<Progress>();

function scannerManifestUrl() {
  return new URL(`${import.meta.env.BASE_URL}collection-scanner/manifest.json`, location.href).href;
}

export class CollectionScannerClient {
  private worker = new Worker(
    new URL("../../workers/collectionScanner.worker.ts", import.meta.url),
    {
      type: "module",
    },
  );
  private reject?: (error: Error) => void;
  private nextFrame = 0;
  private disposed = false;

  static prefetch(signal: AbortSignal) {
    if (signal.aborted || pendingPrefetch) return;
    const client = new CollectionScannerClient();
    const abort = () => client.dispose();
    signal.addEventListener("abort", abort, { once: true });
    pendingPrefetch = client
      .request({ type: "prefetch", manifestUrl: scannerManifestUrl() }, (data) => {
        if (data.type === "progress")
          for (const listener of prefetchListeners) listener(data.loaded, data.total);
        if (data.type === "prefetched") return true;
      })
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        signal.removeEventListener("abort", abort);
        client.dispose();
        pendingPrefetch = undefined;
      });
    return pendingPrefetch;
  }

  private request<T>(
    request: ScannerRequest,
    receive: (event: ScannerResponse) => T | undefined,
    transfer: Transferable[] = [],
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const finish = () => {
        this.reject = undefined;
        this.worker.onmessage = null;
        this.worker.onerror = null;
        this.worker.onmessageerror = null;
      };
      const fail = () => {
        finish();
        reject(new Error("Card recognition failed"));
      };
      this.reject = reject;
      this.worker.onerror = (event) => {
        event.preventDefault();
        fail();
      };
      this.worker.onmessageerror = fail;
      this.worker.onmessage = ({ data }: MessageEvent<ScannerResponse>) => {
        if (data.type === "error") return fail();
        const result = receive(data);
        if (result !== undefined) {
          finish();
          resolve(result);
        }
      };
      try {
        this.worker.postMessage(request, transfer);
      } catch (error) {
        finish();
        reject(error);
      }
    });
  }

  async load(onProgress: Progress): Promise<Extract<ScannerResponse, { type: "ready" }>> {
    if (pendingPrefetch) {
      prefetchListeners.add(onProgress);
      try {
        await pendingPrefetch;
      } finally {
        prefetchListeners.delete(onProgress);
      }
    }
    if (this.disposed) throw new DOMException("Scanner stopped", "AbortError");
    return this.request({ type: "init", manifestUrl: scannerManifestUrl() }, (data) => {
      if (data.type === "progress") onProgress(data.loaded, data.total);
      if (data.type === "ready") return data;
    });
  }

  scan(bitmap: ImageBitmap, set: string, mode: "still" | "live"): Promise<ScannerFrame> {
    const id = ++this.nextFrame;
    return this.request(
      { type: "frame", id, bitmap, set, mode },
      (data) => {
        if (data.type !== "result") return;
        if (data.id === id) return data;
        data.footer?.close();
      },
      [bitmap],
    );
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.terminate();
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.reject?.(new DOMException("Scanner stopped", "AbortError"));
    this.reject = undefined;
  }
}
