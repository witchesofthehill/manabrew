import {
  clearVisualMatch,
  type ScannerCandidate,
  type ScannerFrame,
} from "@/lib/collectionScanner.types";

export class CardPresentation {
  private latched = false;
  private absentFrames = 0;
  private previous: string | null = null;

  get waitingForRemoval() {
    return this.latched;
  }

  get hasPreviousFrame() {
    return this.previous !== null;
  }

  observe(frame: ScannerFrame): boolean {
    if (frame.presence === "absent") {
      this.previous = null;
      if (++this.absentFrames >= 3) this.latched = false;
      return false;
    }
    this.absentFrames = 0;
    if (frame.presence !== "present") {
      this.previous = null;
      return false;
    }
    if (this.latched) return false;
    const best = frame.candidates[0];
    const identity =
      clearVisualMatch(frame.candidates, frame.setConflict)?.id ?? best?.oracleId ?? best?.id ?? "";
    const stable = this.previous === identity;
    this.previous = identity;
    return stable;
  }

  latch() {
    this.latched = true;
    this.absentFrames = 0;
    this.previous = null;
  }

  rearm() {
    this.latched = false;
    this.interrupt();
  }

  interrupt() {
    this.absentFrames = 0;
    this.previous = null;
  }
}

export interface PrintingCode {
  set: string;
  collectorNumber: string;
}

function normaliseNumber(number: string): string {
  return number
    .toLowerCase()
    .replace(/^0+(?=\d)/, "")
    .replace(/★/g, "*");
}

export function samePrintingCode(a: PrintingCode, b: PrintingCode): boolean {
  return (
    a.set.toLowerCase() === b.set.toLowerCase() &&
    normaliseNumber(a.collectorNumber) === normaliseNumber(b.collectorNumber)
  );
}

export function printingSearchQuery(query: string): string {
  const match = /^([a-z0-9]{2,8})\s+#?([\p{L}\d*★-]*\d[\p{L}\d*★-]*)$/iu.exec(query.trim());
  return match
    ? `s:${match[1].toLowerCase()} cn:"${match[2].toLowerCase().replace(/^0+(?=\d)/, "")}"`
    : query;
}

export function readPrintingFooter(text: string): PrintingCode | null {
  const lines = text
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const found: PrintingCode[] = [];
  for (let index = 0; index < lines.length; index++) {
    const match = /^([A-Z0-9]{2,8})\s*[•·|*]?\s+([A-Z]{2,3})(?=\s|$)/.exec(lines[index]);
    const above = lines[index - 1];
    if (!match || !above || !/[A-Z]/.test(match[1])) continue;
    const number = /^(?:[CURMLST]\s+)?([A-Z]*\d[\dA-Z*★-]*)(?:\s*\/\s*\d+)?(?=\s|$)/.exec(
      above,
    )?.[1];
    if (!number) continue;
    const code = { set: match[1].toLowerCase(), collectorNumber: number.toLowerCase() };
    if (!found.some((entry) => samePrintingCode(entry, code))) found.push(code);
  }
  return found.length === 1 ? found[0] : null;
}

export function footerCandidate(
  candidates: readonly ScannerCandidate[],
  printing: PrintingCode,
): ScannerCandidate | undefined {
  const best = candidates[0];
  return candidates.find(
    (candidate) =>
      samePrintingCode(candidate, printing) &&
      candidate.score >= 0.48 &&
      (candidate.id === best?.id || (candidate.oracleId && candidate.oracleId === best?.oracleId)),
  );
}
