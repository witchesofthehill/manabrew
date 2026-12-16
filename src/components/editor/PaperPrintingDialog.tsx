import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { PaperZone } from "@/api/hubTypes";
import { PaperCardAssignmentPanel } from "@/components/collection/PaperCardAssignmentPanel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsDesktop } from "@/hooks/useBreakpoints";
import { parseCollectionCardKey } from "@/lib/collection";
import { ROUTES } from "@/lib/constants";
import { printingCaption } from "@/lib/paperDecks";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { cn } from "@/lib/utils";
import { useCollectionStore } from "@/stores/useCollectionStore";
import { useCard } from "@/stores/useScryfallStore";
import { CardThumbnail } from "./deckEditor.primitives";
import { printingLocations, usePaperDeck } from "./usePaperDeck";

function PrintingArt({ cardKey }: { cardKey: string }) {
  const { name, setCode, collectorNumber, foil } = parseCollectionCardKey(cardKey);
  const info = useCard({ name, setCode, collectorNumber })?.info;
  if (!info || !setCode || !collectorNumber) return null;
  const card = scryfallToDeckCard(info);
  card.identity.foil = foil ?? false;
  return (
    <div className="w-12 shrink-0">
      <CardThumbnail card={card} imageSize="small" loading="lazy" />
    </div>
  );
}

export function PaperPrintingDialog({
  name,
  zone,
  onClose,
}: {
  name: string;
  zone?: PaperZone;
  onClose: () => void;
}) {
  const paper = usePaperDeck();
  const desktop = useIsDesktop();
  const quantities = useCollectionStore((state) => state.quantities);
  const keys = useMemo(() => {
    const normalized = name.trim().toLowerCase();
    return Object.keys(quantities).filter((key) => parseCollectionCardKey(key).name === normalized);
  }, [name, quantities]);
  const [selected, setSelected] = useState<string>();
  const cardKey =
    selected && quantities[selected] ? selected : keys.length === 1 ? keys[0] : undefined;
  const description = paper.deckId
    ? "Choose a physical printing. This does not change the deck list or artwork."
    : "These are your physical copies. Turn on Paper deck to assign them to this deck.";
  const content = (
    <div className="space-y-3">
      {!keys.length && <p>No copies in your collection.</p>}
      <div className="divide-y">
        {keys.map((key) => {
          const details = (
            <>
              <PrintingArt cardKey={key} />
              <span className="min-w-0 break-words">
                <span className="block font-semibold">{printingCaption(key)}</span>
                <span className="text-ui-meta text-muted-foreground">
                  {quantities[key]} owned · {printingLocations(paper, key, quantities[key])}
                </span>
              </span>
            </>
          );
          return paper.deckId ? (
            <button
              type="button"
              key={key}
              aria-pressed={key === cardKey}
              className={cn(
                "flex min-h-11 w-full items-center gap-3 rounded-md p-2 text-left text-ui-label focus-visible:ring-2 focus-visible:ring-ring",
                key === cardKey ? "bg-selection" : "hover:bg-muted",
              )}
              onClick={() => setSelected(key)}
            >
              {details}
            </button>
          ) : (
            <div key={key} className="flex items-center gap-3 py-2 text-ui-label">
              {details}
            </div>
          );
        })}
      </div>
      {paper.deckId && cardKey && (
        <PaperCardAssignmentPanel
          key={cardKey}
          cardKey={cardKey}
          targetDeckId={paper.deckId}
          targetZone={zone}
          onClose={onClose}
        />
      )}
      <Link
        className="inline-flex min-h-11 items-center text-ui-label text-primary underline"
        to={`${ROUTES.MY_COLLECTION}?q=${encodeURIComponent(name)}`}
      >
        View in My Collection
      </Link>
    </div>
  );
  return desktop ? (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  ) : (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="bottom" className="space-y-3">
        <SheetHeader>
          <SheetTitle>{name}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {content}
      </SheetContent>
    </Sheet>
  );
}
