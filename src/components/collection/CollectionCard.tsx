import { useMemo, type PointerEvent } from "react";
import { ImageIcon, Pencil } from "lucide-react";
import { CardThumbnail } from "@/components/editor/deckEditor.primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COLLECTION_CONDITIONS, type CollectionCondition } from "@/lib/collection";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { cn } from "@/lib/utils";
import type { DeckCard } from "@/protocol/deck";
import { chooseImageUrisForCard, useCard } from "@/stores/useScryfallStore";
interface CollectionCardProps {
  name: string;
  setCode?: string;
  collectorNumber?: string;
  foil?: boolean;
  condition?: CollectionCondition;
  quantity: number;
  view: "text" | "grid";
  cardWidth: number;
  readOnly?: boolean;
  canEditDetails: boolean;
  onEdit: (trigger: HTMLButtonElement) => void;
  onQuantityChange: (quantity: number) => void;
  onHover: (card: DeckCard | null, event: PointerEvent<HTMLElement>) => void;
  onLeave?: () => void;
}
export function CollectionCard({
  name,
  setCode,
  collectorNumber,
  foil,
  condition,
  quantity,
  view,
  cardWidth,
  readOnly,
  canEditDetails,
  onEdit,
  onQuantityChange,
  onHover,
  onLeave,
}: CollectionCardProps) {
  const result = useCard({ name, setCode, collectorNumber });
  const info = result?.info;
  const card = useMemo(() => {
    if (!info || !chooseImageUrisForCard(info, { frontOnly: true })) return null;
    const printing = scryfallToDeckCard(info);
    printing.identity.foil = foil ?? false;
    return printing;
  }, [info, foil]);
  const displayName = card?.identity.name ?? name;
  const attributes = [
    foil === undefined ? null : foil ? "Foil" : "Non-foil",
    condition && COLLECTION_CONDITIONS[condition],
  ]
    .filter(Boolean)
    .join(" · ");
  const grid = view === "grid";
  return (
    <article
      className={cn(
        "group/card min-w-0",
        grid
          ? "grid max-w-full shrink-0 content-start gap-2"
          : "flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60 focus-within:bg-muted/40",
      )}
      style={grid ? { width: cardWidth } : undefined}
      onPointerEnter={(event) => event.pointerType !== "touch" && onHover(card, event)}
      onPointerMove={(event) => event.pointerType !== "touch" && onHover(card, event)}
      onPointerLeave={onLeave}
    >
      <div
        className={cn(
          "bg-muted",
          grid
            ? "aspect-[5/7] overflow-hidden rounded-lg"
            : "size-8 shrink-0 overflow-hidden rounded",
          "ring-2 ring-transparent motion-safe:transition-shadow group-hover/card:ring-ring",
        )}
      >
        {card ? (
          <CardThumbnail card={card} loading="lazy" />
        ) : (
          <div className="grid h-full place-items-center text-muted-foreground">
            <ImageIcon aria-hidden="true" className={grid ? "size-7" : "size-4"} />
          </div>
        )}
      </div>
      <div className={cn("min-w-0", !grid && "flex-1")}>
        <div className="truncate text-ui-label font-medium leading-tight" title={displayName}>
          {displayName}
        </div>
        <div className="text-ui-meta leading-tight text-muted-foreground">
          {setCode && collectorNumber && (
            <span className="block truncate" title={`${setCode.toUpperCase()} #${collectorNumber}`}>
              {setCode.toUpperCase()} #{collectorNumber}
            </span>
          )}
          {attributes && <span>{attributes}</span>}
        </div>
      </div>
      <div className={cn("flex shrink-0 items-end gap-1.5", grid && "flex-wrap")}>
        <label className="grid gap-0.5 text-ui-meta text-muted-foreground">
          Owned
          <Input
            type="number"
            min="0"
            className="min-h-8 w-16 px-2 text-right tabular-nums"
            value={quantity}
            aria-label={`Owned copies of ${displayName}`}
            readOnly={readOnly}
            onChange={(event) => onQuantityChange(Number(event.target.value))}
          />
        </label>
        {setCode && collectorNumber && (
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn("h-8 w-8 shrink-0", grid && "ml-auto")}
            title="Edit finish and condition"
            aria-label={`Edit finish and condition for ${displayName}, ${setCode.toUpperCase()} #${collectorNumber}${attributes ? `, ${attributes}` : ""}`}
            disabled={!canEditDetails}
            onClick={(event) => onEdit(event.currentTarget)}
          >
            <Pencil aria-hidden="true" className="size-3.5" />
          </Button>
        )}
      </div>
    </article>
  );
}
