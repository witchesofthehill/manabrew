import { LockKeyhole, LockKeyholeOpen } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SetPicker } from "@/components/limited/SetPicker";
import { useScryfallStore } from "@/stores/useScryfallStore";

interface CollectionScannerSettingsProps {
  setLock: string;
  pickerOpen: boolean;
  disabled: boolean;
  onSetLock: (code: string) => void;
  onPickerOpen: (open: boolean) => void;
}

export function CollectionScannerSettings({
  setLock,
  pickerOpen,
  disabled,
  onSetLock,
  onPickerOpen,
}: CollectionScannerSettingsProps) {
  const allSets = useScryfallStore((state) => state.sets);
  const sets = useMemo(
    () =>
      allSets
        .filter((set) => !set.digital && set.card_count > 0)
        .sort((a, b) => (b.released_at ?? "").localeCompare(a.released_at ?? "")),
    [allSets],
  );
  const selected = sets.find((set) => set.code === setLock);
  const scope = setLock
    ? (selected?.name ?? setLock.toUpperCase())
    : sets.length
      ? "All paper sets"
      : "Set list unavailable";
  return (
    <Dialog open={pickerOpen} onOpenChange={onPickerOpen}>
      <DialogTrigger asChild>
        <Button
          variant={setLock ? "selected" : "outline"}
          size="sm"
          className="min-w-0 max-sm:w-9 max-sm:px-0"
          aria-label={`Set lock: ${scope}`}
          title={`Set lock: ${scope}`}
          disabled={disabled || (!sets.length && !setLock)}
        >
          {setLock ? <LockKeyhole aria-hidden="true" /> : <LockKeyholeOpen aria-hidden="true" />}
          <span className="hidden max-w-32 truncate sm:block">{scope}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl" data-modal-panel="">
        <DialogHeader>
          <DialogTitle>Set lock</DialogTitle>
          <DialogDescription>Only match printings from the selected set.</DialogDescription>
        </DialogHeader>
        {setLock && (
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onSetLock("");
                onPickerOpen(false);
              }}
            >
              Clear set lock
            </Button>
          </DialogFooter>
        )}
        <SetPicker
          variant="column"
          sets={sets}
          selectedCode={setLock}
          prefetching={null}
          onSelect={(code) => {
            onSetLock(code);
            onPickerOpen(false);
          }}
          resultsClassName="md:max-h-[min(24rem,50dvh)] md:overscroll-contain"
        />
      </DialogContent>
    </Dialog>
  );
}
