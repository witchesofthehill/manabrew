export interface ScannerCandidate {
  id: string;
  name: string;
  set: string;
  collectorNumber: string;
  score: number;
  oracleId?: string;
}

export interface ScannerOcrAssets {
  workerPath: string;
  corePath: string;
  langPath: string;
}

export type ScannerFrameMode = "presence" | "rank" | "footer";

export type ScannerRequest =
  | { type: "init"; manifestUrl: string }
  | { type: "frame"; id: number; bitmap: ImageBitmap; set: string; mode: ScannerFrameMode };

export type ScannerResponse =
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready"; ocr: ScannerOcrAssets; savedForOffline: boolean }
  | {
      type: "result";
      id: number;
      presence: "absent" | "uncertain" | "present";
      candidates: ScannerCandidate[];
      setConflict: boolean;
      footer?: ImageBitmap;
      elapsedMs: number;
    }
  | { type: "error"; id?: number };

export type ScannerFrame = Extract<ScannerResponse, { type: "result" }>;

export function clearVisualMatch(
  candidates: readonly ScannerCandidate[],
  setConflict: boolean,
): ScannerCandidate | null {
  const [first, second] = candidates;
  return !setConflict &&
    first &&
    first.score >= 0.72 &&
    (!second || first.score - second.score >= 0.06)
    ? first
    : null;
}
