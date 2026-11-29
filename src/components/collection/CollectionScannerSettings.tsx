import { ChevronDown, X } from "lucide-react";
import { useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SetPicker } from "@/components/limited/SetPicker";
import { useIsDesktop } from "@/hooks/useBreakpoints";
import { useScryfallStore } from "@/stores/useScryfallStore";

interface CollectionScannerSettingsProps {
  continuous: boolean | undefined;
  setLock: string;
  pickerOpen: boolean;
  disabled: boolean;
  onContinuous: (enabled: boolean) => void;
  onSetLock: (code: string) => void;
  onPickerOpen: (open: boolean) => void;
}

export function CollectionScannerSettings({
  continuous,
  setLock,
  pickerOpen,
  disabled,
  onContinuous,
  onSetLock,
  onPickerOpen,
}: CollectionScannerSettingsProps) {
  const desktop = useIsDesktop();
  const setTrigger = useRef<HTMLButtonElement>(null);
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
  const controls = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2">
      {continuous !== undefined && (
        <label className="flex min-h-8 items-center gap-2 text-ui-label touch:min-h-11">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={continuous}
            onChange={(event) => onContinuous(event.target.checked)}
          />
          Scan continuously
        </label>
      )}
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-ui-label text-muted-foreground">Set lock</span>
        <Dialog open={pickerOpen} onOpenChange={onPickerOpen}>
          <DialogTrigger asChild>
            <Button
              ref={setTrigger}
              variant="outline"
              size="sm"
              className="min-w-0 justify-between"
              aria-label={`Set lock: ${scope}`}
              title={scope}
              disabled={disabled || !sets.length}
            >
              <span className="truncate">{scope}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-3xl" data-modal-panel="">
            <DialogHeader>
              <DialogTitle>Set lock</DialogTitle>
              <DialogDescription>Only match printings from the selected set.</DialogDescription>
            </DialogHeader>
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
        {setLock && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label="Clear set lock"
            title="Clear set lock"
            disabled={disabled}
            onClick={() => {
              setTrigger.current?.focus();
              onSetLock("");
            }}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );

  return desktop ? (
    <section className="border-t pt-3">
      <h2 className="text-ui-label font-semibold">Scan settings</h2>
      {controls}
    </section>
  ) : (
    <details className="border-t pt-1">
      <summary className="w-fit cursor-pointer py-2 text-ui-label font-semibold touch:min-h-11">
        Scan settings{setLock && ` (${setLock.toUpperCase()} only)`}
      </summary>
      {controls}
    </details>
  );
}
