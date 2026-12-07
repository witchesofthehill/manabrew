import type * as Ort from "onnxruntime-web/wasm";
import type { ScannerRequest, ScannerResponse } from "@/lib/collectionScanner.types";
import { loadScannerPack } from "@/workers/collectionScannerPack";
import type { ScannerCorners } from "@/workers/collectionScannerVision";
import {
  fillScannerInput,
  orderScannerCorners,
  rectifyScannerPixels,
  scannerFooter,
  ScannerRanking,
} from "@/workers/collectionScannerVision";

// SPDX-License-Identifier: AGPL-3.0-only
// Derived from CollectorVision with local ranking and OCR-footer changes:
// https://github.com/HanClinto/CollectorVision/blob/5b562f4ec62fed6938891c4f2209426ff5a07c0a/examples/web_scanner/scanner.worker.mjs

interface ScannerRealm {
  postMessage(message: ScannerResponse, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<ScannerRequest>) => void): void;
}

const realm = globalThis as unknown as ScannerRealm;
const DETECTOR_SIZE = 384;
const EMBEDDER_SIZE = 448;

function disposeOutputs(outputs: Ort.InferenceSession.ReturnType): void {
  let failures: unknown[] | undefined;
  for (const name in outputs) {
    try {
      outputs[name].dispose();
    } catch (error) {
      (failures ??= []).push(error);
    }
  }
  if (failures) throw new AggregateError(failures, "Scanner tensor release failed");
}

class ScannerRuntime {
  private readonly detectorCanvas = new OffscreenCanvas(DETECTOR_SIZE, DETECTOR_SIZE);
  private readonly detectorContext = this.detectorCanvas.getContext("2d", {
    willReadFrequently: true,
  });
  private readonly detectorData = new Float32Array(3 * DETECTOR_SIZE * DETECTOR_SIZE);
  private readonly detectorTensor: Ort.Tensor;
  private readonly embedderData = new Float32Array(3 * EMBEDDER_SIZE * EMBEDDER_SIZE);
  private readonly embedderTensor: Ort.Tensor;
  private readonly crop = new ImageData(EMBEDDER_SIZE, EMBEDDER_SIZE);
  private readonly detector: Ort.InferenceSession;
  private readonly embedder: Ort.InferenceSession;
  private readonly ranking: ScannerRanking;

  constructor(
    Tensor: typeof Ort.Tensor,
    detector: Ort.InferenceSession,
    embedder: Ort.InferenceSession,
    ranking: ScannerRanking,
  ) {
    this.detector = detector;
    this.embedder = embedder;
    this.ranking = ranking;
    this.detectorTensor = new Tensor("float32", this.detectorData, [
      1,
      3,
      DETECTOR_SIZE,
      DETECTOR_SIZE,
    ]);
    this.embedderTensor = new Tensor("float32", this.embedderData, [
      1,
      3,
      EMBEDDER_SIZE,
      EMBEDDER_SIZE,
    ]);
    if (
      !this.detectorContext ||
      detector.inputNames[0] !== "image" ||
      !["corners", "presence", "sharpness"].every((name) => detector.outputNames.includes(name))
    ) {
      throw new Error("Invalid Cornelius 2.12 protocol");
    }
  }

  async frame(request: Extract<ScannerRequest, { type: "frame" }>): Promise<void> {
    const started = performance.now();
    let canvas: OffscreenCanvas | undefined;
    let source: ImageData | undefined;
    let detectorPixels: ImageData | undefined;
    let footer: ImageBitmap | undefined;
    try {
      canvas = new OffscreenCanvas(request.bitmap.width, request.bitmap.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context || !this.detectorContext) throw new Error("Scanner canvas unavailable");
      context.drawImage(request.bitmap, 0, 0);
      this.detectorContext.drawImage(canvas, 0, 0, DETECTOR_SIZE, DETECTOR_SIZE);
      detectorPixels = this.detectorContext.getImageData(0, 0, DETECTOR_SIZE, DETECTOR_SIZE);
      fillScannerInput(detectorPixels.data, this.detectorData);
      const detection = await this.detector.run({ image: this.detectorTensor });
      let presence: "absent" | "uncertain" | "present" = "uncertain";
      let corners: ScannerCorners | null = null;
      try {
        // Cornelius 2.12 exports decoded SimCC peaks; its presence logit is constant 1.
        const sharpness = detection.sharpness.data;
        const raw = detection.corners.data;
        if (
          !(sharpness instanceof Float32Array) ||
          sharpness.length !== 1 ||
          !Number.isFinite(sharpness[0]) ||
          !(raw instanceof Float32Array)
        ) {
          throw new Error("Invalid Cornelius output");
        }
        const geometry = orderScannerCorners(raw, canvas.width, canvas.height);
        if (sharpness[0] < 0.02) {
          if (!geometry) presence = "absent";
        } else if (geometry) {
          presence = "present";
          corners = geometry;
        }
      } finally {
        disposeOutputs(detection);
      }
      this.ranking.reset();
      if (corners && request.mode !== "presence") {
        source = context.getImageData(0, 0, canvas.width, canvas.height);
        rectifyScannerPixels(source, corners, this.crop);
        const set = request.set.trim().toLowerCase();
        for (const rotated of [false, true]) {
          fillScannerInput(this.crop.data, this.embedderData, rotated);
          const outputs = await this.embedder.run({
            [this.embedder.inputNames[0]]: this.embedderTensor,
          });
          try {
            const embedding = outputs[this.embedder.outputNames[0]].data;
            if (!(embedding instanceof Float32Array)) throw new Error("Invalid Milo output");
            this.ranking.search(embedding, set, rotated);
          } finally {
            disposeOutputs(outputs);
          }
        }
      }
      const candidates = this.ranking.candidates().filter(({ score }) => score >= 0.48);
      const setConflict = this.ranking.setConflict;
      if (corners && source && request.mode === "footer") {
        footer = scannerFooter(source, corners, this.ranking.rotated);
      }
      const response: ScannerResponse = {
        type: "result",
        id: request.id,
        presence,
        candidates,
        setConflict,
        ...(footer ? { footer } : {}),
        elapsedMs: performance.now() - started,
      };
      realm.postMessage(response, footer ? [footer] : []);
      footer = undefined;
    } finally {
      try {
        request.bitmap.close();
      } finally {
        try {
          footer?.close();
        } finally {
          source?.data.fill(0);
          detectorPixels?.data.fill(0);
          this.crop.data.fill(0);
          this.detectorData.fill(0);
          this.embedderData.fill(0);
          this.detectorContext?.clearRect(0, 0, DETECTOR_SIZE, DETECTOR_SIZE);
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      }
    }
  }
}

let runtime: ScannerRuntime | undefined;
let busy = false;

async function handle(request: ScannerRequest): Promise<void> {
  let ownsFrame = false;
  try {
    if (busy || (request.type === "frame" && !runtime) || (request.type === "init" && runtime)) {
      if (request.type === "frame") request.bitmap.close();
      realm.postMessage(
        request.type === "frame" ? { type: "error", id: request.id } : { type: "error" },
      );
      return;
    }
    busy = true;
    ownsFrame = true;
    await processRequest(request);
  } catch {
    realm.postMessage(
      request.type === "frame" ? { type: "error", id: request.id } : { type: "error" },
    );
  } finally {
    if (ownsFrame) busy = false;
  }
}

async function processRequest(request: ScannerRequest): Promise<void> {
  if (request.type !== "frame") {
    const progress = (loaded: number, total: number) => {
      realm.postMessage({ type: "progress", loaded, total });
    };
    const {
      runtime: nextRuntime,
      ocr,
      savedForOffline,
    } = await loadScannerPack(request.manifestUrl, progress, async (pack) => {
      // Load the verified pack module so builds without the pack do not distribute ONNX Runtime.
      const ort: typeof Ort = await import(/* @vite-ignore */ pack.ortApi);
      ort.env.wasm.wasmPaths = pack.wasmPaths;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      let detector: Ort.InferenceSession | undefined;
      let embedder: Ort.InferenceSession | undefined;
      try {
        detector = await ort.InferenceSession.create(pack.detector, {
          executionProviders: ["wasm"],
        });
        embedder = await ort.InferenceSession.create(pack.embedder, {
          executionProviders: ["wasm"],
        });
        return new ScannerRuntime(
          ort.Tensor,
          detector,
          embedder,
          new ScannerRanking(pack.embeddings, pack.records),
        );
      } catch (error) {
        await Promise.allSettled([detector?.release(), embedder?.release()]);
        throw error;
      }
    });
    runtime = nextRuntime;
    realm.postMessage({ type: "ready", ocr, savedForOffline });
  } else {
    await runtime!.frame(request);
  }
}

realm.addEventListener("message", ({ data }) => {
  void handle(data);
});
