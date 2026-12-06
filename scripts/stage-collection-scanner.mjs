import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const destination = join(root, "public/collection-scanner");
const sourceRevision = "5b562f4ec62fed6938891c4f2209426ff5a07c0a";
const catalogRevision = "3d129bfbabd700e69fa872ea207d3fc17b88c73f";
const languageRevision = "87416418657359cb625c412a48b6e1d6d41c29bd";
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const pins = {
  detector: {
    url: "https://huggingface.co/HanClinto/cornelius/resolve/9280009f5a66f75f952820d9dadb894909b759b7/cornelius-2.12.onnx",
    size: 4407545,
    sha256: "650da3cc3e9ac778c6951de631f824ec1e63bdabf3aaa39a35d7435af625612e",
  },
  embedder: {
    url: "https://huggingface.co/HanClinto/milo/resolve/9bcc5e809e936b8c5630d1e7101aae1de1e76621/model.onnx",
    size: 5191100,
    sha256: "bd13d8d60383c69da04dce261f32e93fdaeaa8fd618fbc991e7385f71b3d45df",
  },
  embeddings: {
    url: "https://hanclinto.github.io/CollectorVisionCatalog/catalog-v2/scryfall-mtg/version/100/base/embeddings.f16.gz",
    size: 26932212,
    sha256: "3180321095e6107be77c1c3fa6814f12aae166259057c183b299ad2c3bb6ac62",
  },
  records: {
    url: "https://hanclinto.github.io/CollectorVisionCatalog/catalog-v2/scryfall-mtg/version/100/base/records.jsonl.gz",
    size: 9212695,
    sha256: "a292503d54960f57964ca10a0dc98d9ae1f6f0923b618d814f9d62d52df9e5b3",
  },
  ocrLanguage: {
    url: `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${languageRevision}/eng.traineddata`,
    size: 4113088,
    sha256: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
  },
  ortLicense: {
    url: "https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.22.0/LICENSE",
    sha256: "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c",
  },
  ortThirdPartyNotices: {
    url: "https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.22.0/ThirdPartyNotices.txt",
    sha256: "e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc",
  },
};

async function download(pin) {
  const response = await fetch(pin.url);
  if (!response.ok) throw new Error(`Download failed: ${pin.url} (${response.status})`);
  const data = await response.arrayBuffer().then(
    (bytes) => Buffer.from(bytes),
    (cause) => {
      throw new Error(`Download interrupted: ${pin.url}`, { cause });
    },
  );
  if (
    (pin.size !== undefined && data.length !== pin.size) ||
    (pin.sha256 && sha256(data) !== pin.sha256)
  ) {
    throw new Error(`Pinned asset mismatch: ${pin.url}`);
  }
  return data;
}

function report(manifest) {
  console.log(
    JSON.stringify({
      manifest: join(destination, "manifest.json"),
      version: manifest.version,
      bytes: Object.values(manifest.assets).reduce((sum, asset) => sum + asset.size, 0),
    }),
  );
}

async function reusePack(recipe) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(destination, "manifest.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return false;
    throw error;
  }
  if (manifest.source?.recipe !== recipe) return false;
  const { version, basePath, ...content } = manifest;
  if (
    version !== `cv-v100-${sha256(JSON.stringify(content)).slice(0, 16)}` ||
    basePath !== `./${version}/`
  )
    throw new Error("Staged scanner manifest checksum mismatch");
  for (const asset of Object.values(manifest.assets)) {
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(join(destination, version, asset.path))) {
      size += chunk.length;
      hash.update(chunk);
    }
    if (size !== asset.size || hash.digest("hex") !== asset.sha256)
      throw new Error(`Staged scanner asset checksum mismatch: ${asset.path}`);
  }
  console.error(`Reusing scanner pack ${version}`);
  report(manifest);
  return true;
}

async function main() {
  if (process.argv.length !== 2) throw new Error("Usage: yarn stage:collection-scanner");
  if (process.env.VITE_COLLECTION_SCANNER_PACK !== "approved")
    throw new Error(
      "Recognition pack staging requires VITE_COLLECTION_SCANNER_PACK=approved and redistribution clearance for the intended audience; see docs/DEPLOY.md#collection-scanner-recognition-pack",
    );
  const recipe = createHash("sha256")
    .update(await readFile(fileURLToPath(import.meta.url)))
    .update(await readFile(join(root, "yarn.lock")))
    .digest("hex");
  if (await reusePack(recipe)) return;
  await mkdir(destination, { recursive: true });
  const temporary = await mkdtemp(join(destination, ".staging-"));
  const assets = {};
  const add = async (name, path, data, extra = {}) => {
    const target = join(temporary, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
    assets[name] = { path, size: data.length, sha256: sha256(data), ...extra };
  };
  try {
    for (const name of ["ortLicense", "ortThirdPartyNotices"])
      await add(name, `notices/${name}.txt`, await download(pins[name]));
    for (const [name, path] of [
      ["detector", "cornelius-2.12.onnx"],
      ["embedder", "milo-1.0.0.onnx"],
      ["embeddings", "embeddings.f16.bin"],
    ]) {
      console.error(`Staging ${name}`);
      const data = await download(pins[name]);
      await add(
        name,
        path,
        data,
        name === "embeddings" ? { encoding: "gzip", decodedBytes: 115084 * 128 * 2 } : {},
      );
    }
    let embeddingBytes = 0;
    for await (const chunk of createReadStream(join(temporary, assets.embeddings.path)).pipe(
      createGunzip(),
    ))
      embeddingBytes += chunk.length;
    if (embeddingBytes !== assets.embeddings.decodedBytes)
      throw new Error("Catalog embedding dimensions do not match the pinned row count");
    const sourceRecords = await download(pins.records);
    const lines = createInterface({
      input: Readable.from([sourceRecords]).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    let rows = 0;
    async function* normalizedRecords() {
      for await (const line of lines) {
        const row = JSON.parse(line);
        const record = {
          id: row.id,
          name: row.name,
          set: row.metadata?.set?.toLowerCase(),
          collectorNumber: row.metadata?.collector_number,
          oracleId: row.identifiers?.scryfall_oracle,
        };
        if (!record.id || !record.name || !record.set || typeof record.collectorNumber !== "string")
          throw new Error("Catalog record is missing printing metadata");
        rows++;
        yield `${JSON.stringify(record)}\n`;
      }
    }
    const recordsPath = "records.jsonl.bin";
    const recordsFile = join(temporary, recordsPath);
    await pipeline(
      Readable.from(normalizedRecords()),
      createGzip({ level: 9 }),
      createWriteStream(recordsFile),
    );
    if (rows !== 115084) throw new Error("Catalog record count does not match its pinned base");
    const recordData = await readFile(recordsFile);
    assets.records = {
      path: recordsPath,
      size: recordData.length,
      sha256: sha256(recordData),
      encoding: "gzip",
    };
    for (const [pkg, version, files] of [
      [
        "onnxruntime-web",
        "1.22.0",
        [
          ["ortApi", "dist/ort.wasm.min.mjs", "ort/ort.wasm.min.mjs"],
          ["ortMjs", "dist/ort-wasm-simd-threaded.mjs", "ort/ort-wasm-simd-threaded.mjs"],
          ["ortWasm", "dist/ort-wasm-simd-threaded.wasm", "ort/ort-wasm-simd-threaded.wasm"],
        ],
      ],
      ["tesseract.js", "6.0.1", [["ocrWorker", "dist/worker.min.js", "ocr/worker.min.js"]]],
      [
        "tesseract.js-core",
        "6.0.0",
        [
          ["ocrCore", "tesseract-core-lstm.js", "ocr/tesseract-core-lstm.js"],
          ["ocrWasm", "tesseract-core-lstm.wasm", "ocr/tesseract-core-lstm.wasm"],
        ],
      ],
    ]) {
      const directory = join(root, "node_modules", pkg);
      const installed = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
      if (installed.version !== version)
        throw new Error(`Install the lockfile first: expected ${pkg}@${version}`);
      for (const [name, source, target] of files)
        await add(name, target, await readFile(join(directory, source)));
      for (const notice of (await readdir(directory))
        .filter((name) => /^licen[cs]e|^notice/i.test(name))
        .sort()) {
        await add(
          `${pkg}/${notice}`,
          `notices/${pkg}/${notice}`,
          await readFile(join(directory, notice)),
        );
      }
      if (pkg === "tesseract.js")
        await add(
          "ocrWorkerNotice",
          "ocr/worker.min.js.LICENSE.txt",
          await readFile(join(directory, "dist/worker.min.js.LICENSE.txt")),
        );
    }
    await add("ocrLanguage", "ocr/lang/eng.traineddata", await download(pins.ocrLanguage));
    for (const [name, repo, revision, file] of [
      ["collectorVisionLicense", "HanClinto/CollectorVision", sourceRevision, "LICENSE"],
      [
        "collectorVisionCommercialLicense",
        "HanClinto/CollectorVision",
        sourceRevision,
        "COMMERCIAL_LICENSE.md",
      ],
      ["catalogLicense", "HanClinto/CollectorVisionCatalog", catalogRevision, "LICENSE"],
      ["languageLicense", "tesseract-ocr/tessdata_fast", languageRevision, "LICENSE"],
    ]) {
      await add(
        name,
        `notices/${name}.txt`,
        await download({ url: `https://raw.githubusercontent.com/${repo}/${revision}/${file}` }),
      );
    }
    const content = {
      schemaVersion: 1,
      rows,
      dimensions: 128,
      embeddingModel: `milo-1.0.0@sha256:${pins.embedder.sha256}`,
      source: {
        recipe,
        collectorVision: sourceRevision,
        catalog: catalogRevision,
        catalogVersion: 100,
        language: languageRevision,
        ort: "1.22.0",
        tesseract: "6.0.1",
        tesseractCore: "6.0.0",
        normalization: 1,
        upstream: pins,
      },
      assets,
    };
    const version = `cv-v100-${sha256(JSON.stringify(content)).slice(0, 16)}`;
    const manifest = { ...content, version, basePath: `./${version}/` };
    const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
    await writeFile(join(temporary, "manifest.json"), serialized);
    try {
      await rename(temporary, join(destination, version));
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      for (const asset of Object.values(assets)) {
        const existing = await readFile(join(destination, version, asset.path));
        if (existing.length !== asset.size || sha256(existing) !== asset.sha256)
          throw new Error(`Existing immutable pack differs: ${asset.path}`);
      }
    }
    const manifestTemporary = join(destination, `.manifest-${process.pid}.json`);
    await writeFile(manifestTemporary, serialized);
    await rename(manifestTemporary, join(destination, "manifest.json"));
    report(manifest);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message, error.cause ?? "");
  process.exitCode = 1;
});
