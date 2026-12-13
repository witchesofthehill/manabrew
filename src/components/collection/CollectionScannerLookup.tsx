import { useEffect, useRef, useState } from "react";
import { CardSearch } from "@/components/editor/CardSearch";
import { ScryfallSyntaxCheatSheet } from "@/components/editor/ScryfallSyntaxCheatSheet";
import { ScryfallSearchHelpContext } from "@/components/editor/scryfallSearchHelpContext";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ScannerCandidate } from "@/lib/collectionScanner.types";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import { CollectionScannerCard } from "./CollectionScannerCard";
import { printingSearchQuery } from "./collectionScannerEvidence";
import { fetchScanCandidate, type PrintingReview } from "./collectionScannerResolve";

interface LookupProps {
  review?: PrintingReview;
  current?: ScryfallCard;
  onChoose: (card: ScryfallCard) => void;
}

export function CollectionScannerLookup({ review, current, onChoose }: LookupProps) {
  const footer = review?.footerPrinting;
  const code = review?.footerCode;
  const initialQuery =
    code && !footer
      ? `${code.set.toUpperCase()} #${code.collectorNumber.replace(/^0+(?=\d)/, "")}`
      : current
        ? `s:${current.set} cn:"${current.collector_number}"`
        : "";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showHelp, setShowHelp] = useState(false);
  const helpTrigger = useRef<HTMLElement | null>(null);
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

  function choosePrinting(card: ScryfallCard) {
    request.current++;
    onChoose(card);
  }

  async function chooseCandidate(candidate: ScannerCandidate) {
    const preview = previews.get(candidate.id);
    if (preview) {
      choosePrinting(preview);
      return;
    }
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const card = await fetchScanCandidate(candidate);
      if (request.current === id) {
        setLoading(false);
        choosePrinting(card);
      }
    } catch (error) {
      if (request.current === id) {
        setError(
          "Couldn't load the suggested printing. Try it again or search by card name." +
            (error instanceof Error ? ` ${error.message}` : ""),
        );
        setLoading(false);
      }
    }
  }

  const candidates = review?.candidates.filter((candidate) => candidate.id !== footer?.id);
  const footerImage = footer && chooseImageUrisForCard(footer, { frontOnly: true })?.small;
  const hasSuggestions = Boolean(footer || candidates?.length);
  return (
    <div className="min-h-0 flex-1">
      <ScryfallSearchHelpContext.Provider
        value={() => {
          helpTrigger.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setShowHelp(true);
        }}
      >
        <CardSearch
          printingSelection={{
            initialQuery,
            normalizeQuery: printingSearchQuery,
            label: current || review ? "Use printing" : "Add to scans",
            onSelect: choosePrinting,
          }}
        >
          {(code || hasSuggestions) && (
            <div className="mb-4 grid gap-3">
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
                        disabled={loading}
                        onSelect={() => choosePrinting(footer)}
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
                          disabled={loading}
                          onSelect={() => void chooseCandidate(candidate)}
                        />
                      );
                    })}
                  </div>
                </section>
              )}
              {loading && (
                <p role="status" className="text-ui-meta">
                  Looking up printing…
                </p>
              )}
              {error && (
                <p role="alert" className="text-ui-meta text-destructive">
                  {error}
                </p>
              )}
            </div>
          )}
        </CardSearch>
      </ScryfallSearchHelpContext.Provider>
      <Dialog open={showHelp} onOpenChange={setShowHelp}>
        <DialogContent
          data-modal-panel=""
          aria-describedby={undefined}
          className="flex max-w-xl flex-col gap-0 overflow-hidden p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            helpTrigger.current?.focus({ preventScroll: true });
          }}
        >
          <DialogTitle className="border-b px-4 py-3 pr-14">Scryfall syntax</DialogTitle>
          <ScryfallSyntaxCheatSheet />
        </DialogContent>
      </Dialog>
    </div>
  );
}
