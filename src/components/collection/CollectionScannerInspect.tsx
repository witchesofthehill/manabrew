import { ArrowLeft, ChevronRight, Layers, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CardPreview } from "@/components/game/CardPreview";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { COLLECTION_CONDITIONS, parseCollectionCondition } from "@/lib/collection";
import { deckCardToPreviewDto, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { cn } from "@/lib/utils";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import type { ScannerEntry } from "./CollectionScannerCard";
import { CollectionScannerLookup } from "./CollectionScannerLookup";

type ScannedPrinting = Extract<ScannerEntry, { card: ScryfallCard }>;
type ScanEdit = Partial<Pick<ScannedPrinting, "quantity" | "foil" | "condition">>;

export function CollectionScannerInspect({
  entry,
  inline,
  onChoose,
  onEdit,
  onRemove,
  onBack,
}: {
  entry: ScannerEntry | "manual";
  inline: boolean;
  onChoose: (card: ScryfallCard) => void;
  onEdit: (id: number, edit: ScanEdit) => void;
  onRemove: (id: number) => void;
  onBack: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [previewSlot, setPreviewSlot] = useState<HTMLDivElement | null>(null);
  const [backPrintingId, setBackPrintingId] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);
  const row = entry !== "manual" && "card" in entry ? entry : undefined;
  const review = entry !== "manual" && "review" in entry ? entry.review : undefined;
  const checking = entry !== "manual" && "review" in entry && entry.checking;
  const lookingUp = !row || changing;
  const browsing = lookingUp && !checking;
  useEffect(() => title.current?.focus(), [lookingUp, checking]);
  const printing = row?.card;
  const foil = row?.foil;
  const preview = useMemo(() => {
    if (!printing || !chooseImageUrisForCard(printing, { frontOnly: true })) return null;
    const card = scryfallToDeckCard(printing);
    card.identity.foil = foil;
    return deckCardToPreviewDto(card);
  }, [printing, foil]);
  const removeScan = entry !== "manual" && (
    <Button
      variant="ghost"
      size="sm"
      className="justify-self-start text-destructive"
      onClick={() => onRemove(entry.id)}
    >
      Remove scan
    </Button>
  );

  return (
    <div
      className={cn(
        "min-w-0",
        browsing ? "flex min-h-0 flex-col gap-2" : "grid content-start gap-4",
        inline ? browsing && "h-[min(36rem,80dvh)]" : "h-full p-3",
        !inline && !browsing && "overflow-y-auto overscroll-contain",
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={changing ? () => setChanging(false) : onBack}>
          <ArrowLeft aria-hidden="true" /> {changing ? "Back to card" : "Back to scans"}
        </Button>
        {browsing && removeScan}
      </div>
      <div className="grid shrink-0 gap-1">
        <h3 ref={title} tabIndex={-1} className="text-xl font-semibold leading-tight wrap-anywhere">
          {entry === "manual"
            ? "Browse cards"
            : lookingUp
              ? row
                ? "Change printing"
                : checking
                  ? "Checking printing…"
                  : "Check printing"
              : row.card.name}
        </h3>
        {changing && row && (
          <p className="text-ui-body text-muted-foreground">
            {row.card.name} · {row.card.set.toUpperCase()} #{row.card.collector_number}
          </p>
        )}
        {review && !checking && (
          <p className="text-ui-body text-muted-foreground">
            Match the set and collector number on your card before saving it.
          </p>
        )}
      </div>
      {checking ? (
        <p role="status" className="text-ui-body text-muted-foreground">
          Checking the set and collector number. You can review other cards while you wait.
        </p>
      ) : lookingUp ? (
        <CollectionScannerLookup
          review={review}
          current={row?.card}
          onChoose={(card) => {
            onChoose(card);
            setChanging(false);
          }}
        />
      ) : (
        <div
          className={cn(
            "grid min-w-0 items-start gap-4",
            preview && "@lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @lg:grid-rows-[auto_1fr]",
          )}
        >
          <Button
            variant="outline"
            size="lg"
            className="order-1 min-h-16 w-full justify-start gap-3 px-3 text-left whitespace-normal"
            onClick={() => setChanging(true)}
          >
            <Layers className="size-5 text-muted-foreground" aria-hidden="true" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-semibold">Change printing</span>
              <span className="text-ui-meta text-muted-foreground wrap-anywhere">
                {row.card.set_name} · {row.card.set.toUpperCase()} #{row.card.collector_number}
              </span>
            </span>
            <ChevronRight aria-hidden="true" />
          </Button>
          {preview && (
            <div className="order-2 grid place-items-center rounded-lg border bg-muted/20 p-3 @lg:order-0 @lg:row-span-2">
              <div ref={setPreviewSlot} className="aspect-[5/7] max-h-[48dvh] w-full max-w-72">
                {previewSlot && (
                  <CardPreview
                    card={preview}
                    mouseX={0}
                    mouseY={0}
                    placement="pinned"
                    slot={previewSlot}
                    skipEnterAnimation
                    showBackFace={backPrintingId === preview.id}
                    onFlip={() =>
                      setBackPrintingId((id) => (id === preview.id ? undefined : preview.id))
                    }
                  />
                )}
              </div>
            </div>
          )}
          <fieldset className="order-3 grid min-w-0 gap-3 rounded-lg border p-3">
            <legend className="px-1 text-ui-label font-semibold">Copy details</legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-ui-label">Quantity</span>
              <div className="flex items-center gap-1 rounded-md border">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Decrease quantity"
                  disabled={row.quantity <= 1}
                  onClick={() => onEdit(row.id, { quantity: row.quantity - 1 })}
                >
                  <Minus aria-hidden="true" />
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
                  <Plus aria-hidden="true" />
                </Button>
              </div>
            </div>
            {row.card.foil && row.card.nonfoil ? (
              <AppSelect
                prefix="Finish"
                value={row.foil ? "foil" : "nonfoil"}
                onValueChange={(finish) => onEdit(row.id, { foil: finish === "foil" })}
              >
                <AppSelectOption value="nonfoil">Non-foil</AppSelectOption>
                <AppSelectOption value="foil">Foil</AppSelectOption>
              </AppSelect>
            ) : (
              <div className="grid gap-0.5 rounded-md bg-muted/40 px-3 py-2">
                <span className="text-ui-label font-medium">
                  Finish: {row.foil ? "Foil" : "Non-foil"}
                </span>
                <span className="text-ui-meta text-muted-foreground">
                  Only finish for this printing
                </span>
              </div>
            )}
            <AppSelect
              prefix="Condition"
              value={row.condition ?? ""}
              onValueChange={(value) =>
                onEdit(row.id, { condition: parseCollectionCondition(value) })
              }
            >
              <AppSelectOption value="">Not specified</AppSelectOption>
              {Object.entries(COLLECTION_CONDITIONS).map(([value, label]) => (
                <AppSelectOption key={value} value={value}>
                  {label}
                </AppSelectOption>
              ))}
            </AppSelect>
          </fieldset>
        </div>
      )}
      {!browsing && removeScan}
    </div>
  );
}
