import { ChevronRight, ScanLine } from "lucide-react";
import { ScryfallImg } from "@/components/ScryfallImg";
import { Button } from "@/components/ui/button";
import type { CollectionCondition } from "@/lib/collection";
import { cn } from "@/lib/utils";
import type { ScryfallCard } from "@/types/scryfall";
import type { PrintingReview } from "./collectionScannerResolve";

export type ScannerEntry =
  | {
      id: number;
      card: ScryfallCard;
      quantity: number;
      foil: boolean;
      condition?: CollectionCondition;
    }
  | { id: number; review: PrintingReview; checking?: boolean };

export function CollectionScannerCard({
  name,
  details,
  src,
  needsReview,
  previewed,
  disabled,
  onSelect,
}: {
  name: string;
  details: string;
  src?: string;
  needsReview?: boolean;
  previewed?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      variant={previewed ? "selected" : "ghost"}
      aria-current={previewed || undefined}
      className={cn(
        "h-auto w-full justify-start gap-3 px-2 text-left whitespace-normal",
        !previewed && "border border-transparent",
      )}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="grid aspect-[63/88] w-16 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
        {src ? (
          <ScryfallImg src={src} alt="" loading="lazy" className="size-full object-contain" />
        ) : (
          <ScanLine aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-tight wrap-anywhere">{name}</span>
        <span
          className={cn(
            "mt-1 text-ui-meta",
            needsReview
              ? "inline-flex rounded bg-muted px-1.5 py-0.5 text-foreground"
              : cn("block", !previewed && "text-muted-foreground"),
          )}
        >
          {details}
        </span>
      </span>
      <ChevronRight className={cn(!previewed && "text-muted-foreground")} aria-hidden="true" />
    </Button>
  );
}
