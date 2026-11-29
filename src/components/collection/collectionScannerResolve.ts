import { getCardById, getCardBySetAndNumber } from "@/api/scryfall";
import {
  clearVisualMatch,
  type ScannerCandidate,
  type ScannerFrame,
} from "@/lib/collectionScanner.types";
import type { ScryfallCard } from "@/types/scryfall";
import { footerCandidate, readPrintingFooter, samePrintingCode } from "./collectionScannerEvidence";
import type { CollectionScannerOcr } from "./collectionScannerOcr";

export interface PrintingReview {
  candidates: ScannerCandidate[];
  footerPrinting?: ScryfallCard;
}

export function paperPrinting(card: ScryfallCard): boolean {
  return !card.digital && card.games.includes("paper") && (card.foil || card.nonfoil);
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
): Promise<{ card: ScryfallCard } | PrintingReview> {
  const { candidates, footer } = frame;
  const strong = clearVisualMatch(candidates, frame.setConflict);
  if (strong) {
    const card = await fetchScanCandidate(strong).catch(() => null);
    return card ? { card } : { candidates };
  }
  if (footer) {
    const code = readPrintingFooter(await ocr.read(footer).catch(() => ""));
    if (current() && code && (!lock || lock === code.set)) {
      const ranked = footerCandidate(candidates, code);
      const exact = await (
        ranked
          ? fetchScanCandidate(ranked)
          : getCardBySetAndNumber(code.set, code.collectorNumber.replace(/^0+(?=\d)/, ""))
      ).catch(() => null);
      if (
        exact &&
        paperPrinting(exact) &&
        samePrintingCode(code, {
          set: exact.set,
          collectorNumber: exact.collector_number,
        })
      ) {
        const best = candidates[0];
        if (ranked || (best?.oracleId && best.score >= 0.48 && exact.oracle_id === best.oracleId)) {
          return { card: exact };
        }
        return { candidates, footerPrinting: exact };
      }
    }
  }
  return { candidates };
}
