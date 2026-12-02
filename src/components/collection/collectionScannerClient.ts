import type {
  ScannerFrame,
  ScannerFrameMode,
  ScannerRequest,
  ScannerResponse,
} from "@/lib/collectionScanner.types";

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

  load(onProgress: (loaded: number, total: number) => void) {
    return this.request({ type: "init", manifestUrl: scannerManifestUrl() }, (data) => {
      if (data.type === "progress") onProgress(data.loaded, data.total);
      if (data.type === "ready") return data;
    });
  }

  scan(bitmap: ImageBitmap, set: string, mode: ScannerFrameMode): Promise<ScannerFrame> {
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
