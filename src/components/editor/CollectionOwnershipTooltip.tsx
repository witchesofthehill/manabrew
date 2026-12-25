import { useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ExternalLink, Layers3 } from "lucide-react";
import { toast } from "sonner";
import type { PaperZone } from "@/api/hubTypes";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ROUTES } from "@/lib/constants";
import {
  COLLECTION_CONDITIONS,
  collectionCardKey,
  type DeckOwnershipSummary,
} from "@/lib/collection";
import { deckCardToPreviewDto } from "@/lib/scryfall.utils";
import { paperCardCoverage, paperZoneLabels, printingCaption } from "@/lib/paperDecks";
import { cn } from "@/lib/utils";
import type { DeckCard } from "@/protocol/deck";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";
import { useDeckStore } from "@/stores/useDeckStore";
import {
  assignmentLocation,
  PaperDeckContext,
  printingLocations,
  useCollectionPrinting,
  usePaperDeck,
} from "./usePaperDeck";
import {
  useCardCollectionOwnership,
  useCardCollectionPrintings,
  useDeckCardOwnership,
} from "./useCardCollectionOwnership";

export function CollectionOwnershipTooltip({
  card,
  surface,
  className,
}: {
  card: DeckCard;
  surface: "visual" | "text";
  className?: string;
}) {
  const ownership = useCardCollectionOwnership(card);
  const summary = useDeckCardOwnership(card);
  const paper = useContext(PaperDeckContext);
  const zone = paper?.zones.get(card.identity.id);
  if (ownership === "none" || !summary) return null;
  const tracking = paper?.deckId && zone;
  return (
    <Tooltip delayDuration={180}>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            "z-40 flex touch:min-h-11 touch:min-w-11 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            surface === "visual" ? "absolute left-7 top-1 h-5 min-w-5" : "h-5 w-8",
            !tracking && ownership === "exact"
              ? "bg-legality-legal text-primary-foreground"
              : "bg-primary text-primary-foreground",
            className,
          )}
          aria-label={
            tracking
              ? `Manage paper copies of ${card.identity.name}`
              : ownership === "exact"
                ? `Exact printing of ${card.identity.name} owned`
                : `Another printing of ${card.identity.name} owned`
          }
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (zone) paper?.openCard(card.identity.name, zone);
          }}
        >
          {!tracking && ownership === "exact" ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <Layers3 className="h-3.5 w-3.5" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        className="w-80 max-w-[calc(100vw-2rem)] max-h-[70dvh] overflow-y-auto space-y-3 rounded-xl bg-popover p-4 text-popover-foreground shadow-xl"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {paper?.deckId && zone ? (
          <PaperCopies card={card} deckId={paper.deckId} zone={zone} />
        ) : (
          <OwnedCopies card={card} summary={summary} ownership={ownership} zone={zone} />
        )}
        <Link
          to={`${ROUTES.MY_COLLECTION}?q=${encodeURIComponent(card.identity.name)}`}
          className="flex touch:min-h-11 touch:min-w-11 items-center justify-center gap-1.5 rounded-md bg-muted/60 px-2 py-1.5 text-ui-label font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          View in My Collection <ExternalLink className="h-3 w-3" />
        </Link>
      </TooltipContent>
    </Tooltip>
  );
}

function PrintingPreview({
  card,
  cardKey,
  children,
  className,
}: {
  card: DeckCard;
  cardKey?: string;
  children: ReactNode;
  className?: string;
}) {
  const {
    preview: { getSnapshot, handleMouseEnter, handleMouseLeave },
  } = usePaperDeck();
  const [hovered, setHovered] = useState(false);
  const printing = useCollectionPrinting(hovered ? cardKey : undefined);
  const target = cardKey ? printing : card;
  useEffect(() => {
    if (!hovered || !target) return;
    const dto = deckCardToPreviewDto(target);
    const previous = getSnapshot().card;
    handleMouseEnter(dto);
    return () => {
      if (getSnapshot().card !== dto) return;
      if (previous && previous !== dto) handleMouseEnter(previous);
      handleMouseLeave();
    };
  }, [getSnapshot, handleMouseEnter, handleMouseLeave, hovered, target]);
  return (
    <div
      className={cn(
        "rounded-md",
        hovered && "bg-primary/10 ring-1 ring-inset ring-primary/60",
        className,
      )}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch" && !event.buttons) setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setHovered(false);
      }}
    >
      {children}
    </div>
  );
}

function OwnedCopies({
  card,
  summary,
  ownership,
  zone,
}: {
  card: DeckCard;
  summary: DeckOwnershipSummary;
  ownership: "exact" | "other";
  zone?: PaperZone;
}) {
  const paper = usePaperDeck();
  const printings = useCardCollectionPrintings(card);
  const { name, setCode, cardNumber, foil } = card.identity;
  const requested = collectionCardKey(name, setCode, cardNumber, foil ?? false);
  return (
    <>
      <div className="flex items-center gap-2">
        {ownership === "exact" ? (
          <CheckCircle2 className="h-4 w-4 text-legality-legal" />
        ) : (
          <Layers3 className="h-4 w-4 text-primary" />
        )}
        <div className="min-w-0">
          <p className="text-ui-label font-semibold">Collection tracker</p>
          <p className="text-ui-meta text-muted-foreground">
            {ownership === "exact" ? `Exact printing owned` : `Owned in another printing`}
          </p>
        </div>
        <span className="ml-auto font-mono text-ui-meta tabular-nums">
          {Math.min(summary.owned, summary.required)}/{summary.required}
        </span>
      </div>

      <div className="space-y-1.5">
        <p className="text-ui-label font-semibold uppercase tracking-wider text-muted-foreground">
          Needed for deck
        </p>
        <PrintingPreview card={card}>
          <PrintingRow
            quantity={summary.required}
            label={printingLabel(setCode, cardNumber, foil)}
            exact
          />
        </PrintingPreview>
      </div>

      <div className="space-y-1.5">
        <p className="text-ui-label font-semibold uppercase tracking-wider text-muted-foreground">
          Found in collection
        </p>
        {printings.map((printing) => {
          const stockKey = collectionCardKey(
            name,
            printing.setCode,
            printing.collectorNumber,
            printing.foil,
            printing.condition,
          );
          const key = collectionCardKey(
            name,
            printing.setCode,
            printing.collectorNumber,
            printing.foil ?? false,
          );
          return (
            <PrintingPreview key={stockKey} card={card} cardKey={stockKey}>
              <PrintingRow
                quantity={printing.quantity}
                label={
                  zone
                    ? printingCaption(stockKey)
                    : printingLabel(printing.setCode, printing.collectorNumber, printing.foil) +
                      (printing.condition ? ` · ${COLLECTION_CONDITIONS[printing.condition]}` : "")
                }
                exact={requested === key && (!zone || printing.foil !== undefined)}
              />
              {zone && (
                <p className="px-2 text-ui-meta text-muted-foreground">
                  {printingLocations(paper, stockKey, printing.quantity)}
                </p>
              )}
            </PrintingPreview>
          );
        })}
      </div>
    </>
  );
}

function PaperCopies({ card, deckId, zone }: { card: DeckCard; deckId: string; zone: PaperZone }) {
  const paper = usePaperDeck();
  const printings = useCardCollectionPrintings(card);
  const deck = useDeckStore((state) => state.currentDeck);
  const ready = useCollectionStore(paperReady);
  const saving = useCollectionStore((state) => state.replacing);
  const version = useCollectionStore((state) => state.version);
  const { required, assigned, requested, copies } = paperCardCoverage(
    deck,
    paper.locations,
    deckId,
    zone,
    card,
    printings,
  );
  const { name } = card.identity;
  const needsCopies = assigned < required;
  const showRequest = copies.some((copy) => !copy.exact);
  const hasUnassignedCopies = copies.some((copy) => copy.unassigned > 0);

  async function assign(cardKey: string, quantity: number) {
    try {
      await useCollectionStore
        .getState()
        .saveAssignments([{ cardKey, deckId, zone, quantity }], version);
      toast.success(`Assigned 1 copy of ${name} to ${paperZoneLabels[zone]}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not assign this copy.");
    }
  }

  return (
    <>
      <div className="space-y-1">
        <p className="text-ui-body font-semibold">{name}</p>
        <p className="flex items-center gap-1.5 text-ui-label tabular-nums" aria-live="polite">
          {assigned === required && (
            <CheckCircle2 className="size-4 shrink-0 text-legality-legal" aria-hidden="true" />
          )}
          {paperZoneLabels[zone]} · {assigned} of {required} assigned
        </p>
        {showRequest && (
          <PrintingPreview card={card} className="-mx-2 px-2 py-1">
            <p className="text-ui-meta text-muted-foreground">
              Deck printing: {printingCaption(requested)}
            </p>
          </PrintingPreview>
        )}
      </div>
      <div className="divide-y border-y">
        {copies.map(({ cardKey, exact, held, owned, unassigned, current }) => {
          const caption = printingCaption(cardKey);
          return (
            <PrintingPreview
              key={cardKey}
              card={card}
              cardKey={cardKey}
              className="space-y-2 px-2 py-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-ui-label font-medium">{caption}</span>
                <span className="text-ui-meta text-muted-foreground">
                  {exact ? "Exact match" : "Other printing"}
                </span>
              </div>
              <div className="space-y-0.5 text-ui-meta tabular-nums text-muted-foreground">
                <p>
                  <span className="font-medium text-foreground">{unassigned} unassigned</span> ·{" "}
                  {owned} owned
                </p>
                {held.map((row) => (
                  <p key={`${row.deckId}:${row.zone}`}>{assignmentLocation(paper, row)}</p>
                ))}
              </div>
              {needsCopies && unassigned > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full whitespace-normal"
                  disabled={!ready}
                  aria-label={`Assign to this deck: 1 copy of ${name}, ${caption}, ${paperZoneLabels[zone]}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    void assign(cardKey, current + 1);
                  }}
                >
                  {saving ? "Saving…" : "Assign to this deck"}
                </Button>
              )}
            </PrintingPreview>
          );
        })}
      </div>
      {needsCopies && hasUnassignedCopies && !ready && !saving && (
        <p className="text-ui-meta text-muted-foreground">Sync your collection to assign copies.</p>
      )}
    </>
  );
}

function PrintingRow({
  quantity,
  label,
  exact,
}: {
  quantity: number;
  label: string;
  exact: boolean;
}) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted/25 px-2 py-1.5">
      <span className="min-w-5 shrink-0 text-right font-mono text-ui-meta tabular-nums">
        {quantity}
      </span>
      <span className="min-w-0 flex-1 break-words text-ui-meta">{label}</span>
      <span className={cn("text-ui-meta", exact ? "text-legality-legal" : "text-muted-foreground")}>
        {exact ? `exact` : `other`}
      </span>
    </div>
  );
}
function printingLabel(setCode?: string, collectorNumber?: string, foil?: boolean): string {
  if (!setCode || !collectorNumber) return `Unspecified printing`;
  return `${setCode.toUpperCase()} #${collectorNumber} · ${foil ? `foil` : `nonfoil`}`;
}
