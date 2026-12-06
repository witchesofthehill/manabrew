import type { ScannerCandidate } from "@/lib/collectionScanner.types";
import type { ScannerRecord } from "@/workers/collectionScannerPack";

// Math and FP16 decoding derived from CollectorVision, AGPL-3.0:
// https://github.com/HanClinto/CollectorVision/blob/5b562f4ec62fed6938891c4f2209426ff5a07c0a/examples/web_scanner/scanner.worker.mjs

type Point = [number, number];
export type ScannerCorners = [Point, Point, Point, Point];

const FLOAT16 = new Float32Array(65536);
for (let bits = 0; bits < FLOAT16.length; bits += 1) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 31;
  const fraction = bits & 1023;
  FLOAT16[bits] =
    exponent === 31
      ? fraction
        ? NaN
        : sign * Infinity
      : exponent === 0
        ? sign * 2 ** -24 * fraction
        : sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

export function fillScannerInput(
  pixels: Uint8ClampedArray,
  input: Float32Array,
  rotated = false,
): void {
  const plane = input.length / 3;
  for (let i = 0; i < plane; i += 1) {
    const offset = (rotated ? plane - 1 - i : i) * 4;
    input[i] = (pixels[offset] / 255 - 0.485) / 0.229;
    input[plane + i] = (pixels[offset + 1] / 255 - 0.456) / 0.224;
    input[plane * 2 + i] = (pixels[offset + 2] / 255 - 0.406) / 0.225;
  }
}

export function orderScannerCorners(
  raw: Float32Array,
  width: number,
  height: number,
): ScannerCorners | null {
  if (raw.length !== 8 || !raw.every(Number.isFinite)) return null;
  const points: Point[] = [];
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < 8; i += 2) {
    const x = Math.min(1, Math.max(0, raw[i]));
    const y = Math.min(1, Math.max(0, raw[i + 1]));
    points.push([x, y]);
    cx += x / 4;
    cy += y / 4;
  }
  points.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let shortest = 0;
  let shortestLength = Infinity;
  let area = 0;
  let positive = false;
  let negative = false;
  for (let i = 0; i < 4; i += 1) {
    const previous = points[(i + 3) % 4];
    const current = points[i];
    const next = points[(i + 1) % 4];
    area += current[0] * next[1] - next[0] * current[1];
    const cross =
      (current[0] - previous[0]) * (next[1] - current[1]) -
      (current[1] - previous[1]) * (next[0] - current[0]);
    if (Math.abs(cross) < 1e-10) return null;
    positive ||= cross > 0;
    negative ||= cross < 0;
    const length = Math.hypot((current[0] - next[0]) * width, (current[1] - next[1]) * height);
    if (length < shortestLength) {
      shortestLength = length;
      shortest = i;
    }
    for (let j = i + 1; j < 4; j += 1) {
      const dx = current[0] - points[j][0];
      const dy = current[1] - points[j][1];
      if (dx * dx + dy * dy < 0.0004) return null;
    }
  }
  if (Math.abs(area) / 2 < 0.01 || (positive && negative)) return null;
  return [
    points[shortest],
    points[(shortest + 1) % 4],
    points[(shortest + 2) % 4],
    points[(shortest + 3) % 4],
  ];
}

function inverseHomography(
  corners: ScannerCorners,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
): number[] {
  const target: Point[] = [
    [0, 0],
    [width - 1, 0],
    [width - 1, height - 1],
    [0, height - 1],
  ];
  const matrix: number[][] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = target[i];
    const u = corners[i][0] * sourceWidth;
    const v = corners[i][1] * sourceHeight;
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 8; row += 1) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
    }
    if (Math.abs(matrix[pivot][col]) < 1e-10) throw new Error("Invalid scanner geometry");
    [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
    const scale = matrix[col][col];
    for (let k = col; k <= 8; k += 1) matrix[col][k] /= scale;
    for (let row = 0; row < 8; row += 1) {
      if (row === col) continue;
      const factor = matrix[row][col];
      for (let k = col; k <= 8; k += 1) matrix[row][k] -= factor * matrix[col][k];
    }
  }
  return matrix.map((row) => row[8]);
}

export function rectifyScannerPixels(
  source: ImageData,
  corners: ScannerCorners,
  target: ImageData,
  fullWidth = target.width,
  fullHeight = target.height,
  startY = 0,
  rotated = false,
): void {
  const h = inverseHomography(corners, source.width, source.height, fullWidth, fullHeight);
  const src = source.data;
  const dst = target.data;
  for (let y = 0; y < target.height; y += 1) {
    const dy = rotated ? fullHeight - 1 - y - startY : y + startY;
    for (let x = 0; x < target.width; x += 1) {
      const dx = rotated ? fullWidth - 1 - x : x;
      const denominator = h[6] * dx + h[7] * dy + 1;
      const sx = Math.min(
        source.width - 1,
        Math.max(0, (h[0] * dx + h[1] * dy + h[2]) / denominator),
      );
      const sy = Math.min(
        source.height - 1,
        Math.max(0, (h[3] * dx + h[4] * dy + h[5]) / denominator),
      );
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const y1 = Math.min(source.height - 1, y0 + 1);
      const tx = sx - x0;
      const ty = sy - y0;
      const i00 = (y0 * source.width + x0) * 4;
      const i10 = (y0 * source.width + x1) * 4;
      const i01 = (y1 * source.width + x0) * 4;
      const i11 = (y1 * source.width + x1) * 4;
      const offset = (y * target.width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        dst[offset + c] =
          (src[i00 + c] * (1 - tx) + src[i10 + c] * tx) * (1 - ty) +
          (src[i01 + c] * (1 - tx) + src[i11 + c] * tx) * ty;
      }
      dst[offset + 3] = 255;
    }
  }
}

export function scannerFooter(
  source: ImageData,
  corners: ScannerCorners,
  rotated: boolean,
): ImageBitmap {
  const edge = (a: number, b: number) =>
    Math.hypot(
      (corners[a][0] - corners[b][0]) * source.width,
      (corners[a][1] - corners[b][1]) * source.height,
    );
  const width = Math.max(2, Math.round(Math.max(edge(0, 1), edge(2, 3))));
  const height = Math.max(2, Math.round(Math.max(edge(1, 2), edge(3, 0))));
  const startY = Math.floor(height * 0.78);
  const canvas = new OffscreenCanvas(width, height - startY);
  let pixels: ImageData | undefined;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Scanner canvas unavailable");
    pixels = context.createImageData(width, height - startY);
    rectifyScannerPixels(source, corners, pixels, width, height, startY, rotated);
    context.putImageData(pixels, 0, 0);
    return canvas.transferToImageBitmap();
  } finally {
    pixels?.data.fill(0);
    canvas.width = 0;
    canvas.height = 0;
  }
}

export class ScannerRanking {
  private readonly indices = new Int32Array(5);
  private readonly scores = new Float64Array(5);
  private readonly orientations = new Uint8Array(5);
  private count = 0;
  private bestScore = -Infinity;
  private bestIndex = -1;
  private bestOutsideSetScore = -Infinity;
  private bestRotated = false;
  private readonly embeddings: Uint16Array;
  private readonly records: ScannerRecord[];

  constructor(embeddings: Uint16Array, records: ScannerRecord[]) {
    this.embeddings = embeddings;
    this.records = records;
    if (records.length === 0 || embeddings.length !== records.length * 128) {
      throw new Error("Invalid scanner catalog dimensions");
    }
  }

  reset(): void {
    this.count = 0;
    this.bestScore = -Infinity;
    this.bestOutsideSetScore = -Infinity;
    this.bestIndex = -1;
    this.bestRotated = false;
  }

  search(query: Float32Array, set: string, rotated: boolean): void {
    if (query.length !== 128) throw new Error("Invalid scanner embedding dimensions");
    let norm = 0;
    for (let i = 0; i < query.length; i += 1) norm += query[i] * query[i];
    norm = Math.sqrt(norm);
    if (!Number.isFinite(norm) || norm < 1e-8) throw new Error("Invalid scanner embedding");
    for (let i = 0; i < query.length; i += 1) query[i] /= norm;
    for (let row = 0; row < this.records.length; row += 1) {
      let score = 0;
      const offset = row * 128;
      for (let col = 0; col < 128; col += 1)
        score += FLOAT16[this.embeddings[offset + col]] * query[col];
      if (!Number.isFinite(score)) throw new Error("Invalid scanner catalog embedding");
      const record = this.records[row];
      if (
        score > this.bestScore ||
        (score === this.bestScore &&
          (this.bestIndex < 0 || record.id < this.records[this.bestIndex].id))
      ) {
        this.bestScore = score;
        this.bestIndex = row;
        this.bestRotated = rotated;
      }
      if (set && record.set !== set) {
        this.bestOutsideSetScore = Math.max(this.bestOutsideSetScore, score);
        continue;
      }
      if (this.count === 5 && score < this.scores[4]) continue;
      let existing = -1;
      for (let i = 0; i < this.count; i += 1) {
        if (this.records[this.indices[i]].id === record.id) {
          existing = i;
          break;
        }
      }
      if (existing >= 0) {
        if (score <= this.scores[existing]) continue;
        for (let i = existing; i + 1 < this.count; i += 1) {
          this.indices[i] = this.indices[i + 1];
          this.scores[i] = this.scores[i + 1];
          this.orientations[i] = this.orientations[i + 1];
        }
        this.count -= 1;
      }
      let position = 0;
      while (
        position < this.count &&
        (this.scores[position] > score ||
          (this.scores[position] === score && this.records[this.indices[position]].id < record.id))
      )
        position += 1;
      if (position >= 5) continue;
      for (let i = Math.min(this.count, 4); i > position; i -= 1) {
        this.indices[i] = this.indices[i - 1];
        this.scores[i] = this.scores[i - 1];
        this.orientations[i] = this.orientations[i - 1];
      }
      this.indices[position] = row;
      this.scores[position] = score;
      this.orientations[position] = rotated ? 1 : 0;
      this.count = Math.min(5, this.count + 1);
    }
  }

  candidates(): ScannerCandidate[] {
    const result: ScannerCandidate[] = [];
    for (let i = 0; i < this.count; i += 1) {
      result.push({ ...this.records[this.indices[i]], score: this.scores[i] });
    }
    return result;
  }

  get setConflict(): boolean {
    return this.count > 0 && this.scores[0] - this.bestOutsideSetScore < 0.06;
  }

  get rotated(): boolean {
    return this.count > 0 ? this.orientations[0] === 1 : this.bestRotated;
  }
}
