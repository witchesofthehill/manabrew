import { useEffect, useRef, useState } from "react";
import { getCardBySetAndNumber, searchCards } from "@/api/scryfall";
import { CardPrintingPicker } from "@/components/editor/CardPrintingPicker";
import { ScryfallImg } from "@/components/ScryfallImg";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ScannerCandidate } from "@/lib/collectionScanner.types";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import { parsePrintingCode } from "./collectionScannerEvidence";
import { fetchScanCandidate, paperPrinting, type PrintingReview } from "./collectionScannerResolve";

interface LookupProps {
  review?: PrintingReview;
  current?: ScryfallCard;
  onChoose: (card: ScryfallCard) => void;
}

export function CollectionScannerLookup({ review, current, onChoose }: LookupProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ScryfallCard[] | null>(null);
  const [printingName, setPrintingName] = useState(current?.name ?? "");
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [previews, setPreviews] = useState(new Map<string, ScryfallCard>());
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  useEffect(() => {
    if (!review?.candidates.length) return;
    let active = true;
    void Promise.all(
      review.candidates.map(async (candidate) => {
        const card = await fetchScanCandidate(candidate).catch(() => null);
        return [candidate.id, card] as const;
      }),
    ).then((cards) => {
      if (active)
        setPreviews(new Map(cards.flatMap(([id, card]) => (card ? [[id, card] as const] : []))));
    });
    return () => {
      active = false;
    };
  }, [review]);

  async function findPrintings() {
    const text = query.trim();
    if (!text || status === "loading") return;
    const id = ++request.current;
    setStatus("loading");
    setPrintingName("");
    setResults(null);
    try {
      const code = parsePrintingCode(text);
      const cards = code
        ? [await getCardBySetAndNumber(code.set, code.collectorNumber)]
        : (await searchCards(text, 1, "name")).data;
      if (request.current !== id) return;
      setResults(cards.filter(paperPrinting).slice(0, 12));
      setStatus("idle");
    } catch {
      if (request.current === id) setStatus("error");
    }
  }

  async function chooseCandidate(candidate: ScannerCandidate) {
    const preview = previews.get(candidate.id);
    if (preview) {
      onChoose(preview);
      return;
    }
    const id = ++request.current;
    setStatus("loading");
    try {
      const card = await fetchScanCandidate(candidate);
      if (request.current === id) onChoose(card);
    } catch {
      if (request.current === id) setStatus("error");
    }
  }

  const footer = review?.footerPrinting;
  const candidates = review?.candidates.filter((candidate) => candidate.id !== footer?.id);
  const footerImage = footer && chooseImageUrisForCard(footer, { frontOnly: true })?.small;
  return (
    <div className="grid min-w-0 content-start gap-3">
      {review && !footer && !candidates?.length && (
        <p role="status" className="text-ui-meta text-muted-foreground">
          No match. Try a card name or a set and collector number.
        </p>
      )}
      {footer && (
        <Button
          type="button"
          variant="ghost"
          className="h-auto justify-start whitespace-normal text-left"
          onClick={() => onChoose(footer)}
        >
          {footerImage && <ScryfallImg src={footerImage} alt="" className="w-8 rounded" />}
          <span>
            {footer.name} ({footer.set.toUpperCase()}) #{footer.collector_number}
          </span>
        </Button>
      )}
      {!!candidates?.length && (
        <div className="grid gap-1">
          {candidates.map((candidate) => {
            const card = previews.get(candidate.id);
            const src = card && chooseImageUrisForCard(card, { frontOnly: true })?.small;
            return (
              <Button
                type="button"
                variant="ghost"
                key={candidate.id}
                disabled={status === "loading"}
                className="min-h-11 justify-start whitespace-normal text-left"
                onClick={() => void chooseCandidate(candidate)}
              >
                {src && <ScryfallImg src={src} alt="" loading="lazy" className="w-8 rounded" />}
                {candidate.name} ({candidate.set.toUpperCase()}) #{candidate.collectorNumber}
              </Button>
            );
          })}
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void findPrintings();
        }}
      >
        <label className="grid min-w-44 flex-1 gap-1 text-ui-meta">
          Card name or set and collector number
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. TDC 8"
          />
        </label>
        <Button type="submit" variant="outline" disabled={!query.trim() || status === "loading"}>
          Search
        </Button>
      </form>
      {status === "loading" && (
        <p role="status" className="text-ui-meta">
          Looking up printings…
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="text-ui-meta text-destructive">
          Couldn't look up that printing. Check the set and number or search by card name.
        </p>
      )}
      {results?.length === 0 && (
        <p role="status" className="text-ui-meta text-muted-foreground">
          No paper printings found.
        </p>
      )}
      {!!results?.length && !printingName && (
        <ul className="max-h-56 divide-y overflow-y-auto">
          {results.map((card) => (
            <li
              key={card.id}
              className="flex flex-wrap items-center justify-between gap-1 px-2 py-1"
            >
              <Button
                type="button"
                variant="ghost"
                className="h-auto whitespace-normal text-left"
                onClick={() => onChoose(card)}
              >
                {card.name} ({card.set.toUpperCase()}) #{card.collector_number}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPrintingName(card.name)}
              >
                Other printings
              </Button>
            </li>
          ))}
        </ul>
      )}
      {printingName && (
        <CardPrintingPicker
          cardName={printingName}
          layout="row"
          onSelect={(card) => {
            if (paperPrinting(card)) onChoose(card);
            else setStatus("error");
          }}
        />
      )}
    </div>
  );
}
