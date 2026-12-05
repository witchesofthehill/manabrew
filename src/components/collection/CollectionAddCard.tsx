import { Plus } from "lucide-react";
import { useState } from "react";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  COLLECTION_CONDITIONS,
  parseCollectionCondition,
  type CollectionCondition,
} from "@/lib/collection";
import type { ScryfallCard } from "@/types/scryfall";

export function CollectionAddCard({
  card,
  owned,
  disabled,
  foil,
  onFoilChange,
  onAdd,
}: {
  card: ScryfallCard;
  owned: number;
  disabled: boolean;
  foil: boolean;
  onFoilChange: (foil: boolean) => void;
  onAdd: (
    printing: ScryfallCard,
    quantity: number,
    foil: boolean,
    condition?: CollectionCondition,
  ) => Promise<boolean>;
}) {
  const [copyDetails, setCopyDetails] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [condition, setCondition] = useState<CollectionCondition>();

  const count = Number(quantity);
  const validCount = Number.isInteger(count) && count >= 1 && count <= 9999;
  return (
    <section aria-label="Add to collection" className="rounded-lg border bg-muted/30 p-3">
      <form
        className="space-y-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (disabled || !validCount) return;
          if (await onAdd(card, count, foil, condition)) setQuantity("1");
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-32">
            <p className="text-ui-label font-medium">
              {card.set_name} · {card.set.toUpperCase()} #{card.collector_number} ·{" "}
              {foil ? "Foil" : "Non-foil"}
              {condition && ` · ${COLLECTION_CONDITIONS[condition]}`}
            </p>
            <p className="text-ui-meta text-muted-foreground" aria-live="polite">
              {owned} owned across printings
            </p>
          </div>
          <Button
            variant="primary"
            type="submit"
            size="sm"
            aria-disabled={disabled || !validCount}
            className="aria-disabled:opacity-50"
          >
            <Plus aria-hidden="true" /> {validCount ? `Add ${count} to collection` : "Add copies"}
          </Button>
        </div>
        <Button
          variant={copyDetails ? "selected" : "outline"}
          type="button"
          size="sm"
          aria-expanded={copyDetails}
          onClick={() => setCopyDetails((show) => !show)}
        >
          Copy details
        </Button>
        {copyDetails && (
          <fieldset className="flex min-w-0 flex-wrap items-end gap-2">
            <legend className="sr-only">Copy details</legend>
            <label className="grid gap-1 text-ui-label">
              Quantity
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={9999}
                required
                className="w-24"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </label>
            {card.foil && card.nonfoil && (
              <AppSelect
                prefix="Finish"
                value={foil ? "foil" : "nonfoil"}
                onValueChange={(value) => onFoilChange(value === "foil")}
              >
                <AppSelectOption value="nonfoil">Non-foil</AppSelectOption>
                <AppSelectOption value="foil">Foil</AppSelectOption>
              </AppSelect>
            )}
            <AppSelect
              prefix="Condition"
              value={condition ?? ""}
              onValueChange={(value) => setCondition(parseCollectionCondition(value))}
            >
              <AppSelectOption value="">Not specified</AppSelectOption>
              {Object.entries(COLLECTION_CONDITIONS).map(([value, label]) => (
                <AppSelectOption key={value} value={value}>
                  {label}
                </AppSelectOption>
              ))}
            </AppSelect>
          </fieldset>
        )}
      </form>
    </section>
  );
}
