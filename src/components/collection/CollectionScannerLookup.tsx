import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getCardBySetAndNumber } from "@/api/scryfall";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { paperPrinting } from "@/lib/collection";
import type { ScannerCandidate } from "@/lib/collectionScanner.types";
import { chooseImageUrisForCard, useScryfallStore } from "@/stores/useScryfallStore";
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
  const [sort, setSort] = useState("name");
  const [search, setSearch] = useState({ text: "", page: 0, hasMore: false });
  const [printingName, setPrintingName] = useState(current?.name ?? "");
  const [status, setStatus] = useState<"idle" | "loading" | "loading-more" | "error">("idle");
  const [error, setError] = useState("");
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

  async function findPrintings(text = query.trim(), order = sort, page = 1) {
    if (!text || (page > 1 && (status === "loading" || status === "loading-more"))) return;
    const id = ++request.current;
    setStatus(page === 1 ? "loading" : "loading-more");
    setError("");
    if (page === 1) {
      setPrintingName("");
      setResults(null);
      setSearch({ text, page: 0, hasMore: false });
    }
    const code = parsePrintingCode(text);
    try {
      const response = code
        ? { data: [await getCardBySetAndNumber(code.set, code.collectorNumber)], has_more: false }
        : await useScryfallStore
            .getState()
            .searchCards(`(${text}) game:paper -is:digital`, page, order, undefined, text, true);
      if (request.current !== id) return;
      const cards = response.data.filter(paperPrinting);
      setResults((previous) => (page === 1 ? cards : [...(previous ?? []), ...cards]));
      setSearch({ text, page, hasMore: response.has_more });
      setStatus("idle");
    } catch (error) {
      if (request.current !== id) return;
      const message =
        page > 1
          ? "Couldn't load more printings. Current results are kept. Try Load more again."
          : code
            ? "Couldn't look up that printing. Check the set and number or search by card name."
            : "Couldn't search for paper printings. Check your search and try again.";
      setError(error instanceof Error ? `${message} ${error.message}` : message);
      setStatus("error");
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
    setError("");
    try {
      const card = await fetchScanCandidate(candidate);
      if (request.current === id) {
        setStatus("idle");
        onChoose(card);
      }
    } catch (error) {
      if (request.current === id) {
        setError(
          "Couldn't load the suggested printing. Try it again or search by card name." +
            (error instanceof Error ? ` ${error.message}` : ""),
        );
        setStatus("error");
      }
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
        <AppSelect
          prefix="Sort"
          value={sort}
          onValueChange={(value) => {
            setSort(value);
            if (search.text && !parsePrintingCode(search.text))
              void findPrintings(search.text, value);
          }}
        >
          <AppSelectOption value="name">Name</AppSelectOption>
          <AppSelectOption value="released">Release date</AppSelectOption>
          <AppSelectOption value="set">Set and number</AppSelectOption>
        </AppSelect>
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
      {(status === "loading" || status === "loading-more") && (
        <p role="status" className="text-ui-meta">
          {status === "loading-more" ? "Loading more printings…" : "Looking up printings…"}
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="text-ui-meta text-destructive">
          {error}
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
        loadingMore={status === "loading-more"}
        hasMore={search.hasMore}
        onLoadMore={() => void findPrintings(search.text, sort, search.page + 1)}
        onChoose={onChoose}
        onChangePrintingName={setPrintingName}
      />
    </div>
  );
}
