import { Layers } from "lucide-react";
import { useEffect, useId, useRef, useState, type ComponentProps, type PointerEvent } from "react";
import { CardBrowsePanel } from "@/components/deck/CardBrowsePanel";
import { CardPreviewRail } from "@/components/game/CardPreviewRail";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { COLLECTION_CONDITIONS } from "@/lib/collection";
import { cn } from "@/lib/utils";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";
import { CollectionScannerCard, type ScannerEntry } from "./CollectionScannerCard";
import { CollectionScannerInspect } from "./CollectionScannerInspect";
import { useCollectionScannerPreview } from "./useCollectionScannerPreview";

export function CollectionScannerPanel({
  mode,
  open,
  entries,
  copies,
  entry,
  saving,
  manual,
  onInspect,
  onChoose,
  onEdit,
  onRemove,
  onBack,
  onClose,
  onRestoreFocus,
}: Pick<ComponentProps<typeof CollectionScannerInspect>, "onChoose" | "onEdit" | "onRemove"> & {
  mode: "dock" | "drawer" | "inline";
  open: boolean;
  entries: ScannerEntry[];
  copies: number;
  entry: ScannerEntry | "manual" | undefined;
  saving: boolean;
  manual: boolean;
  onInspect: (id: number) => void;
  onBack: () => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const headingId = useId();
  const body = useRef<HTMLDivElement>(null);
  const previousEntry = useRef<number | "manual" | undefined>(undefined);
  const [previewId, setPreviewId] = useState<number>();
  const selected = entry === "manual" ? entry : entry?.id;
  const previewEntry =
    (previewId === undefined ? undefined : entries.find((item) => item.id === previewId)) ??
    entries.at(-1);
  const { preview: previewController, showEntry } = useCollectionScannerPreview(
    open && !entry ? previewEntry : undefined,
  );
  useEffect(() => {
    const previous = previousEntry.current;
    if (selected === undefined && previous !== undefined && open) {
      const row =
        previous === "manual"
          ? null
          : body.current?.querySelector<HTMLButtonElement>(`[data-scan-id="${previous}"] > button`);
      (row ?? body.current)?.focus();
    }
    previousEntry.current = selected;
  }, [selected, open]);

  const count = (
    <span className="rounded-full bg-muted px-2 py-0.5 text-ui-meta font-medium text-muted-foreground tabular-nums">
      {copies}
    </span>
  );
  const preview = open && !entry && previewEntry && (
    <CardPreviewRail
      stacked
      preview={previewController}
      emptyMessage={
        "review" in previewEntry
          ? previewEntry.checking
            ? "Checking printing…"
            : "Select the highlighted scan to check its printing."
          : "No preview image available."
      }
    />
  );
  const content = (
    <div ref={body} tabIndex={-1} className="@container min-w-0 outline-none">
      {entry ? (
        <CollectionScannerInspect
          key={entry === "manual" ? entry : entry.id}
          entry={entry}
          manual={manual}
          onChoose={onChoose}
          onEdit={onEdit}
          onRemove={onRemove}
          onBack={onBack}
        />
      ) : entries.length ? (
        <ul
          aria-label={manual ? "Cards to add, newest first" : "Scanned cards, newest first"}
          className="divide-y"
        >
          {entries
            .slice()
            .reverse()
            .map((item) => {
              const card = "card" in item ? item.card : item.review.footerPrinting;
              const name =
                card?.name ?? ("review" in item ? item.review.candidates[0]?.name : undefined);
              const images = card && chooseImageUrisForCard(card, { frontOnly: true });
              const previewRow = () => {
                if (saving || !open) return;
                showEntry(item);
                if (previewId !== item.id) setPreviewId(item.id);
              };
              const previewOnPointer = (event: PointerEvent) => {
                if (event.pointerType !== "touch" && event.buttons === 0) previewRow();
              };
              return (
                <li
                  key={item.id}
                  data-scan-id={item.id}
                  onPointerEnter={previewOnPointer}
                  onPointerMove={previewOnPointer}
                  onFocus={previewRow}
                >
                  <CollectionScannerCard
                    name={name ?? `Scan ${item.id}`}
                    details={
                      "card" in item
                        ? [
                            `${item.card.set.toUpperCase()} #${item.card.collector_number}`,
                            item.foil ? "Foil" : "Non-foil",
                            item.condition && COLLECTION_CONDITIONS[item.condition],
                            item.quantity > 1 && `${item.quantity} copies`,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : item.checking
                          ? "Checking printing…"
                          : "Check printing"
                    }
                    src={images?.small}
                    needsReview={"review" in item}
                    previewed={previewEntry?.id === item.id}
                    disabled={saving}
                    onSelect={() => onInspect(item.id)}
                  />
                </li>
              );
            })}
        </ul>
      ) : (
        <div className="grid min-h-full place-items-center px-2 py-12 text-center">
          <div className="grid max-w-xs justify-items-center gap-2">
            <Layers className="mb-1 size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            <p className="text-ui-label font-semibold">No cards yet</p>
            <p className="text-ui-body text-muted-foreground">
              {manual
                ? "Find a card to add it to this batch."
                : "Scan a card to review its printing, finish, condition, and quantity before saving."}
            </p>
          </div>
        </div>
      )}
    </div>
  );

  if (mode === "inline") {
    return (
      <div>
        {preview && <div className="sticky top-0 z-10 bg-background">{preview}</div>}
        {!entry && (
          <h2 className="flex items-center gap-2 py-2 text-ui-body font-semibold">
            {manual ? "Cards to add" : "Scanned cards"} {count}
          </h2>
        )}
        {content}
      </div>
    );
  }

  const panel = (
    <CardBrowsePanel>
      <CardBrowsePanel.Toolbar>
        <div
          className={cn("flex min-h-8 flex-wrap items-center gap-2", mode === "drawer" && "pr-12")}
        >
          {mode === "drawer" ? (
            <SheetTitle>Scanned cards</SheetTitle>
          ) : (
            <h2 id={headingId} className="text-ui-body font-semibold">
              Scanned cards
            </h2>
          )}
          {count}
        </div>
      </CardBrowsePanel.Toolbar>
      {preview}
      <CardBrowsePanel.Body>{content}</CardBrowsePanel.Body>
    </CardBrowsePanel>
  );

  if (mode === "drawer") {
    return (
      <Sheet open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
        <SheetContent
          side="right"
          className="w-[min(36rem,var(--visual-viewport-width))] overflow-hidden p-0 pt-[var(--safe-area-inset-top)] pr-[var(--safe-area-inset-right)] pb-[var(--safe-area-inset-bottom)] transition-transform data-[state=open]:duration-200 starting:translate-x-full sm:max-w-none motion-reduce:transition-none [&>button]:top-[calc(0.75rem+var(--safe-area-inset-top))] [&>button]:right-[calc(0.75rem+var(--safe-area-inset-right))]"
          data-modal-panel=""
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onRestoreFocus();
          }}
        >
          {panel}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div
      inert={!open}
      className={cn(
        "relative shrink-0 overflow-hidden transition-[width] duration-200 [--scan-panel-width:min(60cqw,56rem)] motion-reduce:transition-none",
        open ? "w-(--scan-panel-width)" : "w-0",
      )}
    >
      <aside
        aria-labelledby={headingId}
        className={cn(
          "absolute inset-y-0 right-0 w-(--scan-panel-width) border-l transition-transform duration-200 motion-reduce:transition-none",
          !open && "translate-x-full",
        )}
      >
        {panel}
      </aside>
    </div>
  );
}
