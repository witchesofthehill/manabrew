import type { ScannerOcrAssets } from "@/lib/collectionScanner.types";

interface OcrReply {
  status: "resolve" | "reject" | "progress";
  data?: { text?: string };
}

export class CollectionScannerOcr {
  private worker?: Worker;
  private reject?: (error: Error) => void;
  private job = 0;
  private readonly assets: ScannerOcrAssets;
  private disposed = false;
  private pending = Promise.resolve();

  constructor(assets: ScannerOcrAssets) {
    this.assets = assets;
  }

  async read(bitmap: ImageBitmap, signal: AbortSignal): Promise<string> {
    if (this.disposed || signal.aborted) throw new Error("Scanner stopped");
    return new Promise<string>((resolve, reject) => {
      let active = false;
      const abort = () => {
        if (active) this.resetWorker();
        reject(new Error("Scanner stopped"));
      };
      signal.addEventListener("abort", abort, { once: true });
      this.pending = this.pending
        .then(() => {
          if (signal.aborted) return "";
          active = true;
          return this.readBitmap(bitmap, signal);
        })
        .finally(() => signal.removeEventListener("abort", abort))
        .then(resolve, reject);
    });
  }

  private async readBitmap(bitmap: ImageBitmap, signal: AbortSignal): Promise<string> {
    if (this.disposed) throw new Error("Scanner stopped");
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    let image: Blob | null;
    try {
      const context = canvas.getContext("2d");
      if (!context) return "";
      context.drawImage(bitmap, 0, 0);
      image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    } finally {
      canvas.width = canvas.height = 0;
    }
    if (!image) return "";
    const bytes = await image.arrayBuffer();
    if (this.disposed || signal.aborted) throw new Error("Scanner stopped");
    try {
      if (!this.worker) await this.start();
      const result = await this.request(
        "recognize",
        { image: new Uint8Array(bytes), options: {}, output: { text: true } },
        [bytes],
      );
      return result?.text ?? "";
    } catch (error) {
      this.resetWorker();
      throw error;
    }
  }

  private async start() {
    this.worker = new Worker(this.assets.workerPath);
    await this.request("load", { options: { lstmOnly: true, corePath: this.assets.corePath } });
    await this.request("loadLanguage", {
      langs: "eng",
      options: { langPath: this.assets.langPath, gzip: false, cacheMethod: "none", lstmOnly: true },
    });
    await this.request("initialize", { langs: "eng", oem: 1, config: {} });
    await this.request("setParameters", { params: { tessedit_pageseg_mode: "6" } });
  }

  private async request(action: string, payload: object, transfer: Transferable[] = []) {
    const worker = this.worker;
    if (!worker || this.disposed) throw new Error("Scanner stopped");
    try {
      return await new Promise<OcrReply["data"]>((resolve, reject) => {
        const fail = () => reject(new Error("Printing OCR failed"));
        this.reject = reject;
        worker.onmessage = ({ data }: MessageEvent<OcrReply>) => {
          if (data.status === "resolve") resolve(data.data);
          if (data.status === "reject") fail();
        };
        worker.onerror = (event) => {
          event.preventDefault();
          fail();
        };
        worker.onmessageerror = fail;
        worker.postMessage(
          { workerId: "collection-scanner", jobId: String(++this.job), action, payload },
          transfer,
        );
      });
    } finally {
      this.reject = undefined;
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
    }
  }

  private resetWorker() {
    this.worker?.terminate();
    this.worker = undefined;
    this.reject?.(new Error("Scanner stopped"));
    this.reject = undefined;
  }

  dispose() {
    this.disposed = true;
    this.resetWorker();
  }
}
