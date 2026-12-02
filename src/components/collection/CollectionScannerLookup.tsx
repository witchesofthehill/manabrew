import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getCardBySetAndNumber, searchCards } from "@/api/scryfall";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { paperPrinting } from "@/lib/collection";
import type { ScannerCandidate } from "@/lib/collectionScanner.types";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import { CollectionScannerCard } from "./CollectionScannerCard";
import { CollectionScannerPrintingResults } from "./CollectionScannerPrintingResults";
import { parsePrintingCode } from "./collectionScannerEvidence";
import { fetchScanCandidate, type PrintingReview } from "./collectionScannerResolve";

interface LookupProps {
  review?: PrintingReview;
  current?: ScryfallCard;
  onChoose: (card: ScryfallCard) => void;
}

export function CollectionScannerLookup({ review, current, onChoose }: LookupProps) {
  const footer = review?.footerPrinting;
  const code = review?.footerCode;
  const [query, setQuery] = useState(
    code && !footer
      ? `${code.set.toUpperCase()} #${code.collectorNumber.replace(/^0+(?=\d)/, "")}`
      : "",
  );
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

  const candidates = review?.candidates.filter((candidate) => candidate.id !== footer?.id);
  const footerImage = footer && chooseImageUrisForCard(footer, { frontOnly: true })?.small;
  const hasSuggestions = Boolean(footer || candidates?.length);
  return (
    <div className="grid min-w-0 content-start gap-4">
      {code && (
        <p className="text-ui-body text-muted-foreground">
          Read from card: {code.set.toUpperCase()} #{code.collectorNumber}
        </p>
      )}
      {hasSuggestions && (
        <section className="grid gap-2" aria-label="Suggested printings">
          <h4 className="text-ui-label font-semibold">Suggested printings</h4>
          <div className="divide-y rounded-lg border px-2">
            {footer && (
              <CollectionScannerCard
                name={footer.name}
                details={`${footer.set_name} · ${footer.set.toUpperCase()} #${footer.collector_number}`}
                src={footerImage}
                disabled={status === "loading"}
                onSelect={() => onChoose(footer)}
              />
            )}
            {candidates?.map((candidate) => {
              const card = previews.get(candidate.id);
              const src = card && chooseImageUrisForCard(card, { frontOnly: true })?.small;
              return (
                <CollectionScannerCard
                  key={candidate.id}
                  name={candidate.name}
                  details={`${candidate.set.toUpperCase()} #${candidate.collectorNumber}`}
                  src={src}
                  disabled={status === "loading"}
                  onSelect={() => void chooseCandidate(candidate)}
                />
              );
            })}
          </div>
        </section>
      )}
      {review && !hasSuggestions && (
        <p role="status" className="text-ui-body text-muted-foreground">
          No suggested match. Search for the card below.
        </p>
      )}
      <form
        role="search"
        aria-label="Search for a printing"
        className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void findPrintings();
        }}
      >
        <label className="grid min-w-0 flex-[1_0_min(100%,14rem)] gap-1 text-ui-label font-medium">
          Card name or set and collector number
          <Input
            value={query}
            type="search"
            className="min-h-10 bg-background"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. TDC 8"
          />
        </label>
        <Button
          type="submit"
          variant="outline"
          size="lg"
          className="px-3"
          disabled={!query.trim() || status === "loading"}
        >
          <Search aria-hidden="true" />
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
      <CollectionScannerPrintingResults
        results={results}
        printingName={printingName}
        current={current}
        loading={status === "loading"}
        onChoose={onChoose}
        onChangePrintingName={setPrintingName}
      />
    </div>
  );
}
