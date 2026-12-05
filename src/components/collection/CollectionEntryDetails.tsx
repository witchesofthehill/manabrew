import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  COLLECTION_CONDITIONS,
  parseCollectionCondition,
  type CollectionCondition,
} from "@/lib/collection";
import type { ScryfallCard } from "@/types/scryfall";

interface EntryDetails {
  foil: boolean | undefined;
  condition: CollectionCondition | undefined;
  copies: string;
}

export function CollectionEntryDetails({
  draft,
  onChange,
  originalFoil,
  printing,
  quantity,
  disabled,
}: {
  draft: EntryDetails;
  onChange: (draft: EntryDetails) => void;
  originalFoil?: boolean;
  printing?: ScryfallCard;
  quantity: number;
  disabled: boolean;
}) {
  const { foil, condition, copies } = draft;
  return (
    <>
      <div className="flex flex-col gap-2 @lg/collection:flex-row @lg/collection:items-end">
        <AppSelect
          prefix="Finish"
          value={foil === undefined ? "" : foil ? "foil" : "nonfoil"}
          disabled={disabled || !printing}
          onValueChange={(value) =>
            onChange({ ...draft, foil: value === "" ? undefined : value === "foil" })
          }
        >
          {originalFoil === undefined && <AppSelectOption value="">Not specified</AppSelectOption>}
          <AppSelectOption value="nonfoil" disabled={!printing?.nonfoil}>
            Non-foil
          </AppSelectOption>
          <AppSelectOption value="foil" disabled={!printing?.foil}>
            Foil
          </AppSelectOption>
        </AppSelect>
        <AppSelect
          prefix="Condition"
          value={condition ?? ""}
          disabled={disabled}
          onValueChange={(value) =>
            onChange({ ...draft, condition: parseCollectionCondition(value) })
          }
        >
          <AppSelectOption value="">Not specified</AppSelectOption>
          {Object.entries(COLLECTION_CONDITIONS).map(([code, label]) => (
            <AppSelectOption key={code} value={code}>
              {label}
            </AppSelectOption>
          ))}
        </AppSelect>
        {quantity > 1 && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-ui-label">
              Copies to change
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={quantity}
                required
                value={copies}
                className="w-24 tabular-nums"
                disabled={disabled}
                onChange={(event) => onChange({ ...draft, copies: event.target.value })}
              />
            </label>
            <Button
              variant="outline"
              disabled={disabled || Number(copies) === quantity}
              onClick={() => onChange({ ...draft, copies: String(quantity) })}
            >
              All copies
            </Button>
          </div>
        )}
      </div>
      {!printing && !disabled && (
        <p className="text-ui-meta text-muted-foreground">
          Printing details are unavailable. You can still change the condition.
        </p>
      )}
    </>
  );
}
