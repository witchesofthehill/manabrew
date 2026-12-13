import { useId, useLayoutEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { CollectionEntryDetails } from "@/components/collection/CollectionEntryDetails";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COLLECTION_CONDITIONS, collectionCardKey, parseCollectionCardKey } from "@/lib/collection";
import { CollectionReplacementError } from "@/stores/useCollectionStore";
import { useCard } from "@/stores/useScryfallStore";

export function CollectionEntryEditor({
  id,
  cardKey,
  quantity,
  quantityBlocked,
  detailsBlocked,
  saving,
  onClose,
  onSaveQuantity,
  onSaveDetails,
}: {
  id: string;
  cardKey: string;
  quantity: number;
  quantityBlocked?: string;
  detailsBlocked?: string;
  saving: boolean;
  onClose: () => void;
  onSaveQuantity: (quantity: number) => Promise<void>;
  onSaveDetails: (cardKey: string, copies: number) => Promise<void>;
}) {
  const original = parseCollectionCardKey(cardKey);
  const { name, setCode, collectorNumber } = original;
  const hasPrinting = !!(setCode && collectorNumber);
  const printing = useCard({ name, setCode, collectorNumber })?.info;
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<"quantity" | "details">("quantity");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [draftQuantity, setDraftQuantity] = useState(String(quantity));
  const [draftDetails, setDraftDetails] = useState({
    foil: original.foil,
    condition: original.condition,
    copies: "1",
  });
  const { foil, condition, copies } = draftDetails;
  const [error, setError] = useState<string>();
  const count = Number(draftQuantity);
  const copyCount = Number(copies);
  const validQuantity = Number.isSafeInteger(count) && count >= 1;
  const validCopies = Number.isInteger(copyCount) && copyCount >= 1 && copyCount <= quantity;
  const quantityChanged = !validQuantity || count !== quantity;
  const detailsChanged = foil !== original.foil || condition !== original.condition;
  const details = mode === "details";
  const blocked = details ? detailsBlocked : quantityBlocked;
  const locked = saving || !!blocked;
  const canSave =
    !locked &&
    (confirmRemove ||
      (details ? detailsChanged && validCopies : validQuantity && count !== quantity));
  const validation = details
    ? copies && !validCopies && `Enter a whole number from 1 to ${quantity}.`
    : !confirmRemove && draftQuantity && !validQuantity && "Enter a whole number of at least 1.";
  const feedback = blocked ?? error ?? validation;
  const caption = [
    hasPrinting && `${setCode.toUpperCase()} #${collectorNumber}`,
    original.foil && "Foil",
    original.condition && COLLECTION_CONDITIONS[original.condition],
  ]
    .filter(Boolean)
    .join(" · ");

  useLayoutEffect(() => {
    title.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }, []);

  function keepCopies() {
    setConfirmRemove(false);
    setError(undefined);
    requestAnimationFrame(() => remove.current?.focus());
  }

  async function save() {
    if (!canSave) return;
    setError(undefined);
    try {
      if (details) {
        await onSaveDetails(
          collectionCardKey(name, setCode, collectorNumber, foil, condition),
          copyCount,
        );
      } else {
        await onSaveQuantity(confirmRemove ? 0 : count);
      }
    } catch (cause) {
      setError(
        cause instanceof CollectionReplacementError
          ? cause.message
          : "Couldn’t save this edit. Try again.",
      );
    }
  }

  return (
    <section
      ref={panel}
      id={id}
      aria-labelledby={titleId}
      className="col-span-full min-w-0 rounded-lg bg-card p-3 text-card-foreground @sm/collection:p-4"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving) {
          if (confirmRemove) keepCopies();
          else onClose();
        }
      }}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 ref={title} tabIndex={-1} id={titleId} className="text-ui-body font-semibold">
          {printing?.name ?? name}
        </h2>
        <p className="text-ui-meta text-muted-foreground tabular-nums">
          {caption ? `${caption} · ` : ""}
          {quantity} {quantity === 1 ? "copy" : "copies"}
        </p>
      </header>
      {!confirmRemove && hasPrinting && (
        <div role="group" aria-label="Edit entry" className="mt-2 flex flex-wrap gap-1">
          {(["quantity", "details"] as const).map((nextMode) => (
            <Button
              key={nextMode}
              size="sm"
              variant={mode === nextMode ? "selected" : "ghost"}
              aria-pressed={mode === nextMode}
              disabled={
                saving || (mode !== nextMode && (details ? detailsChanged : quantityChanged))
              }
              onClick={() => {
                setMode(nextMode);
                setError(undefined);
              }}
            >
              {nextMode === "quantity" ? "Quantity" : "Finish & condition"}
            </Button>
          ))}
        </div>
      )}
      <form
        className="mt-3 space-y-3"
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {confirmRemove ? (
          <div>
            <p className="text-ui-body font-semibold">
              {quantity === 1
                ? "Remove this copy?"
                : `Remove all ${quantity} copies of this entry?`}
            </p>
            <p className="text-ui-meta text-muted-foreground">
              Other printings, finishes, and conditions stay in your collection.
            </p>
          </div>
        ) : details ? (
          <CollectionEntryDetails
            draft={draftDetails}
            onChange={setDraftDetails}
            originalFoil={original.foil}
            printing={printing}
            quantity={quantity}
            disabled={locked}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-md border border-input bg-background">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Decrease quantity"
                disabled={locked || !validQuantity || count <= 1}
                onClick={() => setDraftQuantity(String(count - 1))}
              >
                <Minus aria-hidden="true" />
              </Button>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                required
                aria-label="Owned copies"
                className="w-20 border-0 text-center tabular-nums shadow-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                value={draftQuantity}
                disabled={locked}
                onChange={(event) => setDraftQuantity(event.target.value)}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label="Increase quantity"
                disabled={locked || !validQuantity || count === Number.MAX_SAFE_INTEGER}
                onClick={() => setDraftQuantity(String(count + 1))}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
            <Button
              ref={remove}
              variant="destructive-quiet"
              size="sm"
              disabled={locked}
              onClick={() => {
                setConfirmRemove(true);
                setError(undefined);
                requestAnimationFrame(() => keep.current?.focus());
              }}
            >
              Remove entry…
            </Button>
          </div>
        )}
        {!saving && feedback && (
          <p role="status" className="text-ui-label text-destructive">
            {feedback}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            ref={keep}
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={confirmRemove ? keepCopies : onClose}
          >
            {confirmRemove ? "Keep copies" : "Cancel"}
          </Button>
          <Button
            type="submit"
            variant={confirmRemove ? "destructive" : "primary"}
            size="sm"
            disabled={!canSave}
          >
            {saving
              ? "Saving…"
              : confirmRemove
                ? `Remove ${quantity} ${quantity === 1 ? "copy" : "copies"}`
                : details
                  ? validCopies
                    ? `Apply to ${copyCount} ${copyCount === 1 ? "copy" : "copies"}`
                    : "Apply changes"
                  : "Save quantity"}
          </Button>
        </div>
      </form>
    </section>
  );
}
