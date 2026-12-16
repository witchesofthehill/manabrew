import { useMemo, type PointerEvent } from "react";
import { ImageIcon } from "lucide-react";
import { CardThumbnail } from "@/components/editor/deckEditor.primitives";
import { Button } from "@/components/ui/button";
import { useLongPressPreview } from "@/hooks/useLongPressPreview";
import { COLLECTION_CONDITIONS, type CollectionCondition } from "@/lib/collection";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { cn } from "@/lib/utils";
import type { DeckCard } from "@/protocol/deck";
import { chooseImageUrisForCard, useCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
interface CollectionCardProps {
  name: string;
  setCode?: string;
  collectorNumber?: string;
  foil?: boolean;
  condition?: CollectionCondition;
  quantity: number;
  assigned: number;
  locations: string;
  needsReview: boolean;
  paperReady: boolean;
  view: "list" | "grid";
  cardWidth: number;
  editorId?: string;
  saving: boolean;
  onInspect: (card: ScryfallCard) => void;
  onPreview?: (card: DeckCard, anchor: DOMRect) => void;
  onCancelPreview: () => void;
  onEdit: (trigger: HTMLButtonElement, mode?: "paper") => void;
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
  assigned,
  locations,
  needsReview,
  paperReady,
  view,
  cardWidth,
  editorId,
  saving,
  onInspect,
  onPreview,
  onCancelPreview,
  onEdit,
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
  const longPress = useLongPressPreview({
    resolve: (event) =>
      card && onPreview ? { item: card, anchor: event.currentTarget as HTMLElement } : null,
    show: (item, anchor) => onPreview?.(item, anchor),
    hide: onCancelPreview,
    hideOnRelease: false,
  });
  const displayName = card?.identity.name ?? name;
  const printing = setCode && collectorNumber ? `${setCode.toUpperCase()} #${collectorNumber}` : "";
  const finish = foil ? "Foil" : foil === undefined && printing ? "Finish unset" : "";
  const caption = [printing, finish, condition?.toUpperCase()].filter(Boolean).join(" · ");
  const details = [
    printing,
    foil === false ? "Non-foil" : finish,
    condition && COLLECTION_CONDITIONS[condition],
  ]
    .filter(Boolean)
    .join(" · ");
  const grid = view === "grid";
  return (
    <article
      className={cn(
        "relative min-w-0",
        grid
          ? "w-full justify-self-center sm:justify-self-start"
          : "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0 rounded-md px-2 py-1.5",
        !grid && (editorId ? "bg-selection" : "hover:bg-muted focus-within:bg-muted"),
      )}
      style={grid ? { maxWidth: cardWidth } : undefined}
      onPointerMove={(event) => {
        if (
          event.pointerType !== "touch" &&
          !(event.target as Element).closest("[data-collection-count]")
        ) {
          onHover(card, event);
        }
      }}
      onPointerLeave={onLeave}
    >
      <button
        {...longPress}
        type="button"
        aria-haspopup="dialog"
        aria-label={`Inspect ${displayName}${details ? `, ${details}` : ""}`}
        disabled={!info}
        onClick={() => info && onInspect(info)}
        className={cn(
          "min-w-0 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          onPreview && "touch:select-none touch:[-webkit-touch-callout:none]",
          grid ? "grid w-full gap-1.5" : "col-start-1 row-start-1 flex min-h-11 items-center gap-3",
        )}
      >
        <span
          className={cn(
            "block aspect-[5/7] overflow-hidden bg-muted",
            grid
              ? cn(
                  "rounded-lg ring-2 motion-safe:transition-shadow",
                  editorId ? "ring-selection-border" : "ring-transparent hover:ring-ring",
                )
              : "w-10 shrink-0 rounded",
          )}
        >
          {card ? (
            <CardThumbnail card={card} loading="lazy" />
          ) : (
            <span className="grid h-full place-items-center text-muted-foreground">
              <ImageIcon aria-hidden="true" className={grid ? "size-7" : "size-4"} />
            </span>
          )}
        </span>
        <span className={cn("min-w-0", !grid && "flex-1")}>
          <span
            className="block truncate text-ui-label font-medium leading-tight"
            title={displayName}
          >
            {displayName}
          </span>
          {caption && (
            <span
              className="block truncate text-ui-meta leading-tight text-muted-foreground"
              title={details}
            >
              {caption}
            </span>
          )}
        </span>
      </button>
      <Button
        variant="ghost"
        size="xs"
        className={cn(
          "min-w-0 touch:min-h-11 touch:min-w-11 justify-start px-0 text-left text-ui-meta font-normal text-muted-foreground",
          grid ? "mt-1 w-full" : "col-start-1 row-start-2 ml-13 w-fit max-w-[calc(100%-3.25rem)]",
        )}
        title={
          paperReady
            ? `${quantity - assigned} available · ${assigned} in decks${locations ? ` · ${locations}` : ""}`
            : "Sync your collection to manage paper decks"
        }
        aria-label={`Manage paper decks for ${displayName}`}
        data-collection-count=""
        disabled={saving}
        onPointerEnter={onLeave}
        onClick={(event) => onEdit(event.currentTarget, "paper")}
      >
        <span className="truncate">
          {!paperReady
            ? "Paper decks · Sync required"
            : needsReview
              ? `Needs review · ${locations}`
              : `${quantity - assigned} available${assigned ? ` · ${locations}` : ""}`}
        </span>
      </Button>
      <Button
        variant={editorId ? "selected" : "ghost"}
        size="xs"
        className={cn(
          "shrink-0 px-1.5 font-semibold tabular-nums",
          grid
            ? "absolute right-1 top-1 min-w-8"
            : "col-start-2 row-start-1 row-span-2 min-w-10 touch:min-h-11 touch:min-w-11",
          editorId ? "border-0 shadow-none" : "bg-card text-card-foreground",
        )}
        data-collection-count=""
        aria-label={`${displayName}${details ? `, ${details}` : ""}: edit ${quantity} ${quantity === 1 ? "copy" : "copies"}`}
        aria-expanded={!!editorId}
        aria-controls={editorId}
        disabled={saving}
        onPointerEnter={onLeave}
        onClick={(event) => onEdit(event.currentTarget)}
      >
        ×{quantity}
      </Button>
    </article>
  );
}
