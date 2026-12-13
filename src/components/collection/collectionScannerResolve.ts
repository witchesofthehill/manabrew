import { getCardById, getCardBySetAndNumber } from "@/api/scryfall";
import { paperPrinting } from "@/lib/collection";
import {
  clearVisualMatch,
  type ScannerCandidate,
  type ScannerFrame,
} from "@/lib/collectionScanner.types";
import type { ScryfallCard } from "@/types/scryfall";
import {
  footerCandidate,
  readPrintingFooter,
  samePrintingCode,
  type PrintingCode,
} from "./collectionScannerEvidence";
import type { CollectionScannerOcr } from "./collectionScannerOcr";

export interface PrintingReview {
  candidates: ScannerCandidate[];
  footerPrinting?: ScryfallCard;
  footerCode?: PrintingCode;
}

export async function fetchScanCandidate(candidate: ScannerCandidate): Promise<ScryfallCard> {
  const isExact = (card: ScryfallCard) =>
    paperPrinting(card) &&
    samePrintingCode(candidate, {
      set: card.set,
      collectorNumber: card.collector_number,
    });
  const byId = await getCardById(candidate.id).catch(() => null);
  if (byId && isExact(byId)) return byId;
  const card = await getCardBySetAndNumber(candidate.set, candidate.collectorNumber);
  if (!isExact(card)) throw new Error("Printing not found");
  return card;
}

export async function resolveScan(
  frame: ScannerFrame,
  ocr: CollectionScannerOcr,
  lock: string,
  current: () => boolean,
  signal: AbortSignal,
): Promise<{ card: ScryfallCard } | PrintingReview> {
  const { candidates, footer } = frame;
  let code: PrintingCode | null = null;
  if (footer) {
    try {
      if (!current()) return { candidates };
      code = readPrintingFooter(await ocr.read(footer, signal));
    } catch {
      return { candidates };
    } finally {
      footer.close();
    }
  }
  if (!current()) return { candidates };
  const strong = clearVisualMatch(candidates, frame.setConflict);
  if (code) {
    const ranked = footerCandidate(candidates, code);
    const exact = await (
      ranked
        ? fetchScanCandidate(ranked)
        : getCardBySetAndNumber(code.set, code.collectorNumber.replace(/^0+(?=\d)/, ""))
    ).catch(() => null);
    const footerPrinting =
      exact &&
      paperPrinting(exact) &&
      samePrintingCode(code, { set: exact.set, collectorNumber: exact.collector_number })
        ? exact
        : undefined;
    const review = { candidates, footerCode: code, footerPrinting };
    if (
      !current() ||
      (lock && lock.toLowerCase() !== code.set) ||
      (strong && !samePrintingCode(strong, code))
    ) {
      return review;
    }
    if (footerPrinting) {
      const best = candidates[0];
      const corroborated = ranked
        ? !ranked.oracleId || footerPrinting.oracle_id === ranked.oracleId
        : best?.oracleId && best.score >= 0.48 && footerPrinting.oracle_id === best.oracleId;
      if (corroborated) return { card: footerPrinting };
    }
    return review;
  }
  if (strong && (!lock || lock.toLowerCase() === strong.set.toLowerCase())) {
    const card = await fetchScanCandidate(strong).catch(() => null);
    return card ? { card } : { candidates };
  }
  return { candidates };
}
