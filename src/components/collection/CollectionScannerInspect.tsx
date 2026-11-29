import { ArrowLeft, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CardPreview } from "@/components/game/CardPreview";
import { Button } from "@/components/ui/button";
import { deckCardToPreviewDto, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import type { ScannerEntry } from "./CollectionScannerCard";
import { CollectionScannerLookup } from "./CollectionScannerLookup";

type ScannedPrinting = Extract<ScannerEntry, { card: ScryfallCard }>;
type ScanEdit = Partial<Pick<ScannedPrinting, "quantity" | "foil">>;

export function CollectionScannerInspect({
  entry,
  onChoose,
  onEdit,
  onRemove,
  onBack,
}: {
  entry: ScannerEntry | "manual";
  onChoose: (card: ScryfallCard) => void;
  onEdit: (id: number, edit: ScanEdit) => void;
  onRemove: (id: number) => void;
  onBack: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [previewSlot, setPreviewSlot] = useState<HTMLDivElement | null>(null);
  const [backPrintingId, setBackPrintingId] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const row = entry !== "manual" && "card" in entry ? entry : undefined;
  const review = entry !== "manual" && "review" in entry ? entry.review : undefined;
  const lookingUp = !row || changing;
  const printing = row?.card;
  const preview = useMemo(
    () =>
      printing && chooseImageUrisForCard(printing, { frontOnly: true })
        ? deckCardToPreviewDto(scryfallToDeckCard(printing))
        : null,
    [printing],
  );

  return (
    <div className="grid min-w-0 gap-3">
      <Button
        variant="ghost"
        size="sm"
        className="justify-self-start"
        onClick={() => {
          if (changing) {
            setChanging(false);
            title.current?.focus();
          } else {
            onBack();
          }
        }}
      >
        <ArrowLeft aria-hidden="true" /> {changing ? "Back to card" : "Back to scans"}
      </Button>
      <h3 ref={title} tabIndex={-1} className="text-lg leading-tight font-semibold">
        {entry === "manual"
          ? "Find a card"
          : lookingUp
            ? row
              ? "Change printing"
              : "Check printing"
            : row.card.name}
      </h3>
      {lookingUp ? (
        <CollectionScannerLookup
          review={review}
          current={row?.card}
          onChoose={(card) => {
            onChoose(card);
            setChanging(false);
            title.current?.focus();
          }}
        />
      ) : (
        <div className="flex flex-wrap items-start gap-3">
          {preview && (
            <div ref={setPreviewSlot} className="aspect-[5/7] w-48 max-w-full shrink-0">
              {previewSlot && (
                <CardPreview
                  card={preview}
                  mouseX={0}
                  mouseY={0}
                  placement="pinned"
                  slot={previewSlot}
                  imageSize="normal"
                  showBackFace={backPrintingId === preview.id}
                  onFlip={() =>
                    setBackPrintingId((id) => (id === preview.id ? undefined : preview.id))
                  }
                />
              )}
            </div>
          )}
          <div className="grid min-w-32 flex-1 justify-items-start gap-3">
            <div>
              <p className="text-ui-label font-semibold">{row.card.set_name}</p>
              <p className="text-ui-meta text-muted-foreground">
                {row.card.set.toUpperCase()} #{row.card.collector_number}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setChanging(true);
                title.current?.focus();
              }}
            >
              Change printing
            </Button>
            <div className="grid gap-1">
              <p className="text-ui-meta text-muted-foreground">Quantity</p>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Decrease quantity"
                  disabled={row.quantity <= 1}
                  onClick={() => onEdit(row.id, { quantity: row.quantity - 1 })}
                >
                  <Minus />
                </Button>
                <span className="min-w-6 text-center tabular-nums" aria-live="polite">
                  {row.quantity}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Increase quantity"
                  disabled={row.quantity >= 9999}
                  onClick={() => onEdit(row.id, { quantity: row.quantity + 1 })}
                >
                  <Plus />
                </Button>
              </div>
            </div>
            {row.card.foil && row.card.nonfoil ? (
              <Button
                variant={row.foil ? "selected" : "outline"}
                size="sm"
                aria-pressed={row.foil}
                onClick={() => onEdit(row.id, { foil: !row.foil })}
              >
                Foil
              </Button>
            ) : (
              <p className="text-ui-meta text-muted-foreground">{row.foil ? "Foil" : "Nonfoil"}</p>
            )}
          </div>
        </div>
      )}
      {entry !== "manual" && (
        <Button
          variant="ghost"
          className="justify-self-start text-destructive"
          onClick={() => onRemove(entry.id)}
        >
          Remove scan
        </Button>
      )}
    </div>
  );
}
