import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { CardPrintingPicker } from "@/components/editor/CardPrintingPicker";
import { Button } from "@/components/ui/button";
import type { ScryfallCard } from "@/types/scryfall";
import { paperPrinting } from "./collectionScannerResolve";

export function CollectionScannerPrintingResults({
  results,
  printingName,
  current,
  loading,
  onChoose,
  onChangePrintingName,
}: {
  results: ScryfallCard[] | null;
  printingName: string;
  current?: ScryfallCard;
  loading: boolean;
  onChoose: (card: ScryfallCard) => void;
  onChangePrintingName: (name: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (results?.length) heading.current?.focus();
  }, [printingName, results]);
  const currentPrinting = current?.name === printingName ? current : undefined;
  if (!printingName && !results?.length) return null;

  return (
    <section className="grid min-w-0 gap-2">
      <h4 ref={heading} tabIndex={-1} className="text-ui-body font-semibold">
        {printingName ? "Choose a printing" : "Search results"}
      </h4>
      {printingName ? (
        <>
          <p className="text-ui-meta text-muted-foreground">
            {currentPrinting
              ? `Current: ${currentPrinting.set_name} · ${currentPrinting.set.toUpperCase()} #${currentPrinting.collector_number}`
              : printingName}
          </p>
          {!!results?.length && (
            <Button
              variant="ghost"
              size="sm"
              className="justify-self-start"
              onClick={() => onChangePrintingName("")}
            >
              <ArrowLeft aria-hidden="true" /> Back to search results
            </Button>
          )}
          <CardPrintingPicker
            cardName={printingName}
            printing={
              currentPrinting && {
                setCode: currentPrinting.set,
                cardNumber: currentPrinting.collector_number,
              }
            }
            filterPrint={paperPrinting}
            disabled={loading}
            onSelect={onChoose}
          />
        </>
      ) : (
        <ul className="divide-y">
          {results?.map((card) => (
            <li key={card.id} className="flex flex-wrap items-center gap-2 py-2">
              <Button
                variant="ghost"
                className="flex min-w-0 flex-[1_0_min(100%,14rem)] flex-col items-start gap-0.5 whitespace-normal text-left"
                onClick={() => onChoose(card)}
              >
                <span className="font-semibold wrap-anywhere">{card.name}</span>
                <span className="text-ui-meta text-muted-foreground wrap-anywhere">
                  {card.set_name} · {card.set.toUpperCase()} #{card.collector_number}
                </span>
              </Button>
              <Button variant="outline" size="sm" onClick={() => onChangePrintingName(card.name)}>
                Other printings
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
