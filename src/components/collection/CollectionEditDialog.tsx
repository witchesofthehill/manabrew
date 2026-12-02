import { useState } from "react";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  COLLECTION_CONDITIONS,
  collectionCardKey,
  parseCollectionCardKey,
  parseCollectionCondition,
} from "@/lib/collection";
import { CollectionReplacementError } from "@/stores/useCollectionStore";
import { useCard } from "@/stores/useScryfallStore";

export function CollectionEditDialog({
  cardKey,
  quantity,
  blockedReason,
  onClose,
  onRestoreFocus,
  onSave,
}: {
  cardKey: string;
  quantity: number;
  blockedReason?: string;
  onClose: () => void;
  onRestoreFocus: () => void;
  onSave: (nextCardKey: string, copies: number) => Promise<void>;
}) {
  const original = parseCollectionCardKey(cardKey);
  const { name, setCode, collectorNumber } = original;
  const printing = useCard({ name, setCode, collectorNumber })?.info;
  const [foil, setFoil] = useState(original.foil);
  const [condition, setCondition] = useState(original.condition);
  const [copies, setCopies] = useState("1");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const count = Number(copies);
  const validCount = Number.isInteger(count) && count >= 1 && count <= quantity;
  const changed = foil !== original.foil || condition !== original.condition;
  const canSave = changed && validCount && !saving && !blockedReason;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(undefined);
    try {
      await onSave(collectionCardKey(name, setCode, collectorNumber, foil, condition), count);
      onClose();
    } catch (cause) {
      setError(
        cause instanceof CollectionReplacementError ? cause.message : "Couldn’t save this edit.",
      );
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="max-w-sm"
        data-modal-panel=""
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit card</DialogTitle>
          <DialogDescription>
            {printing?.name ?? name} · {setCode?.toUpperCase()} #{collectorNumber}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-2">
            <AppSelect
              prefix="Finish"
              value={foil === undefined ? "" : foil ? "foil" : "nonfoil"}
              disabled={saving || !printing}
              onValueChange={(value) => setFoil(value === "" ? undefined : value === "foil")}
            >
              {original.foil === undefined && (
                <AppSelectOption value="">Not specified</AppSelectOption>
              )}
              <AppSelectOption value="nonfoil" disabled={!printing?.nonfoil}>
                Non-foil
              </AppSelectOption>
              <AppSelectOption value="foil" disabled={!printing?.foil}>
                Foil
              </AppSelectOption>
            </AppSelect>
            {!printing && (
              <p className="text-ui-meta text-muted-foreground">
                Finish can be changed when the printing details are available.
              </p>
            )}
            <AppSelect
              prefix="Condition"
              value={condition ?? ""}
              disabled={saving}
              onValueChange={(value) => setCondition(parseCollectionCondition(value))}
            >
              <AppSelectOption value="">Not specified</AppSelectOption>
              {Object.entries(COLLECTION_CONDITIONS).map(([value, label]) => (
                <AppSelectOption key={value} value={value}>
                  {label}
                </AppSelectOption>
              ))}
            </AppSelect>
          </div>
          {quantity > 1 && (
            <label className="grid gap-1.5 text-ui-label">
              Copies to edit (of {quantity})
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={quantity}
                required
                value={copies}
                disabled={saving}
                onChange={(event) => setCopies(event.target.value)}
              />
            </label>
          )}
          {!saving && (error || blockedReason) && (
            <p role="status" className="text-ui-meta text-destructive">
              {error ?? blockedReason}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!canSave}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
