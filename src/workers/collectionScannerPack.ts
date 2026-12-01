import type { ScannerOcrAssets } from "@/lib/collectionScanner.types";

export type ScannerRecord = {
  id: string;
  name: string;
  set: string;
  collectorNumber: string;
  oracleId?: string;
};

type Asset = {
  path: string;
  size: number;
  sha256: string;
  encoding?: "gzip";
  decodedBytes?: number;
};

type Manifest = {
  schemaVersion: 1;
  version: string;
  basePath: string;
  rows: number;
  dimensions: 128;
  embeddingModel: string;
  assets: Record<string, Asset>;
};

type Snapshot = {
  manifest: string;
  assets: Record<string, Blob>;
};

const requiredAssets = [
  "detector",
  "embedder",
  "embeddings",
  "records",
  "ortMjs",
  "ortWasm",
  "ocrWorker",
  "ocrCore",
  "ocrWasm",
  "ocrLanguage",
];
const databaseName = "manabrew-collection-scanner";

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Scanner cache transaction aborted"));
  });
}

async function openCache(): Promise<IDBDatabase> {
  const request = indexedDB.open(databaseName, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("snapshots");
    request.result.createObjectStore("active");
  };
  return requestResult(request);
}

async function hash(data: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseManifest(text: string): Manifest {
  const value = JSON.parse(text) as Manifest;
  if (
    value.schemaVersion !== 1 ||
    !/^cv-v\d+-[a-f0-9]{16}$/.test(value.version) ||
    value.basePath !== `./${value.version}/` ||
    value.dimensions !== 128 ||
    !Number.isSafeInteger(value.rows) ||
    value.rows < 1 ||
    value.rows > 500000 ||
    !value.assets
  ) {
    throw new Error("Unsupported scanner manifest");
  }
  for (const name of requiredAssets) {
    if (!value.assets[name]) throw new Error("Scanner manifest is incomplete");
  }
  for (const asset of Object.values(value.assets)) {
    if (
      !asset ||
      typeof asset.path !== "string" ||
      !/^[a-zA-Z0-9_./-]+$/.test(asset.path) ||
      asset.path.split("/").some((part) => !part || part === "." || part === "..") ||
      !Number.isSafeInteger(asset.size) ||
      asset.size < 1 ||
      asset.size > 128 * 1024 * 1024 ||
      !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      (asset.encoding !== undefined && asset.encoding !== "gzip")
    ) {
      throw new Error("Invalid scanner asset descriptor");
    }
  }
  if (
    value.embeddingModel !== `milo-1.0.0@sha256:${value.assets.embedder.sha256}` ||
    value.assets.embeddings.encoding !== "gzip" ||
    value.assets.records.encoding !== "gzip" ||
    value.assets.embeddings.decodedBytes !== value.rows * 128 * 2
  ) {
    throw new Error("Scanner model and catalog do not match");
  }
  return value;
}

async function fetchAsset(
  url: URL,
  size: number,
  progress: (bytes: number) => void,
): Promise<Blob> {
  const response = await fetch(url, { credentials: "same-origin", redirect: "error" });
  if (!response.ok || !response.body) throw new Error("Scanner asset download failed");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > size) throw new Error("Scanner asset exceeds its pinned length");
      chunks.push(value as Uint8Array<ArrayBuffer>);
      progress(value.byteLength);
    }
  } finally {
    await reader.cancel();
  }
  if (received !== size) throw new Error("Scanner asset length mismatch");
  return new Blob(chunks);
}

async function decodeEmbeddings(blob: Blob, expectedBytes: number): Promise<Uint16Array> {
  const bytes = new Uint8Array(expectedBytes);
  let offset = 0;
  const reader = blob.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > bytes.length)
        throw new Error("Scanner embeddings exceed their declared dimensions");
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== expectedBytes) throw new Error("Scanner embedding dimensions are invalid");
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    for (let index = 0; index < bytes.length; index += 2) {
      const low = bytes[index];
      bytes[index] = bytes[index + 1];
      bytes[index + 1] = low;
    }
  }
  return new Uint16Array(bytes.buffer);
}

async function decodeRecords(blob: Blob, expectedRows: number): Promise<ScannerRecord[]> {
  const records: ScannerRecord[] = [];
  const reader = blob
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(new TextDecoderStream())
    .getReader();
  let pending = "";
  function append(line: string) {
    const row = JSON.parse(line) as ScannerRecord;
    if (
      records.length >= expectedRows ||
      typeof row.id !== "string" ||
      !row.id ||
      typeof row.name !== "string" ||
      !row.name ||
      typeof row.set !== "string" ||
      !row.set ||
      row.set !== row.set.toLowerCase() ||
      typeof row.collectorNumber !== "string" ||
      (row.oracleId !== undefined && typeof row.oracleId !== "string")
    ) {
      throw new Error("Invalid scanner printing metadata");
    }
    records.push(row);
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += value;
      let start = 0;
      for (
        let newline = pending.indexOf("\n");
        newline !== -1;
        newline = pending.indexOf("\n", start)
      ) {
        append(pending.slice(start, newline));
        start = newline + 1;
      }
      pending = pending.slice(start);
      if (pending.length > 16384) throw new Error("Scanner record exceeds its maximum length");
    }
    if (pending) append(pending);
  } finally {
    await reader.cancel();
  }
  if (records.length !== expectedRows) throw new Error("Scanner catalog row count mismatch");
  return records;
}

function objectUrl(blob: Blob, type: string): string {
  return URL.createObjectURL(new Blob([blob], { type }));
}

async function ocrPaths(assets: Record<string, Blob>, baseUrl: URL): Promise<ScannerOcrAssets> {
  const wasm = objectUrl(assets.ocrWasm, "application/wasm");
  const language = objectUrl(assets.ocrLanguage, "application/octet-stream");
  const languageUrl = new URL("ocr/lang/eng.traineddata", baseUrl).href;
  const coreSource = await assets.ocrCore.text();
  const core = URL.createObjectURL(
    new Blob(
      [
        coreSource,
        `\n;{const createCore=globalThis.TesseractCore;globalThis.TesseractCore=options=>createCore({...options,locateFile:()=>${JSON.stringify(wasm)}});}`,
      ],
      { type: "text/javascript" },
    ),
  );
  const worker = URL.createObjectURL(
    new Blob(
      [
        `const scannerFetch=globalThis.fetch.bind(globalThis);globalThis.fetch=(input,options)=>scannerFetch((typeof input==='string'?input:input instanceof URL?input.href:input.url)===${JSON.stringify(languageUrl)}?${JSON.stringify(language)}:input,options);\n`,
        assets.ocrWorker,
      ],
      { type: "text/javascript" },
    ),
  );
  return {
    workerPath: worker,
    corePath: `${core}#.js`,
    langPath: new URL("ocr/lang/", baseUrl).href,
  };
}

async function readScannerPack(
  manifestUrl: string,
  onProgress: (loaded: number, total: number) => void,
  prefetch = false,
) {
  const url = new URL(manifestUrl, self.location.href);
  if (url.origin !== self.location.origin || !["https:", "http:"].includes(url.protocol))
    throw new Error("Scanner assets must use the app origin");
  const database = await openCache().catch(() => undefined);
  if (prefetch && !database) return null;
  try {
    const active = database
      ? ((await requestResult(
          database.transaction("active").objectStore("active").get(url.href),
        )) as string | undefined)
      : undefined;
    let text: string;
    let snapshot: Snapshot | undefined;
    try {
      const response = await fetch(url, {
        credentials: "same-origin",
        cache: "no-cache",
        redirect: "error",
      });
      if (!response.ok) throw new Error("Scanner pack is not staged");
      text = await response.text();
    } catch (error) {
      if (!database || !active) throw error;
      snapshot = (await requestResult(
        database.transaction("snapshots").objectStore("snapshots").get(active),
      )) as Snapshot | undefined;
      if (!snapshot) throw error;
      text = snapshot.manifest;
    }
    const manifest = parseManifest(text);
    const baseUrl = new URL(manifest.basePath, url);
    const snapshotKey = `${url.href}#${await hash(new TextEncoder().encode(text).buffer)}`;
    if (database && !snapshot)
      snapshot = (await requestResult(
        database.transaction("snapshots").objectStore("snapshots").get(snapshotKey),
      )) as Snapshot | undefined;
    if (prefetch && snapshot && active === snapshotKey) return null;
    const total = Object.values(manifest.assets).reduce((sum, asset) => sum + asset.size, 0);
    if (total > 300 * 1024 * 1024) throw new Error("Scanner pack exceeds its maximum size");
    let loaded = 0;
    onProgress(0, total);
    const assets: Record<string, Blob> = {};
    const cached = snapshot !== undefined;
    for (const [name, asset] of Object.entries(manifest.assets)) {
      const blob = snapshot
        ? snapshot.assets[name]
        : await fetchAsset(new URL(asset.path, baseUrl), asset.size, (bytes) => {
            loaded += bytes;
            onProgress(loaded, total);
          });
      if (
        !(blob instanceof Blob) ||
        blob.size !== asset.size ||
        (await hash(await blob.arrayBuffer())) !== asset.sha256
      )
        throw new Error("Scanner asset checksum mismatch");
      assets[name] = blob;
      if (cached) {
        loaded += asset.size;
        onProgress(loaded, total);
      }
    }
    let savedForOffline = cached && active === snapshotKey;
    if (database && (!cached || active !== snapshotKey)) {
      const transaction = database.transaction(["snapshots", "active"], "readwrite");
      const done = transactionDone(transaction);
      transaction
        .objectStore("snapshots")
        .put({ manifest: text, assets } satisfies Snapshot, snapshotKey);
      transaction.objectStore("active").put(snapshotKey, url.href);
      savedForOffline = await done.then(
        () => true,
        () => false,
      );
      if (savedForOffline) {
        const prune = database.transaction(["snapshots", "active"], "readwrite");
        const pruned = transactionDone(prune);
        const activeKeys = prune.objectStore("active").getAll();
        activeKeys.onsuccess = () => {
          const keep = new Set(activeKeys.result as string[]);
          const cursor = prune.objectStore("snapshots").openCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return;
            if (!keep.has(String(entry.key))) entry.delete();
            entry.continue();
          };
        };
        await pruned.catch(() => undefined);
      }
    }
    return { assets, manifest, baseUrl, savedForOffline };
  } finally {
    database?.close();
  }
}

export async function prefetchScannerPack(
  manifestUrl: string,
  onProgress: (loaded: number, total: number) => void,
) {
  await readScannerPack(manifestUrl, onProgress, true);
}

export async function loadScannerPack(
  manifestUrl: string,
  onProgress: (loaded: number, total: number) => void,
) {
  const { assets, manifest, baseUrl, savedForOffline } = (await readScannerPack(
    manifestUrl,
    onProgress,
  ))!;
  const embeddings = await decodeEmbeddings(assets.embeddings, manifest.rows * 128 * 2);
  const records = await decodeRecords(assets.records, manifest.rows);
  return {
    detector: await assets.detector.arrayBuffer(),
    embedder: await assets.embedder.arrayBuffer(),
    embeddings,
    records,
    wasmPaths: {
      mjs: objectUrl(assets.ortMjs, "text/javascript"),
      wasm: objectUrl(assets.ortWasm, "application/wasm"),
    },
    ocr: await ocrPaths(assets, baseUrl),
    savedForOffline,
  };
}
