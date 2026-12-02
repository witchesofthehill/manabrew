import type { MouseEvent } from "react";
import { ImageIcon } from "lucide-react";
import { CardThumbnail } from "@/components/editor/deckEditor.primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COLLECTION_CONDITIONS, type CollectionCondition } from "@/lib/collection";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import type { DeckCard } from "@/protocol/deck";
import { useCard } from "@/stores/useScryfallStore";
interface CollectionCardProps {
  name: string;
  setCode?: string;
  collectorNumber?: string;
  foil?: boolean;
  condition?: CollectionCondition;
  quantity: number;
  view: "text" | "grid";
  readOnly?: boolean;
  canEditDetails: boolean;
  onEdit: (trigger: HTMLButtonElement) => void;
  onQuantityChange: (quantity: number) => void;
  onHover: (card: DeckCard, event: MouseEvent) => void;
  onLeave: () => void;
}
export function CollectionCard({
  name,
  setCode,
  collectorNumber,
  foil,
  condition,
  quantity,
  view,
  readOnly,
  canEditDetails,
  onEdit,
  onQuantityChange,
  onHover,
  onLeave,
}: CollectionCardProps) {
  const result = useCard({ name, setCode, collectorNumber });
  const baseCard = result?.info ? scryfallToDeckCard(result.info) : null;
  const card = baseCard
    ? { ...baseCard, identity: { ...baseCard.identity, foil: foil ?? false } }
    : null;
  const displayName = card?.identity.name ?? name;
  const attributes = [
    foil === undefined ? null : foil ? "Foil" : "Non-foil",
    condition && COLLECTION_CONDITIONS[condition],
  ]
    .filter(Boolean)
    .join(" · ");
  const quantityInput = (
    <Input
      type="number"
      min="0"
      className="w-20 shrink-0 text-right font-mono"
      value={quantity}
      aria-label={`Owned copies of ${displayName}`}
      readOnly={readOnly}
      onChange={(event) => onQuantityChange(Number(event.target.value))}
    />
  );
  const editButton = setCode && collectorNumber && (
    <Button
      variant="ghost"
      size="sm"
      className="shrink-0"
      aria-label={`Edit finish and condition for ${displayName}, ${setCode.toUpperCase()} #${collectorNumber}${attributes ? `, ${attributes}` : ""}`}
      disabled={!canEditDetails}
      onClick={(event) => onEdit(event.currentTarget)}
    >
      Edit
    </Button>
  );
  if (view === "text") {
    return (
      <div
        className="flex min-w-0 items-center gap-3 border-b px-4 py-3 last:border-b-0 hover:bg-muted/30"
        onMouseEnter={(event) => card && onHover(card, event)}
        onMouseLeave={onLeave}
      >
        <div className="min-w-0 flex-1">
          <span className="block truncate text-ui-label" title={displayName}>
            {displayName}
          </span>
          <div className="flex flex-wrap gap-x-3 text-ui-meta text-muted-foreground">
            {setCode && collectorNumber && (
              <span className="break-words uppercase">
                {setCode} #{collectorNumber}
              </span>
            )}
            {attributes && <span>{attributes}</span>}
          </div>
        </div>
        {editButton}
        <label className="flex shrink-0 flex-col gap-1 text-ui-meta text-muted-foreground">
          Owned
          {quantityInput}
        </label>
      </div>
    );
  }
  return (
    <article
      className="group min-w-0"
      onMouseEnter={(event) => card && onHover(card, event)}
      onMouseLeave={onLeave}
    >
      <div className="aspect-[5/7] overflow-hidden rounded-lg border border-border/70 bg-muted/40 shadow-sm transition-[border-color,transform] group-hover:-translate-y-0.5 group-hover:border-primary/60">
        {card ? (
          <CardThumbnail card={card} loading="lazy" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground">
            <ImageIcon className="h-8 w-8 opacity-40" />
            <span className="text-ui-meta">Loading {name}…</span>
          </div>
        )}
      </div>
      <div className="mt-2 space-y-2">
        <span className="block min-w-0" title={displayName}>
          <span className="block truncate text-ui-label font-medium">{displayName}</span>
          {setCode && collectorNumber && (
            <span className="block break-words text-ui-meta uppercase text-muted-foreground">
              {setCode} #{collectorNumber}
            </span>
          )}
          {attributes && (
            <span className="block text-ui-meta text-muted-foreground">{attributes}</span>
          )}
        </span>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 text-ui-meta text-muted-foreground">
            Owned
            {quantityInput}
          </label>
          {editButton}
        </div>
      </div>
    </article>
  );
}
