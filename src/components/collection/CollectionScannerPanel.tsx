import { Layers } from "lucide-react";
import { useEffect, useId, useRef, type ComponentProps } from "react";
import { CardBrowsePanel } from "@/components/deck/CardBrowsePanel";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { CollectionScannerCard, type ScannerEntry } from "./CollectionScannerCard";
import { CollectionScannerInspect } from "./CollectionScannerInspect";

export function CollectionScannerPanel({
  mode,
  open,
  entries,
  copies,
  entry,
  saving,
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
  onInspect: (id: number) => void;
  onBack: () => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const headingId = useId();
  const body = useRef<HTMLDivElement>(null);
  const wasInspecting = useRef(false);
  const inspecting = Boolean(entry);
  useEffect(() => {
    if (!inspecting && wasInspecting.current && open) body.current?.focus();
    wasInspecting.current = inspecting;
  }, [inspecting, open]);

  const count = (
    <span className="rounded-full bg-muted px-2 py-0.5 text-ui-meta font-medium text-muted-foreground tabular-nums">
      {copies}
    </span>
  );
  const content = (
    <div ref={body} tabIndex={-1} className="min-w-0 outline-none">
      {entry ? (
        <CollectionScannerInspect
          key={entry === "manual" ? entry : entry.id}
          entry={entry}
          onChoose={onChoose}
          onEdit={onEdit}
          onRemove={onRemove}
          onBack={onBack}
        />
      ) : entries.length ? (
        <ul aria-label="Scanned cards, newest first" className="divide-y">
          {entries
            .slice()
            .reverse()
            .map((item) => (
              <li key={item.id}>
                <CollectionScannerCard
                  entry={item}
                  disabled={saving}
                  onInspect={() => onInspect(item.id)}
                />
              </li>
            ))}
        </ul>
      ) : (
        <div className="grid min-h-full place-items-center px-2 py-12 text-center">
          <div className="grid max-w-xs justify-items-center gap-2">
            <Layers className="mb-1 size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            <p className="text-ui-label font-semibold">No cards yet</p>
            <p className="text-ui-body text-muted-foreground">
              Scan a card to review its printing, quantity, and finish here before saving.
            </p>
          </div>
        </div>
      )}
    </div>
  );

  if (mode === "inline") return content;

  const panel = (
    <CardBrowsePanel>
      <CardBrowsePanel.Toolbar>
        <div
          className={cn("flex min-h-8 flex-wrap items-center gap-2", mode === "drawer" && "pr-12")}
        >
          {mode === "drawer" ? (
            <SheetTitle className="text-ui-label">Scanned cards</SheetTitle>
          ) : (
            <h2 id={headingId} className="text-ui-label font-semibold">
              Scanned cards
            </h2>
          )}
          {count}
        </div>
      </CardBrowsePanel.Toolbar>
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
