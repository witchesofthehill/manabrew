import { ChevronRight, ScanLine } from "lucide-react";
import { ScryfallImg } from "@/components/ScryfallImg";
import { Button } from "@/components/ui/button";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import type { PrintingReview } from "./collectionScannerResolve";

export type ScannerEntry =
  | { id: number; card: ScryfallCard; quantity: number; foil: boolean }
  | { id: number; review: PrintingReview };

export function CollectionScannerCard({
  entry,
  disabled,
  onInspect,
}: {
  entry: ScannerEntry;
  disabled?: boolean;
  onInspect: () => void;
}) {
  const card = "card" in entry ? entry.card : entry.review.footerPrinting;
  const name = card?.name ?? ("review" in entry ? entry.review.candidates[0]?.name : undefined);
  const src = card && chooseImageUrisForCard(card, { frontOnly: true })?.small;
  return (
    <Button
      variant="ghost"
      className="h-auto w-full justify-start gap-3 px-2 text-left whitespace-normal"
      disabled={disabled}
      onClick={onInspect}
    >
      <span className="grid aspect-[63/88] w-9 shrink-0 place-items-center overflow-hidden rounded bg-muted text-muted-foreground">
        {src ? (
          <ScryfallImg src={src} alt="" loading="lazy" className="size-full object-contain" />
        ) : (
          <ScanLine />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-tight break-words">
          {name ?? `Scan ${entry.id}`}
        </span>
        <span className="block text-ui-meta text-muted-foreground">
          {"card" in entry
            ? `${entry.card.set.toUpperCase()} #${entry.card.collector_number}${entry.foil ? ", foil" : ""}${entry.quantity > 1 ? `, ${entry.quantity} copies` : ""}`
            : "Check printing"}
        </span>
      </span>
      <ChevronRight className="text-muted-foreground" aria-hidden="true" />
    </Button>
  );
}
